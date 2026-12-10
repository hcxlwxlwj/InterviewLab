import { emptyReport } from '../../code/backend/src/modules/reports/aggregate';
import { reportExportHtml } from '../../code/frontend/features/live-interview/report-export';
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { randomUUID } from 'node:crypto';
import {
  buildDeliveryFeedback,
  type Interview,
  type VideoAnalysisReport,
  type VoiceAnalysisReport,
} from '@interviewlab/core';
import { newInterviewState } from '../../code/backend/src/modules/interviews/repository';
import { deliveryFeedbackSchema } from '../../code/backend/src/modules/reports/delivery-schema';
import { DeliveryFeedbackPanel } from '../../code/frontend/features/live-interview/report-delivery';
(globalThis as typeof globalThis & { React: typeof React }).React = React;
function fixture() {
  const state = newInterviewState(randomUUID(), {
    job: 'web-frontend',
    career_stage: 'internship',
    interview_type: 'technical_qa',
    difficulty: '基础',
    duration_minutes: 10,
    interviewer_style: '标准',
    interaction_mode: 'realtime_video',
  });
  state.view.status = 'completed';
  state.view.turns = [
    {
      id: randomUUID(),
      revision: 2,
      answer_status: 'answered',
      answer_text:
        '嗯，我先排查接口。呃，发现重复请求。嗯，我合并请求。然后检查日志，然后调整配置，然后验证结果。',
      text: '如何排查接口？',
      input_mode: 'voice',
    } as Interview['turns'][number],
  ];
  return state.view;
}
test('feedback exposes verbatim revision-linked examples, actionable practice and typed references; hides ongoing feedback', () => {
  const interview = fixture();
  const result = buildDeliveryFeedback(interview);
  assert.ok(deliveryFeedbackSchema.safeParse(result).success);
  assert.ok(result.recommendations.some((r) => r.id.startsWith('fillers:')));
  assert.ok(result.recommendations.some((r) => r.id.startsWith('connectors:')));
  for (const r of result.recommendations) {
    assert.ok(r.practice);
    assert.ok(r.advice);
    for (const e of r.evidence) {
      if (e.type === 'transcript') {
        assert.ok(interview.turns[0].answer_text!.includes(e.quote));
        assert.equal(e.revision, 2);
      }
    }
    assert.ok(r.source_ids.every((id) => result.sources.some((s) => s.id === id)));
  }
  const rewrite = result.recommendations.find((r) => r.rewrite)!.rewrite!;
  assert.doesNotMatch(rewrite.after, /嗯|呃/);
  assert.match(rewrite.after, /重复请求/);
  const hidden = buildDeliveryFeedback({ ...interview, status: 'in_progress' });
  assert.equal(hidden.status, 'collecting');
  assert.equal(hidden.recommendations.length, 0);
  assert.equal(hidden.coverage.transcript_turns, 0);
  const html = renderToStaticMarkup(
    React.createElement(DeliveryFeedbackPanel, { feedback: result, interview }),
  );
  assert.equal(html, '');
  const printed = reportExportHtml(interview, {
    ...emptyReport({ view: interview }, randomUUID()),
    delivery_feedback: result,
  });
  assert.doesNotMatch(printed, /表达与视频改进建议|通用练习方法/);
});
test('single fillers, meaningful terms and clean answers are not diagnosed; absent media never generates posture or volume conclusions', () => {
  const interview = fixture();
  interview.turns[0].answer_text = '我负责配额管理接口，嗯，接口就是用于管理配额。';
  const result = buildDeliveryFeedback(interview);
  assert.equal(result.recommendations.length, 0);
  assert.ok(result.practice_guides.length > 0);
  assert.equal(result.coverage.video_samples, 0);
});
test('video advice excludes dark/uncertain posture, cites actual samples and does not equate head orientation with attention', () => {
  const interview = fixture(),
    turn = interview.turns[0];
  const video: VideoAnalysisReport = {
    interview_id: interview.id,
    available: true,
    finalized: true,
    coverage: { total: 3, succeeded: 2, failed: 1, pending: 0, usable: 1 },
    findings: [],
    samples: [
      {
        sample_id: randomUUID(),
        turn_id: turn.id,
        captured_at: new Date().toISOString(),
        status: 'succeeded',
        observation: { quality: 'dark', head_direction: 'down', framing: 'uncertain' },
        error_code: null,
      },
      {
        sample_id: randomUUID(),
        turn_id: turn.id,
        captured_at: new Date().toISOString(),
        status: 'succeeded',
        observation: { quality: 'usable', head_direction: 'down', framing: 'too_close' },
        error_code: null,
      },
    ],
  };
  const result = buildDeliveryFeedback(interview, undefined, video);
  assert.equal(result.status, 'partial');
  const down = result.recommendations.find((r) => r.id === 'video:head_down')!;
  const html = renderToStaticMarkup(
    React.createElement(DeliveryFeedbackPanel, { feedback: result, interview }),
  );
  assert.match(html, /视频观察/);
  assert.ok(html.includes(down.title));
  assert.doesNotMatch(html, /观察依据|采样时间|下次练习|参考资料|通用练习|无需全程盯镜头/);
  const printed = reportExportHtml(interview, {
    ...emptyReport({ view: interview }, randomUUID()),
    delivery_feedback: result,
  });
  assert.ok(printed.includes(down.title));
  assert.doesNotMatch(printed, /表达与视频改进建议|观察依据：|下次练习：/);
  assert.equal(down.evidence.length, 1);
  assert.match(down.advice, /无需全程盯镜头/);
  assert.match(down.observation, /2张.*1张/);
  assert.ok(result.recommendations.some((r) => r.id === 'video:dark'));
  assert.ok(result.recommendations.some((r) => r.id === 'video:framing'));
  assert.ok(deliveryFeedbackSchema.safeParse(result).success);
});
test('camera advice survives a turn whose transcript was never submitted', () => {
  const interview = fixture();
  interview.turns[0].answer_status = 'waiting';
  interview.turns[0].answer_text = null;
  const sample = (turnId: string): VideoAnalysisReport['samples'][number] => ({
    sample_id: randomUUID(),
    turn_id: turnId,
    captured_at: new Date().toISOString(),
    status: 'succeeded',
    observation: { quality: 'usable', head_direction: 'down', framing: 'centered' },
    error_code: null,
  });
  const video: VideoAnalysisReport = {
    interview_id: interview.id,
    available: true,
    finalized: true,
    coverage: { total: 2, succeeded: 2, failed: 0, pending: 0, usable: 2 },
    findings: [],
    // Frames are taken on `waiting` turns, and stale samples from other
    // interviews must still be ignored.
    samples: [sample(interview.turns[0].id), sample(randomUUID())],
  };
  const result = buildDeliveryFeedback(interview, undefined, video);
  assert.equal(result.coverage.transcript_turns, 0);
  assert.equal(result.status, 'ready');
  const advice = result.recommendations.find((r) => r.id === 'video:head_down');
  assert.ok(advice);
  assert.equal(advice.evidence.length, 1);
  assert.equal(advice.evidence[0].type, 'video_sample');
  assert.ok(deliveryFeedbackSchema.safeParse(result).success);
});
test('partial audio never generates normative speed or volume judgments, complete pauses generate a practice action', () => {
  const interview = fixture(),
    turn = interview.turns[0];
  const metrics = {
    captured_duration_ms: 15000,
    speaking_duration_ms: 10000,
    answer_duration_ms: 12000,
    pause_duration_ms: 2000,
    pause_count: 2,
    observed_text_chars: 30,
    speech_rate_chars_per_minute: 150,
    mean_volume_dbfs: -40,
    clipping_ratio: 0,
  };
  const voice: VoiceAnalysisReport = {
    interview_id: interview.id,
    finalized: true,
    pending: false,
    status: 'partial',
    method: 'pcm-energy-v1',
    coverage: { voice_answer_turns: 1, observed_turns: 1, partial_turns: 1 },
    metrics,
    turns: [{ turn_id: turn.id, answer_revision: 2, status: 'partial', metrics }],
  };
  let result = buildDeliveryFeedback(interview, voice);
  assert.equal(result.recommendations.filter((r) => r.category === 'voice').length, 0);
  voice.turns[0].status = 'complete';
  result = buildDeliveryFeedback(interview, voice);
  assert.match(result.recommendations.find((r) => r.category === 'voice')!.practice, /重讲本题/);
  assert.doesNotMatch(JSON.stringify(result.recommendations), /音量太小|语速过慢|不自信/);
});
