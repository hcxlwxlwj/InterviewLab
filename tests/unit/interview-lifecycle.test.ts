import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  interviewTimeDecision,
  interviewAbsoluteDeadline,
  interviewClosingMessage,
} from '@interviewlab/core';
import { newInterviewState } from '../../code/backend/src/modules/interviews/repository';

function interview() {
  const view = newInterviewState('synthetic-lifecycle', {
    job: 'web-frontend',
    career_stage: 'internship',
    interview_type: 'technical_qa',
    difficulty: '基础',
    duration_minutes: 10,
    interviewer_style: '标准',
    interaction_mode: 'text_fallback',
  }).view;
  view.status = 'in_progress';
  view.started_at = '2026-11-30T00:00:00.000Z';
  view.target_at = '2026-11-30T00:10:00.000Z';
  view.turns = [
    {
      id: 'turn',
      generation_id: 'generation',
      text: '你如何验证修改？',
      topic: '验证',
      purpose: '了解验证方法',
      knowledge_question_id: null,
      source_refs: [],
      evidence_refs: [],
      main_question_index: 1,
      follow_up_index: 0,
      presented_at: view.started_at,
      answer_status: 'answered',
      answer_text: '用回归测试。',
      revision: 1,
      input_mode: 'text_fallback',
      answered_at: view.started_at,
    },
  ];
  return view;
}

test('near the target, thinking and completed answers close while speaking or answering are allowed to finish', () => {
  const v = interview();
  const target = Date.parse(v.target_at!);
  assert.equal(interviewTimeDecision(v, 'thinking', target - 31000), 'continue');
  for (const stage of ['thinking', 'answer_complete', 'awaiting_answer'] as const)
    assert.equal(interviewTimeDecision(v, stage, target), 'finish');
  assert.equal(interviewTimeDecision(v, 'answering', target), 'finish');
  v.turns[0].answer_status = 'waiting';
  assert.equal(interviewTimeDecision(v, 'question_speaking', target), 'wait_for_question');
  assert.equal(interviewTimeDecision(v, 'answering', target), 'wait_for_answer');
});

test('a just-presented question retains the normal answer window; an active answer can extend it', () => {
  const v = interview();
  v.turns[0].answer_status = 'waiting';
  const target = Date.parse(v.target_at!);
  assert.equal(interviewTimeDecision(v, undefined, target), 'wait_for_answer');
  assert.equal(interviewTimeDecision(v, undefined, target + 120000), 'finish');
  assert.equal(interviewTimeDecision(v, 'answering', target + 120000), 'wait_for_answer');
  assert.equal(interviewTimeDecision(v, 'question_speaking', target + 120000), 'wait_for_question');
  assert.equal(interviewTimeDecision(v, 'answering', interviewAbsoluteDeadline(v)), 'finish');
});

test('pause cannot renew answer grace and explicit extensions move the bounded window', () => {
  const v = interview();
  v.status = 'paused';
  assert.equal(interviewTimeDecision(v, 'answering', Date.parse(v.target_at!)), 'continue');
  assert.equal(interviewTimeDecision(v, 'answering', Date.parse(v.target_at!) + 120000), 'finish');
  v.extension_minutes = 5;
  v.target_at = '2026-11-30T00:15:00.000Z';
  assert.equal(interviewAbsoluteDeadline(v), Date.parse('2026-11-30T00:20:00.000Z'));
});

test('every automatic finish has a closing statement without inventing interview results', () => {
  for (const reason of [
    'target_time_reached',
    'hard_deadline',
    'questions_complete',
    'participation:candidate_stop',
  ])
    assert.match(interviewClosingMessage(reason), /感谢/);
});
