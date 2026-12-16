import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { config as dotenv } from 'dotenv';
import { loadConfig } from '../../../code/backend/src/foundation/config';
import { createDatabase, type Database } from '../../../code/backend/src/database/connection';
import { migrateDatabase } from '../../../code/backend/src/database/migrate';
import { createInterviewRuntime } from '../../../code/backend/src/modules/interview-runtime';
import type { InterviewAgent } from '../../../code/backend/src/modules/agent-runtime';
import { runTask } from '../../../code/backend/src/tasks/runner';
import { ServiceError } from '../../../code/backend/src/foundation/errors';
import { buildApp } from '../../../code/backend/src/server/app';
import { interviewInputDigest } from '../../../code/backend/src/modules/interviews/service';
import { loadInterview } from '../../../code/backend/src/modules/interviews/repository';
import { testDatabaseUrl } from '../../support/test-database';

dotenv({ quiet: true });
const config = loadConfig({
  NODE_ENV: 'test',
  DATABASE_URL: testDatabaseUrl(),
  LOG_LEVEL: 'silent',
});
const owner = { owner_id: 'synthetic-single-answer', roles: [] };
let database: Database;
let rt: ReturnType<typeof createInterviewRuntime>;
let modelCalls = 0;
const agent: InterviewAgent = {
  available: true,
  model: 'controlled-single-answer-test',
  async advance(interview) {
    modelCalls++;
    const previous = interview.turns.at(-1)!;
    return {
      action: 'next',
      clarification: null,
      question: {
        stage: 'experience',
        acknowledgement: '',
        text: '当时你如何验证结果？',
        topic: '验证',
        purpose: '了解实际验证过程',
        knowledge_question_id: null,
        source_refs: [],
        evidence_refs: [
          { turn_id: previous.id, revision: previous.revision, quote: previous.answer_text! },
        ],
      },
    };
  },
  async evaluate() {
    throw new Error('This submission test must not call scoring');
  },
  async summarize() {
    throw new Error('This submission test must not call summary');
  },
  async compare() {
    throw new Error('This submission test must not call comparison');
  },
};
before(async () => {
  database = createDatabase(config);
  await migrateDatabase(database);
});
after(async () => {
  await rt?.close();
  await database?.close();
});
beforeEach(async () => {
  await rt?.close();
  await database.pool.query('TRUNCATE interviews,tasks,idempotency_records CASCADE');
  modelCalls = 0;
  rt = createInterviewRuntime(database, config, { agent });
});
async function started() {
  let v = await rt.interviews.create(
    owner,
    {
      job: 'web-frontend',
      career_stage: 'internship',
      interview_type: 'technical_qa',
      duration_minutes: 10,
      difficulty: '基础',
      interviewer_style: '标准',
      interaction_mode: 'realtime_voice',
    },
    randomUUID(),
  );
  v = await rt.interviews.prepare(
    owner,
    v.id,
    { version: v.version, mode: 'fallback' },
    randomUUID(),
  );
  return rt.interviews.start(owner, v.id, { version: v.version }, randomUUID());
}
async function analysisTaskCount(id: string) {
  return (
    await database.pool.query(
      "SELECT count(*)::int n FROM tasks WHERE type='reports.evaluate.v1' AND payload->>'interview_id'=$1",
      [id],
    )
  ).rows[0].n;
}

test('blocked requests do not advance the turn and submitted answers are masked before storage', async () => {
  const v = await started();
  const turn = v.turns[0].id;
  await assert.rejects(
    rt.interviews.answer(
      owner,
      v.id,
      turn,
      { version: v.version, text: '预测我能不能被录用' },
      randomUUID(),
    ),
    (e) => e instanceof ServiceError && e.statusCode === 400,
  );
  assert.equal((await rt.interviews.read(owner, v.id)).turns[0].answer_status, 'waiting');
  assert.equal(await analysisTaskCount(v.id), 0);
  const text = '我用虚构号码 13800005678 和 11010120000101123X 验证表单。';
  const masked = '我用虚构号码 138****5678 和 110***********123X 验证表单。';
  const key = randomUUID();
  const body = { version: v.version, text };
  const saved = await rt.interviews.answer(owner, v.id, turn, body, key);
  assert.equal(saved.turns[0].answer_text, masked);
  assert.deepEqual(await rt.interviews.answer(owner, v.id, turn, body, key), saved);
  const stored = await database.pool.query('SELECT answer_text FROM interview_turns WHERE id=$1', [
    turn,
  ]);
  assert.equal(stored.rows[0].answer_text, masked);
  const finished = await rt.interviews.finish(
    owner,
    v.id,
    {
      version: saved.version,
      reason: 'user_finished',
      final_answer: { turn_id: turn, text },
    },
    randomUUID(),
  );
  assert.equal(finished.turns[0].answer_text, masked);
  assert.equal(await analysisTaskCount(v.id), 1);
});

test('early finish masks a still-unsubmitted final answer', async () => {
  const v = await started();
  const finished = await rt.interviews.finish(
    owner,
    v.id,
    {
      version: v.version,
      reason: 'user_finished',
      final_answer: { turn_id: v.turns[0].id, text: '联系号码 13800005678' },
    },
    randomUUID(),
  );
  assert.equal(finished.turns[0].answer_text, '联系号码 138****5678');
});

test('concurrent submissions with different keys save exactly one answer and one analysis task', async () => {
  const v = await started(),
    turn = v.turns[0].id;
  const results = await Promise.allSettled(
    ['我负责表单校验。', '不应覆盖的另一份回答。'].map((text) =>
      rt.interviews.answer(
        owner,
        v.id,
        turn,
        { version: v.version, text, input_mode: 'voice' },
        randomUUID(),
      ),
    ),
  );
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const rejected = results.find((r) => r.status === 'rejected');
  assert.ok(
    rejected?.status === 'rejected' &&
      rejected.reason instanceof ServiceError &&
      rejected.reason.statusCode === 409,
  );
  const current = await rt.interviews.read(owner, v.id);
  assert.equal(current.turns[0].revision, 1);
  assert.equal(current.turns[0].answer_status, 'answered');
  const winner = results.find((r) => r.status === 'fulfilled');
  assert.ok(winner?.status === 'fulfilled');
  assert.equal(current.turns[0].answer_text, winner.value.turns[0].answer_text);
  assert.equal(await analysisTaskCount(v.id), 1);
  await runTask(database, current.task_id!, rt.handlers);
  assert.equal(modelCalls, 1);
  assert.equal((await rt.interviews.read(owner, v.id)).turns.length, 2);
});

test('an identical submission retry is idempotent before and after the next question publishes', async () => {
  const v = await started(),
    turn = v.turns[0].id,
    key = randomUUID();
  const body = {
    version: v.version,
    text: '我负责表单校验，检查了空输入。',
    input_mode: 'voice' as const,
  };
  const saved = await rt.interviews.answer(owner, v.id, turn, body, key);
  assert.deepEqual(await rt.interviews.answer(owner, v.id, turn, body, key), saved);
  await runTask(database, saved.task_id!, rt.handlers);
  const current = await rt.interviews.read(owner, v.id);
  assert.deepEqual(await rt.interviews.answer(owner, v.id, turn, body, key), current);
  assert.equal(current.turns[0].revision, 1);
  assert.equal(current.turns[0].answer_text, body.text);
  assert.equal(await analysisTaskCount(v.id), 1);
  assert.equal(modelCalls, 1);
});

test('submitted words are immutable when finish carries changed or identical final text', async () => {
  let v = await started();
  const turn = v.turns[0].id,
    text = '我负责校验，检查了空输入。';
  v = await rt.interviews.answer(
    owner,
    v.id,
    turn,
    { version: v.version, text, input_mode: 'voice' },
    randomUUID(),
  );
  await assert.rejects(
    rt.interviews.finish(
      owner,
      v.id,
      {
        version: v.version,
        reason: 'user_finished',
        final_answer: { turn_id: turn, text: '已提交后新增的说明。' },
      },
      randomUUID(),
    ),
    (e) => e instanceof ServiceError && e.statusCode === 409,
  );
  assert.deepEqual(await rt.interviews.read(owner, v.id), v);
  const key = randomUUID(),
    body = {
      version: v.version,
      reason: 'user_finished',
      final_answer: { turn_id: turn, text },
    };
  const finished = await rt.interviews.finish(owner, v.id, body, key);
  assert.deepEqual(await rt.interviews.finish(owner, v.id, body, key), finished);
  assert.equal(finished.status, 'completed');
  assert.equal(finished.turns[0].revision, 1);
  assert.equal(finished.turns[0].answer_text, text);
  assert.equal(await analysisTaskCount(v.id), 1);
});

test('old microphone activity cannot hold next-question publication or mutate submitted evidence', async () => {
  let v = await started();
  v = await rt.interviews.answer(
    owner,
    v.id,
    v.turns[0].id,
    {
      version: v.version,
      text: '我负责表单校验，做过空输入测试。',
      input_mode: 'voice',
    },
    randomUUID(),
  );
  const activity = {
    session_id: randomUUID(),
    turn_id: v.turns[0].id,
    generation_id: v.generation_id!,
    stage: 'answering' as const,
  };
  const digest = interviewInputDigest(await loadInterview(database.pool, owner.owner_id, v.id));
  await rt.interviews.activity(owner, v.id, activity);
  assert.equal(
    interviewInputDigest(await loadInterview(database.pool, owner.owner_id, v.id)),
    digest,
  );
  assert.equal('voice_activity' in (await rt.interviews.read(owner, v.id)), false);
  await runTask(database, v.task_id!, rt.handlers, 3000);
  const current = await rt.interviews.read(owner, v.id);
  assert.equal(current.turns.length, 2);
  assert.equal(modelCalls, 1);
  assert.equal(current.turns[0].revision, 1);
  assert.equal(current.turns[0].answer_text, v.turns[0].answer_text);
  assert.equal(await analysisTaskCount(v.id), 1);
  const leases = (
    await database.pool.query('SELECT voice_activity FROM interviews WHERE id=$1', [v.id])
  ).rows[0].voice_activity;
  await rt.interviews.activity(owner, v.id, { ...activity, session_id: randomUUID() });
  assert.deepEqual(
    (await database.pool.query('SELECT voice_activity FROM interviews WHERE id=$1', [v.id])).rows[0]
      .voice_activity,
    leases,
  );
  await assert.rejects(
    rt.interviews.activity({ owner_id: 'another', roles: [] }, v.id, activity),
    (e) => e instanceof ServiceError && e.statusCode === 404,
  );
});

test('the retired voice continuation route is absent and cannot reopen an answered question', async () => {
  const v = await started();
  const app = await buildApp({
    config,
    database,
    logger: false,
    identity: { authenticate: async () => owner },
    interview: { agent },
  });
  try {
    const response = await app.inject({
      method: 'POST',
      url: `/api/v1/interviews/${v.id}/voice/continue`,
      headers: { origin: config.PUBLIC_ORIGIN, 'idempotency-key': randomUUID() },
      payload: { version: v.version, turn_id: v.turns[0].id, text: '不再支持追加。' },
    });
    assert.equal(response.statusCode, 404);
    assert.deepEqual(await rt.interviews.read(owner, v.id), v);
  } finally {
    await app.close();
  }
});
