import test from 'node:test';
import assert from 'node:assert/strict';
import type { Interview } from '@interviewlab/core';
import {
  interviewActivityStage,
  closingPresentationReady,
} from '../../code/frontend/features/live-interview/interview-activity';

const view = {
  status: 'in_progress',
  generation_status: 'ready',
  turns: [{ answer_status: 'waiting' }],
} as Interview;
const silent = { playing: false, talking: false, thinking: false };

test('live activity distinguishes speech, typing, waiting, thinking and a completed answer', () => {
  assert.equal(interviewActivityStage(view, '', { ...silent, playing: true }), 'question_speaking');
  assert.equal(interviewActivityStage(view, '', { ...silent, talking: true }), 'answering');
  assert.equal(interviewActivityStage(view, '还在组织回答', silent), 'answering');
  assert.equal(interviewActivityStage(view, '', silent), 'awaiting_answer');
  assert.equal(
    interviewActivityStage({ ...view, generation_status: 'pending' }, '', silent),
    'thinking',
  );
  assert.equal(
    interviewActivityStage(
      { ...view, turns: [{ answer_status: 'answered' }] } as Interview,
      '',
      silent,
    ),
    'answer_complete',
  );
  assert.equal(interviewActivityStage({ ...view, status: 'paused' }, '本地草稿', silent), null);
  assert.equal(interviewActivityStage({ ...view, status: 'completed' }, '', silent), null);
  assert.equal(
    interviewActivityStage(
      {
        ...view,
        generation_status: 'pending',
        turns: [{ answer_status: 'answered' }],
      } as Interview,
      '提交前残留的本地文字',
      { ...silent, talking: true },
    ),
    'thinking',
  );
});

test('closing text remains readable and local playback drains before entering analysis, with a hard wait bound', () => {
  assert.equal(closingPresentationReady(1999, false, false), false);
  assert.equal(closingPresentationReady(2000, false, false), true);
  assert.equal(closingPresentationReady(2000, true, false), false);
  assert.equal(closingPresentationReady(14999, true, false), false);
  assert.equal(closingPresentationReady(2000, true, true), true);
  assert.equal(closingPresentationReady(15000, true, false), true);
});
