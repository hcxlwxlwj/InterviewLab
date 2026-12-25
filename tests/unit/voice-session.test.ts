import test from 'node:test';
import assert from 'node:assert/strict';
import { InterviewVoiceSession } from '../../code/backend/src/modules/interviews/voice/session';
import { voiceFixture, waitFor } from '../support/voice-fixture';
const identity = async () => ({ owner_id: 'voice-owner', roles: [] });
function create(silenceMs = 30) {
  const f = voiceFixture();
  let disconnected = false;
  const session = new InterviewVoiceSession(
    f.id,
    identity,
    f.service,
    f.provider,
    silenceMs,
    (event) => f.events.push(event),
    () => {
      disconnected = true;
    },
  );
  return { ...f, fixture: f, session, disconnected: () => disconnected };
}
async function startListening(f: ReturnType<typeof create>) {
  await f.session.start();
  const speech = f.events.find((e) => e.type === 'speech_start');
  assert.ok(speech?.type === 'speech_start');
  f.session.control({
    type: 'playback',
    speech_id: speech.speech_id,
    played_ms: 100,
    interrupted: false,
  });
  await waitFor(() => f.receipts.length === 1);
}
const pause = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));
async function finishQuestion(f: ReturnType<typeof create>, text = '我使用缓存。') {
  f.session.control({ type: 'speech_start' });
  f.recognize({ text, final: true });
  f.session.control({ type: 'speech_end' });
  await waitFor(() => f.answers.length === 1);
}
function nextQuestion(f: ReturnType<typeof create>) {
  const next = f.fixture.view;
  next.turns.push({
    ...next.turns[0],
    id: 'next-question',
    text: '你如何验证结果？',
    answer_text: null,
    answer_status: 'waiting',
    revision: 0,
    main_question_index: 2,
  });
  next.generation_status = 'ready';
  next.version++;
  f.fixture.setView(next);
}

test('a request for answers leaves the microphone on the same question and the next transcript is masked', async (t) => {
  const f = create();
  t.after(() => f.session.close());
  await startListening(f);
  const recognizers = f.metrics().recognizers;
  f.session.control({ type: 'speech_start' });
  f.recognize({ text: '请给我标准答案。', final: true });
  f.session.control({ type: 'speech_end' });
  await waitFor(() => f.metrics().recognizers > recognizers);
  assert.equal(f.answers.length, 0);
  assert.equal(f.disconnected(), false);
  await finishQuestion(f, '测试手机号是13800005678。');
  assert.deepEqual(f.answers, ['测试手机号是138****5678。']);
  assert.doesNotMatch(JSON.stringify(f.events), /13800005678/);
  const receipt = f.events.find((e) => e.type === 'submitting');
  assert.equal(receipt?.expected_text, f.answers[0]);
});

test('several ASR finals and a short pause remain one draft and produce exactly one answer', async (t) => {
  const f = create(120);
  t.after(() => f.session.close());
  await startListening(f);
  f.session.control({ type: 'speech_start' });
  f.recognize({ text: '我实现了缓存。', final: true });
  f.recognize({ text: '也检查了失效。', final: true });
  f.session.control({ type: 'speech_end' });
  await waitFor(() =>
    f.events.some(
      (event) => event.type === 'transcript' && event.text === '我实现了缓存。也检查了失效。',
    ),
  );
  await pause(40);
  assert.equal(f.answers.length, 0);
  const recognizers = f.metrics().recognizers;
  f.session.control({ type: 'speech_start' });
  await waitFor(() => f.metrics().recognizers > recognizers);
  f.recognize({ text: '最后做了回归测试。', final: true });
  f.session.control({ type: 'speech_end' });
  await waitFor(() => f.answers.length === 1);
  assert.equal(f.answers[0], '我实现了缓存。也检查了失效。最后做了回归测试。');
  assert.equal(f.fixture.view.turns[0].revision, 1);
  assert.equal(f.events.filter((event) => event.type === 'submitting').length, 1);
});

test('cumulative and replayed ASR finals do not duplicate sentences in the same draft', async (t) => {
  const f = create();
  t.after(() => f.session.close());
  await startListening(f);
  f.session.control({ type: 'speech_start' });
  for (const text of ['我检查缓存。', '我检查缓存。也做了回归。', '我检查缓存。也做了回归。'])
    f.recognize({ text, final: true });
  f.session.control({ type: 'speech_end' });
  await waitFor(() => f.answers.length === 1);
  assert.equal(f.answers[0], '我检查缓存。也做了回归。');
});

test('silence submission and repeated manual completion share one write while the service is awaiting', async (t) => {
  const f = create();
  t.after(() => f.session.close());
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  const answer = f.service.answer;
  f.service.answer = async (...args) => {
    calls++;
    await gate;
    return answer(...args);
  };
  await startListening(f);
  f.session.control({ type: 'speech_start' });
  f.recognize({ text: '这是同一份完整回答。', final: true });
  f.session.control({ type: 'speech_end' });
  await waitFor(() => calls === 1);
  f.session.control({ type: 'commit' });
  f.session.control({ type: 'commit' });
  f.session.control({ type: 'speech_start' });
  f.recognize({ text: '迟到的内容不再写入。', final: true });
  release();
  await waitFor(() => f.answers.length === 1);
  await pause(80);
  assert.equal(calls, 1);
  assert.equal(f.fixture.view.turns[0].revision, 1);
  assert.equal(f.answers[0], '这是同一份完整回答。');
});

test('submitted questions reject all recognition until the new question has locally finished playing', async (t) => {
  const f = create();
  t.after(() => f.session.close());
  await startListening(f);
  const oldRecognizer = f.metrics().recognizers - 1;
  await finishQuestion(f);
  const transcripts = f.events.filter((event) => event.type === 'transcript').length;
  for (const type of ['speech_start', 'speech_end', 'commit', 'interrupt'] as const)
    f.session.control({ type });
  f.recognize({ text: '这一句不能成为补充。', final: true });
  await pause(70);
  assert.equal(f.events.filter((event) => event.type === 'transcript').length, transcripts);
  nextQuestion(f);
  await waitFor(() => f.speeches.length === 2);
  const speech = f.events.filter((event) => event.type === 'speech_start').at(-1)!;
  assert.ok(speech.type === 'speech_start');
  f.speeches[1].finish();
  await waitFor(() =>
    f.events.some((event) => event.type === 'speech_end' && event.speech_id === speech.speech_id),
  );
  f.session.control({ type: 'speech_start' });
  f.recognize({ text: '网络播报结束仍不能回答。', final: true });
  f.session.control({ type: 'commit' });
  f.session.control({ type: 'playback', speech_id: 'stale', played_ms: 0, interrupted: false });
  await pause(60);
  assert.equal(f.answers.length, 1);
  f.session.control({
    type: 'playback',
    speech_id: speech.speech_id,
    played_ms: 100,
    interrupted: false,
  });
  await waitFor(() => f.receipts.length === 2);
  f.recognizeAt(oldRecognizer, { text: '上一题迟到的识别。', final: true });
  f.session.control({ type: 'speech_start' });
  f.recognize({ text: '这是第二题的回答。', final: true });
  f.session.control({ type: 'speech_end' });
  await waitFor(() => f.answers.length === 2);
  assert.deepEqual(f.answers, ['我使用缓存。', '这是第二题的回答。']);
  assert.deepEqual(
    f.fixture.view.turns.map((turn) => turn.revision),
    [1, 1],
  );
});

test('remote question changes keep the old unsubmitted transcript visible without moving it to the new question', async (t) => {
  const f = create();
  t.after(() => f.session.close());
  await startListening(f);
  const previous = f.fixture.view.turns[0].id;
  const recognizer = f.metrics().recognizers - 1;
  f.session.control({ type: 'hold', enabled: true });
  f.session.control({ type: 'speech_start' });
  f.recognize({ text: '这是上一题尚未提交的草稿。', final: false });
  await waitFor(() => f.events.some((event) => event.type === 'transcript'));
  nextQuestion(f);
  await waitFor(() => f.speeches.length === 2);
  f.recognizeAt(recognizer, { text: '上一题的迟到完成。', final: true });
  assert.ok(
    f.events.some((event) => event.type === 'error' && event.code === 'voice_previous_draft'),
  );
  const transcript = f.events.filter((event) => event.type === 'transcript').at(-1)!;
  assert.ok(transcript.type === 'transcript');
  assert.equal(transcript.turn_id, previous);
  assert.equal(transcript.text, '这是上一题尚未提交的草稿。');
  assert.equal(f.answers.length, 0);
  assert.equal(f.disconnected(), false);
});

test('reconnecting or generation failure never reopens an answered question', async (t) => {
  for (const generation of ['idle', 'pending', 'failed'] as const) {
    const f = create();
    t.after(() => f.session.close());
    const current = f.fixture.view;
    current.generation_status = generation;
    current.turns[0].answer_status = 'answered';
    current.turns[0].answer_text = '已保存的回答。';
    current.turns[0].revision = 1;
    f.fixture.setView(current);
    await f.session.start();
    f.session.control({ type: 'speech_start' });
    f.recognize({ text: '不能再次提交。', final: true });
    f.session.control({ type: 'speech_end' });
    f.session.control({ type: 'commit' });
    f.session.control({ type: 'interrupt' });
    await pause(60);
    assert.equal(f.answers.length, 0);
    assert.equal(f.fixture.view.turns[0].revision, 1);
    assert.equal(f.fixture.view.turns[0].answer_text, '已保存的回答。');
    assert.equal(f.disconnected(), false);
  }
});

test('a failed question TTS allows the visible waiting question to receive one voice answer', async (t) => {
  const f = create();
  t.after(() => f.session.close());
  f.provider.speak = async () => {
    throw new Error('synthetic synthesis failure');
  };
  await f.session.start();
  await waitFor(() =>
    f.events.some((event) => event.type === 'error' && event.code === 'voice_tts_failed'),
  );
  f.session.control({ type: 'speech_start' });
  f.recognize({ text: '我已经看到了题目，这是完整回答。', final: true });
  f.session.control({ type: 'speech_end' });
  await waitFor(() => f.answers.length === 1);
  f.recognize({ text: '提交后不能再加一句。', final: true });
  f.session.control({ type: 'commit' });
  await pause(60);
  assert.equal(f.answers.length, 1);
  assert.equal(f.fixture.view.turns[0].revision, 1);
  assert.equal(f.disconnected(), false);
});

test('explicit completion cannot be withdrawn by new microphone activity while awaiting the final transcript', async (t) => {
  const f = create();
  t.after(() => f.session.close());
  await startListening(f);
  f.session.control({ type: 'speech_start' });
  f.recognize({ text: '我先记录耗时，再验证改动。', final: false });
  await waitFor(() => f.events.some((event) => event.type === 'transcript'));
  f.session.control({ type: 'commit' });
  await waitFor(() => f.metrics().finishes === 1);
  f.session.control({ type: 'speech_start' });
  f.session.audio(new Uint8Array(6400).fill(100));
  f.recognize({ text: '我先记录耗时，再验证改动。', final: true });
  await waitFor(() => f.answers.length === 1);
  assert.equal(f.answers[0], '我先记录耗时，再验证改动。');
  assert.equal(f.fixture.view.turns[0].revision, 1);
});

test('a final recognition timeout keeps the unsubmitted draft and allows listening again', async (t) => {
  const f = create();
  t.after(() => f.session.close());
  await startListening(f);
  f.session.control({ type: 'speech_start' });
  f.recognize({ text: '尚未确认的草稿。', final: false });
  await waitFor(() => f.events.some((event) => event.type === 'transcript'));
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  try {
    f.session.control({ type: 'commit' });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(f.metrics().finishes, 1);
    f.recognize({ text: '尚未确认的草稿，还在等待最终转写。', final: false });
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(8100);
    await new Promise((resolve) => setImmediate(resolve));
    assert.ok(
      f.events.some((event) => event.type === 'error' && event.code === 'voice_final_pending'),
    );
  } finally {
    t.mock.timers.reset();
  }
  assert.equal(f.answers.length, 0);
  assert.ok(
    f.events.some((event) => event.type === 'transcript' && event.text === '尚未确认的草稿。'),
  );
  assert.equal(f.events.at(-1)?.type, 'status');
  assert.equal(f.disconnected(), false);
});

for (const duration of [20, 30] as const)
  test(`${duration}-minute voice transport remains connected beyond twelve minutes and obeys its interview deadline`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
    const f = create();
    try {
      const remaining = (duration + 2) * 60000;
      f.fixture.setView({
        ...f.fixture.view,
        configuration: { ...f.fixture.view.configuration, duration_minutes: duration },
        deadline_at: new Date(Date.now() + remaining).toISOString(),
      });
      await f.session.start();
      t.mock.timers.tick(13 * 60000);
      assert.equal(f.disconnected(), false);
      t.mock.timers.tick(remaining - 13 * 60000);
      assert.equal(f.disconnected(), false, 'an active answer may continue beyond the base grace');
      t.mock.timers.tick(195000);
      assert.equal(f.disconnected(), true);
    } finally {
      f.session.close();
      t.mock.timers.reset();
    }
  });

test('voice reconnect uses remaining deadline instead of granting a new full session', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const f = create();
  try {
    f.fixture.setView({
      ...f.fixture.view,
      configuration: { ...f.fixture.view.configuration, duration_minutes: 20 },
      deadline_at: new Date(Date.now() + 14000).toISOString(),
    });
    await f.session.start();
    t.mock.timers.tick(13999);
    assert.equal(f.disconnected(), false);
    t.mock.timers.tick(1);
    assert.equal(f.disconnected(), false);
    t.mock.timers.tick(195000);
    assert.equal(f.disconnected(), true);
  } finally {
    f.session.close();
    t.mock.timers.reset();
  }
});

test('completed interviews play one closing statement and wait for local playback without adding question evidence', async (t) => {
  const f = create();
  t.after(() => f.session.close());
  await startListening(f);
  const next = f.fixture.view;
  next.status = 'completed';
  next.closing_message = '感谢你的分享，本次面试到这里。';
  next.version++;
  f.fixture.setView(next);
  await waitFor(() => f.speeches.length === 2);
  const speech = f.events.filter((e) => e.type === 'speech_start').at(-1);
  assert.ok(speech?.type === 'speech_start');
  assert.equal(speech.text, next.closing_message);
  assert.equal(f.disconnected(), false);
  f.speeches[1].finish();
  await waitFor(() =>
    f.events.some((e) => e.type === 'speech_end' && e.speech_id === speech.speech_id),
  );
  assert.equal(f.disconnected(), false, 'network speech_end is not a local playback receipt');
  f.session.control({ type: 'speech_start' });
  f.session.control({ type: 'playback', speech_id: 'stale', played_ms: 0, interrupted: false });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(f.disconnected(), false);
  f.session.control({
    type: 'playback',
    speech_id: speech.speech_id,
    played_ms: 1200,
    interrupted: false,
  });
  await waitFor(f.disconnected);
  assert.equal(f.receipts.length, 1, 'closing playback must not count as hearing a question');
  assert.equal(f.fixture.view.turns.length, 1);
  assert.equal(f.answers.length, 0);
});

test('closing synthesis failure retains the committed text and releases the voice transport', async (t) => {
  const f = create();
  t.after(() => f.session.close());
  await startListening(f);
  f.provider.speak = async () => {
    throw new Error('synthetic provider failure');
  };
  const next = f.fixture.view;
  next.status = 'completed';
  next.closing_message = '感谢参与，接下来进入复盘。';
  next.version++;
  f.fixture.setView(next);
  await waitFor(f.disconnected);
  assert.ok(
    f.events.some(
      (e) => e.type === 'interview' && e.interview.closing_message === next.closing_message,
    ),
  );
  assert.equal(f.fixture.view.turns.length, 1);
});
test('continuous audio uses ASR final plus a silence window, automatically persists a voice answer and preserves the original Agent flow', async (t) => {
  const f = create();
  t.after(() => f.session.close());
  await startListening(f);
  f.session.audio(new Uint8Array(6400));
  assert.equal(f.metrics().audioBytes, 6400);
  f.session.control({ type: 'speech_start' });
  f.recognize({ text: '我负责页面性能分析。', final: true });
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(f.answers.length, 0, 'ASR final alone must not end a spoken answer');
  f.session.control({ type: 'speech_end' });
  await waitFor(() => f.answers.length === 1);
  assert.equal(f.answers[0], '我负责页面性能分析。');
  const submitting = f.events.find((event) => event.type === 'submitting');
  assert.ok(submitting?.type === 'submitting');
  assert.equal(submitting.expected_revision, 1);
  assert.equal(submitting.expected_text, '我负责页面性能分析。');
  assert.equal(f.fixture.view.turns[0].input_mode, 'voice');
  assert.ok(
    f.events.some((e) => e.type === 'interview' && e.interview.generation_status === 'pending'),
  );
  assert.equal(
    f.speeches[0].signal.aborted,
    true,
    'completed playback releases upstream synthesis',
  );
});
test('hold suppresses automatic submission; explicit done waits for final transcription and overrides hold', async (t) => {
  const f = create();
  t.after(() => f.session.close());
  await startListening(f);
  f.session.control({ type: 'hold', enabled: true });
  f.session.control({ type: 'speech_start' });
  f.recognize({ text: '首先我测量耗时。', final: false });
  f.session.control({ type: 'speech_end' });
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(f.answers.length, 0);
  f.session.control({ type: 'commit' });
  await waitFor(() => f.metrics().finishes === 1);
  assert.equal(f.answers.length, 0);
  f.recognize({ text: '首先我测量了耗时。', final: true });
  await waitFor(() => f.answers.length === 1);
  assert.equal(f.answers[0], '首先我测量了耗时。');
});

test('late provider audio and recognition are discarded after interrupt/close; ASR error leaves the transcript in the client', async (t) => {
  const f = create();
  t.after(() => f.session.close());
  await f.session.start();
  const speech = f.speeches[0];
  speech.audio(new Uint8Array([0, 0]));
  assert.ok(f.events.some((e) => e.type === 'audio'));
  f.session.control({ type: 'interrupt' });
  await waitFor(() => f.events.some((event) => event.type === 'interrupted'));
  const count = f.events.filter((e) => e.type === 'audio').length;
  speech.audio(new Uint8Array([0, 0]));
  assert.equal(f.events.filter((e) => e.type === 'audio').length, count);
  f.recognize({ text: '草稿保留。', final: false });
  await waitFor(() => f.events.some((e) => e.type === 'transcript'));
  f.failAsr();
  await waitFor(f.disconnected);
  const end = f.events.length;
  f.recognize({ text: '迟到转写', final: true });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(f.events.length, end);
  assert.ok(f.events.some((e) => e.type === 'error'));
  assert.equal(f.answers.length, 0);
});
test('pausing remotely tears down provider resources; reconnect reads state and does not submit a stale answer', async (t) => {
  const f = create();
  t.after(() => f.session.close());
  await f.session.start();
  const next = f.fixture.view;
  next.status = 'paused';
  next.version++;
  f.fixture.setView(next);
  await waitFor(f.disconnected);
  assert.ok(f.metrics().closes > 0);
  assert.equal(f.speeches[0].signal.aborted, true);
});

test('silence flushes an unfinished ASR result automatically instead of waiting forever for manual submit', async (t) => {
  const f = create();
  t.after(() => f.session.close());
  await startListening(f);
  f.session.control({ type: 'speech_start' });
  f.recognize({ text: '我通过测试验证结果。', final: false });
  f.session.control({ type: 'speech_end' });
  await waitFor(() => f.metrics().finishes === 1);
  assert.equal(f.answers.length, 0);
  f.recognize({ text: '我通过测试验证结果。', final: true });
  await waitFor(() => f.answers.length === 1);
});
test('resuming speech during an ASR endpoint flush keeps the previous sentence and cancels the premature submit', async (t) => {
  const f = create();
  t.after(() => f.session.close());
  await startListening(f);
  f.session.control({ type: 'speech_start' });
  f.recognize({ text: '我使用了缓存。', final: false });
  f.session.control({ type: 'speech_end' });
  await waitFor(() => f.metrics().finishes === 1);
  const closed = f.metrics().closes;
  f.session.control({ type: 'speech_start' });
  await waitFor(() => f.metrics().closes > closed);
  await new Promise((r) => setTimeout(r, 20));
  f.recognize({ text: '还检查了命中率。', final: true });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(f.answers.length, 0);
  f.session.control({ type: 'speech_end' });
  await waitFor(() => f.answers.length === 1);
  assert.equal(f.answers[0], '我使用了缓存。还检查了命中率。');
});
test('an explicit spoken completion submits the answer without saving the control phrase', async (t) => {
  const f = create();
  t.after(() => f.session.close());
  await startListening(f);
  f.session.control({ type: 'speech_start' });
  f.recognize({ text: '我通过回归测试验证。回答结束。', final: true });
  await waitFor(() => f.answers.length === 1);
  assert.equal(f.answers[0], '我通过回归测试验证。');
});
test('a missing browser speech_end is recovered from subsequent quiet PCM packets', async (t) => {
  const f = create();
  t.after(() => f.session.close());
  await startListening(f);
  f.session.control({ type: 'speech_start' });
  f.recognize({ text: '我负责页面测试。', final: true });
  await new Promise((r) => setTimeout(r, 850));
  f.session.audio(new Uint8Array(6400));
  await waitFor(() => f.answers.length === 1);
});

test('interviewer playback ignores voice, stale recognition and commit until the matching playback receipt', async (t) => {
  const f = create();
  t.after(() => f.session.close());
  await f.session.start();
  const speech = f.events.find((e) => e.type === 'speech_start');
  assert.ok(speech?.type === 'speech_start');
  f.session.audio(new Uint8Array(6400).fill(127));
  f.session.control({ type: 'speech_start' });
  f.session.control({ type: 'commit' });
  f.recognize({ text: '扬声器回声', final: true });
  f.speeches[0].finish();
  await waitFor(() => f.events.some((e) => e.type === 'speech_end'));
  f.session.control({ type: 'speech_start' });
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(
    f.metrics().audioBytes,
    6400,
    'ASR must receive silent keepalive frames during playback',
  );
  assert.equal(f.metrics().voicedPackets, 0, 'candidate audio must be zeroed before reaching ASR');
  assert.equal(f.metrics().finishes, 0);
  assert.equal(f.answers.length, 0);
  assert.ok(!f.events.some((e) => e.type === 'transcript' || e.type === 'interrupted'));
  f.session.control({
    type: 'playback',
    speech_id: 'stale-output',
    played_ms: 0,
    interrupted: false,
  });
  f.session.control({ type: 'speech_start' });
  assert.equal(f.speeches[0].signal.aborted, false);
  f.session.control({
    type: 'playback',
    speech_id: speech.speech_id,
    played_ms: 100,
    interrupted: false,
  });
  await waitFor(() => f.receipts.length === 1);
  f.session.control({ type: 'speech_start' });
  f.recognize({ text: '这是听完题目后的回答。', final: true });
  f.session.control({ type: 'speech_end' });
  await waitFor(() => f.answers.length === 1);
  assert.equal(f.answers[0], '这是听完题目后的回答。');
});

test('explicit completion without speech does not flush ASR or wait for a final packet', async (t) => {
  const f = create();
  t.after(() => f.session.close());
  await startListening(f);
  f.session.control({ type: 'commit' });
  await waitFor(() => f.events.some((e) => e.type === 'status' && e.state === 'listening'));
  assert.equal(f.metrics().finishes, 0);
  assert.equal(f.answers.length, 0);
});

test('voice statistics persist alongside generation and exclude playback, muted audio and hold silence', async (t) => {
  const f = create();
  t.after(() => f.session.close());
  await startListening(f);
  f.session.control({ type: 'capture_state', enabled: true });
  const pcm = new Uint8Array(6400),
    view = new DataView(pcm.buffer);
  for (let i = 0; i < 6400; i += 2) view.setInt16(i, 3276, true);
  f.session.control({ type: 'speech_start' });
  f.session.audio(pcm);
  f.session.control({ type: 'capture_state', enabled: false });
  f.session.audio(pcm);
  f.session.control({ type: 'capture_state', enabled: true });
  f.session.control({ type: 'hold', enabled: true });
  f.session.audio(new Uint8Array(6400));
  f.session.control({ type: 'hold', enabled: false });
  f.session.audio(pcm);
  f.recognize({ text: '我先记录耗时，再验证效果。', final: true });
  f.session.control({ type: 'speech_end' });
  await waitFor(() => f.answers.length === 1);
  await f.session.statisticsSettled();
  const observation = f.observations.at(-1) as {
    speaking_ms: number;
    pause_count: number;
    finalized: boolean;
    text_chars: number;
  };
  assert.equal(observation.speaking_ms, 400);
  assert.equal(observation.pause_count, 0);
  assert.equal(observation.finalized, true);
  assert.ok(observation.text_chars > 0);
  assert.equal(f.fixture.view.generation_status, 'pending');
});

test('slow observation storage does not delay answer submission or next-question generation', async (t) => {
  const f = create();
  t.after(() => f.session.close());
  await startListening(f);
  let release!: () => void;
  const stored = new Promise<void>((r) => (release = r));
  t.after(() => release());
  f.service.recordVoiceObservation = async () => {
    await stored;
  };
  f.session.control({ type: 'capture_state', enabled: true });
  f.session.control({ type: 'speech_start' });
  const pcm = new Uint8Array(6400);
  const view = new DataView(pcm.buffer);
  for (let i = 0; i < 6400; i += 2) view.setInt16(i, 3276, true);
  f.session.audio(pcm);
  f.recognize({ text: '我先验证，再记录结果。', final: true });
  f.session.control({ type: 'speech_end' });
  await waitFor(() => f.answers.length === 1);
  assert.equal(f.fixture.view.generation_status, 'pending');
  release();
  await f.session.statisticsSettled();
});

test('a short introduction fragment allows continued speech without advancing the question', async (t) => {
  const f = create();
  t.after(() => f.session.close());
  const view = f.fixture.view;
  view.turns[0].stage = 'introduction';
  f.fixture.setView(view);
  await startListening(f);
  f.session.control({ type: 'speech_start' });
  f.recognize({ text: '各位老师好。', final: true });
  f.session.control({ type: 'speech_end' });
  await pause(110);
  assert.equal(f.answers.length, 0);
  const previous = f.metrics().recognizers;
  f.session.control({ type: 'speech_start' });
  await waitFor(() => f.metrics().recognizers > previous);
  f.recognize({ text: '我是一名研究生，学习机器学习和广告排序。', final: true });
  f.session.control({ type: 'speech_end' });
  await waitFor(() => f.answers.length === 1);
  assert.equal(f.answers.length, 1);
  assert.match(f.answers[0], /各位老师好.*机器学习/s);
});
