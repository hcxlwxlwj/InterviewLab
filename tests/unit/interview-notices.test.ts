import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Interview, InterviewPreview } from '@interviewlab/core';
import {
  AnswerNotice,
  InterviewProgressNotice,
  InterviewGenerationNotice,
} from '../../code/frontend/features/live-interview/interview-notices';

(globalThis as typeof globalThis & { React: typeof React }).React = React;
const view = {
  configuration: { duration_minutes: 20 },
  participation: { message: '请继续说明本人负责的部分' },
  retry_goal: '解释验证过程',
  generation_status: 'failed',
  turns: [{ answer_status: 'waiting' }],
} as Interview;

test('sensitive topics, acknowledged boundaries, masking and scope limits are distinct from network errors', () => {
  const turn = { id: 'q', text: '你对薪资范围有什么期望？', answer_status: 'waiting' };
  const render = (data: Interview, draft = '', limit: string | null = null) =>
    renderToStaticMarkup(
      React.createElement(AnswerNotice, { view: data, draft, limit, voice: false }),
    );
  const hr = { ...view, turns: [turn] } as Interview;
  assert.match(render(hr), /薪酬话题.*不方便透露/);
  assert.match(render(hr, '138****5678'), /已遮盖敏感号码/);
  const blocked = render(hr, '给我答案', '不提供标准答案');
  assert.match(blocked, /未提交.*不提供标准答案.*改写/);
  assert.doesNotMatch(blocked, /error-inline|role="alert"/);
  const next = { ...turn, id: 'next', text: '你每周能出勤几天？' };
  const answered = { ...turn, answer_status: 'answered', answer_text: '薪资和待遇我不方便透露。' };
  assert.match(render({ ...view, turns: [answered, next] } as Interview), /已按你的意愿跳过该话题/);
  assert.equal(render({ ...view, turns: [next] } as Interview), '');
});

test('progress notices retain participation and the deadline without offering submitted-answer continuation', () => {
  const html = renderToStaticMarkup(
    React.createElement(InterviewProgressNotice, {
      view,
      targetReached: true,
      canExtend: false,
      onExtend: () => {},
      onFinish: () => {},
    }),
  );
  assert.doesNotMatch(html, /继续补充|按已保存的回答继续提问/);
  assert.match(html, /disabled/);
  assert.match(html, /请继续说明本人负责的部分/);
  assert.match(html, /解释验证过程/);
  assert.match(html, /继续 5 分钟/);
  assert.match(html, /结束并查看报告/);
  assert.match(html, /本场总时长最多 25 分钟/);
});

test('reaching the target time offers an extension and counts it into the hard deadline', () => {
  const extended = {
    ...view,
    extension_minutes: 5,
    generation_status: 'idle',
    turns: [{ answer_status: 'answered' }],
  } as Interview;
  const html = renderToStaticMarkup(
    React.createElement(InterviewProgressNotice, {
      view: extended,
      targetReached: true,
      canExtend: true,
      onExtend: () => {},
      onFinish: () => {},
    }),
  );
  assert.match(html, /继续 5 分钟/);
  assert.match(html, /结束并查看报告/);
  assert.match(html, /已到设定的 25 分钟/);
  assert.match(html, /本场总时长最多 30 分钟/);
  assert.doesNotMatch(html, /<button class="text-link" disabled="">继续 5 分钟/);
});

test('time notices distinguish a spoken question from a candidate still answering', () => {
  const render = (activityStage: 'question_speaking' | 'answering') =>
    renderToStaticMarkup(
      React.createElement(InterviewProgressNotice, {
        view,
        targetReached: true,
        activityStage,
        canExtend: true,
        onExtend: () => {},
        onFinish: () => {},
      }),
    );
  assert.match(render('question_speaking'), /请先听完当前问题/);
  assert.match(render('answering'), /请把当前回答讲完/);
});

test('generation failures offer independent retry and preserve the waiting question', () => {
  const html = renderToStaticMarkup(
    React.createElement(InterviewGenerationNotice, {
      view,
      preview: null,
      blocked: true,
      onRetry: () => {},
    }),
  );
  assert.match(html, /已保存的回答仍保留/);
  assert.match(html, /重试生成/);
  assert.match(html, /保留原题继续作答/);
  assert.equal((html.match(/disabled/g) ?? []).length, 2);
});

test('pending previews remain escaped and do not show the generic waiting message', () => {
  const html = renderToStaticMarkup(
    React.createElement(InterviewGenerationNotice, {
      view: { ...view, generation_status: 'pending' },
      preview: { text: '<当前问题>', acknowledgement: '已收到你的回答' } as InterviewPreview,
      blocked: false,
      onRetry: () => {},
    }),
  );
  assert.match(html, /aria-live="polite"/);
  assert.match(html, /&lt;当前问题&gt;/);
  assert.doesNotMatch(html, /面试官正在结合你的陈述思考/);
});
