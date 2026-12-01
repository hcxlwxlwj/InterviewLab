import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { InterviewTurn } from '@interviewlab/core';
import { observeSpeechExpression } from '../../code/backend/src/modules/reports/speech-expression';
import { SpeechExpression } from '../../code/frontend/features/live-interview/speech-expression';
(globalThis as typeof globalThis & { React: typeof React }).React = React;

function turn(
  id: string,
  answer_text: string,
  overrides: Partial<InterviewTurn> = {},
): InterviewTurn {
  return {
    id,
    answer_text,
    revision: 2,
    input_mode: 'voice',
    answer_status: 'answered',
    main_question_index: 1,
    follow_up_index: 0,
    ...overrides,
  } as InterviewTurn;
}

test('counts saved voice answers, not typed, skipped or interim material, with exact quotes', () => {
  const text = turn('typed', '然后，这个，这个，呸！', { input_mode: 'text_fallback' });
  assert.equal(observeSpeechExpression([text]), undefined);
  const turns = [
    turn('a', '呃呃呃，我先核对订单。额，我重新算了一次。'),
    turn('b', '呃，我我我负责。这个，这个，我来解释。'),
    text,
    turn('skip', '呸！', { answer_status: 'skipped' }),
  ];
  const result = observeSpeechExpression(turns)!;
  assert.equal(result.voice_answers, 2);
  const filler = result.observations.find((i) => i.kind === 'filler')!;
  assert.deepEqual([filler.count, filler.clustered_count, filler.answer_count], [3, 1, 2]);
  assert.ok(filler.suggestion);
  assert.equal(result.observations.filter((i) => i.kind === 'restart').length, 2);
  for (const item of result.observations) {
    const owner = turns.find((t) => t.id === item.example.turn_id)!;
    assert.equal(owner.revision, item.example.revision);
    assert.ok(owner.answer_text!.includes(item.example.quote));
  }
  assert.deepEqual(observeSpeechExpression(turns), result);
});

test('acknowledgements, lexical uses, emphasis and reported speech do not become observations', () => {
  const result = observeSpeechExpression([
    turn(
      'a',
      '嗯，对。我靠数据验证金额、额度和那个指标。额外再看看，非常非常重要。客户抱怨说，呸，根本没用。客户原话是“卧槽”。呸，这是客户的原话。队友说：“好的”，对方说，妈的，怎么回事。',
    ),
  ])!;
  assert.deepEqual(result.observations, []);
  const own = observeSpeechExpression([turn('b', '同事说：“我靠！”我回答：呸！')])!;
  assert.deepEqual(
    own.observations.map((i) => i.label),
    ['呸'],
  );
  assert.ok(own.observations[0].suggestion);
});

test('records clause openers descriptively and only suggests a change for a supported chain', () => {
  const single = observeSpeechExpression([
    turn('a', '先清洗数据，然后核对订单，然后拆分渠道，然后检查数据。'),
  ])!;
  assert.equal(single.observations[0].count, 3);
  assert.equal(single.observations[0].suggestion, undefined);
  const result = observeSpeechExpression([
    turn('a', '然后我觉得有两个原因，然后其实结论还不稳，然后结果需要复核。呃。卧槽！'),
    turn('b', '呃，我来解释。额，我重新算了。'),
  ])!;
  assert.equal(result.observations.filter((i) => i.suggestion).length, 2);
  const chain = result.observations.find((i) => i.kind === 'connector')!;
  assert.ok(chain.suggestion);
  assert.ok(chain.example.quote.includes('然后其实'));
  const html = renderToStaticMarkup(
    React.createElement(SpeechExpression, {
      data: result,
      turns: [turn('a', ''), turn('b', '')],
      onSelect() {},
    }),
  );
  for (const content of ['口语表达观察', '不计入评分', '3 处', '查看第', '然后其实'])
    assert.ok(html.includes(content));
});
