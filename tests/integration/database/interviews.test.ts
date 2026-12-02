import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { config as dotenv } from 'dotenv';
import type {
  Interview,
  InterviewConfig,
  InterviewQuestion,
  InterviewTurn,
} from '@interviewlab/core';
import {
  FEEDBACK_DIMENSIONS,
  FEEDBACK_TEMPLATE_VERSION,
  mainQuestionLimit,
} from '@interviewlab/core';
import { loadConfig } from '../../../code/backend/src/foundation/config';
import { createDatabase, type Database } from '../../../code/backend/src/database/connection';
import { migrateDatabase } from '../../../code/backend/src/database/migrate';
import { buildApp } from '../../../code/backend/src/server/app';
import { createInterviewRuntime } from '../../../code/backend/src/modules/interview-runtime';
import type { InterviewAgent } from '../../../code/backend/src/modules/agent-runtime';
import { runTask, TaskDeliveryError } from '../../../code/backend/src/tasks/runner';
import { ServiceError } from '../../../code/backend/src/foundation/errors';
import { inputDigest } from '../../../code/backend/src/foundation/idempotency';
import { startWorker } from '../../../code/backend/src/tasks/worker';
import { InterviewVoiceSession } from '../../../code/backend/src/modules/interviews/voice/session';
import { voiceFixture, waitFor } from '../../support/voice-fixture';
import {
  recentInterviewTopics,
  loadInterview,
} from '../../../code/backend/src/modules/interviews/repository';

dotenv({ quiet: true });
const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl || !/^interviewlab_test[a-z0-9_]*$/.test(new URL(testUrl).pathname.slice(1)))
  throw new Error('Interview tests require a dedicated interviewlab_test* database');
const config = loadConfig({
  DATABASE_URL: testUrl,
  LOG_LEVEL: 'silent',
  NODE_ENV: 'test',
  WORKER_POLL_MS: 100,
  WORKER_HEARTBEAT_MS: 200,
  WORKER_STALE_MS: 1000,
});
const identity = { owner_id: 'synthetic-agent-student', roles: [] };
const configuration: InterviewConfig = {
  job: 'web-frontend',
  career_stage: 'internship',
  interview_type: 'technical_qa',
  difficulty: '基础',
  duration_minutes: 10,
  interviewer_style: '标准',
  interaction_mode: 'realtime_voice',
};
let database: Database;
let runtime: ReturnType<typeof createInterviewRuntime>;
let agent: InterviewAgent;
const evidence = (t: InterviewTurn) => ({
  turn_id: t.id,
  revision: t.revision,
  quote: t.answer_text!,
});
function question(text: string, refs: InterviewQuestion['evidence_refs'] = []): InterviewQuestion {
  return {
    text,
    topic: '学习与验证',
    purpose: '检查分析过程',
    knowledge_question_id: null,
    source_refs: [],
    evidence_refs: refs,
  };
}
function fakeAgent(): InterviewAgent {
  return {
    available: true,
    model: 'controlled-test-only',
    async advance(v, _snapshot, clarify) {
      const last = v.turns.at(-1)!;
      if (clarify)
        return {
          action: 'clarify',
          question: null,
          clarification: '本题想了解你如何验证自己的思路。',
        };
      return {
        action: v.turns.length < 3 && last.answer_status === 'answered' ? 'follow_up' : 'finish',
        question:
          v.turns.length < 3 && last.answer_status === 'answered'
            ? {
                ...question(`你提到的做法如何验证？第 ${v.turns.length} 次`, [evidence(last)]),
                stage: 'experience',
                acknowledgement: '我们继续聊聊你提到的验证过程。',
              }
            : null,
        clarification: null,
      };
    },
    async evaluate(t) {
      return {
        turn_id: t.id,
        revision: t.revision,
        strengths: [{ text: '回答包含了可定位的个人陈述。', evidence_refs: [evidence(t)] }],
        gaps: [],
        reference_points: ['补充验证过程及适用条件，不添加未陈述事实。'],
        retry_goal: '说明本人行动和验证过程',
        dimensions: ['logical_expression'],
        limitations: ['仅依据本次文字回答。'],
      };
    },
    async summarize(evaluations) {
      return {
        feedback_template: {
          version: FEEDBACK_TEMPLATE_VERSION,
          assessments: FEEDBACK_DIMENSIONS.map((d) => ({
            dimension: d.key,
            score: 0,
            text: '证据不足',
            evidence_refs: [],
          })),
          action_plan: [],
          next_expectation: '补充验证过程',
        },
        overview: evaluations[0].strengths[0],
        strengths: evaluations.slice(0, 3).flatMap((e) => e.strengths.slice(0, 1)),
        improvements: [],
        limitations: ['受控测试总结，不代表真实模型质量。'],
      };
    },
    async compare(v) {
      return {
        changes: [
          {
            text: '两份指定回答中的陈述有所变化。',
            evidence_refs: [
              {
                turn_id: v.original_turn_id,
                revision: v.original_revision,
                quote: v.original_text,
              },
              { turn_id: v.retry_turn_id, revision: v.retry_revision, quote: v.retry_text },
            ],
          },
        ],
        remaining_gaps: [],
        limitations: ['未独立验证经历真实性。'],
      };
    },
  };
}
before(async () => {
  database = createDatabase(config);
  await migrateDatabase(database);
});
beforeEach(async () => {
  await database.pool.query(
    'TRUNCATE interviews,interview_reports,interview_comparisons,tasks,idempotency_records,worker_heartbeats CASCADE',
  );
  agent = fakeAgent();
  runtime = createInterviewRuntime(database, config, { agent });
});
after(async () => {
  if (database) {
    await database.pool.query(
      'TRUNCATE interviews,interview_reports,interview_comparisons,tasks,idempotency_records,worker_heartbeats CASCADE',
    );
    await database.close();
  }
});
async function drain() {
  for (let i = 0; i < 8; i++) {
    const rows = await database.pool.query<{ id: string }>(
      "SELECT id FROM tasks WHERE status='queued' OR (status='failed' AND attempts<max_attempts) ORDER BY created_at,id",
    );
    if (!rows.rows.length) {
      await runtime.maintain();
      const pending = await database.pool.query("SELECT id FROM tasks WHERE status='queued'");
      if (!pending.rows.length) break;
      continue;
    }
    for (const row of rows.rows) {
      try {
        await runTask(database, row.id, runtime.handlers);
      } catch (e) {
        if (!(e instanceof TaskDeliveryError)) throw e;
      }
    }
  }
  await runtime.maintain();
}
async function started(configInput = configuration): Promise<Interview> {
  let v = await runtime.interviews.create(identity, configInput, randomUUID());
  v = await runtime.interviews.prepare(
    identity,
    v.id,
    { version: v.version, mode: 'fallback' },
    randomUUID(),
  );
  const s = await runtime.interviews.start(identity, v.id, { version: v.version }, randomUUID());
  await drain();
  return runtime.interviews.read(identity, s.id);
}
test('real routes run the text interview, report, fixed-question retry and evidence comparison', async () => {
  const app = await buildApp({
    config,
    database,
    logger: false,
    identity: { authenticate: async () => identity },
    interview: { agent },
  });
  try {
    const headers = { origin: config.PUBLIC_ORIGIN, 'idempotency-key': randomUUID() };
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/interviews',
      headers,
      payload: configuration,
    });
    assert.equal(created.statusCode, 201);
    let draft: Interview = created.json();
    assert.equal(draft.started_at, null);
    const prepared = await app.inject({
      method: 'POST',
      url: `/api/v1/interviews/${draft.id}/prepare`,
      headers: { ...headers, 'idempotency-key': randomUUID() },
      payload: { version: draft.version, mode: 'fallback' },
    });
    assert.equal(prepared.statusCode, 200);
    draft = prepared.json();
    const beginning = await app.inject({
      method: 'POST',
      url: `/api/v1/interviews/${draft.id}/start`,
      headers: { ...headers, 'idempotency-key': randomUUID() },
      payload: { version: draft.version },
    });
    assert.equal(beginning.statusCode, 200);
    await drain();
    let v = await runtime.interviews.read(identity, draft.id);
    assert.equal(v.turns.length, 1);
    const first = v.turns[0];
    assert.equal(first.stage, 'introduction');
    assert.match(first.text, /自我介绍/);
    assert.ok(first.acknowledgement);
    const submit = await app.inject({
      method: 'POST',
      url: `/api/v1/interviews/${v.id}/turns/${first.id}/answer`,
      headers: { ...headers, 'idempotency-key': randomUUID() },
      payload: { version: v.version, text: '  我负责定位问题，并通过测试验证实现。\n' },
    });
    assert.equal(submit.statusCode, 202);
    assert.equal((await app.inject(`/api/v1/interviews/${v.id}/report`)).statusCode, 409);
    await drain();
    v = await runtime.interviews.read(identity, v.id);
    assert.equal(v.turns[1].follow_up_index, 1);
    assert.equal(v.turns[0].answer_text, '  我负责定位问题，并通过测试验证实现。\n');
    v = await runtime.interviews.answer(
      identity,
      v.id,
      v.turns[1].id,
      { version: v.version, text: '我使用边界测试和对照实验验证。' },
      randomUUID(),
    );
    await drain();
    v = await runtime.interviews.read(identity, v.id);
    assert.equal(v.turns[1].acknowledgement, '我们继续聊聊你提到的验证过程。');
    v = await runtime.interviews.answer(
      identity,
      v.id,
      v.turns[2].id,
      { version: v.version, text: '我保留测试用例，并对照预期结果。' },
      randomUUID(),
    );
    await drain();
    v = await runtime.interviews.read(identity, v.id);
    assert.equal(v.status, 'completed');
    const report = await runtime.reports.get(identity, v.id);
    assert.equal(report.status, 'ready');
    assert.equal(report.overall_score, 0);
    assert.equal(report.dimensions.coding_ability.status, 'not_observed');
    assert.equal(report.evaluations.length, 3);
    // The stored original keeps its historical mode when its question is practiced again.
    await database.pool.query("UPDATE interviews SET configuration=configuration || $2::jsonb WHERE id=$1",
      [v.id, { interaction_mode: 'text_fallback' }]);
    const retry = await runtime.interviews.createRetry(
      identity,
      v.id,
      { turn_id: first.id, revision: 1, goal: '补充验证过程' },
      randomUUID(),
    );
    assert.equal(retry.configuration.interaction_mode, 'realtime_voice');
    assert.equal((await runtime.interviews.read(identity, v.id)).configuration.interaction_mode, 'text_fallback');
    let retryStarted = await runtime.interviews.start(
      identity,
      retry.id,
      { version: retry.version },
      randomUUID(),
    );
    assert.ok(retryStarted.turns[0].text.startsWith(first.text));
    assert.ok(retryStarted.turns[0].text.includes('请结合原题追问完善回答'));
    retryStarted = await runtime.interviews.answer(
      identity,
      retry.id,
      retryStarted.turns[0].id,
      { version: retryStarted.version, text: '我先建立失败用例，再验证修复及边界条件。' },
      randomUUID(),
    );
    assert.equal(retryStarted.status, 'completed');
    await drain();
    const comparison = await runtime.reports.createComparison(
      identity,
      {
        original_interview_id: v.id,
        retry_interview_id: retry.id,
        original_turn_id: first.id,
        retry_turn_id: retryStarted.turns[0].id,
        original_revision: 1,
        retry_revision: 1,
      },
      randomUUID(),
    );
    await drain();
    assert.equal((await runtime.reports.getComparison(identity, comparison.id)).status, 'ready');
    const other = { owner_id: 'other-student', roles: [] };
    await assert.rejects(
      runtime.interviews.read(other, v.id),
      (e: ServiceError) => e.statusCode === 404,
    );
    await assert.rejects(
      runtime.reports.get(other, v.id),
      (e: ServiceError) => e.statusCode === 404,
    );
    await assert.rejects(
      runtime.reports.getComparison(other, comparison.id),
      (e: ServiceError) => e.statusCode === 404,
    );
  } finally {
    await app.close();
  }
});
test('data analyst interviews share one submission and report across HTTP, voice, video and switching to text', async () => {
  const app = await buildApp({
    config,
    database,
    logger: false,
    identity: { authenticate: async () => identity },
    interview: { agent },
  });
  const answer = '呃呃呃，我用SQL核对活动漏斗的人数，按用户去重后定位到付款步骤的埋点异常。';
  let referenceScore: number | null | undefined;
  try {
    for (const [indexInHistory, [mode, spoken]] of ([['realtime_voice', false], ['realtime_voice', true], ['realtime_video', true]] as const).entries()) {
      let v = await started({ ...configuration, job: 'data-analysis', interaction_mode: mode });
      const id = v.id,
        deadline = v.target_at;
      for (let index = 0; index < 3; index++) {
        const turn = v.turns.at(-1)!;
        if (index === 0 && spoken) {
          const f = voiceFixture();
          const session = new InterviewVoiceSession(
            id,
            async () => identity,
            runtime.interviews,
            f.provider,
            30,
            (e) => f.events.push(e),
            () => {},
          );
          try {
            await session.start();
            const speech = f.events.find((e) => e.type === 'speech_start');
            assert.ok(speech?.type === 'speech_start');
            session.control({
              type: 'playback',
              speech_id: speech.speech_id,
              played_ms: 0,
              interrupted: false,
            });
            await waitFor(() => f.metrics().closes > 0);
            session.control({ type: 'speech_start' });
            f.recognize({ text: answer, final: true });
            session.control({ type: 'speech_end' });
            await waitFor(() =>
              f.events.some(
                (e) => e.type === 'interview' && e.interview.generation_status === 'pending',
              ),
            );
          } finally {
            session.close();
          }
        } else {
          const reply = await app.inject({
            method: 'POST',
            url: `/api/v1/interviews/${id}/turns/${turn.id}/answer`,
            headers: { origin: config.PUBLIC_ORIGIN, 'idempotency-key': randomUUID() },
            payload: { version: v.version, text: answer },
          });
          assert.equal(reply.statusCode, 202);
        }
        v = await runtime.interviews.read(identity, id);
        // Keep all scoring jobs queued until the interview has advanced through every turn.
        await runTask(database, v.task_id!, runtime.handlers);
        v = await runtime.interviews.read(identity, id);
        assert.equal(v.turns[index].revision, 1);
        assert.equal(v.turns[index].answer_text, answer);
        assert.equal(v.target_at, deadline);
      }
      const firstRead = await app.inject({ url: `/api/v1/interviews/${id}/report` });
      assert.equal(firstRead.statusCode, 200);
      const initialSpeech = firstRead.json().speech_expression;
      await drain();
      const report = await runtime.reports.get(identity, id);
      assert.equal(v.status, 'completed');
      assert.equal(report.status, 'ready');
      assert.equal(report.evaluations.length, 3);
      assert.equal(new Set(report.evaluations.map((e) => e.turn_id)).size, 3);
      assert.equal(
        report.analysis_metadata?.input_mode,
        spoken ? 'mixed' : 'text_fallback',
      );
      if (referenceScore === undefined) referenceScore = report.overall_score;
      const delivered = (await app.inject({ url: `/api/v1/interviews/${id}/report` })).json();
      assert.deepEqual(delivered.speech_expression, initialSpeech);
      if (!spoken) assert.equal(delivered.speech_expression, undefined);
      else {
        assert.equal(delivered.speech_expression.voice_answers, 1);
        assert.equal(delivered.speech_expression.observations[0].count, 1);
        assert.equal(delivered.speech_expression.observations[0].example.turn_id, v.turns[0].id);
      }
      assert.equal(report.overall_score, referenceScore);
      const state = await loadInterview(database.pool, identity.owner_id, id);
      const prior = await recentInterviewTopics(database.pool, state);
      assert.equal(prior.length, indexInHistory);
      assert.ok(!JSON.stringify(prior).includes(answer));
    }
  } finally {
    await app.close();
  }
});
test('answer idempotency returns authoritative state, conflicts on changed input and cannot resurrect deleted data', async () => {
  let v = await started();
  const key = randomUUID();
  const input = { version: v.version, text: '我使用独立测试验证结果。' };
  v = await runtime.interviews.answer(identity, v.id, v.turns[0].id, input, key);
  const repeat = await runtime.interviews.answer(identity, v.id, v.turns[0].id, input, key);
  assert.equal(repeat.turns.filter((t) => t.answer_status === 'answered').length, 1);
  await assert.rejects(
    runtime.interviews.answer(identity, v.id, v.turns[0].id, { ...input, text: '不同内容' }, key),
    (e: ServiceError) => e.statusCode === 409,
  );
  await runtime.interviews.delete(identity, v.id, { version: v.version }, randomUUID());
  await assert.rejects(
    runtime.interviews.answer(identity, v.id, v.turns[0].id, input, key),
    (e: ServiceError) => e.statusCode === 404,
  );
  const records = await database.pool.query(
    'SELECT response FROM idempotency_records WHERE owner_id=$1',
    [identity.owner_id],
  );
  assert.ok(!JSON.stringify(records.rows).includes(input.text));
});
test('presentation, repeat and clarification do not consume question budget; original text survives', async () => {
  let v = await started();
  const id = v.turns[0].id;
  const version = v.version;
  v = await runtime.interviews.presented(identity, v.id, id, { version }, randomUUID());
  assert.equal(v.version, version);
  assert.ok(v.turns[0].presented_at);
  v = await runtime.interviews.action(
    identity,
    v.id,
    id,
    { version: v.version, action: 'repeat_question' },
    randomUUID(),
  );
  assert.equal(v.turns.length, 1);
  v = await runtime.interviews.action(
    identity,
    v.id,
    id,
    { version: v.version, action: 'clarify_question' },
    randomUUID(),
  );
  await drain();
  v = await runtime.interviews.read(identity, v.id);
  assert.equal(v.turns.length, 1);
  assert.equal(v.turns[0].answer_status, 'waiting');
  assert.ok(v.clarification);
});
test('pause rejects submissions and resume regenerates only when there is no waiting question', async () => {
  let v = await started();
  v = await runtime.interviews.pause(identity, v.id, { version: v.version }, randomUUID());
  await assert.rejects(
    runtime.interviews.answer(
      identity,
      v.id,
      v.turns[0].id,
      { version: v.version, text: '回答' },
      randomUUID(),
    ),
    (e: ServiceError) => e.code === 'invalid_state',
  );
  const start = v.started_at;
  v = await runtime.interviews.resume(identity, v.id, { version: v.version }, randomUUID());
  assert.equal(v.turns.length, 1);
  assert.equal(v.started_at, start);
});
test('time extension advances both deadlines once and preserves the waiting question', async () => {
  let view = await started();
  await database.pool.query(
    "UPDATE interviews SET started_at=now()-interval '10 minutes 1 second' WHERE id=$1",
    [view.id],
  );
  view = await runtime.interviews.read(identity, view.id);
  const key = randomUUID();
  const body = { version: view.version };
  const extended = await runtime.interviews.extend(identity, view.id, body, key);
  assert.equal(extended.extension_minutes, 5);
  assert.equal(Date.parse(extended.target_at!) - Date.parse(view.target_at!), 300000);
  assert.equal(Date.parse(extended.deadline_at!) - Date.parse(view.deadline_at!), 300000);
  assert.equal(extended.turns.at(-1)?.id, view.turns.at(-1)?.id);
  const replay = await runtime.interviews.extend(identity, view.id, body, key);
  assert.equal(replay.extension_minutes, 5);
  assert.equal(replay.version, extended.version);
  assert.equal(replay.status, 'in_progress');
});

test('time extension before the target rejects without changing the interview', async () => {
  const view = await started();
  await assert.rejects(
    runtime.interviews.extend(identity, view.id, { version: view.version }, randomUUID()),
    ServiceError,
  );
  const after = await runtime.interviews.read(identity, view.id);
  assert.equal(after.version, view.version);
  assert.equal(after.extension_minutes, 0);
  assert.equal(after.target_at, view.target_at);
});

test('a completed answer at the target automatically closes with a statement and retains its evidence', async () => {
  let view = await started();
  await database.pool.query(
    "UPDATE interviews SET started_at=now()-interval '10 minutes 1 second' WHERE id=$1",
    [view.id],
  );
  view = await runtime.interviews.answer(
    identity,
    view.id,
    view.turns[0].id,
    { version: view.version, text: '我用回归测试验证修改。' },
    randomUUID(),
  );
  assert.equal(view.status, 'completed');
  assert.equal(view.end_reason, 'target_time_reached');
  assert.match(view.closing_message!, /感谢/);
  assert.equal(view.turns[0].answer_text, '我用回归测试验证修改。');
  assert.equal(view.turns[0].revision, 1);
  assert.equal(view.task_id, null);
});

test('activity preserves a live answer beyond the normal deadline without changing evidence or versions', async () => {
  let v = await started();
  await database.pool.query(
    "UPDATE interviews SET started_at=now()-interval '12 minutes 5 seconds' WHERE id=$1",
    [v.id],
  );
  v = await runtime.interviews.read(identity, v.id);
  const body = {
    session_id: randomUUID(),
    turn_id: v.turns[0].id,
    generation_id: v.generation_id!,
    stage: 'answering' as const,
  };
  await runtime.interviews.activity(identity, v.id, body);
  await runtime.maintain();
  const waiting = await runtime.interviews.read(identity, v.id);
  assert.equal(waiting.status, 'in_progress');
  assert.equal(waiting.version, v.version);
  assert.equal(waiting.turns[0].answer_text, null);
  assert.equal(waiting.turns[0].revision, 0);
  v = await runtime.interviews.answer(
    identity,
    v.id,
    v.turns[0].id,
    { version: v.version, text: '完整回答最后一句。' },
    randomUUID(),
  );
  assert.equal(v.status, 'completed');
  assert.equal(v.turns[0].answer_text, '完整回答最后一句。');
  assert.match(v.closing_message!, /感谢/);
});

test('question playback gets bounded grace and expired or stale activity cannot keep an interview open', async () => {
  let v = await started();
  await database.pool.query(
    "UPDATE interviews SET started_at=now()-interval '12 minutes 5 seconds' WHERE id=$1",
    [v.id],
  );
  await runtime.interviews.activity(identity, v.id, {
    session_id: randomUUID(),
    turn_id: v.turns[0].id,
    generation_id: v.generation_id!,
    stage: 'question_speaking',
  });
  await runtime.maintain();
  assert.equal((await runtime.interviews.read(identity, v.id)).status, 'in_progress');
  await database.pool.query("UPDATE interviews SET voice_activity='{}'::jsonb WHERE id=$1", [v.id]);
  await runtime.interviews.activity(identity, v.id, {
    session_id: randomUUID(),
    turn_id: v.turns[0].id,
    generation_id: randomUUID(),
    stage: 'answering',
  });
  await runtime.maintain();
  v = await runtime.interviews.read(identity, v.id);
  assert.equal(v.status, 'completed');
  assert.equal(v.end_reason, 'hard_deadline');
});

test('resumed questions accept activity using the preserved turn generation', async () => {
  let v = await started();
  v = await runtime.interviews.pause(identity, v.id, { version: v.version }, randomUUID());
  v = await runtime.interviews.resume(identity, v.id, { version: v.version }, randomUUID());
  assert.equal(v.generation_id, null);
  await database.pool.query(
    "UPDATE interviews SET started_at=now()-interval '12 minutes 5 seconds' WHERE id=$1",
    [v.id],
  );
  await runtime.interviews.activity(identity, v.id, {
    session_id: randomUUID(),
    turn_id: v.turns[0].id,
    generation_id: v.turns[0].generation_id,
    stage: 'answering',
  });
  await runtime.maintain();
  assert.equal((await runtime.interviews.read(identity, v.id)).status, 'in_progress');
});

test('a complete voice answer arriving within the absolute window is submitted once without a presence lease', async () => {
  let v = await started();
  await database.pool.query(
    "UPDATE interviews SET started_at=now()-interval '12 minutes 5 seconds' WHERE id=$1",
    [v.id],
  );
  v = await runtime.interviews.answer(
    identity,
    v.id,
    v.turns[0].id,
    { version: v.version, text: '完整回答及最后的说明。', input_mode: 'voice' },
    randomUUID(),
  );
  assert.equal(v.status, 'completed');
  assert.equal(v.turns[0].answer_text, '完整回答及最后的说明。');
  assert.equal(v.turns[0].revision, 1);
});

test('thinking at the target closes automatically and cancels the obsolete next-question task', async () => {
  let v = await started();
  v = await runtime.interviews.answer(
    identity,
    v.id,
    v.turns[0].id,
    { version: v.version, text: '已经说完。' },
    randomUUID(),
  );
  const task = v.task_id!;
  await database.pool.query(
    "UPDATE interviews SET started_at=now()-interval '10 minutes' WHERE id=$1",
    [v.id],
  );
  await runtime.maintain();
  v = await runtime.interviews.read(identity, v.id);
  assert.equal(v.status, 'completed');
  assert.equal(v.end_reason, 'target_time_reached');
  assert.equal(
    (await database.pool.query('SELECT status FROM tasks WHERE id=$1', [task])).rows[0].status,
    'cancelled',
  );
  assert.equal(v.turns[0].answer_text, '已经说完。');
});

test('active presence remains owner scoped and cannot extend the absolute answer deadline', async () => {
  const v = await started();
  const body = {
    session_id: randomUUID(),
    turn_id: v.turns[0].id,
    generation_id: v.generation_id!,
    stage: 'answering' as const,
  };
  await assert.rejects(
    runtime.interviews.activity({ owner_id: 'other-person', roles: [] }, v.id, body),
    (e: unknown) => e instanceof ServiceError && e.statusCode === 404,
  );
  await runtime.interviews.activity(identity, v.id, body);
  await database.pool.query(
    "UPDATE interviews SET started_at=now()-interval '15 minutes 1 second' WHERE id=$1",
    [v.id],
  );
  await runtime.maintain();
  assert.equal((await runtime.interviews.read(identity, v.id)).status, 'completed');
});

test('ending while the model is working fences late output and retains the saved answer', async () => {
  let v = await started();
  let release!: () => void;
  let entered!: () => void;
  const called = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const original = agent.advance;
  agent.advance = async (...args) => {
    entered();
    await gate;
    return original(...args);
  };
  v = await runtime.interviews.answer(
    identity,
    v.id,
    v.turns[0].id,
    { version: v.version, text: '我通过回归测试确认修改。' },
    randomUUID(),
  );
  const executing = runTask(database, v.task_id!, runtime.handlers);
  await called;
  const finished = await runtime.interviews.finish(
    identity,
    v.id,
    { version: v.version, reason: 'user_finished' },
    randomUUID(),
  );
  release();
  await executing;
  const current = await runtime.interviews.read(identity, v.id);
  assert.equal(current.status, 'completed');
  assert.equal(current.turns.length, 1);
  assert.equal(current.turns[0].answer_text, finished.turns[0].answer_text);
});
test('12-minute deadline seals paused sessions without a browser and zero-answer reports skip the model', async () => {
  let v = await started();
  v = await runtime.interviews.pause(identity, v.id, { version: v.version }, randomUUID());
  await database.pool.query(
    "UPDATE interviews SET started_at=now()-interval '13 minutes' WHERE id=$1",
    [v.id],
  );
  agent.evaluate = async () => {
    throw new Error('must not evaluate empty interview');
  };
  await runtime.maintain();
  v = await runtime.interviews.read(identity, v.id);
  assert.equal(v.status, 'completed');
  assert.equal(v.end_reason, 'hard_deadline');
  const report = await runtime.reports.get(identity, v.id);
  assert.equal(report.status, 'ready');
  assert.equal(report.evaluations.length, 0);
  assert.ok(
    Object.values(report.dimensions).every((d) => d.status === 'not_observed' && d.score === null),
  );
});
for (const duration_minutes of [20, 30] as const)
  test(`${duration_minutes}-minute interviews survive twelve minutes and seal only at their own deadline`, async () => {
    let v = await started({ ...configuration, duration_minutes });
    assert.equal(
      Date.parse(v.deadline_at!) - Date.parse(v.started_at!),
      (duration_minutes + 2) * 60000,
    );
    v = await runtime.interviews.pause(identity, v.id, { version: v.version }, randomUUID());
    await database.pool.query(
      "UPDATE interviews SET started_at=now()-interval '13 minutes' WHERE id=$1",
      [v.id],
    );
    await runtime.maintain();
    assert.equal((await runtime.interviews.read(identity, v.id)).status, 'paused');
    await database.pool.query(
      "UPDATE interviews SET started_at=now()-$2*interval '1 minute' WHERE id=$1",
      [v.id, duration_minutes + 3],
    );
    await runtime.maintain();
    v = await runtime.interviews.read(identity, v.id);
    assert.equal(v.status, 'completed');
    assert.equal(v.end_reason, 'hard_deadline');
  });

test('final draft is saved atomically on explicit finish, while a draft after the absolute limit is excluded', async () => {
  let v = await started();
  v = await runtime.interviews.finish(
    identity,
    v.id,
    {
      version: v.version,
      reason: 'user_finished',
      final_answer: { turn_id: v.turns[0].id, text: '显式提交的草稿' },
    },
    randomUUID(),
  );
  assert.equal(v.turns[0].answer_text, '显式提交的草稿');
  let late = await started();
  await database.pool.query(
    "UPDATE interviews SET started_at=now()-interval '16 minutes' WHERE id=$1",
    [late.id],
  );
  late = await runtime.interviews.finish(
    identity,
    late.id,
    {
      version: late.version,
      reason: 'user_finished',
      final_answer: { turn_id: late.turns[0].id, text: '迟到草稿' },
    },
    randomUUID(),
  );
  assert.equal(late.turns[0].answer_text, null);
});

test('manual finish accepts the same submitted text and retries without changing its revision', async () => {
  let v = await started();
  const turnId = v.turns[0].id;
  v = await runtime.interviews.answer(
    identity,
    v.id,
    turnId,
    { version: v.version, text: '我负责接口。', input_mode: 'voice' },
    randomUUID(),
  );
  const body = {
    version: v.version,
    reason: 'user_finished',
    final_answer: { turn_id: turnId, text: '我负责接口。' },
  };
  const key = randomUUID();
  const ended = await runtime.interviews.finish(identity, v.id, body, key);
  const retried = await runtime.interviews.finish(identity, v.id, body, key);
  assert.equal(ended.status, 'completed');
  assert.equal(ended.turns[0].answer_text, '我负责接口。');
  assert.equal(ended.turns[0].revision, 1);
  assert.deepEqual(retried, ended);
});
test('provider failure is bounded; generation fallback continues without rolling back an answer', async () => {
  let v = await started();
  agent.advance = async () => {
    throw new Error('provider failure');
  };
  v = await runtime.interviews.answer(
    identity,
    v.id,
    v.turns[0].id,
    { version: v.version, text: '应当保留的回答' },
    randomUUID(),
  );
  await drain();
  v = await runtime.interviews.read(identity, v.id);
  assert.equal(v.generation_status, 'failed');
  assert.equal(v.turns[0].answer_text, '应当保留的回答');
  const task = (await database.pool.query('SELECT attempts FROM tasks WHERE id=$1', [v.task_id]))
    .rows[0];
  assert.equal(task.attempts, 2);
  v = await runtime.interviews.retryGeneration(
    identity,
    v.id,
    { version: v.version, fallback: true },
    randomUUID(),
  );
  assert.equal(v.turns.length, 2);
  assert.equal(v.turns[1].follow_up_index, 0);
});
test('reports reject fabricated evidence, retry independently and do not score unobserved skills', async () => {
  let v = await started();
  const evaluate = agent.evaluate;
  agent.evaluate = async (...args) => {
    const result = await evaluate(...args);
    result.strengths[0].evidence_refs[0].quote = '不存在的原文';
    return result;
  };
  v = await runtime.interviews.finish(
    identity,
    v.id,
    {
      version: v.version,
      reason: 'user_finished',
      final_answer: { turn_id: v.turns[0].id, text: '我先复现问题再修改。' },
    },
    randomUUID(),
  );
  await drain();
  let report = await runtime.reports.get(identity, v.id);
  assert.equal(report.status, 'failed');
  agent.evaluate = evaluate;
  report = await runtime.reports.request(identity, v.id, { version: report.version }, randomUUID());
  assert.equal(report.status, 'pending');
  await drain();
  report = await runtime.reports.get(identity, v.id);
  assert.equal(report.status, 'ready');
  assert.equal(report.evaluations.length, 1);
  assert.ok(Object.values(report.dimensions).every((d) => d.score === null));
});
test('deleting a source removes comparisons, unlinks independent retry answers and cancels private tasks', async () => {
  let v = await started();
  v = await runtime.interviews.finish(
    identity,
    v.id,
    {
      version: v.version,
      reason: 'user_finished',
      final_answer: { turn_id: v.turns[0].id, text: '原始私有回答' },
    },
    randomUUID(),
  );
  await drain();
  let retry = await runtime.interviews.createRetry(
    identity,
    v.id,
    { turn_id: v.turns[0].id, revision: 1, goal: '补充验证' },
    randomUUID(),
  );
  retry = await runtime.interviews.start(
    identity,
    retry.id,
    { version: retry.version },
    randomUUID(),
  );
  retry = await runtime.interviews.answer(
    identity,
    retry.id,
    retry.turns[0].id,
    { version: retry.version, text: '独立重练回答' },
    randomUUID(),
  );
  await drain();
  const compare = await runtime.reports.createComparison(
    identity,
    {
      original_interview_id: v.id,
      retry_interview_id: retry.id,
      original_turn_id: v.turns[0].id,
      retry_turn_id: retry.turns[0].id,
      original_revision: 1,
      retry_revision: 1,
    },
    randomUUID(),
  );
  await runtime.interviews.delete(identity, v.id, { version: v.version }, randomUUID());
  await assert.rejects(
    runtime.reports.getComparison(identity, compare.id),
    (e: ServiceError) => e.statusCode === 404,
  );
  retry = await runtime.interviews.read(identity, retry.id);
  assert.equal(retry.parent_interview_id, null);
  assert.equal(retry.turns[0].answer_text, '独立重练回答');
  assert.equal(
    (
      await database.pool.query(
        "SELECT count(*) FROM tasks WHERE payload->>'interview_id'=$1 OR payload->>'comparison_id'=$2",
        [v.id, compare.id],
      )
    ).rows[0].count,
    '0',
  );
});
test('all interview types and empty knowledge can start without private material', async () => {
  runtime = createInterviewRuntime(database, config, {
    agent,
    knowledge: {
      read: async () => ({
        content_version: 'empty-v1',
        questions: [],
        sources: [],
        missing_reason: '知识库尚未接入',
      }),
    },
  });
  for (const interview_type of ['technical_qa', 'business_scenario', 'hr', 'mixed'] as const) {
    const v = await started({ ...configuration, interview_type });
    assert.equal(v.turns.length, 1);
    assert.equal(v.turns[0].stage, 'introduction');
    assert.match(v.turns[0].text, /自我介绍/);
    assert.equal(v.task_id, null);
  }
});
test('interview-only composition seals answers and hands off without generating reports', async () => {
  let handedOff = false;
  agent.evaluate = async () => {
    throw new Error('report evaluation is outside this composition');
  };
  runtime = createInterviewRuntime(database, config, {
    agent,
    onFinalize: async (_tx, state) => {
      assert.equal(state.view.status, 'completed');
      assert.ok(state.snapshot);
      handedOff = true;
    },
  });
  let v = await started();
  v = await runtime.interviews.finish(
    identity,
    v.id,
    {
      version: v.version,
      reason: 'user_finished',
      final_answer: { turn_id: v.turns[0].id, text: '合成面试联调回答', input_mode: 'voice' },
    },
    randomUUID(),
  );
  await drain();
  assert.equal(handedOff, true);
  const finalized = await runtime.interviews.readFinalized(identity, v.id);
  assert.equal(finalized.view.turns[0].answer_text, '合成面试联调回答');
  assert.equal(finalized.view.turns[0].input_mode, 'voice');
  assert.equal(
    (
      await database.pool.query('SELECT count(*) FROM interview_reports WHERE interview_id=$1', [
        v.id,
      ])
    ).rows[0].count,
    '0',
  );
  assert.equal(
    (
      await database.pool.query(
        "SELECT count(*) FROM tasks WHERE type LIKE 'reports.%' AND payload->>'interview_id'=$1",
        [v.id],
      )
    ).rows[0].count,
    '0',
  );
});
test('server rejects a model that tries to finish before the conversation develops', async () => {
  let v = await started();
  agent.advance = async () => ({ action: 'finish', question: null, clarification: null });
  v = await runtime.interviews.answer(
    identity,
    v.id,
    v.turns[0].id,
    { version: v.version, text: '我想申请后端实习，做过课程预约项目。' },
    randomUUID(),
  );
  await drain();
  v = await runtime.interviews.read(identity, v.id);
  assert.equal(v.status, 'in_progress');
  assert.equal(v.generation_status, 'failed');
  assert.equal(v.turns[0].answer_status, 'answered');
});
test('skipping every conversational question terminates within the main-question budget without evaluating empty answers', async () => {
  let v = await started();
  agent.advance = async (view) => ({
    action: 'next',
    clarification: null,
    question: {
      ...question(`请聊聊你的第 ${view.turns.length} 段学习经历。`),
      stage: 'experience',
    },
  });
  agent.evaluate = async () => {
    throw new Error('empty answers must not be evaluated');
  };
  const budget = mainQuestionLimit(configuration.duration_minutes);
  for (let step = 0; step < budget; step++) {
    v = await runtime.interviews.action(
      identity,
      v.id,
      v.turns.at(-1)!.id,
      { version: v.version, action: 'skip' },
      randomUUID(),
    );
    await drain();
    v = await runtime.interviews.read(identity, v.id);
  }
  assert.equal(v.status, 'completed');
  assert.equal(v.turns.length, budget);
  assert.equal((await runtime.reports.get(identity, v.id)).evaluations.length, 0);
});
test('history pagination stays isolated and malformed typed cursors return input errors', async () => {
  await runtime.interviews.create(identity, configuration, randomUUID());
  await runtime.interviews.create(identity, configuration, randomUUID());
  const first = await runtime.interviews.list(identity, { limit: 1 });
  assert.ok(first.next_cursor);
  const second = await runtime.interviews.list(identity, { limit: 1, cursor: first.next_cursor });
  assert.notEqual(first.items[0].id, second.items[0].id);
  assert.equal(
    (await runtime.interviews.list({ owner_id: 'another-student', roles: [] }, { limit: 20 })).items
      .length,
    0,
  );
  for (const malformed of [
    { at: '0', id: randomUUID() },
    { at: new Date().toISOString(), id: '-'.repeat(36) },
  ]) {
    const cursor = Buffer.from(
      JSON.stringify({ ...malformed, fingerprint: inputDigest({}) }),
    ).toString('base64url');
    await assert.rejects(
      runtime.interviews.list(identity, { limit: 1, cursor }),
      (e: ServiceError) => e.statusCode === 400,
    );
  }
});
test('durable outbox survives worker restart and advertises registered business handlers', async () => {
  let v = await runtime.interviews.create(identity, configuration, randomUUID());
  v = await runtime.interviews.prepare(
    identity,
    v.id,
    { version: v.version, mode: 'fallback' },
    randomUUID(),
  );
  v = await runtime.interviews.start(identity, v.id, { version: v.version }, randomUUID());
  v = await runtime.interviews.answer(
    identity,
    v.id,
    v.turns[0].id,
    { version: v.version, text: '我负责过课程项目的前端页面。' },
    randomUUID(),
  );
  for (let restart = 0; restart < 2; restart++) {
    const worker = await startWorker(config, {
      database,
      handlers: runtime.handlers,
      maintain: runtime.maintain,
      isCancelled: runtime.isCancelled,
    });
    try {
      const deadline = Date.now() + 8000;
      while (
        (await runtime.interviews.read(identity, v.id)).turns.length === 1 &&
        Date.now() < deadline
      )
        await new Promise((r) => setTimeout(r, 100));
      assert.equal((await runtime.interviews.read(identity, v.id)).turns.length, 2);
    } finally {
      await worker.close();
    }
  }
});

test('report summary failure preserves per-turn evidence and summary-only retry never reevaluates answers', async () => {
  let calls = 0;
  const evaluate = agent.evaluate;
  const summarize = agent.summarize;
  agent.evaluate = async (...args) => {
    calls++;
    return evaluate(...args);
  };
  agent.summarize = async () => {
    throw new ServiceError('provider_timeout', 502, 'controlled timeout');
  };
  let v = await started();
  v = await runtime.interviews.finish(
    identity,
    v.id,
    {
      version: v.version,
      reason: 'user_finished',
      final_answer: { turn_id: v.turns[0].id, text: '我负责测试并记录边界条件。' },
    },
    randomUUID(),
  );
  await drain();
  const partial = await runtime.reports.get(identity, v.id);
  assert.equal(partial.status, 'ready');
  assert.equal(partial.summary_status, 'failed');
  assert.equal(partial.evaluations.length, 1);
  assert.equal(partial.is_partial, true);
  const evaluationsBefore = calls;
  agent.summarize = summarize;
  const key = randomUUID();
  const body = { version: partial.version, scope: 'summary' as const };
  const queued = await runtime.reports.request(identity, v.id, body, key);
  assert.equal(queued.summary_status, 'pending');
  assert.equal(queued.version, partial.version + 1);
  await runtime.reports.request(identity, v.id, body, key);
  await assert.rejects(
    runtime.reports.request(identity, v.id, body, randomUUID()),
    (e: ServiceError) => e.code === 'version_conflict',
  );
  await drain();
  const ready = await runtime.reports.get(identity, v.id);
  assert.equal(ready.summary_status, 'ready');
  assert.ok(ready.summary?.overview.evidence_refs.length);
  assert.equal(calls, evaluationsBefore);
  await assert.rejects(
    runtime.reports.request(
      { owner_id: 'other', roles: [] },
      v.id,
      { version: ready.version, scope: 'summary' },
      randomUUID(),
    ),
    (e: ServiceError) => e.statusCode === 404,
  );
});

test('report GET exposes successful results while another answer is pending; missing-only retry reuses successes', async () => {
  let v = await started();
  const firstId = v.turns[0].id;
  v = await runtime.interviews.answer(
    identity,
    v.id,
    firstId,
    { version: v.version, text: '我先记录测试结果。' },
    randomUUID(),
  );
  await drain();
  v = await runtime.interviews.read(identity, v.id);
  const secondId = v.turns[1].id;
  const evaluate = agent.evaluate;
  const calls = new Map<string, number>();
  let fail = true;
  agent.evaluate = async (...args) => {
    calls.set(args[0].id, (calls.get(args[0].id) ?? 0) + 1);
    if (fail && args[0].id === secondId)
      throw new ServiceError('provider_timeout', 502, 'controlled');
    return evaluate(...args);
  };
  v = await runtime.interviews.finish(
    identity,
    v.id,
    {
      version: v.version,
      reason: 'user_finished',
      final_answer: { turn_id: secondId, text: '我用边界用例复核结果。' },
    },
    randomUUID(),
  );
  const rows = await database.pool.query<{ id: string }>(
    "SELECT id FROM tasks WHERE type='reports.evaluate.v1' AND payload->>'turn_id'=$1",
    [firstId],
  );
  await runTask(database, rows.rows[0].id, runtime.handlers);
  const interim = await runtime.reports.get(identity, v.id);
  assert.equal(interim.evaluations.length, 1);
  assert.deepEqual(interim.analysis_progress, { total: 2, completed: 1, failed: 0, pending: 1 });
  await drain();
  const partial = await runtime.reports.get(identity, v.id);
  assert.equal(partial.summary_status, 'ready');
  assert.deepEqual(partial.missing_turn_ids, [secondId]);
  const firstCalls = calls.get(firstId);
  fail = false;
  await runtime.reports.request(identity, v.id, { version: partial.version }, randomUUID());
  await drain();
  const ready = await runtime.reports.get(identity, v.id);
  assert.equal(ready.summary_status, 'ready');
  assert.equal(ready.evaluations.length, 2);
  assert.equal(ready.missing_turn_ids.length, 0);
  assert.equal(calls.get(firstId), firstCalls);
});

test('legacy reports do not request summaries on GET; an explicit summary request upgrades them', async () => {
  let v = await started();
  v = await runtime.interviews.finish(
    identity,
    v.id,
    {
      version: v.version,
      reason: 'user_finished',
      final_answer: { turn_id: v.turns[0].id, text: '我负责测试。' },
    },
    randomUUID(),
  );
  await drain();
  await database.pool.query(
    "UPDATE interview_reports SET result=result-'summary'-'summary_status'-'analysis_metadata',summary_task_id=NULL,summary_input_digest=NULL WHERE interview_id=$1",
    [v.id],
  );
  const before = await database.pool.query(
    "SELECT count(*) FROM tasks WHERE type='reports.summarize.v1'",
  );
  const legacy = await runtime.reports.get(identity, v.id);
  assert.equal(legacy.summary_status, 'not_requested');
  assert.equal(legacy.summary, null);
  await runtime.maintain();
  assert.deepEqual(
    (await database.pool.query("SELECT count(*) FROM tasks WHERE type='reports.summarize.v1'"))
      .rows,
    before.rows,
  );
  await runtime.reports.request(
    identity,
    v.id,
    { version: legacy.version, scope: 'summary' },
    randomUUID(),
  );
  await drain();
  assert.equal((await runtime.reports.get(identity, v.id)).summary_status, 'ready');
});

test('deleting an interview during summary generation prevents publication and removes its summary task', async () => {
  const summarize = agent.summarize;
  let v = await started();
  agent.summarize = async (...args) => {
    const result = await summarize(...args);
    await runtime.interviews.delete(identity, v.id, { version: v.version }, randomUUID());
    return result;
  };
  v = await runtime.interviews.finish(
    identity,
    v.id,
    {
      version: v.version,
      reason: 'user_finished',
      final_answer: { turn_id: v.turns[0].id, text: '我负责测试。' },
    },
    randomUUID(),
  );
  await drain();
  await assert.rejects(
    runtime.reports.get(identity, v.id),
    (e: ServiceError) => e.statusCode === 404,
  );
  assert.equal(
    (
      await database.pool.query('SELECT count(*) FROM interview_reports WHERE interview_id=$1', [
        v.id,
      ])
    ).rows[0].count,
    '0',
  );
  assert.equal(
    (
      await database.pool.query(
        "SELECT count(*) FROM tasks WHERE type='reports.summarize.v1' AND payload->>'interview_id'=$1",
        [v.id],
      )
    ).rows[0].count,
    '0',
  );
});

test('a summary computed for an obsolete report version is cancelled instead of published', async () => {
  const summarize = agent.summarize;
  let v = await started();
  agent.summarize = async (...args) => {
    const value = await summarize(...args);
    // Simulate a concurrent source/version invalidation while the provider is running.
    await database.pool.query(
      "UPDATE interview_reports SET version=version+1,result=jsonb_set(result,'{version}',to_jsonb(version+1)) WHERE interview_id=$1",
      [v.id],
    );
    return value;
  };
  v = await runtime.interviews.finish(
    identity,
    v.id,
    {
      version: v.version,
      reason: 'user_finished',
      final_answer: { turn_id: v.turns[0].id, text: '我负责验证边界条件。' },
    },
    randomUUID(),
  );
  await drain();
  const report = await runtime.reports.get(identity, v.id);
  assert.equal(report.version, 2);
  assert.equal(report.summary, null);
  const task = (
    await database.pool.query(
      "SELECT status,result_ref FROM tasks WHERE type='reports.summarize.v1' AND payload->>'interview_id'=$1",
      [v.id],
    )
  ).rows[0];
  assert.equal(task.status, 'cancelled');
  assert.equal(task.result_ref, null);
});

test('ready reports already contain six numeric scores and do not run legacy summary upgrades', async () => {
  let v = await started();
  v = await runtime.interviews.finish(
    identity,
    v.id,
    {
      version: v.version,
      reason: 'user_finished',
      final_answer: { turn_id: v.turns[0].id, text: '我负责验证边界条件。' },
    },
    randomUUID(),
  );
  await drain();
  const before = await runtime.reports.get(identity, v.id);
  assert.equal(before.overall_score, 0);
  assert.equal(before.summary?.feedback_template.version, FEEDBACK_TEMPLATE_VERSION);
  assert.equal(before.summary?.feedback_template.assessments.length, 6);
  const reused = await runtime.reports.request(
    identity,
    v.id,
    { version: before.version, scope: 'summary' },
    randomUUID(),
  );
  assert.equal(reused.version, before.version);
});

test('an attempted second voice submission cannot replace a running Agent task or its source answer', async () => {
  let v = await started();
  const turnId = v.turns[0].id;
  v = await runtime.interviews.answer(
    identity,
    v.id,
    turnId,
    { version: v.version, text: '我通过测试验证缓存。', input_mode: 'voice' },
    randomUUID(),
  );
  assert.equal(v.turns[0].input_mode, 'voice');
  const previousTask = v.task_id!;
  let release!: () => void;
  let entered!: () => void;
  const reached = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const original = agent.advance;
  agent.advance = async (...args) => {
    entered();
    await gate;
    return original(...args);
  };
  const executing = runTask(database, previousTask, runtime.handlers);
  await reached;
  await assert.rejects(
    runtime.interviews.answer(
      identity,
      v.id,
      turnId,
      { version: v.version, text: '提交后新增的内容。', input_mode: 'voice' },
      randomUUID(),
    ),
    (e: unknown) => e instanceof ServiceError && e.statusCode === 409,
  );
  const unchanged = await runtime.interviews.read(identity, v.id);
  assert.equal(unchanged.turns[0].revision, 1);
  assert.equal(unchanged.turns[0].answer_text, '我通过测试验证缓存。');
  assert.equal(unchanged.task_id, previousTask);
  release();
  await executing;
  agent.advance = original;
  const current = await runtime.interviews.read(identity, v.id);
  assert.equal(current.turns.length, 2, 'the original generation publishes its next question');
  assert.equal(current.turns[1].evidence_refs[0].revision, 1);
  assert.equal(current.turns[0].input_mode, 'voice');
  await drain();
  assert.equal((await runtime.interviews.read(identity, v.id)).turns.length, 2);
});

test('voice playback is owned, version-neutral and retained as an event; voice submit cannot rewrite an answered text turn', async () => {
  let v = await started();
  const receipt = { speech_id: randomUUID(), played_ms: 450, interrupted: true };
  await runtime.interviews.recordVoicePlayback(identity, v.id, v.turns[0].id, receipt);
  const read = await runtime.interviews.read(identity, v.id);
  assert.equal(read.version, v.version);
  const events = await database.pool.query(
    'SELECT content FROM interview_events WHERE interview_id=$1 AND type=$2',
    [v.id, 'voice_playback'],
  );
  assert.deepEqual(JSON.parse(events.rows[0].content), receipt);
  await assert.rejects(
    runtime.interviews.recordVoicePlayback(
      { owner_id: 'other', roles: [] },
      v.id,
      v.turns[0].id,
      receipt,
    ),
    (e: unknown) => e instanceof ServiceError && e.statusCode === 404,
  );
  v = await runtime.interviews.answer(
    identity,
    v.id,
    v.turns[0].id,
    { version: v.version, text: '已保存的文字回答。' },
    randomUUID(),
  );
  assert.equal(v.turns[0].input_mode, 'text_fallback');
  await assert.rejects(
    runtime.interviews.answer(
      identity,
      v.id,
      v.turns[0].id,
      { version: v.version, text: '不可直接重写', input_mode: 'voice' },
      randomUUID(),
    ),
    (e: unknown) => e instanceof ServiceError && e.statusCode === 409,
  );
});

test('setup rejects standalone text and persists voice or video selection', async () => {
  const app = await buildApp({
    config,
    database,
    logger: false,
    identity: { authenticate: async () => identity },
    interview: { agent },
  });
  try {
    const rejected = await app.inject({
      method: 'POST', url: '/api/v1/interviews',
      headers: { origin: config.PUBLIC_ORIGIN, 'idempotency-key': randomUUID() },
      payload: { ...configuration, interaction_mode: 'text_fallback' },
    });
    assert.equal(rejected.statusCode, 400);
    for (const mode of ['realtime_voice', 'realtime_video'] as const) {
      const created = await app.inject({
        method: 'POST',
        url: '/api/v1/interviews',
        headers: { origin: config.PUBLIC_ORIGIN, 'idempotency-key': randomUUID() },
        payload: { ...configuration, interaction_mode: mode },
      });
      assert.equal(created.statusCode, 201);
      let value = created.json<Interview>();
      const patchText = await app.inject({
        method: 'PATCH', url: `/api/v1/interviews/${value.id}`,
        headers: { origin: config.PUBLIC_ORIGIN, 'idempotency-key': randomUUID() },
        payload: { version: value.version, configuration: { ...value.configuration, interaction_mode: 'text_fallback' } },
      });
      assert.equal(patchText.statusCode, 400);
      if (mode === 'realtime_voice') {
        // A draft saved before retirement opens with voice device preparation.
        await database.pool.query("UPDATE interviews SET configuration=configuration || $2::jsonb WHERE id=$1", [value.id, {interaction_mode:'text_fallback'}]);
        assert.equal((await runtime.interviews.read(identity, value.id)).configuration.interaction_mode, 'realtime_voice');
      }
      const prepared = await app.inject({
        method: 'POST',
        url: `/api/v1/interviews/${value.id}/prepare`,
        headers: { origin: config.PUBLIC_ORIGIN, 'idempotency-key': randomUUID() },
        payload: { version: value.version, mode: 'fallback' },
      });
      assert.equal(prepared.statusCode, 200);
      value = prepared.json<Interview>();
      const read = await app.inject(`/api/v1/interviews/${value.id}`);
      assert.equal(read.statusCode, 200);
      assert.equal(read.json<Interview>().configuration.interaction_mode, mode);
      const started = await app.inject({
        method: 'POST',
        url: `/api/v1/interviews/${value.id}/start`,
        headers: { origin: config.PUBLIC_ORIGIN, 'idempotency-key': randomUUID() },
        payload: { version: value.version },
      });
      assert.ok([200, 202].includes(started.statusCode));
      assert.equal(started.json<Interview>().configuration.interaction_mode, mode);
    }
  } finally {
    await app.close();
  }
});

test('answers are analyzed before finish and finalization reuses them without another model call', async () => {
  let calls = 0;
  const evaluate = agent.evaluate;
  agent.evaluate = async (...args) => {
    calls++;
    return evaluate(...args);
  };
  let v = await started();
  v = await runtime.interviews.answer(
    identity,
    v.id,
    v.turns.at(-1)!.id,
    { version: v.version, text: '我通过测试验证自己的思路。' },
    randomUUID(),
  );
  const task = (
    await database.pool.query(
      "SELECT * FROM tasks WHERE type='reports.evaluate.v1' AND payload->>'interview_id'=$1",
      [v.id],
    )
  ).rows[0];
  assert.ok(task);
  assert.equal(await runtime.isCancelled(task), false);
  await runTask(database, task.id, runtime.handlers, 60000, runtime.isCancelled);
  assert.equal(calls, 1);
  await runtime.reports.maintain();
  assert.equal(
    (await database.pool.query("SELECT count(*) FROM tasks WHERE type='reports.summarize.v1'", []))
      .rows[0].count,
    '0',
  );
  await assert.rejects(runtime.reports.get(identity, v.id), /面试尚未结束/);
  v = await runtime.interviews.read(identity, v.id);
  v = await runtime.interviews.finish(
    identity,
    v.id,
    { version: v.version, reason: 'user_finished' },
    randomUUID(),
  );
  // Summary is queued by finalization itself, without waiting for maintenance.
  assert.equal(
    (await database.pool.query("SELECT count(*) FROM tasks WHERE type='reports.summarize.v1'", []))
      .rows[0].count,
    '1',
  );
  await drain();
  const report = await runtime.reports.get(identity, v.id);
  assert.equal(report.status, 'ready');
  assert.equal(report.evaluations.length, 1);
  assert.equal(calls, 1);
});

for (const input_mode of ['text_fallback', 'voice'] as const) {
  test(`${input_mode}: the interviewer publishes its next question while answer analysis is still running`, async () => {
    const evaluate = agent.evaluate;
    let release!: () => void;
    let entered!: () => void;
    const enteredAnalysis = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const analysisGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    agent.evaluate = async (...args) => {
      entered();
      await analysisGate;
      return evaluate(...args);
    };
    let v = await started();
    v = await runtime.interviews.answer(
      identity,
      v.id,
      v.turns.at(-1)!.id,
      { version: v.version, text: '我通过边界测试验证表单校验。', input_mode },
      randomUUID(),
    );
    const scoring = (
      await database.pool.query(
        "SELECT id FROM tasks WHERE type='reports.evaluate.v1' AND payload->>'interview_id'=$1",
        [v.id],
      )
    ).rows[0];
    assert.ok(scoring);
    const analysis = runTask(database, scoring.id, runtime.handlers);
    try {
      await enteredAnalysis;
      await runTask(database, v.task_id!, runtime.handlers);
      const next = await runtime.interviews.read(identity, v.id);
      assert.equal(next.turns.length, 2);
      assert.equal(next.generation_status, 'ready');
      assert.equal(
        (await database.pool.query('SELECT status FROM tasks WHERE id=$1', [scoring.id])).rows[0]
          .status,
        'running',
      );
    } finally {
      release();
      await analysis;
    }
    assert.equal(
      (await database.pool.query('SELECT status FROM tasks WHERE id=$1', [scoring.id])).rows[0]
        .status,
      'succeeded',
    );
  });
}

test('a second voice submission cannot invalidate a running analysis of the committed answer', async () => {
  let v = await started();
  const turnId = v.turns.at(-1)!.id;
  v = await runtime.interviews.answer(
    identity,
    v.id,
    turnId,
    { version: v.version, text: '我会测试。', input_mode: 'voice' },
    randomUUID(),
  );
  const old = (
    await database.pool.query(
      "SELECT * FROM tasks WHERE type='reports.evaluate.v1' AND payload->>'interview_id'=$1",
      [v.id],
    )
  ).rows[0];
  const evaluate = agent.evaluate;
  agent.evaluate = async (...args) => {
    const result = await evaluate(...args);
    const current = await runtime.interviews.read(identity, v.id);
    await assert.rejects(
      runtime.interviews.answer(
        identity,
        v.id,
        turnId,
        { version: current.version, text: '提交后新增内容。', input_mode: 'voice' },
        randomUUID(),
      ),
      (e: unknown) => e instanceof ServiceError && e.statusCode === 409,
    );
    return result;
  };
  await runTask(database, old.id, runtime.handlers);
  agent.evaluate = evaluate;
  assert.equal(await runtime.isCancelled(old), false);
  const completed = (await database.pool.query('SELECT status FROM tasks WHERE id=$1', [old.id]))
    .rows[0];
  assert.equal(completed.status, 'succeeded');
  v = await runtime.interviews.read(identity, v.id);
  v = await runtime.interviews.finish(
    identity,
    v.id,
    { version: v.version, reason: 'user_finished' },
    randomUUID(),
  );
  await drain();
  const report = await runtime.reports.get(identity, v.id);
  assert.equal(report.evaluations.length, 1);
  assert.equal(report.evaluations[0].revision, 1);
  assert.equal(v.turns[0].answer_text, '我会测试。');
});

test('finishing an interview preserves queued early analysis and triggers summary on its commit', async () => {
  let v = await started();
  v = await runtime.interviews.answer(
    identity,
    v.id,
    v.turns.at(-1)!.id,
    { version: v.version, text: '我会检查输入边界。' },
    randomUUID(),
  );
  const task = (
    await database.pool.query(
      "SELECT * FROM tasks WHERE type='reports.evaluate.v1' AND payload->>'interview_id'=$1",
      [v.id],
    )
  ).rows[0];
  v = await runtime.interviews.finish(
    identity,
    v.id,
    { version: v.version, reason: 'user_finished' },
    randomUUID(),
  );
  assert.equal(
    (await database.pool.query('SELECT status FROM tasks WHERE id=$1', [task.id])).rows[0].status,
    'queued',
  );
  assert.equal(await runtime.isCancelled(task), false);
  await runTask(database, task.id, runtime.handlers, 60000, runtime.isCancelled);
  assert.equal(
    (await database.pool.query("SELECT count(*) FROM tasks WHERE type='reports.summarize.v1'", []))
      .rows[0].count,
    '1',
  );
});

test('report reset migration deletes reports, evaluation tasks and request keys while preserving answers', async () => {
  let v = await started();
  v = await runtime.interviews.finish(
    identity,
    v.id,
    {
      version: v.version,
      reason: 'user_finished',
      final_answer: { turn_id: v.turns[0].id, text: '我先比较方案，再验证边界。' },
    },
    randomUUID(),
  );
  await drain();
  const before = await runtime.reports.get(identity, v.id);
  await runtime.reports.request(
    identity,
    v.id,
    { version: before.version, scope: 'summary' },
    randomUUID(),
  );
  const saved = structuredClone((await runtime.interviews.read(identity, v.id)).turns);
  const sql = await readFile(
    new URL('../../../code/backend/drizzle/0007_reset_report_scoring.sql', import.meta.url),
    'utf8',
  );
  await database.transaction(async (tx) => {
    await tx.client.query(sql);
  });
  for (const table of ['interview_reports', 'report_evaluations']) {
    assert.equal((await database.pool.query(`SELECT count(*) FROM ${table}`)).rows[0].count, '0');
  }
  assert.equal(
    (await database.pool.query("SELECT count(*) FROM tasks WHERE type LIKE 'reports.%'")).rows[0]
      .count,
    '0',
  );
  assert.equal(
    (
      await database.pool.query(
        "SELECT count(*) FROM idempotency_records WHERE operation LIKE 'reports.%'",
      )
    ).rows[0].count,
    '0',
  );
  assert.deepEqual((await runtime.interviews.read(identity, v.id)).turns, saved);
  await runtime.reports.request(identity, v.id, { version: 1 }, randomUUID());
  await drain();
  assert.equal(
    (await runtime.reports.get(identity, v.id)).summary?.feedback_template.version,
    FEEDBACK_TEMPLATE_VERSION,
  );
});

test('practice preserves the original report and repeated requests cannot replace its answers', async () => {
  let v = await started();
  const originalTurn = v.turns[0];
  v = await runtime.interviews.finish(
    identity,
    v.id,
    {
      version: v.version,
      reason: 'user_finished',
      final_answer: { turn_id: originalTurn.id, text: '首次回答：我负责接口。' },
    },
    randomUUID(),
  );
  await drain();
  const before = await runtime.reports.get(identity, v.id);
  let retry = await runtime.interviews.createRetry(
    identity,
    v.id,
    { turn_id: originalTurn.id, revision: 1, goal: '补充验证方式' },
    randomUUID(),
  );
  retry = await runtime.interviews.start(
    identity,
    retry.id,
    { version: retry.version },
    randomUUID(),
  );
  assert.equal((await runtime.reports.get(identity, v.id)).needs_refresh, false);
  retry = await runtime.interviews.finish(
    identity,
    retry.id,
    {
      version: retry.version,
      reason: 'user_finished',
      final_answer: { turn_id: retry.turns[0].id, text: '最新回答：我通过边界用例验证接口行为。' },
    },
    randomUUID(),
  );
  await drain();
  assert.equal((await runtime.reports.get(identity, v.id)).needs_refresh, false);
  const queued = await runtime.reports.request(
    identity,
    v.id,
    { version: before.version },
    randomUUID(),
  );
  assert.equal(queued.version, before.version);
  await drain();
  const updated = await runtime.reports.get(identity, v.id);
  assert.equal(updated.needs_refresh, false);
  assert.equal(updated.status, 'ready');
  assert.equal(updated.answer_sources?.length, 0);
  assert.equal(updated.practice_history?.at(-1)?.interview_id, retry.id);
  assert.equal((await runtime.reports.get(identity, retry.id)).summary_status, 'not_applicable');
  assert.equal(updated.evaluations[0].turn_id, originalTurn.id);
  assert.equal(updated.overall_score, before.overall_score);
  assert.equal(
    (await runtime.interviews.read(identity, v.id)).turns[0].answer_text,
    '首次回答：我负责接口。',
  );
  const again = await runtime.interviews.createRetry(
    identity,
    v.id,
    { turn_id: originalTurn.id, revision: 1, goal: '继续完善' },
    randomUUID(),
  );
  assert.equal(again.parent_turn_id, originalTurn.id);
  const noChange = await runtime.reports.request(
    identity,
    v.id,
    { version: updated.version },
    randomUUID(),
  );
  assert.equal(noChange.version, updated.version);
  await runtime.interviews.delete(identity, retry.id, { version: retry.version }, randomUUID());
  assert.equal((await runtime.reports.get(identity, v.id)).needs_refresh, false);
});

test('a v3 single-topic full interview keeps six dimensions with zero for absent demonstrations and reuses its findings', async () => {
  const evaluate = agent.evaluate;
  let summaryCalls = 0;
  agent.summarize = async () => {
    summaryCalls++;
    throw new Error('single-topic summary must not invoke a model');
  };
  agent.suggest = async () => ({ next_steps: ['围绕本题现有练习目标继续练习'] });
  agent.evaluate = async (...args) => {
    const result = await evaluate(...args);
    const t = args[0];
    const response = {
      response_eligibility: 'answer' as const,
      act: 'answer' as const,
      relevance: 'responsive' as const,
      sufficiency: 'sufficient' as const,
      continuation: 'not_applicable' as const,
      explanation: '回应了自我介绍的背景与方向要求',
    };
    const assessment = {
      dimension: 'communication' as const,
      score: 80,
      text: '清楚介绍学习背景和求职方向',
      evidence_refs: [evidence(t)],
    };
    return {
      ...result,
      question_scoring_version: 'question-evidence-v3',
      response_assessment: response,
      response_assessments: [
        {
          ...response,
          turn_id: t.id,
          revision: t.revision,
          knowledge_evidence: 'claim_only' as const,
          question_scope: {
            kind: 'explanation' as const,
            dimensions: ['communication' as const],
            expectation: '介绍学习背景和求职方向',
          },
        },
      ],
      feedback_assessments: [assessment],
      feedback_observations: FEEDBACK_DIMENSIONS.map((d) => ({
        dimension: d.key,
        status: d.key === 'communication' ? ('observed' as const) : ('not_observed' as const),
        text: d.key === 'communication' ? assessment.text : '本题未考察',
        evidence_refs: d.key === 'communication' ? assessment.evidence_refs : [],
      })),
    };
  };
  let v = await started();
  v = await runtime.interviews.finish(
    identity,
    v.id,
    {
      version: v.version,
      reason: 'user_finished',
      final_answer: { turn_id: v.turns[0].id, text: '我在读人工智能硕士，想应聘前端开发岗位。' },
    },
    randomUUID(),
  );
  await drain();
  const report = await runtime.reports.get(identity, v.id);
  assert.equal(summaryCalls, 0);
  assert.equal(report.status, 'ready');
  assert.equal(report.summary_status, 'ready');
  assert.equal(report.advice_status, 'ready');
  assert.equal(report.overall_score, 12);
  assert.equal(report.question_scores?.[0].score, 80);
  assert.deepEqual(report.summary?.strengths, report.evaluations[0].strengths);
  assert.deepEqual(report.summary?.feedback_template.assessments, report.feedback_assessments);
  assert.deepEqual(report.summary?.feedback_template.action_plan, []);
  assert.match(report.summary!.limitations[0], /仅完成一个已评分主问题/);
  assert.equal(
    (
      await database.pool.query(
        "SELECT count(*) FROM tasks WHERE type='reports.summarize.v1' AND payload->>'interview_id'=$1",
        [v.id],
      )
    ).rows[0].count,
    '0',
  );
});

test('advice and summary are queued together and advice may finish before summary without losing either result', async () => {
  agent.suggest = async () => ({ next_steps: ['围绕已保存回答完成一次验证练习'] });
  let v = await started();
  v = await runtime.interviews.finish(
    identity,
    v.id,
    {
      version: v.version,
      reason: 'user_finished',
      final_answer: { turn_id: v.turns[0].id, text: '我负责接口，并检查了边界条件。' },
    },
    randomUUID(),
  );
  const evaluation = (
    await database.pool.query(
      "SELECT * FROM tasks WHERE type='reports.evaluate.v1' AND payload->>'interview_id'=$1",
      [v.id],
    )
  ).rows[0];
  await runTask(database, evaluation.id, runtime.handlers);
  const tasks = (
    await database.pool.query(
      "SELECT id,type,status FROM tasks WHERE type IN ('reports.summarize.v1','reports.advice.v1') AND payload->>'interview_id'=$1",
      [v.id],
    )
  ).rows;
  assert.equal(tasks.length, 2);
  assert.ok(tasks.every((t) => t.status === 'queued'));
  const summary = tasks.find((t) => t.type === 'reports.summarize.v1')!;
  const advice = tasks.find((t) => t.type === 'reports.advice.v1')!;
  await runTask(database, advice.id, runtime.handlers);
  const waiting = await runtime.reports.get(identity, v.id);
  assert.equal(waiting.advice_status, 'ready');
  assert.equal(waiting.summary_status, 'pending');
  assert.equal(waiting.status, 'generating');
  await runTask(database, summary.id, runtime.handlers);
  const ready = await runtime.reports.get(identity, v.id);
  assert.equal(ready.summary_status, 'ready');
  assert.equal(ready.advice_status, 'ready');
  assert.deepEqual(ready.next_steps, ['围绕已保存回答完成一次验证练习']);
  assert.equal(
    (
      await database.pool.query(
        "SELECT count(*) FROM tasks WHERE type='reports.advice.v1' AND payload->>'interview_id'=$1",
        [v.id],
      )
    ).rows[0].count,
    '1',
  );
});

test('advice-only retries are idempotent and preserve completed scoring and summary', async () => {
  let failing = true;
  agent.suggest = async () => {
    if (failing) throw new ServiceError('provider_error', 502, '受控建议失败', true);
    return { next_steps: ['围绕已保存的回答补充一次验证练习'] };
  };
  let v = await started();
  v = await runtime.interviews.finish(
    identity,
    v.id,
    {
      version: v.version,
      reason: 'user_finished',
      final_answer: { turn_id: v.turns[0].id, text: '我负责接口，并检查了边界条件。' },
    },
    randomUUID(),
  );
  await drain();
  const before = await runtime.reports.get(identity, v.id);
  assert.equal(before.advice_status, 'failed');
  assert.equal(before.summary_status, 'ready');
  const countCoreTasks = () =>
    database.pool.query(
      "SELECT type,count(*) FROM tasks WHERE type IN ('reports.evaluate.v1','reports.summarize.v1') GROUP BY type ORDER BY type",
    );
  const taskCounts = (await countCoreTasks()).rows;
  failing = false;
  const key = randomUUID();
  const body = { version: before.version, scope: 'advice' as const };
  const pending = await runtime.reports.request(identity, v.id, body, key);
  assert.equal(pending.version, before.version + 1);
  assert.equal(pending.advice_status, 'pending');
  assert.deepEqual(pending.evaluations, before.evaluations);
  assert.deepEqual(pending.summary, before.summary);
  const replay = await runtime.reports.request(identity, v.id, body, key);
  assert.equal(replay.version, pending.version);
  assert.equal(replay.advice_task_id, pending.advice_task_id);
  await drain();
  const complete = await runtime.reports.get(identity, v.id);
  assert.equal(complete.advice_status, 'ready');
  assert.deepEqual(complete.next_steps, ['围绕已保存的回答补充一次验证练习']);
  assert.deepEqual(complete.evaluations, before.evaluations);
  assert.deepEqual(complete.summary, before.summary);
  assert.deepEqual((await countCoreTasks()).rows, taskCounts);
  await assert.rejects(
    runtime.reports.request(identity, v.id, body, randomUUID()),
    (error: unknown) => error instanceof ServiceError && error.statusCode === 409,
  );
});

test('six-dimensional scores survive advice failure and practice never queues a whole report summary', async () => {
  const { QUESTION_SCORING_VERSION } = await import('@interviewlab/core');
  const evaluate = agent.evaluate;
  const summarize = agent.summarize;
  let score = 70,
    summaryCalls = 0,
    adviceFails = true;
  agent.evaluate = async (...args) => {
    const base = await evaluate(...args);
    return {
      ...base,
      question_scoring_version: QUESTION_SCORING_VERSION,
      feedback_assessments: FEEDBACK_DIMENSIONS.map((d) => ({
        dimension: d.key,
        score,
        text: '受控回答评分',
        evidence_refs: [evidence(args[0])],
      })),
    };
  };
  agent.summarize = async (...args) => {
    summaryCalls++;
    const value = await summarize(...args);
    return {
      ...value,
      feedback_template: {
        ...value.feedback_template,
        assessments: args[0][0].feedback_assessments!,
      },
    };
  };
  agent.suggest = async () => {
    if (adviceFails) throw new ServiceError('provider_error', 502, '受控建议失败', true);
    return { next_steps: ['补充边界测试并记录失败率'] };
  };
  let v = await started();
  v = await runtime.interviews.finish(
    identity,
    v.id,
    {
      version: v.version,
      reason: 'user_finished',
      final_answer: { turn_id: v.turns[0].id, text: '我负责接口并测试了边界条件。' },
    },
    randomUUID(),
  );
  await drain();
  const before = await runtime.reports.get(identity, v.id);
  assert.equal(before.overall_score, 70);
  assert.equal(before.advice_status, 'failed');
  assert.equal(before.summary_status, 'ready');
  assert.equal(summaryCalls, 0);
  adviceFails = false;
  score = 90;
  let retry = await runtime.interviews.createRetry(
    identity,
    v.id,
    { turn_id: v.turns[0].id, revision: 1, goal: '补充验证结果' },
    randomUUID(),
  );
  retry = await runtime.interviews.start(
    identity,
    retry.id,
    { version: retry.version },
    randomUUID(),
  );
  retry = await runtime.interviews.finish(
    identity,
    retry.id,
    {
      version: retry.version,
      reason: 'user_finished',
      final_answer: {
        turn_id: retry.turns[0].id,
        text: '我增加并发和边界测试，并记录失败率和响应时间。',
      },
    },
    randomUUID(),
  );
  await drain();
  const practiced = await runtime.reports.get(identity, retry.id);
  assert.equal(practiced.overall_score, 90);
  assert.equal(practiced.summary_status, 'not_applicable');
  assert.equal(practiced.summary, null);
  assert.equal(practiced.advice_status, 'ready');
  assert.deepEqual(practiced.next_steps, ['补充边界测试并记录失败率']);
  assert.equal(summaryCalls, 0);
  const after = await runtime.reports.get(identity, v.id);
  assert.equal(after.version, before.version);
  assert.equal(after.overall_score, before.overall_score);
  assert.deepEqual(after.evaluations, before.evaluations);
  assert.deepEqual(after.summary, before.summary);
  assert.deepEqual(
    after.practice_history?.map((e) => e.score),
    [70, 90],
  );
  await assert.rejects(
    runtime.reports.get({ owner_id: 'another-student', roles: [] }, retry.id),
    (e: unknown) => e instanceof ServiceError && e.statusCode === 404,
  );
  await runtime.interviews.delete(identity, retry.id, { version: retry.version }, randomUUID());
  const deleted = await runtime.reports.get(identity, v.id);
  assert.equal(deleted.practice_history?.length, 1);
  assert.equal(deleted.overall_score, 70);
});

test('duplicate voice submissions cannot replace pending generation with current or stale interview versions', async () => {
  let v = await started();
  const turn = v.turns[0].id;
  v = await runtime.interviews.answer(
    identity,
    v.id,
    turn,
    { version: v.version, text: '第一段回答。', input_mode: 'voice' },
    randomUUID(),
  );
  const oldTask = v.task_id!;
  for (const version of [v.version, v.version - 1])
    await assert.rejects(
      runtime.interviews.answer(
        identity,
        v.id,
        turn,
        { version, text: '不应再次提交的内容。', input_mode: 'voice' },
        randomUUID(),
      ),
      (e: unknown) => e instanceof ServiceError && e.statusCode === 409,
    );
  const current = await runtime.interviews.read(identity, v.id);
  assert.equal(current.generation_status, 'pending');
  assert.equal(current.task_id, oldTask);
  assert.equal(current.turns[0].answer_text, '第一段回答。');
  assert.equal(
    (await database.pool.query('SELECT status FROM tasks WHERE id=$1', [oldTask])).rows[0].status,
    'queued',
  );
  assert.equal(current.turns[0].revision, 1);
});

test('finish during thinking rejects changed final text and then closes without modifying the committed answer', async () => {
  let v = await started();
  const turn = v.turns[0].id;
  v = await runtime.interviews.answer(
    identity,
    v.id,
    turn,
    { version: v.version, text: '第一段回答。', input_mode: 'voice' },
    randomUUID(),
  );
  const oldTask = v.task_id!;
  await assert.rejects(
    runtime.interviews.finish(
      identity,
      v.id,
      {
        version: v.version,
        reason: 'user_finished',
        final_answer: { turn_id: turn, text: '提交后的新增内容。' },
      },
      randomUUID(),
    ),
    (e: unknown) => e instanceof ServiceError && e.statusCode === 409,
  );
  const unchanged = await runtime.interviews.read(identity, v.id);
  assert.equal(unchanged.version, v.version);
  assert.equal(unchanged.task_id, oldTask);
  v = await runtime.interviews.finish(
    identity,
    v.id,
    { version: v.version, reason: 'user_finished' },
    randomUUID(),
  );
  assert.equal(v.status, 'completed');
  assert.equal(v.turns[0].revision, 1);
  assert.equal(v.turns[0].answer_text, '第一段回答。');
  assert.equal(
    (await database.pool.query('SELECT status FROM tasks WHERE id=$1', [oldTask])).rows[0].status,
    'cancelled',
  );
});

test('finish without any answer succeeds despite an intervening version update and produces no model tasks', async () => {
  let v = await started();
  const oldVersion = v.version;
  v = await runtime.interviews.pause(identity, v.id, { version: v.version }, randomUUID());
  v = await runtime.interviews.finish(
    identity,
    v.id,
    { version: oldVersion, reason: 'user_finished' },
    randomUUID(),
  );
  const report = await runtime.reports.get(identity, v.id);
  assert.equal(v.status, 'completed');
  assert.equal(report.status, 'ready');
  assert.equal(report.overall_score, null);
  assert.equal(report.summary_status, 'not_applicable');
  assert.equal(report.evaluations.length, 0);
  assert.equal(
    (
      await database.pool.query(
        "SELECT count(*)::int n FROM tasks WHERE payload->>'interview_id'=$1 AND type LIKE 'reports.%'",
        [v.id],
      )
    ).rows[0].n,
    0,
  );
});

test('legacy stored answer revisions remain readable and cannot reopen a submitted question', async () => {
  let v = await started();
  const turn = v.turns[0].id;
  v = await runtime.interviews.answer(
    identity,
    v.id,
    turn,
    { version: v.version, text: '早期版本的回答。', input_mode: 'voice' },
    randomUUID(),
  );
  // Simulate a record persisted before one-submission answers; new APIs cannot create this revision.
  await database.pool.query('UPDATE interview_turns SET revision=2,answer_text=$2 WHERE id=$1', [
    turn,
    '历史已保存的完整回答。',
  ]);
  v = await runtime.interviews.read(identity, v.id);
  assert.equal(v.turns[0].revision, 2);
  assert.equal(v.turns[0].answer_text, '历史已保存的完整回答。');
  await assert.rejects(
    runtime.interviews.answer(
      identity,
      v.id,
      turn,
      { version: v.version, text: '不允许再提交。', input_mode: 'voice' },
      randomUUID(),
    ),
    (e: unknown) => e instanceof ServiceError && e.statusCode === 409,
  );
  v = await runtime.interviews.finish(
    identity,
    v.id,
    { version: v.version, reason: 'user_finished' },
    randomUUID(),
  );
  await drain();
  const report = await runtime.reports.get(identity, v.id);
  assert.equal(report.evaluations.length, 1);
  assert.equal(report.evaluations[0].revision, 2);
  assert.equal(report.evaluations[0].strengths[0].evidence_refs[0].quote, '历史已保存的完整回答。');
});

test('pausing and resuming a pending generation preserves the submitted answer and analysis task', async () => {
  let v = await started();
  const turn = v.turns[0].id;
  v = await runtime.interviews.answer(
    identity,
    v.id,
    turn,
    { version: v.version, text: '原回答内容。', input_mode: 'voice' },
    randomUUID(),
  );
  v = await runtime.interviews.pause(identity, v.id, { version: v.version }, randomUUID());
  const before = (
    await database.pool.query(
      "SELECT id FROM tasks WHERE payload->>'interview_id'=$1 AND type='reports.evaluate.v1' ORDER BY id",
      [v.id],
    )
  ).rows;
  v = await runtime.interviews.resume(identity, v.id, { version: v.version }, randomUUID());
  assert.equal(v.generation_status, 'pending');
  assert.equal(v.turns[0].revision, 1);
  assert.equal(v.turns[0].answer_text, '原回答内容。');
  assert.deepEqual(
    (
      await database.pool.query(
        "SELECT id FROM tasks WHERE payload->>'interview_id'=$1 AND type='reports.evaluate.v1' ORDER BY id",
        [v.id],
      )
    ).rows,
    before,
  );
});
