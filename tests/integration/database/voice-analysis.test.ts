import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { config as dotenv } from 'dotenv';
import { VoiceStatistics } from '@interviewlab/core';
import { testDatabaseUrl } from '../../support/test-database';
import { loadConfig } from '../../../code/backend/src/foundation/config';
import { createDatabase } from '../../../code/backend/src/database/connection';
import { migrateDatabase } from '../../../code/backend/src/database/migrate';
import { buildApp } from '../../../code/backend/src/server/app';
import {
  newInterviewState,
  saveInterview,
} from '../../../code/backend/src/modules/interviews/repository';
import { recordVoiceObservation } from '../../../code/backend/src/modules/interviews/voice/observations';
dotenv({ quiet: true });
test('voice observations deduplicate cumulative snapshots, aggregate supplements, hide ongoing feedback and enforce ownership', async () => {
  const config = loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: testDatabaseUrl(),
    PUBLIC_ORIGIN: 'http://127.0.0.1:3000',
  });
  const database = createDatabase(config),
    owner = randomUUID();
  const identity = { owner_id: owner, roles: [] };
  let principal = owner;
  const state = newInterviewState(owner, {
    job: 'web-frontend',
    career_stage: 'internship',
    interview_type: 'technical_qa',
    difficulty: '基础',
    duration_minutes: 10,
    interviewer_style: '标准',
    interaction_mode: 'realtime_video',
  });
  state.snapshot = {
    job_title: '前端',
    knowledge: { content_version: 'test', questions: [], sources: [], missing_reason: '合成测试' },
    prompt_version: 'test',
    rubric_version: 'test',
    model: 'controlled-model',
  };
  state.view.status = 'in_progress';
  state.view.started_at = new Date(Date.now() - 30000).toISOString();
  const turn = randomUUID();
  state.view.turns.push({
    id: turn,
    text: '介绍项目',
    topic: '项目',
    purpose: '了解经历',
    source_refs: [],
    evidence_refs: [],
    knowledge_question_id: null,
    generation_id: randomUUID(),
    main_question_index: 1,
    follow_up_index: 0,
    presented_at: null,
    answer_status: 'answered',
    answer_text: '测试补充',
    revision: 2,
    input_mode: 'voice',
    answered_at: new Date().toISOString(),
  });
  const app = await buildApp({
    config,
    database,
    logger: false,
    identity: { authenticate: async () => ({ owner_id: principal, roles: [] }) },
  });
  const url = `/api/v1/interviews/${state.view.id}/voice-analysis`;
  try {
    await migrateDatabase(database);
    await saveInterview(database.pool, state);
    const stats = new VoiceStatistics();
    stats.add(0.1, 3200, 0, 0);
    const captureId = randomUUID();
    const initial = stats.snapshot(captureId, 1, '测', false);
    await recordVoiceObservation(database, identity, state.view.id, turn, initial);
    stats.add(0.1, 3200, 0, 200);
    const final = stats.snapshot(captureId, 2, '测试', true);
    await recordVoiceObservation(database, identity, state.view.id, turn, final);
    await recordVoiceObservation(database, identity, state.view.id, turn, initial);
    await recordVoiceObservation(database, identity, state.view.id, turn, final);
    let response = await app.inject({ url });
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(response.json().status, 'collecting');
    const feedbackUrl = `/api/v1/interviews/${state.view.id}/delivery-feedback`;
    const ongoingFeedback = (await app.inject({ url: feedbackUrl })).json();
    assert.equal(ongoingFeedback.status, 'collecting');
    assert.deepEqual(ongoingFeedback.recommendations, []);
    assert.equal(response.json().metrics, null);
    assert.deepEqual(response.json().turns, []);
    state.view.status = 'completed';
    state.view.ended_at = new Date().toISOString();
    await saveInterview(database.pool, state);
    response = await app.inject({ url });
    assert.equal(response.json().status, 'partial');
    assert.equal(response.json().metrics.speaking_duration_ms, 400);
    assert.equal(response.json().coverage.partial_turns, 1);
    const supplement = new VoiceStatistics();
    supplement.add(0.1, 3200, 0, 0);
    await recordVoiceObservation(
      database,
      identity,
      state.view.id,
      turn,
      supplement.snapshot(randomUUID(), 1, '补充', true),
    );
    const complete = (await app.inject({ url })).json();
    assert.equal(complete.status, 'ready');
    assert.equal(complete.pending, false);
    assert.equal(complete.metrics.speaking_duration_ms, 600);
    assert.equal(complete.metrics.observed_text_chars, 4);
    assert.equal(complete.turns[0].answer_revision, 2);
    const requestReport = await app.inject({
      method: 'POST',
      url: `/api/v1/interviews/${state.view.id}/report`,
      headers: { origin: config.PUBLIC_ORIGIN, 'idempotency-key': randomUUID() },
      payload: { version: state.view.version },
    });
    assert.ok([200, 202].includes(requestReport.statusCode), requestReport.body);
    const contentReport = await app.inject({ url: `/api/v1/interviews/${state.view.id}/report` });
    assert.equal(contentReport.statusCode, 200, contentReport.body);
    assert.deepEqual(contentReport.json().voice_analysis, complete);
    const feedback = await app.inject({ url: feedbackUrl });
    assert.equal(feedback.statusCode, 200, feedback.body);
    assert.deepEqual(contentReport.json().delivery_feedback, feedback.json());
    assert.ok(feedback.json().practice_guides.length > 0);
    const rows = await database.pool.query(
      "SELECT content FROM interview_events WHERE interview_id=$1 AND type='voice_observation'",
      [state.view.id],
    );
    assert.equal(rows.rowCount, 2);
    assert.equal(
      rows.rows.some((r) => /测试|audio|pcm|base64/.test(r.content)),
      false,
    );
    principal = randomUUID();
    assert.equal((await app.inject({ url })).statusCode, 404);
    assert.equal((await app.inject({ url: feedbackUrl })).statusCode, 404);
    await assert.rejects(
      recordVoiceObservation(
        database,
        { owner_id: principal, roles: [] },
        state.view.id,
        turn,
        final,
      ),
    );
    principal = owner;
    await database.pool.query('UPDATE interviews SET deleted_at=now() WHERE id=$1', [
      state.view.id,
    ]);
    assert.equal((await app.inject({ url })).statusCode, 404);
    assert.equal((await app.inject({ url: feedbackUrl })).statusCode, 404);
    await assert.rejects(recordVoiceObservation(database, identity, state.view.id, turn, final));
  } finally {
    await app.close();
    await database.pool.query('DELETE FROM interviews WHERE id=$1', [state.view.id]);
    await database.close();
  }
});
