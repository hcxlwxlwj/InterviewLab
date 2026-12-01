import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeVoiceClient } from '../../code/frontend/features/live-interview/voice/client';
import type { Interview, VoiceServerEvent } from '@interviewlab/core';
import {
  prepareVoiceDevices,
  releaseVoiceDevices,
} from '../../code/frontend/features/live-interview/voice/devices';

function waitingInterview(turnId = 'current', version = 1) {
  return {
    id: 'synthetic',
    version,
    status: 'in_progress',
    generation_status: 'ready',
    turns: [{ id: turnId, answer_status: 'waiting', revision: 0, answer_text: null }],
  } as Interview;
}

function browserFixture(
  options: { denyPermission?: boolean; denyCamera?: boolean; pendingResume?: boolean } = {},
) {
  const keys = ['window', 'navigator', 'AudioContext', 'AudioWorkletNode', 'WebSocket'] as const;
  const saved = keys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  const events: VoiceServerEvent[] = [],
    sent: unknown[] = [];
  const playing: boolean[] = [];
  const captureCommands: { type: string; epoch: number }[] = [];
  const sources: { onended: (() => void) | null }[] = [];
  let constraints: MediaStreamConstraints | undefined;
  let resumes = 0,
    stopped = false,
    cameraStopped = false,
    blockResume = false,
    disconnected = false;
  let capture!: Worklet, socket!: Socket, context!: Context;
  const track = {
    label: 'USB 测试麦克风',
    enabled: true,
    addEventListener() {},
    stop() {
      stopped = true;
    },
  };
  const cameraTrack = {
    stop() {
      cameraStopped = true;
    },
  };
  class Context {
    state = 'suspended';
    destination = {};
    currentTime = 0;
    onstatechange: (() => void) | null = null;
    audioWorklet = { async addModule() {} };
    constructor() {
      context = this;
    }
    async resume() {
      resumes++;
      if (options.pendingResume) await new Promise<void>(() => {});
      if (!blockResume) this.state = 'running';
    }
    async close() {
      this.state = 'closed';
      this.onstatechange?.();
    }
    createBuffer(_channels: number, length: number, rate: number) {
      return { duration: length / rate, getChannelData: () => new Float32Array(length) };
    }
    createBufferSource() {
      const source = {
        buffer: null,
        onended: null as (() => void) | null,
        connect() {},
        disconnect() {},
        start() {},
        stop() {},
      };
      sources.push(source);
      return source;
    }
    createMediaStreamSource() {
      return { connect() {}, disconnect() {} };
    }
  }
  class Worklet {
    port = {
      postMessage(command: { type: string; epoch: number }) {
        captureCommands.push(command);
      },
      onmessage: null as ((event: { data: unknown }) => void) | null,
    };
    onprocessorerror: (() => void) | null = null;
    constructor() {
      capture = this;
    }
    connect() {}
    disconnect() {}
  }
  class Socket {
    static OPEN = 1;
    readyState = 1;
    bufferedAmount = 0;
    onmessage: ((event: { data: string }) => void) | null = null;
    onclose: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor() {
      socket = this;
    }
    send(data: unknown) {
      sent.push(data);
    }
    close() {
      this.readyState = 3;
      this.onclose?.();
    }
  }
  const replacements = {
    window: {
      isSecureContext: true,
      AudioWorkletNode: Worklet,
      location: { origin: 'http://127.0.0.1:3000' },
    },
    navigator: {
      mediaDevices: {
        async getUserMedia(input: MediaStreamConstraints) {
          constraints = input;
          if (options.denyPermission) throw new DOMException('Denied', 'NotAllowedError');
          context.state = 'suspended';
          if (input.video) {
            if (options.denyCamera) throw new DOMException('Camera denied', 'NotAllowedError');
            return {
              getAudioTracks: () => [],
              getVideoTracks: () => [cameraTrack],
              getTracks: () => [cameraTrack],
            };
          }
          return { getAudioTracks: () => [track], getTracks: () => [track] };
        },
      },
    },
    AudioContext: Context,
    AudioWorkletNode: Worklet,
    WebSocket: Socket,
  };
  for (const key of keys)
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value: replacements[key],
    });
  const client = new RealtimeVoiceClient(
    'synthetic',
    (event) => events.push(event),
    (value) => playing.push(value),
    () => {
      disconnected = true;
    },
    () => {},
  );
  return {
    client,
    track,
    hasSocket: () => Boolean(socket),
    hasCapture: () => Boolean(capture?.port.onmessage),
    blockAudioResume() {
      context.state = 'suspended';
      blockResume = true;
    },
    playing,
    sources,
    server(event: VoiceServerEvent) {
      socket.onmessage?.({ data: JSON.stringify(event) });
    },
    vad(type: 'speech_start' | 'speech_end', epoch?: number) {
      capture.port.onmessage?.({ data: { type, epoch } });
    },
    events,
    sent,
    captureCommands,
    ready() {
      socket.onmessage?.({ data: JSON.stringify({ type: 'ready', silence_ms: 3000 }) });
      socket.onmessage?.({
        data: JSON.stringify({ type: 'interview', interview: waitingInterview() }),
      });
      socket.onmessage?.({ data: JSON.stringify({ type: 'status', state: 'listening' }) });
    },
    audio(amplitude: number, epoch?: number) {
      const pcm = new ArrayBuffer(6400),
        view = new DataView(pcm);
      for (let i = 0; i < 6400; i += 2) view.setInt16(i, Math.round(amplitude * 32767), true);
      capture.port.onmessage?.({ data: { type: 'audio', pcm, epoch } });
    },
    processorError() {
      capture.onprocessorerror?.();
    },
    get constraints() {
      return constraints;
    },
    get resumes() {
      return resumes;
    },
    get stopped() {
      return stopped;
    },
    get disconnected() {
      return disconnected;
    },
    get cameraStopped() {
      return cameraStopped;
    },
    get contextState() {
      return context.state;
    },
    restore() {
      client.stop();
      for (const [key, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
    },
  };
}

test('voice uses the browser microphone, resumes after permission and waits for capture before reporting ready', async () => {
  const f = browserFixture();
  try {
    await f.client.start();
    assert.equal((f.constraints!.audio as MediaTrackConstraints).deviceId, undefined);
    assert.equal(f.resumes, 2);
    f.ready();
    assert.ok(!f.events.some((e) => e.type === 'ready'));
    f.audio(0.1);
    assert.equal(f.events.filter((e) => e.type === 'ready').length, 1);
    assert.ok(f.sent.some((data) => data instanceof ArrayBuffer));
    f.client.setMuted(true);
    f.audio(0.1);
    assert.ok(new Uint8Array(f.sent.at(-1) as ArrayBuffer).every((value) => value === 0));
  } finally {
    f.restore();
  }
});

test('a submitted answer locks capture through thinking and the next question playback', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const f = browserFixture();
  try {
    await f.client.start();
    f.ready();
    f.audio(0);
    const oldEpoch = f.captureCommands.at(-1)!.epoch;
    f.server({ type: 'submitting', turn_id: 'current', text: '第一段回答' });
    const epoch = f.captureCommands.at(-1)!.epoch;
    assert.ok(epoch > oldEpoch);
    assert.equal(f.track.enabled, false);
    // Submitting legitimately synchronizes capture_state; measure stale audio from here.
    const before = f.sent.length;
    f.vad('speech_start', oldEpoch);
    f.audio(0.5, oldEpoch);
    assert.equal(
      f.sent.length,
      before,
      'queued worklet notifications from the submitted segment are stale',
    );
    f.vad('speech_start', epoch);
    f.audio(0.5, epoch);
    assert.ok(new Uint8Array(f.sent.at(-1) as ArrayBuffer).every((value) => value === 0));
    const answered = waitingInterview();
    answered.version = 2;
    answered.generation_status = 'pending';
    answered.turns[0] = {
      ...answered.turns[0],
      answer_status: 'answered',
      answer_text: '第一段回答',
      revision: 1,
    };
    f.server({ type: 'interview', interview: answered });
    f.server({ type: 'status', state: 'listening' });
    assert.equal(
      f.track.enabled,
      false,
      'an old listening event cannot reopen a submitted question',
    );
    f.server({ type: 'interview', interview: waitingInterview('next', 3) });
    f.server({ type: 'status', state: 'listening' });
    assert.equal(
      f.track.enabled,
      false,
      'the next question is not answerable until its audio finishes',
    );
    f.server({ type: 'speech_start', speech_id: 'next-speech', turn_id: 'next', text: '下一题' });
    f.server({ type: 'audio', speech_id: 'next-speech', pcm: 'AAA=' });
    f.server({ type: 'speech_end', speech_id: 'next-speech' });
    assert.equal(f.track.enabled, false);
    f.sources[0].onended?.();
    t.mock.timers.tick(300);
    assert.equal(f.track.enabled, true);
    f.audio(0.5);
    assert.ok(new Uint8Array(f.sent.at(-1) as ArrayBuffer).some((value) => value !== 0));
  } finally {
    f.restore();
    t.mock.timers.reset();
  }
});

test('short speech pauses keep one draft open but explicit submit immediately mutes and rejects a second commit', async () => {
  const f = browserFixture();
  try {
    await f.client.start();
    f.ready();
    f.audio(0);
    f.vad('speech_start');
    f.vad('speech_end');
    f.vad('speech_start');
    f.audio(0.5);
    assert.equal(f.track.enabled, true);
    assert.ok(new Uint8Array(f.sent.at(-1) as ArrayBuffer).some((value) => value !== 0));
    f.client.send({ type: 'commit' });
    assert.equal(f.track.enabled, false);
    f.client.send({ type: 'commit' });
    f.vad('speech_start');
    f.audio(0.5);
    assert.equal(
      f.sent.filter((event) => typeof event === 'string' && JSON.parse(event).type === 'commit')
        .length,
      1,
    );
    assert.ok(new Uint8Array(f.sent.at(-1) as ArrayBuffer).every((value) => value === 0));
    f.server({
      type: 'error',
      code: 'voice_final_pending',
      message: '请确认草稿',
      retryable: true,
    });
    f.server({ type: 'status', state: 'listening' });
    assert.equal(
      f.track.enabled,
      true,
      'a still-unsubmitted draft can resume after final transcription times out',
    );
  } finally {
    f.restore();
  }
});

async function microtasksUntil(check: () => boolean) {
  for (let i = 0; i < 30 && !check(); i++) await Promise.resolve();
  assert.ok(check(), 'asynchronous setup did not reach the expected phase');
}

test('staged preparation verifies local capture without uploading or starting the interview', async () => {
  const f = browserFixture();
  let starts = 0,
    prepared = false,
    connected = false;
  try {
    const preparation = f.client.prepare().then(() => {
      prepared = true;
    });
    await microtasksUntil(f.hasCapture);
    assert.equal(prepared, false);
    assert.equal(f.hasSocket(), false);
    f.audio(0);
    await preparation;
    assert.equal(prepared, true);
    f.audio(0.5);
    assert.equal(f.sent.length, 0);
    const connection = f.client
      .connect(async () => {
        assert.equal(f.hasSocket(), false);
        starts++;
      })
      .then(() => {
        connected = true;
      });
    await microtasksUntil(f.hasSocket);
    assert.equal(starts, 1);
    assert.equal(connected, false);
    f.ready();
    await connection;
    assert.equal(connected, true);
    assert.equal(f.events.filter((e) => e.type === 'ready').length, 1);
  } finally {
    f.restore();
  }
});

test('staged capture timeout rejects preparation and never starts a socket', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const f = browserFixture();
  try {
    const rejection = assert.rejects(f.client.prepare(), /没有产生麦克风音频/);
    await microtasksUntil(f.hasCapture);
    t.mock.timers.tick(5001);
    await rejection;
    assert.equal(f.hasSocket(), false);
    assert.equal(f.stopped, true);
  } finally {
    f.restore();
    t.mock.timers.reset();
  }
});

test('a gesture-blocked pending audio resume fails clearly without waiting forever or requesting media', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const f = browserFixture({ pendingResume: true });
  try {
    const rejection = assert.rejects(prepareVoiceDevices(false), /尚未允许声音.*重试设备检查/);
    assert.equal(
      f.resumes,
      1,
      'resume starts in the original call rather than a deferred callback',
    );
    t.mock.timers.tick(4000);
    await rejection;
    assert.equal(f.constraints, undefined);
    assert.equal(f.contextState, 'closed');
    assert.equal(f.hasSocket(), false);
  } finally {
    f.restore();
    t.mock.timers.reset();
  }
});

test('staged connection rejects server failure and cancellation rather than hanging on readiness', async () => {
  const f = browserFixture();
  try {
    const preparation = f.client.prepare();
    await microtasksUntil(f.hasCapture);
    f.audio(0);
    await preparation;
    const rejection = assert.rejects(f.client.connect(), /语音服务暂不可用/);
    await microtasksUntil(f.hasSocket);
    f.server({
      type: 'error',
      code: 'voice_unavailable',
      message: '语音服务暂不可用',
      retryable: true,
    });
    await rejection;
    assert.equal(f.stopped, true);
  } finally {
    f.restore();
  }
  const cancelled = browserFixture();
  try {
    const rejection = assert.rejects(cancelled.client.prepare(), /取消/);
    await microtasksUntil(cancelled.hasCapture);
    cancelled.client.stop();
    await rejection;
  } finally {
    cancelled.restore();
  }
});

test('an audio context that cannot resume prevents staged interview start', async () => {
  const f = browserFixture();
  let starts = 0;
  try {
    const preparation = f.client.prepare();
    await microtasksUntil(f.hasCapture);
    f.audio(0);
    await preparation;
    f.blockAudioResume();
    await assert.rejects(
      f.client.connect(async () => {
        starts++;
      }),
      /音频尚未启动/,
    );
    assert.equal(starts, 0);
    assert.equal(f.hasSocket(), false);
  } finally {
    f.restore();
  }
});

test('prepared camera remains provider-owned while denied video setup releases acquired audio', async () => {
  const f = browserFixture();
  try {
    const devices = await prepareVoiceDevices(true);
    assert.ok(devices.camera);
    const preparation = f.client.prepare(devices);
    await microtasksUntil(f.hasCapture);
    f.audio(0);
    await preparation;
    f.client.stop();
    assert.equal(f.stopped, true);
    assert.equal(f.cameraStopped, false);
    releaseVoiceDevices(devices);
    assert.equal(f.cameraStopped, true);
  } finally {
    f.restore();
  }
  const denied = browserFixture({ denyCamera: true });
  try {
    await assert.rejects(prepareVoiceDevices(true), /未获得麦克风或摄像头权限/);
    assert.equal(denied.stopped, true);
    assert.equal(denied.contextState, 'closed');
  } finally {
    denied.restore();
  }
});

test('silence remains a valid live capture while a processor error explicitly closes the microphone', async () => {
  const f = browserFixture();
  try {
    await f.client.start();
    f.ready();
    f.audio(0);
    assert.ok(f.events.some((e) => e.type === 'ready'));
    assert.ok(f.sent.some((data) => data instanceof ArrayBuffer));
    assert.ok(!f.events.some((e) => e.type === 'error'));
    f.processorError();
    assert.ok(f.events.some((e) => e.type === 'error' && /音频处理失败/.test(e.message)));
    assert.equal(f.stopped, true);
    assert.equal(f.disconnected, true);
  } finally {
    f.restore();
  }
});

test('a connected socket with no capture frames times out instead of pretending to listen', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const f = browserFixture();
  try {
    await f.client.start();
    f.ready();
    t.mock.timers.tick(5001);
    assert.ok(!f.events.some((e) => e.type === 'ready'));
    assert.ok(f.events.some((e) => e.type === 'error' && /没有产生麦克风音频/.test(e.message)));
    assert.equal(f.stopped, true);
    assert.equal(f.disconnected, true);
  } finally {
    f.restore();
    t.mock.timers.reset();
  }
});

test('interviewer playback mutes capture through local audio completion and restores it after the echo tail', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const f = browserFixture();
  try {
    await f.client.start();
    f.ready();
    f.audio(0);
    f.server({ type: 'speech_start', speech_id: 's1', turn_id: 'current', text: '问题' });
    assert.equal(f.track.enabled, false);
    f.audio(0.5);
    f.vad('speech_start');
    assert.ok(new Uint8Array(f.sent.at(-1) as ArrayBuffer).every((v) => v === 0));
    assert.ok(!f.sent.some((v) => typeof v === 'string' && JSON.parse(v).type === 'speech_start'));
    f.server({ type: 'audio', speech_id: 's1', pcm: 'AAA=' });
    f.server({ type: 'speech_end', speech_id: 's1' });
    t.mock.timers.tick(1000);
    assert.equal(f.track.enabled, false, 'network completion must not unmute queued audio');
    f.sources[0].onended?.();
    t.mock.timers.tick(299);
    assert.equal(f.track.enabled, false);
    t.mock.timers.tick(1);
    assert.equal(f.track.enabled, true);
    f.audio(0.5);
    assert.ok(new Uint8Array(f.sent.at(-1) as ArrayBuffer).some((v) => v !== 0));
    // New output supersedes an old cooldown; explicit mute survives automatic resume.
    f.server({ type: 'speech_start', speech_id: 's2', turn_id: 'current', text: '重复' });
    f.client.setMuted(true);
    f.server({ type: 'speech_end', speech_id: 's2' });
    f.server({ type: 'speech_start', speech_id: 's3', turn_id: 'current', text: '新问题' });
    t.mock.timers.tick(1000);
    assert.equal(f.track.enabled, false);
    f.client.setMuted(false);
    assert.equal(f.track.enabled, false);
    f.client.setMuted(true);
    f.server({ type: 'speech_end', speech_id: 's3' });
    t.mock.timers.tick(300);
    assert.equal(f.track.enabled, false);
    f.client.setMuted(false);
    assert.equal(f.track.enabled, true);
  } finally {
    f.restore();
    t.mock.timers.reset();
  }
});

test('one-click voice start obtains microphone permission before starting the interview and opens the socket afterwards', async () => {
  const f = browserFixture();
  let starts = 0;
  try {
    await f.client.start(async () => {
      assert.ok(f.constraints?.audio, 'permission must be requested first');
      assert.equal(f.hasSocket(), false, 'socket must wait for the interview start response');
      starts++;
    });
    assert.equal(starts, 1);
    assert.equal(f.hasSocket(), true);
  } finally {
    f.restore();
  }
});

test('closing stops candidate capture while allowing queued closing audio to finish', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const f = browserFixture();
  try {
    await f.client.start();
    f.ready();
    f.audio(0);
    f.client.enterClosing();
    f.server({ type: 'speech_start', speech_id: 'closing', turn_id: 'last', text: '感谢参与。' });
    f.server({ type: 'audio', speech_id: 'closing', pcm: 'AAA=' });
    f.server({ type: 'speech_end', speech_id: 'closing' });
    assert.equal(f.track.enabled, false);
    assert.equal(f.stopped, false);
    assert.equal(f.playing.at(-1), true);
    f.sources[0].onended?.();
    t.mock.timers.tick(300);
    assert.equal(f.playing.at(-1), false);
    assert.equal(f.track.enabled, false, 'closing must not reopen the microphone after playback');
    assert.ok(
      f.sent.some(
        (v) =>
          typeof v === 'string' &&
          JSON.parse(v).type === 'playback' &&
          JSON.parse(v).speech_id === 'closing',
      ),
    );
  } finally {
    f.restore();
    t.mock.timers.reset();
  }
});

test('denied microphone permission does not start the interview or open a voice socket', async () => {
  const f = browserFixture({ denyPermission: true });
  let starts = 0;
  try {
    await assert.rejects(
      f.client.start(async () => {
        starts++;
      }),
      /未获得麦克风权限/,
    );
    assert.equal(starts, 0);
    assert.equal(f.hasSocket(), false);
  } finally {
    f.restore();
  }
});

test('failed interview start releases the acquired microphone and never opens a premature socket', async () => {
  const f = browserFixture();
  try {
    await assert.rejects(
      f.client.start(async () => {
        throw new Error('面试尚未准备好');
      }),
      /面试尚未准备好/,
    );
    assert.equal(f.stopped, true);
    assert.equal(f.hasSocket(), false);
  } finally {
    f.restore();
  }
});
