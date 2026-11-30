import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import {
  FEEDBACK_DIMENSIONS,
  type InterviewSnapshot,
  type InterviewTurn,
} from '@interviewlab/core';
import {
  createReportAnalysis,
  reuseCheckedReportSummary,
} from '../../code/backend/src/modules/reports/agent/core/tools';
import { createModelAnalysis } from '../../code/backend/src/modules/reports/agent/core/agent';
import { assertSummary } from '../../code/backend/src/modules/reports/agent/core/guardrails';
import { evaluationAnswerEvidence } from '../../code/backend/src/modules/reports/agent/core/memory';
import { loadConfig } from '../../code/backend/src/foundation/config';
import { ServiceError } from '../../code/backend/src/foundation/errors';

const snapshot: InterviewSnapshot = {
  prompt_version: 'interview-policy-v3',
  scoring_evidence_version: 'candidate-answer-v1',
  interview_type: 'technical_qa',
  model: 'synthetic-model',
  job_title: '后端开发',
  rubric_version: 'test',
  knowledge: { content_version: 'frozen', questions: [], sources: [], missing_reason: null },
};
const signal = () => new AbortController().signal;
const turn = (index: number): InterviewTurn => ({
  id: `t${index}`,
  text: '请说明本人负责的工作和验证方式。',
  stage: 'experience',
  topic: '项目职责',
  purpose: '了解本人工作',
  answer_text: '我负责预约接口。我们完成了系统。',
  answer_status: 'answered',
  revision: 1,
  main_question_index: index,
  follow_up_index: 0,
  knowledge_question_id: null,
  source_refs: [],
  evidence_refs: [],
  generation_id: 'test',
  presented_at: null,
  answered_at: null,
  input_mode: 'text_fallback',
});
async function fixture() {
  const turns = [turn(1), turn(2)];
  const analysis = createReportAnalysis(async (_kind, schema) =>
    schema.parse({
      responses: [
        {
          response_eligibility: 'answer',
          act: 'answer',
          relevance: 'responsive',
          sufficiency: 'needs_detail',
          continuation: 'can_elaborate',
          explanation: '说明本人职责，未说明验证。',
          question_scope: {
            kind: 'experience_detail',
            dimensions: ['project_reflection'],
            expectation: '说明本人行动和验证。',
          },
          knowledge_evidence: 'not_present',
        },
      ],
      scores: FEEDBACK_DIMENSIONS.map((d) =>
        d.key === 'project_reflection' ? [65, '说明职责，缺少验证细节', 'g0-0'] : null,
      ),
      strengths: [['说明了本人职责', 'g0-0']],
      gaps: [['尚未说明验证方法', 'g0-1']],
      retry_goal: '用自己执行的检查步骤说明如何验证接口。',
      reference_points: [],
    }),
  );
  const evaluations = await Promise.all(
    turns.map((t) => analysis.evaluate(t, snapshot, signal(), false)),
  );
  return { turns, evaluations };
}

test('exhausted summary attempts reuse checked findings, original evidence and computed scores', async () => {
  const { turns, evaluations } = await fixture();
  let calls = 0;
  const logs: object[] = [];
  const analysis = createReportAnalysis(
    async () => {
      calls++;
      throw new ServiceError('provider_timeout', 502, '超时', true);
    },
    (entry) => logs.push(entry),
  );
  await assert.rejects(analysis.summarize(evaluations, snapshot, signal(), false, { turns }));
  const result = await analysis.summarize(evaluations, snapshot, signal(), true, { turns });
  assert.equal(calls, 2);
  assert.deepEqual(result.overview, evaluations[0].strengths[0]);
  assert.deepEqual(
    result.strengths,
    evaluations.flatMap((e) => e.strengths),
  );
  assert.deepEqual(
    result.improvements.map((i) => i.retry_goal),
    evaluations.map((e) => e.retry_goal),
  );
  assert.equal(
    result.feedback_template.assessments.find((a) => a.dimension === 'project_reflection')?.score,
    65,
  );
  assert.deepEqual(result.feedback_template.action_plan, []);
  assert.match(result.limitations[0], /直接整理已校验逐题结论/);
  assert.doesNotThrow(() => assertSummary(result, evaluations, { turns, snapshot }));
  assert.deepEqual(logs.at(-1), { task: 'summarize', code: 'checked_conclusions_reused' });
  assert.equal(JSON.stringify(logs).includes(turns[0].answer_text!), false);
});

test('invalid synthesis output can recover, but missing, stale and fabricated evaluations cannot', async () => {
  const { turns, evaluations } = await fixture();
  for (const error of [
    new ServiceError('invalid_model_output', 502, '引用错误'),
    new z.ZodError([]),
  ]) {
    const analysis = createReportAnalysis(async () => {
      throw error;
    });
    const result = await analysis.summarize(evaluations, snapshot, signal(), true, { turns });
    assert.deepEqual(result.overview.evidence_refs, evaluations[0].strengths[0].evidence_refs);
    await assert.rejects(analysis.summarize(evaluations, snapshot, signal(), true));
    await assert.rejects(
      analysis.summarize(evaluations, snapshot, signal(), true, {
        turns: turns.map((t) => ({ ...t, revision: t.revision + 1 })),
      }),
    );
  }
  const forged = structuredClone(evaluations);
  forged[0].strengths[0].evidence_refs[0].quote = '候选人没有说过的话';
  assert.throws(() => reuseCheckedReportSummary(forged, snapshot, turns));
  assert.equal(reuseCheckedReportSummary([], snapshot, turns), null);
});

test('summary and advice never recover permanent configuration errors or cancelled work', async () => {
  const { turns, evaluations } = await fixture();
  for (const code of [
    'provider_configuration',
    'provider_authentication',
    'capability_unavailable',
    'task_cancelled',
  ]) {
    const failure = new ServiceError(code, 503, '不可用');
    const analysis = createReportAnalysis(async () => {
      throw failure;
    });
    await assert.rejects(
      analysis.summarize(evaluations, snapshot, signal(), true, { turns }),
      (e) => e === failure,
    );
    await assert.rejects(
      analysis.suggest(evaluations, snapshot, signal(), true),
      (e) => e === failure,
    );
  }
  const controller = new AbortController();
  const failure = new ServiceError('provider_timeout', 502, '超时', true);
  const analysis = createReportAnalysis(async () => {
    controller.abort();
    throw failure;
  });
  await assert.rejects(
    analysis.summarize(evaluations, snapshot, controller.signal, true, { turns }),
    (e) => e === failure,
  );
});

test('exhausted advice attempts copy checked practice goals without new scores or invented tasks', async () => {
  const { evaluations } = await fixture();
  const analysis = createReportAnalysis(async () => {
    throw new ServiceError('provider_error', 502, '暂时不可用', true);
  });
  await assert.rejects(analysis.suggest(evaluations, snapshot, signal(), false));
  const result = await analysis.suggest(evaluations, snapshot, signal(), true);
  assert.deepEqual(result.next_steps, [`沿用已分析题目的重练目标：${evaluations[0].retry_goal}`]);
  assert.deepEqual(
    await analysis.suggest(
      evaluations.map((e) => ({ ...e, gaps: [] })),
      snapshot,
      signal(),
      true,
    ),
    { next_steps: [] },
  );
});

test('report transport preserves permanent provider status rather than marking it as recoverable output', async () => {
  const config = loadConfig({
    NODE_ENV: 'test',
    LLM_BASE_URL: 'https://model.example.test/v1',
    LLM_API_KEY: 'synthetic-key',
    LLM_MODEL: 'synthetic-model',
  });
  for (const [status, code] of [
    [401, 'provider_authentication'],
    [404, 'provider_configuration'],
  ] as const) {
    const analysis = createModelAnalysis(config, async () => new Response('{}', { status }));
    await assert.rejects(
      analysis.evaluate(turn(1), snapshot, signal(), true),
      (e) => e instanceof ServiceError && e.code === code && e.retryable === false,
    );
  }
});

test('report graph validates recovered summary after malformed provider JSON without another request', async () => {
  const { turns, evaluations } = await fixture();
  const config = loadConfig({
    NODE_ENV: 'test',
    LLM_BASE_URL: 'https://model.example.test/v1',
    LLM_API_KEY: 'synthetic-key',
    LLM_MODEL: 'synthetic-model',
  });
  let calls = 0;
  const analysis = createModelAnalysis(config, async () => {
    calls++;
    return new Response(
      JSON.stringify({
        choices: [{ finish_reason: 'stop', message: { content: '{broken-json' } }],
      }),
    );
  });
  const result = await analysis.summarize(evaluations, snapshot, signal(), true, { turns });
  assert.equal(calls, 1);
  assert.doesNotThrow(() => assertSummary(result, evaluations, { turns, snapshot }));
  assert.match(result.limitations[0], /直接整理已校验逐题结论/);
});

test('punctuation-only saved replies keep their actual evidence and can complete as non-answers', async () => {
  const t = { ...turn(1), answer_text: '？！。' };
  const { catalog, currentIds } = evaluationAnswerEvidence([t], t.id);
  assert.equal(catalog.get('g0-0')?.quote, t.answer_text);
  assert.deepEqual([...currentIds], ['g0-0']);
  const analysis = createReportAnalysis(async (_kind, schema) =>
    schema.parse({
      responses: [
        {
          response_eligibility: 'non_answer',
          act: 'off_topic',
          relevance: 'nonresponsive',
          sufficiency: 'not_applicable',
          continuation: 'not_applicable',
          explanation: '仅有标点，没有回答当前问题。',
          knowledge_evidence: 'not_present',
          question_scope: { kind: 'protocol', dimensions: [], expectation: '围绕本题作答。' },
        },
      ],
      scores: [null, null, null, null, null, null],
      strengths: [],
      gaps: [],
      retry_goal: '',
      reference_points: [],
    }),
  );
  const result = await analysis.evaluate(t, snapshot, signal(), false);
  assert.equal(result.response_assessment?.response_eligibility, 'non_answer');
  assert.deepEqual(result.feedback_assessments, []);
  assert.deepEqual(result.strengths, []);
  assert.deepEqual(result.gaps, []);
});
