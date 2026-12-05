import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  VoiceStatistics,
  voiceDeliveryMetrics,
  voiceTextChars,
  type VoiceAnalysisReport,
  type Interview,
} from '@interviewlab/core';
import { VoiceAnalysisPanel } from '../../code/frontend/features/live-interview/report-voice';
(globalThis as typeof globalThis & { React: typeof React }).React = React;

test('PCM statistics measure voiced duration, internal pauses and weighted digital volume with bounded state', () => {
  const stats = new VoiceStatistics();
  let clock = 0;
  const frames = (n: number, rms: number) => {
    for (let i = 0; i < n; i++) {
      stats.add(rms, 320, 0, clock);
      clock += 20;
    }
  };
  frames(50, 0);
  frames(50, 0.1);
  frames(50, 0);
  frames(50, 0.1);
  frames(150, 0);
  const sample = stats.snapshot('sample', 1, '一二三四五六七八九十一二三四五六七八九十', true);
  const metrics = voiceDeliveryMetrics([sample], 20)!;
  assert.equal(metrics.speaking_duration_ms, 2000);
  assert.equal(metrics.pause_count, 1);
  assert.equal(metrics.pause_duration_ms, 1000);
  assert.equal(metrics.speech_rate_chars_per_minute, 400);
  assert.equal(metrics.mean_volume_dbfs, -20);
  assert.equal(metrics.clipping_ratio, 0);
  assert.equal(sample.discontinuities, 0);
  assert.equal(voiceTextChars('你好，world 123！'), 10);
  assert.equal(voiceDeliveryMetrics([], 0), null);
});
test('mute/hold breaks and transport gaps do not become artificial pauses', () => {
  const stats = new VoiceStatistics();
  stats.add(0.1, 3200, 0, 0);
  stats.add(0, 3200, 0, 200);
  stats.suspend();
  stats.add(0.1, 3200, 0, 10000);
  let sample = stats.snapshot('sample', 1, '你好', true);
  assert.equal(sample.pause_count, 0);
  assert.equal(sample.discontinuities, 0);
  stats.add(0.2, 3200, 0, 20000);
  sample = stats.snapshot('sample', 2, '你好', true);
  assert.equal(sample.pause_count, 0);
  assert.equal(sample.discontinuities, 1);
});
test('report panel renders real metrics, partial coverage and the no-data state', () => {
  const stats = new VoiceStatistics();
  stats.add(0.1, 16000, 0, 0);
  const metrics = voiceDeliveryMetrics([stats.snapshot('sample', 1, '测试', true)], 2)!;
  const report: VoiceAnalysisReport = {
    interview_id: 'test',
    finalized: true,
    pending: false,
    status: 'partial',
    method: 'pcm-energy-v1',
    coverage: { voice_answer_turns: 2, observed_turns: 1, partial_turns: 1 },
    metrics,
    turns: [{ turn_id: 'turn', answer_revision: 1, status: 'partial', metrics }],
  };
  const html = renderToStaticMarkup(
    React.createElement(VoiceAnalysisPanel, {
      analysis: report,
      interview: { turns: [{ id: 'turn', text: '介绍一下项目' }] } as Interview,
    }),
  );
  assert.match(html, /声音表现/);
  assert.match(html, /dBFS/);
  assert.match(html, /字符\/分钟/);
  assert.match(html, /采集不完整/);
  assert.match(html, /介绍一下项目/);
  const empty = renderToStaticMarkup(
    React.createElement(VoiceAnalysisPanel, {
      analysis: { ...report, status: 'not_collected', metrics: null, turns: [] },
      interview: { turns: [] } as unknown as Interview,
    }),
  );
  assert.match(empty, /尚未采集到可用声音指标/);
  assert.doesNotMatch(empty, /0<small> 字符/);
});

test('speech rate includes short internal pauses without counting them as long pauses', () => {
  const stats = new VoiceStatistics();
  stats.add(0.1, 3200, 0, 0);
  stats.add(0, 3200, 0, 200);
  stats.add(0.1, 3200, 0, 400);
  const result = voiceDeliveryMetrics([stats.snapshot('sample', 1, '一二三四五六', true)], 6)!;
  assert.equal(result.speaking_duration_ms, 400);
  assert.equal(result.answer_duration_ms, 600);
  assert.equal(result.pause_count, 0);
  assert.equal(result.speech_rate_chars_per_minute, 600);
});
