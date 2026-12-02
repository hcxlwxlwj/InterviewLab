import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { config as dotenv } from 'dotenv';
import { testDatabaseUrl } from '../../support/test-database';
import { loadConfig } from '../../../code/backend/src/foundation/config';
import { createDatabase } from '../../../code/backend/src/database/connection';
import { migrateDatabase } from '../../../code/backend/src/database/migrate';
import { buildApp } from '../../../code/backend/src/server/app';
import {
  newInterviewState,
  saveInterview,
} from '../../../code/backend/src/modules/interviews/repository';
import type { VideoFrameInput } from '@interviewlab/core';
dotenv({ quiet: true });
// A JPEG SOF fixture sufficient for metadata validation; the injected provider controls pixels.
const image = Buffer.from([
  255, 216, 255, 192, 0, 11, 8, 0, 1, 0, 1, 1, 1, 17, 0, 255, 217,
]).toString('base64');
test('video endpoints preserve privacy, deduplicate, recover failures, reject cross-user access and discard deleted results', async () => {
  const config = loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: testDatabaseUrl(),
    PUBLIC_ORIGIN: 'http://127.0.0.1:3000',
  });
  const database = createDatabase(config),
    owner = randomUUID();
  let principal = owner,
    calls = 0,
    fail = false,
    removeDuringAnalysis = false;
  let entered!: () => void, release!: () => void;
  let block = false;
  let wait = new Promise<void>((r) => (release = r));
  const started = new Promise<void>((r) => (entered = r));
  const state = newInterviewState(owner, {
    job: 'web-frontend',
    career_stage: 'internship',
    interview_type: 'technical_qa',
    difficulty: '基础',
    duration_minutes: 10,
    interviewer_style: '标准',
    interaction_mode: 'realtime_video',
  });
  state.view.status = 'in_progress';
  state.view.started_at = new Date(Date.now() - 30000).toISOString();
  const turn = randomUUID();
  state.view.turns.push({
    id: turn,
    text: '请介绍项目',
    topic: '项目',
    purpose: '了解经历',
    source_refs: [],
    evidence_refs: [],
    knowledge_question_id: null,
    generation_id: randomUUID(),
    main_question_index: 1,
    follow_up_index: 0,
    presented_at: null,
    answer_status: 'waiting',
    answer_text: null,
    revision: 0,
    input_mode: 'voice',
    answered_at: null,
  });
  const app = await buildApp({
    config,
    database,
    logger: false,
    identity: { authenticate: async () => ({ owner_id: principal, roles: [] }) },
    interview: {
      videoAnalyzer: {
        available: true,
        async analyze() {
          calls++;
          if (block) {
            entered();
            await wait;
          }
          if (fail) throw new Error('private provider data');
          if (removeDuringAnalysis)
            await database.pool.query('UPDATE interviews SET deleted_at=now() WHERE id=$1', [
              state.view.id,
            ]);
          return { quality: 'usable', head_direction: 'down', framing: 'centered' };
        },
      },
    },
  });
  const url = `/api/v1/interviews/${state.view.id}/video-analysis`;
  const submit = (input: VideoFrameInput, key = input.sample_id) =>
    app.inject({
      method: 'POST',
      url: url + '/frames',
      headers: { origin: config.PUBLIC_ORIGIN, 'idempotency-key': key },
      payload: input,
    });
  try {
    await migrateDatabase(database);
    await saveInterview(database.pool, state);
    const input: VideoFrameInput = {
      sample_id: randomUUID(),
      turn_id: turn,
      captured_at: new Date(Date.now() - 20000).toISOString(),
      consent: true,
      image_base64: image,
    };
    let response = await submit(input);
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(response.json().status, 'succeeded');
    assert.equal(response.json().observation, null);
    response = await submit(input);
    assert.equal(response.statusCode, 200);
    assert.equal(calls, 1);
    assert.equal(
      (await submit({ ...input, captured_at: new Date().toISOString() })).statusCode,
      409,
    );
    principal = randomUUID();
    assert.equal((await app.inject({ url })).statusCode, 404);
    assert.equal((await submit(input)).statusCode, 404);
    principal = owner;
    const second = {
      ...input,
      sample_id: randomUUID(),
      captured_at: new Date(Date.now() - 10000).toISOString(),
    };
    fail = true;
    response = await submit(second);
    assert.equal(response.json().status, 'failed');
    assert.equal(response.json().error_code, 'vision_analysis_failed');
    fail = false;
    response = await submit(second);
    assert.equal(response.json().status, 'succeeded');
    const third = { ...input, sample_id: randomUUID(), captured_at: new Date().toISOString() };
    block = true;
    const pending = submit(third);
    await started;
    assert.equal((await submit(third)).statusCode, 202);
    assert.equal((await submit({ ...third, sample_id: randomUUID() })).statusCode, 409);
    release();
    await pending;
    block = false;
    const overBudget = await submit({ ...third, sample_id: randomUUID() });
    assert.equal(overBudget.statusCode, 409);
    assert.equal(overBudget.json().code, 'budget_exceeded');
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: url + '/frames',
          headers: { origin: 'http://untrusted.test', 'idempotency-key': randomUUID() },
          payload: input,
        })
      ).statusCode,
      403,
    );
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: url + '/frames',
          headers: { origin: config.PUBLIC_ORIGIN, 'idempotency-key': randomUUID() },
          payload: { ...input, consent: false },
        })
      ).statusCode,
      400,
    );

    const columns = await database.pool.query(
      "SELECT column_name FROM information_schema.columns WHERE table_name='interview_video_frames'",
    );
    assert.equal(
      columns.rows.some((r) => /image|base64|jpeg/.test(r.column_name)),
      false,
    );
    await database.pool.query("UPDATE interviews SET status='completed' WHERE id=$1", [
      state.view.id,
    ]);
    const report = (await app.inject({ url })).json();
    assert.equal(report.finalized, true);
    assert.equal(report.coverage.succeeded, 3);
    assert.equal(report.findings[0].code, 'head_down');
    assert.equal(report.samples[0].observation.head_direction, 'down');
    const feedbackResponse = await app.inject({
      url: `/api/v1/interviews/${state.view.id}/delivery-feedback`,
    });
    assert.equal(feedbackResponse.statusCode, 200, feedbackResponse.body);
    const feedback = feedbackResponse.json();
    assert.ok(feedback.recommendations.some((r: { id: string }) => r.id === 'video:head_down'));
    assert.ok(feedback.sources.some((s: { id: string }) => s.id === 'video-princeton'));
    assert.equal((await submit({ ...third, sample_id: randomUUID() })).statusCode, 409);
    // A second session verifies that late output cannot restore a deleted session's observations.
    await database.pool.query("UPDATE interviews SET status='in_progress' WHERE id=$1", [
      state.view.id,
    ]);
    await database.pool.query('DELETE FROM interview_video_frames WHERE interview_id=$1', [
      state.view.id,
    ]);
    removeDuringAnalysis = true;
    assert.equal((await submit({ ...third, sample_id: randomUUID() })).statusCode, 404);
    const late = await database.pool.query(
      'SELECT observation FROM interview_video_frames WHERE interview_id=$1',
      [state.view.id],
    );
    assert.equal(late.rows[0].observation, null);
  } finally {
    release();
    await app.close();
    await database.pool.query('DELETE FROM interviews WHERE id=$1', [state.view.id]);
    await database.close();
  }
});
