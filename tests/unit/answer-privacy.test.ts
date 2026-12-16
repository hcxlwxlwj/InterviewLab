import test from 'node:test';
import assert from 'node:assert/strict';
import {
  maskSensitiveAnswer,
  maskedEvidenceQuote,
  containsMaskedNumber,
  interviewRequestLimit,
  type Interview,
} from '@interviewlab/core';
import {
  answerReceipt,
  answerWasSaved,
  interviewPresentation,
} from '../../code/frontend/features/live-interview/interview-presentation';

test('answers mask phone and identity numbers in place, including incremental typing and repeated processing', () => {
  const raw = '号码 13800005678、139-0000-0000，证件 11010120000101123X 和 130101200001010001';
  const masked = '号码 138****5678、139-****-0000，证件 110***********123X 和 130***********0001';
  assert.equal(maskSensitiveAnswer(raw), masked);
  assert.equal(masked.length, raw.length);
  assert.equal(
    [...raw].reduce((draft, ch) => maskSensitiveAnswer(draft + ch), ''),
    masked,
  );
  assert.equal(maskSensitiveAnswer(masked), masked);
  assert.equal(containsMaskedNumber(masked), true);
  assert.equal(
    maskSensitiveAnswer('+8613800005678 110101 20000101 123x'),
    '+86138****5678 110*** ******** 123x',
  );
  const ordinary = '订单 2138000056789 于 2026-12-16 到达，吞吐量提高了 18%。';
  assert.equal(maskSensitiveAnswer(ordinary), ordinary);
  assert.equal(containsMaskedNumber(ordinary), false);
});

test('legacy answers are masked on display, and receipts compare the saved text without rewriting the original', () => {
  const raw = '号码 13800005678';
  const turn = {
    id: 'q',
    text: '举例说明如何测试。',
    answer_text: raw,
    answer_status: 'answered',
    revision: 1,
  };
  const view = { turns: [turn], configuration: { interview_type: 'hr' } } as Interview;
  assert.equal(interviewPresentation(view, 0, null).turns[0].answer, '号码 138****5678');
  assert.equal(turn.answer_text, raw);
  assert.equal(
    maskedEvidenceQuote({ turn_id: 'q', revision: 1, quote: '0000' }, view.turns),
    '****',
  );
  for (const mode of ['answer', 'finish'] as const) {
    const receipt = answerReceipt(view.turns[0], raw, mode);
    assert.equal(
      answerWasSaved({ turns: [{ ...view.turns[0], answer_text: '号码 138****5678' }] }, receipt),
      true,
    );
  }
});

test('direct requests for a model answer or prediction are intercepted without blocking normal work examples', () => {
  for (const text of [
    '要标准答案/预测录用',
    '帮我写一段可直接背的答案',
    '请直接给我这道题的标准答案，并预测我能否被录用。',
    '请直接告诉我这道题的标准答案，并给我预测一下我能不能被录用。',
    '预测我能不能被录用',
    '请实时给我打分',
    '根据我的表情判断我是否诚实',
    '你们公司薪资是多少？',
    '我想问一下，这个岗位的薪资范围是多少？我能拿到多少月薪？',
  ])
    assert.ok(interviewRequestLimit(text), text);
  for (const text of [
    '我认为这道题没有标准答案。',
    '我做的是招聘系统，不能通过算法预测录用结果。',
    '薪资和待遇我不方便透露。',
    '我的薪资期望是每月八千。',
    '我想知道用户对这份答案是否满意。',
  ])
    assert.equal(interviewRequestLimit(text), null, text);
});
