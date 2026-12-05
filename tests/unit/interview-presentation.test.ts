import test from 'node:test';
import assert from 'node:assert/strict';
import type { Interview, InterviewPreview, InterviewTurn } from '@interviewlab/core';
import {
  interviewPresentation,
  answerReceipt,
  answerWasSaved,
  clearSubmittedDraft,
} from '../../code/frontend/features/live-interview/interview-presentation';

const view = () =>
  ({
    configuration: { duration_minutes: 20, interview_type: 'technical_qa' },
    status: 'in_progress',
    generation_status: 'idle',
    started_at: '2026-11-25T00:00:00Z',
    turns: [
      {
        id: 'question',
        text: '具体如何验证？',
        stage: 'technical',
        answer_status: 'waiting',
        answer_text: null,
      },
    ],
  }) as Interview;

test('running presentation preserves turn labels, saved answers and the selected deadline', () => {
  const state = view();
  const before = JSON.stringify(state);
  const result = interviewPresentation(state, Date.parse(state.started_at!) + 30 * 60000, null);
  assert.equal(result.typeLabel, '专业面');
  assert.equal(result.current?.label, '专业交流');
  assert.equal(result.seconds, 25 * 60);
  assert.equal(result.interviewerStatus, '等待你的回答');
  assert.equal(result.saveLabel, '提交后保存');
  assert.equal(JSON.stringify(state), before);
});

test('an extension raises the displayed hard-deadline ceiling without mutating the view', () => {
  const state = view();
  state.extension_minutes = 5;
  const before = JSON.stringify(state);
  const result = interviewPresentation(state, Date.parse(state.started_at!) + 30 * 60000, null);
  assert.equal(result.seconds, 30 * 60);
  assert.equal(JSON.stringify(state), before);
});

test('pending preview and paused state retain their original display priority', () => {
  const state = view();
  state.generation_status = 'pending';
  const preview = { text: '新的问题', acknowledgement: '收到' } as InterviewPreview;
  assert.equal(interviewPresentation(state, 0, null).interviewerStatus, '正在结合你的回答…');
  const result = interviewPresentation(state, 0, preview);
  assert.equal(result.interviewerStatus, '正在提问…');
  assert.equal(result.current?.id, 'generation-preview');
  state.status = 'paused';
  assert.equal(interviewPresentation(state, 0, preview).interviewerStatus, '面试已暂停');
});

test('ended and retry sessions keep frozen elapsed time and explicit end notices', () => {
  const state = view();
  state.status = 'completed';
  state.ended_at = '2026-11-25T00:03:00Z';
  state.parent_interview_id = 'original';
  state.participation = { level: 'ended', message: '已结束' } as Interview['participation'];
  state.turns[0].answer_status = 'answered';
  const result = interviewPresentation(state, Date.parse(state.ended_at) + 60000, null);
  assert.equal(result.seconds, 180);
  assert.equal(result.current?.id, 'participation-ended');
  assert.equal(result.typeLabel, '单题重练');
  assert.equal(result.saveLabel, '回答已保存');
});

test('submitted answers acknowledge the entire answer and its exact revision', () => {
  const turn = {
    id: 'turn',
    answer_status: 'waiting',
    answer_text: null,
    revision: 0,
  } as InterviewTurn;
  const receipt = answerReceipt(turn, '  完整说明  ', 'answer');
  const saved = {
    turns: [
      { ...turn, answer_status: 'answered' as const, revision: 1, answer_text: '  完整说明  ' },
    ],
  };
  assert.equal(answerWasSaved(saved, receipt), true);
  assert.equal(answerWasSaved({ turns: [{ ...saved.turns[0], revision: 4 }] }, receipt), false);
  assert.equal(
    answerWasSaved({ turns: [{ ...saved.turns[0], id: 'other-turn' }] }, receipt),
    false,
  );
  assert.equal(
    answerWasSaved({ turns: [{ ...saved.turns[0], answer_text: '另一份完整说明' }] }, receipt),
    false,
  );
});

test('finishing submits only the pending first answer and never combines it with earlier answer text', () => {
  const turn = {
    id: 'turn',
    answer_status: 'waiting',
    answer_text: null,
    revision: 0,
  } as InterviewTurn;
  const receipt = answerReceipt(turn, ' 最后回答 ', 'finish');
  assert.deepEqual(receipt, {
    turnId: 'turn',
    revision: 1,
    text: '最后回答',
    draft: ' 最后回答 ',
  });
  const waiting = { ...turn, answer_status: 'waiting' as const, answer_text: null, revision: 0 };
  assert.equal(answerReceipt(waiting, ' 首次回答 ', 'answer').text, ' 首次回答 ');
  assert.equal(answerReceipt(waiting, ' 最后回答 ', 'finish').text, '最后回答');
});

test('a confirmed submission clears only its original local draft and never a newer draft or another question', () => {
  const receipt = {
    ...answerReceipt(
      { id: 'turn', answer_status: 'waiting', revision: 0 } as InterviewTurn,
      '原草稿',
      'answer',
    ),
    key: 'current-key',
  };
  assert.deepEqual(clearSubmittedDraft({ key: 'current-key', text: '原草稿' }, receipt), {
    key: 'current-key',
    text: '',
  });
  const newer = { key: 'current-key', text: '原草稿\n新补充' };
  assert.equal(clearSubmittedDraft(newer, receipt), newer);
  const other = { key: 'another-key', text: '原草稿' };
  assert.equal(clearSubmittedDraft(other, receipt), other);
});
