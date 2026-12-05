import { randomUUID } from 'node:crypto';
import type {
  RequestIdentity,
  VideoFrameInput,
  VideoFrameAnalysis,
  VideoAnalysisReport,
} from '@interviewlab/core';
import type { Database } from '../../../database/connection';
import { inputDigest, assertIdempotencyKey } from '../../../foundation/idempotency';
import { ServiceError } from '../../../foundation/errors';
import { loadInterview } from '../repository';
import type { videoFrames } from './db-schema';
import type { VideoAnalyzer } from './provider';
import { observationSchema } from './schemas';
type FrameRow = typeof videoFrames.$inferSelect;
const invalid = (message: string) => new ServiceError('invalid_state', 409, message);
function frameView(row: FrameRow, finalized: boolean): VideoFrameAnalysis {
  const expired = row.status === 'pending' && row.lease_until.getTime() < Date.now();
  return {
    sample_id: row.sample_id,
    turn_id: row.turn_id,
    captured_at: row.captured_at.toISOString(),
    status: expired ? 'failed' : (row.status as VideoFrameAnalysis['status']),
    observation: finalized && row.status === 'succeeded' ? row.observation : null,
    error_code: expired ? 'analysis_interrupted' : row.error_code,
  };
}
/** Parse JPEG frame headers without decoding or retaining image pixels. */
export function validateVideoJpeg(base64: string) {
  const bytes = Buffer.from(base64, 'base64');
  if (
    bytes.length > 200000 ||
    bytes.toString('base64') !== base64 ||
    bytes[0] !== 255 ||
    bytes[1] !== 216 ||
    bytes.at(-2) !== 255 ||
    bytes.at(-1) !== 217
  )
    throw new ServiceError('unsupported_input', 400, '请提交不超过200KB的JPEG截图。');
  let offset = 2;
  while (offset + 4 < bytes.length) {
    if (bytes[offset++] !== 255) break;
    while (bytes[offset] === 255) offset++;
    const marker = bytes[offset++];
    if (marker === 218 || marker === 217) break;
    const length = bytes.readUInt16BE(offset);
    if (length < 2 || offset + length > bytes.length) break;
    if ([192, 193, 194].includes(marker)) {
      if (length < 8) break;
      const height = bytes.readUInt16BE(offset + 3),
        width = bytes.readUInt16BE(offset + 5);
      if (width > 0 && height > 0 && width <= 1280 && height <= 1280) return;
      break;
    }
    offset += length;
  }
  throw new ServiceError('unsupported_input', 400, '截图尺寸无效，请缩小到1280像素以内。');
}
export function createVideoAnalysisService(
  database: Database,
  analyzer: VideoAnalyzer,
  timeoutMs: number,
) {
  async function read(identity: RequestIdentity, id: string): Promise<VideoAnalysisReport> {
    const state = await loadInterview(database.pool, identity.owner_id, id);
    const finalized = ['completed', 'failed'].includes(state.view.status);
    const result = await database.pool.query<FrameRow>(
      'SELECT * FROM interview_video_frames WHERE interview_id=$1 ORDER BY captured_at,sample_id',
      [id],
    );
    const samples = result.rows.map((row) => frameView(row, finalized));
    const usable = samples.filter((s) => s.observation?.quality === 'usable');
    const definitions = [
      {
        code: 'dark',
        suggestion: '调整光源，减少背光后再练习。',
        matches: (s: VideoFrameAnalysis) => s.observation?.quality === 'dark',
      },
      {
        code: 'blurry',
        suggestion: '检查对焦和摄像头清洁度。',
        matches: (s: VideoFrameAnalysis) => s.observation?.quality === 'blurry',
      },
      {
        code: 'no_face',
        suggestion: '调整摄像头位置，让面部完整入镜。',
        matches: (s: VideoFrameAnalysis) => s.observation?.quality === 'no_face',
      },
      {
        code: 'head_down',
        suggestion: '这些采样画面中头部朝下，可结合对应题目回顾镜头位置和阅读习惯。',
        matches: (s: VideoFrameAnalysis) =>
          s.observation?.quality === 'usable' && s.observation.head_direction === 'down',
      },
      {
        code: 'off_center',
        suggestion: '调整坐姿或镜头位置，让自己处于画面中间。',
        matches: (s: VideoFrameAnalysis) =>
          s.observation?.quality === 'usable' && s.observation.framing === 'off_center',
      },
    ];
    return {
      interview_id: id,
      available: analyzer.available,
      finalized,
      samples,
      coverage: {
        total: samples.length,
        succeeded: samples.filter((s) => s.status === 'succeeded').length,
        failed: samples.filter((s) => s.status === 'failed').length,
        pending: samples.filter((s) => s.status === 'pending').length,
        usable: usable.length,
      },
      findings: finalized
        ? definitions
            .map((d) => ({
              code: d.code,
              suggestion: d.suggestion,
              sample_ids: samples.filter(d.matches).map((s) => s.sample_id),
            }))
            .filter((f) => f.sample_ids.length > 0)
        : [],
    };
  }
  async function analyze(
    identity: RequestIdentity,
    id: string,
    input: VideoFrameInput,
    key: string,
  ): Promise<VideoFrameAnalysis> {
    assertIdempotencyKey(key);
    validateVideoJpeg(input.image_base64);
    const digest = inputDigest(input),
      token = randomUUID();
    const reservation = await database.transaction(async (tx) => {
      const state = await loadInterview(tx.client, identity.owner_id, id, true);
      const rows = await tx.client.query<FrameRow>(
        'SELECT * FROM interview_video_frames WHERE interview_id=$1',
        [id],
      );
      const existing = rows.rows.find(
        (r) => r.sample_id === input.sample_id || r.request_key === key,
      );
      if (
        existing &&
        (existing.sample_id !== input.sample_id ||
          existing.request_key !== key ||
          existing.input_digest !== digest)
      )
        throw new ServiceError(
          'idempotency_conflict',
          409,
          '同一采样或幂等键不能替换图片和时间点。',
        );
      if (
        existing?.status === 'succeeded' ||
        (existing?.status === 'pending' && existing.lease_until.getTime() > Date.now())
      )
        return { cached: frameView(existing, ['completed', 'failed'].includes(state.view.status)) };
      if (!analyzer.available)
        throw new ServiceError(
          'capability_unavailable',
          501,
          '请配置支持图片输入的VISION_MODEL及模型密钥。',
        );
      const turn = state.view.turns.at(-1);
      if (
        state.view.configuration.interaction_mode !== 'realtime_video' ||
        state.view.status !== 'in_progress' ||
        turn?.id !== input.turn_id ||
        turn.answer_status !== 'waiting'
      )
        throw invalid('仅可分析本人视频面试中正在作答的题目。');
      const captured = Date.parse(input.captured_at),
        now = Date.now();
      if (
        captured < Date.parse(turn.presented_at ?? state.view.started_at!) ||
        captured > now + 2000 ||
        captured < now - 60000
      )
        throw new ServiceError(
          'unsupported_input',
          400,
          '截图时间须属于当前题目，并在采样后60秒内提交。',
        );
      if (existing && existing.attempts >= 2)
        throw invalid('该截图已达到重试次数，请等待下一次采样。');
      if (rows.rows.some((r) => r.status === 'pending' && r.lease_until.getTime() > now))
        throw invalid('上一张截图仍在处理，请跳过本次采样。');
      if (
        !existing &&
        (rows.rows.length >= 30 || rows.rows.filter((r) => r.turn_id === input.turn_id).length >= 3)
      )
        throw new ServiceError('budget_exceeded', 409, '已达到每题3张或整场30张的采样上限。');
      if (!existing && rows.rows.some((r) => Math.abs(r.captured_at.getTime() - captured) < 10000))
        throw invalid('截图采样间隔至少10秒。');
      await tx.client.query(
        `INSERT INTO interview_video_frames(interview_id,sample_id,turn_id,captured_at,input_digest,request_key,status,execution_token,lease_until,model)
        VALUES($1,$2,$3,$4,$5,$6,'pending',$7,$8,$9)
        ON CONFLICT(interview_id,sample_id) DO UPDATE SET status='pending',error_code=NULL,execution_token=$7,lease_until=$8,model=$9,attempts=interview_video_frames.attempts+1`,
        [
          id,
          input.sample_id,
          input.turn_id,
          input.captured_at,
          digest,
          key,
          token,
          new Date(now + timeoutMs + 10000),
          analyzer.model ?? 'injected',
        ],
      );
      return { cached: null };
    });
    if (reservation.cached) return reservation.cached;
    const signal = AbortSignal.timeout(timeoutMs);
    try {
      const observation = observationSchema.parse(
        await analyzer.analyze(input.image_base64, signal),
      );
      if (observation.quality !== 'usable') {
        observation.head_direction = 'uncertain';
        observation.framing = 'uncertain';
      }
      await database.transaction(async (tx) => {
        const current = await loadInterview(tx.client, identity.owner_id, id, true);
        if (!['in_progress', 'completed', 'failed'].includes(current.view.status))
          throw invalid('面试状态已变化，本次结果已丢弃。');
        await tx.client.query(
          "UPDATE interview_video_frames SET status='succeeded',observation=$4::jsonb,error_code=NULL WHERE interview_id=$1 AND sample_id=$2 AND execution_token=$3 AND status='pending'",
          [id, input.sample_id, token, JSON.stringify(observation)],
        );
      });
    } catch (error) {
      const code = signal.aborted
        ? 'provider_timeout'
        : error instanceof ServiceError
          ? error.code
          : 'vision_analysis_failed';
      await database.pool.query(
        "UPDATE interview_video_frames SET status='failed',observation=NULL,error_code=$4 WHERE interview_id=$1 AND sample_id=$2 AND execution_token=$3 AND status='pending'",
        [id, input.sample_id, token, code],
      );
    }
    const report = await read(identity, id);
    const frame = report.samples.find((s) => s.sample_id === input.sample_id);
    if (!frame) throw new ServiceError('not_found', 404, '采样记录已不可用');
    return frame;
  }
  return { read, analyze };
}
export type VideoAnalysisService = ReturnType<typeof createVideoAnalysisService>;
