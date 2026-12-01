import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VideoFrameSampler,
  type SamplingContext,
  type SamplingStatus,
} from '../../code/frontend/features/video-interview/frame-sampler';
import type { VideoAnalysisReport, VideoFrameInput } from '@interviewlab/core';
import { ApiClientError } from '../../code/frontend/lib/api/http';
function fixture() {
  let clock = 0,
    captures = 0,
    reads = 0;
  const context: SamplingContext = {
    turnId: 'turn',
    active: true,
    visible: true,
    cameraReady: true,
  };
  const uploads: VideoFrameInput[] = [],
    statuses: SamplingStatus[] = [];
  const report: VideoAnalysisReport = {
    interview_id: 'id',
    available: true,
    finalized: false,
    samples: [],
    coverage: { total: 0, succeeded: 0, failed: 0, pending: 0, usable: 0 },
    findings: [],
  };
  const deps = {
    context: () => context,
    read: async (_signal: AbortSignal) => {
      reads++;
      return report;
    },
    capture: async () => {
      captures++;
      return 'jpeg';
    },
    upload: async (input: VideoFrameInput, _signal: AbortSignal) => {
      uploads.push(input);
      return { ...input, status: 'succeeded' as const, observation: null, error_code: null };
    },
    status: (s: SamplingStatus) => statuses.push(s),
    now: () => clock,
    uuid: () => `sample-${uploads.length}`,
  };
  const sampler = new VideoFrameSampler(deps);
  return {
    sampler,
    deps,
    context,
    report,
    uploads,
    statuses,
    setClock: (time: number) => (clock = time),
    get captures() {
      return captures;
    },
    get reads() {
      return reads;
    },
  };
}
test('camera uploads are spaced, tied to a question, capped at 3 per turn and do not expose observation feedback during interview', async () => {
  const f = fixture();
  await f.sampler.tick();
  assert.equal(f.uploads.length, 0);
  f.setClock(14999);
  await f.sampler.tick();
  assert.equal(f.captures, 0);
  for (const time of [15000, 30000, 45000, 60000, 75000]) {
    f.setClock(time);
    await f.sampler.tick();
  }
  assert.equal(f.uploads.length, 3);
  assert.equal(f.captures, 3);
  assert.ok(f.uploads.every((i) => i.turn_id === 'turn' && i.consent && i.image_base64 === 'jpeg'));
  assert.equal(new Date(f.uploads[0].captured_at).getTime(), 15000);
  f.context.turnId = 'next';
  await f.sampler.tick();
  assert.equal(f.uploads.length, 4);
  assert.equal(f.uploads[3].turn_id, 'next');
});
test('paused, hidden and disabled camera contexts never capture; restoration does not enqueue missed frames', async () => {
  const f = fixture();
  await f.sampler.tick();
  f.setClock(15000);
  for (const key of ['active', 'visible', 'cameraReady'] as const) {
    f.context[key] = false;
    await f.sampler.tick();
    f.context[key] = true;
  }
  assert.equal(f.captures, 0);
  f.setClock(100000);
  await f.sampler.tick();
  await f.sampler.tick();
  assert.equal(f.captures, 1);
});
test('only one request is in flight and late image encoding cannot upload into another question or after disposal', async () => {
  const f = fixture();
  let release!: (value: string) => void;
  f.deps.capture = () => new Promise((r) => (release = r));
  await f.sampler.tick();
  f.setClock(15000);
  const pending = f.sampler.tick();
  await f.sampler.tick();
  f.context.turnId = 'next';
  release('old-jpeg');
  await pending;
  assert.equal(f.uploads.length, 0);
  const second = f.sampler.tick();
  f.sampler.dispose();
  release('old-jpeg');
  await second;
  assert.equal(f.uploads.length, 0);
});
test('existing budgets and pending server reservations are reconciled before capturing; unavailable providers never receive images', async () => {
  const f = fixture();
  f.report.coverage.total = 30;
  await f.sampler.tick();
  f.setClock(15000);
  await f.sampler.tick();
  assert.equal(f.captures, 0);
  assert.equal(f.statuses.at(-1)?.state, 'limit');
  const pending = fixture();
  pending.report.coverage.pending = 1;
  await pending.sampler.tick();
  pending.setClock(15000);
  await pending.sampler.tick();
  assert.equal(pending.captures, 0);
  assert.equal(pending.reads, 2);
  const unavailable = fixture();
  unavailable.report.available = false;
  await unavailable.sampler.tick();
  unavailable.setClock(60000);
  await unavailable.sampler.tick();
  assert.equal(unavailable.captures, 0);
  assert.equal(unavailable.statuses.at(-1)?.state, 'unavailable');
});
test('abort on consent withdrawal and failure handling do not retry or retain an image queue', async () => {
  const f = fixture();
  let sentSignal: AbortSignal | undefined, release!: (value: any) => void;
  f.deps.upload = async (_input, signal) => {
    sentSignal = signal;
    return new Promise((r) => (release = r));
  };
  await f.sampler.tick();
  f.setClock(15000);
  const upload = f.sampler.tick();
  await new Promise((r) => setImmediate(r));
  assert.ok(sentSignal);
  f.sampler.dispose();
  assert.equal(sentSignal.aborted, true);
  release({ status: 'failed' });
  await upload;
  const length = f.statuses.length;
  f.setClock(90000);
  await f.sampler.tick();
  assert.equal(f.statuses.length, length);
  const failed = fixture();
  failed.deps.upload = async () => {
    throw new ApiClientError(501, {
      code: 'capability_unavailable',
      message: 'disabled',
      request_id: 'test',
      retryable: false,
    });
  };
  await failed.sampler.tick();
  failed.setClock(15000);
  await failed.sampler.tick();
  assert.equal(failed.statuses.at(-1)?.state, 'unavailable');
  failed.setClock(90000);
  await failed.sampler.tick();
  assert.equal(failed.captures, 1);
});
