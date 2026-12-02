import { z } from 'zod';
import {
  voiceDeliveryMetrics,
  voiceTextChars,
  type RequestIdentity,
  type VoiceAnalysisReport,
  type VoiceCaptureObservation,
  type VoiceDeliveryMetrics,
} from '@interviewlab/core';
import type { Database } from '../../../database/connection';
import { loadInterview } from '../repository';
import { ServiceError } from '../../../foundation/errors';
export const voiceCaptureSchema = z
  .object({
    capture_id: z.uuid(),
    sequence: z.number().int().positive(),
    finalized: z.boolean(),
    text_chars: z.number().int().nonnegative().max(4000),
    captured_ms: z.number().nonnegative().max(7200000),
    speaking_ms: z.number().nonnegative().max(7200000),
    answer_ms: z.number().nonnegative().max(7200000),
    pause_ms: z.number().nonnegative().max(7200000),
    pause_count: z.number().int().nonnegative(),
    energy_ms: z.number().nonnegative(),
    voiced_samples: z.number().int().nonnegative(),
    clipped_samples: z.number().int().nonnegative(),
    discontinuities: z.number().int().nonnegative(),
  })
  .strict()
  .refine(
    (v) =>
      v.speaking_ms <= v.answer_ms &&
      v.answer_ms <= v.captured_ms &&
      v.pause_ms <= v.answer_ms - v.speaking_ms &&
      v.clipped_samples <= v.voiced_samples &&
      v.energy_ms <= v.speaking_ms &&
      (v.speaking_ms === 0 ? v.energy_ms === 0 : v.energy_ms > 0),
    '语音统计数值不一致',
  ) satisfies z.ZodType<VoiceCaptureObservation>;
const metricsSchema = z.object({
  captured_duration_ms: z.number(),
  speaking_duration_ms: z.number(),
  answer_duration_ms: z.number(),
  pause_duration_ms: z.number(),
  pause_count: z.number(),
  observed_text_chars: z.number(),
  speech_rate_chars_per_minute: z.number().nullable(),
  mean_volume_dbfs: z.number().nullable(),
  clipping_ratio: z.number().nullable(),
}) satisfies z.ZodType<VoiceDeliveryMetrics>;
export const voiceAnalysisSchema = z.object({
  interview_id: z.uuid(),
  finalized: z.boolean(),
  pending: z.boolean(),
  status: z.enum(['collecting', 'ready', 'partial', 'not_collected']),
  method: z.literal('pcm-energy-v1'),
  coverage: z.object({
    voice_answer_turns: z.number(),
    observed_turns: z.number(),
    partial_turns: z.number(),
  }),
  metrics: metricsSchema.nullable(),
  turns: z.array(
    z.object({
      turn_id: z.uuid(),
      answer_revision: z.number(),
      status: z.enum(['complete', 'partial', 'not_collected']),
      metrics: metricsSchema.nullable(),
    }),
  ),
}) satisfies z.ZodType<VoiceAnalysisReport>;
export async function recordVoiceObservation(
  database: Database,
  identity: RequestIdentity,
  id: string,
  turnId: string,
  value: VoiceCaptureObservation,
) {
  const observation = voiceCaptureSchema.parse(value);
  if (
    observation.speaking_ms > observation.captured_ms ||
    observation.clipped_samples > observation.voiced_samples
  )
    throw new ServiceError('unsupported_input', 400, '语音统计无效');
  await database.transaction(async (tx) => {
    const state = await loadInterview(tx.client, identity.owner_id, id, true);
    if (!state.view.turns.some((t) => t.id === turnId))
      throw new ServiceError('not_found', 404, '作答不存在');
    await tx.client.query(
      `INSERT INTO interview_events(id,interview_id,type,turn_id,content) VALUES($1,$2,'voice_observation',$3,$4)
      ON CONFLICT(id) DO UPDATE SET content=EXCLUDED.content
      WHERE interview_events.interview_id=$2 AND interview_events.turn_id=$3 AND interview_events.type='voice_observation'
      AND (interview_events.content::jsonb->>'sequence')::integer < $5`,
      [value.capture_id, id, turnId, JSON.stringify(observation), value.sequence],
    );
  });
}
export async function readVoiceAnalysis(
  database: Database,
  identity: RequestIdentity,
  id: string,
): Promise<VoiceAnalysisReport> {
  const state = await loadInterview(database.pool, identity.owner_id, id);
  const finalized = ['completed', 'failed'].includes(state.view.status);
  const answered = state.view.turns.filter(
    (t) => t.answer_status === 'answered' && t.input_mode === 'voice',
  );
  const report: VoiceAnalysisReport = {
    interview_id: id,
    finalized,
    pending: false,
    status: finalized ? 'not_collected' : 'collecting',
    method: 'pcm-energy-v1',
    coverage: { voice_answer_turns: answered.length, observed_turns: 0, partial_turns: 0 },
    metrics: null,
    turns: [],
  };
  if (!finalized) return report;
  const rows = await database.pool.query<{ turn_id: string; content: string }>(
    "SELECT turn_id,content FROM interview_events WHERE interview_id=$1 AND type='voice_observation'",
    [id],
  );
  const accepted: VoiceCaptureObservation[] = [];
  let openCapture = false;
  for (const turn of answered) {
    const captures = rows.rows
      .filter((r) => r.turn_id === turn.id)
      .flatMap((r) => {
        try {
          const result = voiceCaptureSchema.safeParse(JSON.parse(r.content));
          return result.success ? [result.data] : [];
        } catch {
          return [];
        }
      });
    const chars = voiceTextChars(turn.answer_text ?? '');
    const observed = captures.filter((c) => c.text_chars > 0 && c.speaking_ms > 0);
    const complete =
      observed.length > 0 &&
      observed.every((c) => c.finalized && c.discontinuities === 0) &&
      observed.reduce((n, c) => n + c.text_chars, 0) === chars;
    const status = observed.length === 0 ? 'not_collected' : complete ? 'complete' : 'partial';
    const metrics = voiceDeliveryMetrics(observed, chars);
    report.turns.push({ turn_id: turn.id, answer_revision: turn.revision, status, metrics });
    if (observed.length) report.coverage.observed_turns++;
    if (status === 'partial') report.coverage.partial_turns++;
    openCapture ||= captures.some((c) => !c.finalized);
    accepted.push(...observed);
  }
  report.metrics = voiceDeliveryMetrics(
    accepted,
    report.turns.reduce((n, t) => n + (t.metrics?.observed_text_chars ?? 0), 0),
  );
  report.pending =
    answered.length > 0 &&
    (openCapture || report.coverage.observed_turns < answered.length) &&
    Date.now() - Date.parse(state.view.ended_at ?? '') < 10000;
  if (report.coverage.observed_turns > 0)
    report.status =
      report.coverage.partial_turns > 0 || report.coverage.observed_turns < answered.length
        ? 'partial'
        : 'ready';
  return report;
}
