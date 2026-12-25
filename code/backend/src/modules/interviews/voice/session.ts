import { randomUUID } from 'node:crypto';
import type {
  Interview,
  RequestIdentity,
  VoiceClientEvent,
  VoiceServerEvent,
} from '@interviewlab/core';
import {
  INTERVIEW_MAX_ANSWER,
  interviewDeadline,
  maskSensitiveAnswer,
  interviewRequestLimit,
  VoiceStatistics,
} from '@interviewlab/core';
import type { LiveInterviewsService } from '../service';
import { ServiceError } from '../../../foundation/errors';
import type { AsrStream, VoiceProvider } from './volcengine';

export type VoiceInterviews = Pick<
  LiveInterviewsService,
  'read' | 'answer' | 'recordVoicePlayback' | 'recordVoiceObservation'
>;
/** One transport session, one authoritative interview service. No audio is persisted. */
export class InterviewVoiceSession {
  private view!: Interview;
  private asr?: AsrStream;
  private asrEpoch = 0;
  private pendingAudio: Uint8Array[] = [];
  private pendingBytes = 0;
  private closed = false;
  private initialized = false;
  private queued = 0;
  private chain = Promise.resolve();
  private poll?: ReturnType<typeof setInterval>;
  private timer?: ReturnType<typeof setTimeout>;
  private expire?: ReturnType<typeof setTimeout>;
  private speech?: { id: string; turn: string; controller: AbortController };
  private closing = false;
  private closingSpeechId: string | null = null;
  private playback = new Map<string, string>();
  private spoken = new Set<string>();
  private text = '';
  private final = false;
  private talking = false;
  private hold = false;
  private manual = false;
  private committedTurn: string | null = null;
  private flushing = false;
  private recognitionPrefix = '';
  private recognitionText = '';
  private recognitionFinal = false;
  private lastAudioVoiceAt = 0;
  private activityRevision = 0;
  private stoppedAt = 0;
  private changedAt = 0;
  private capturedTurn: string | null = null;
  private listeningTurn: string | null = null;
  private checking = false;
  private lastAuth = 0;
  private initialOwner = '';
  private statistics = new VoiceStatistics();
  private statisticsTurn: string | null = null;
  private statisticsCapture = randomUUID();
  private statisticsSequence = 0;
  private statisticsFlushAt = 0;
  private statisticsWrites = 0;
  private statisticsTail = Promise.resolve();
  private captureEnabled = true;
  private captureStateKnown = false;
  constructor(
    private readonly id: string,
    private readonly identity: () => Promise<RequestIdentity>,
    private readonly service: VoiceInterviews,
    private readonly provider: VoiceProvider,
    private readonly silenceMs: number,
    private readonly send: (event: VoiceServerEvent) => void,
    private readonly disconnect: () => void,
  ) {}
  private enqueue(work: () => Promise<void>) {
    if (this.closed) return;
    if (++this.queued > 64) {
      this.send({
        type: 'error',
        code: 'voice_backpressure',
        message: '语音处理积压，草稿仍保留，请稍后重新连接。',
        retryable: true,
      });
      this.close();
      this.disconnect();
      return;
    }
    this.chain = this.chain
      .then(async () => {
        if (!this.closed) await work();
      })
      .catch((error) => {
        if (this.closed) return;
        const safe = error instanceof ServiceError;
        this.send({
          type: 'error',
          code: safe ? error.code : 'voice_unavailable',
          message: safe ? error.message : '语音连接中断，草稿仍保留，请重新连接或使用文字。',
          retryable: true,
        });
        this.close();
        this.disconnect();
      })
      .finally(() => {
        this.queued--;
      });
  }
  async start() {
    const identity = await this.identity();
    this.initialOwner = identity.owner_id;
    this.view = await this.service.read(identity, this.id);
    if (this.view.status !== 'in_progress')
      throw new ServiceError('invalid_state', 409, '请先开始或继续面试，再开启实时语音。');
    await this.resetRecognition();
    if (this.closed) return;
    this.initialized = true;
    this.send({ type: 'ready', silence_ms: this.silenceMs });
    this.publish(this.view, true);
    this.poll = setInterval(() => {
      if (this.checking || this.closed) return;
      this.checking = true;
      this.enqueue(async () => {
        try {
          let identity: RequestIdentity = { owner_id: this.initialOwner, roles: [] };
          if (Date.now() - this.lastAuth > 5000) {
            identity = await this.identity();
            this.lastAuth = Date.now();
            if (identity.owner_id !== this.initialOwner)
              throw new ServiceError('unauthorized', 401, '登录状态已变化，请重新登录。');
          }
          this.publish(await this.service.read(identity, this.id));
        } finally {
          this.checking = false;
        }
      });
    }, 500);
  }
  private armExpiry(view: Interview) {
    clearTimeout(this.expire);
    this.expire = setTimeout(
      () => {
        this.close();
        this.disconnect();
      },
      Math.max(
        0,
        (view.deadline_at
          ? Date.parse(view.deadline_at)
          : interviewDeadline(view.started_at!, view.configuration.duration_minutes)) +
          180000 +
          15000 -
          Date.now(),
      ),
    );
  }
  audio(pcm: Uint8Array) {
    if (!this.initialized) return;
    if (this.closed || !['ready', 'in_progress'].includes(this.view?.status)) return;
    if (!pcm.byteLength || pcm.byteLength > 12800 || pcm.byteLength % 2) {
      this.protocolError();
      return;
    }
    if (!this.canCapture()) {
      this.statistics.suspend();
      // ASR rejects a stream with no audio packets (45000081). Keep its clock alive
      // without forwarding microphone samples or treating echo as candidate speech.
      this.asr?.write(new Uint8Array(pcm.byteLength));
      return;
    }
    const samples = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
    let power = 0,
      clipped = 0;
    for (let i = 0; i < pcm.byteLength; i += 2) {
      const value = samples.getInt16(i, true) / 32768;
      power += value * value;
      if (Math.abs(value) >= 0.99) clipped++;
    }
    const rms = Math.sqrt(power / (pcm.byteLength / 2));
    if (this.captureEnabled && !(this.hold && rms <= 0.018)) {
      const turnId = this.capturedTurn ?? this.view.turns.at(-1)?.id ?? null;
      if (turnId !== this.statisticsTurn) {
        this.flushStatistics(false);
        this.resetStatistics(turnId);
      }
      this.statistics.add(rms, pcm.byteLength / 2, clipped);
      if (Date.now() - this.statisticsFlushAt >= 5000 && this.statisticsWrites === 0)
        this.flushStatistics(false);
    } else this.statistics.suspend();
    if (rms > 0.018) this.lastAudioVoiceAt = Date.now();
    else if (this.talking && Date.now() - this.lastAudioVoiceAt > 800) {
      // Recover if a browser VAD speech_end notification is lost.
      this.talking = false;
      this.stoppedAt = this.lastAudioVoiceAt;
      this.arm();
    }
    if (this.asr) this.asr.write(pcm);
    else {
      this.pendingBytes += pcm.byteLength;
      if (this.pendingBytes > 128000) {
        this.protocolError();
        return;
      }
      this.pendingAudio.push(pcm);
    }
  }
  private resetStatistics(turnId: string | null) {
    this.statistics = new VoiceStatistics();
    this.statisticsTurn = turnId;
    this.statisticsCapture = randomUUID();
    this.statisticsSequence = 0;
    this.statisticsFlushAt = Date.now();
  }
  private flushStatistics(finalized: boolean) {
    const turnId = this.statisticsTurn;
    if (!turnId) return;
    const value = this.statistics.snapshot(
      this.statisticsCapture,
      ++this.statisticsSequence,
      this.text,
      finalized && this.captureStateKnown,
    );
    if (value.speaking_ms === 0) return;
    this.statisticsFlushAt = Date.now();
    this.statisticsWrites++;
    // Only checkpoints with no write in flight are scheduled; final snapshots join the same short tail.
    this.statisticsTail = this.statisticsTail
      .then(async () => {
        await this.service.recordVoiceObservation(await this.identity(), this.id, turnId, value);
      })
      .catch(() => {
        if (!this.closed)
          this.send({
            type: 'error',
            code: 'voice_observation_failed',
            message: '声音统计暂未保存，本次回答仍可正常提交。',
            retryable: true,
          });
      })
      .finally(() => {
        this.statisticsWrites--;
      });
  }
  statisticsSettled() {
    return this.statisticsTail;
  }
  private protocolError() {
    this.send({
      type: 'error',
      code: 'voice_input_invalid',
      message: '音频传输异常，请重新连接语音。',
      retryable: true,
    });
    this.close();
    this.disconnect();
  }
  private canCapture() {
    const turn = this.view?.turns.at(-1);
    return (
      !this.closed &&
      !this.speech &&
      !this.committedTurn &&
      this.view?.status === 'in_progress' &&
      this.view.generation_status !== 'pending' &&
      turn?.answer_status === 'waiting' &&
      turn.id === this.listeningTurn
    );
  }
  control(event: VoiceClientEvent) {
    if (!this.initialized || this.closed) return;
    if (event.type === 'capture_state') {
      this.captureStateKnown = true;
      this.captureEnabled = event.enabled;
      this.statistics.suspend();
      return;
    }
    if (this.closing && event.type !== 'playback' && event.type !== 'ping') return;
    if (event.type === 'hold') {
      this.hold = event.enabled;
      this.statistics.suspend();
    }
    const input = ['speech_start', 'speech_end', 'commit'].includes(event.type);
    if (input && !this.canCapture()) return;
    if (event.type === 'commit' && !this.text.trim() && !this.talking && !this.capturedTurn) {
      this.send({ type: 'status', state: 'listening' });
      return;
    }
    const restart = event.type === 'speech_start' && (this.flushing || this.final);
    const activityRevision = ['speech_start', 'speech_end'].includes(event.type)
      ? ++this.activityRevision
      : this.activityRevision;
    if (event.type === 'speech_start') {
      // Invalidate an endpoint before queued reads or recognizer callbacks can submit it.
      this.talking = true;
      this.lastAudioVoiceAt = Date.now();
      this.capturedTurn ??= this.view.turns.at(-1)!.id;
      clearTimeout(this.timer);
      if (restart) {
        ++this.asrEpoch;
        this.asr?.close();
        this.asr = undefined;
        this.flushing = false;
      }
    } else if (event.type === 'commit') {
      // An explicit end cannot be withdrawn by a later VAD pulse or a second click.
      this.committedTurn = this.capturedTurn ?? this.view.turns.at(-1)!.id;
      this.manual = true;
      this.talking = false;
      clearTimeout(this.timer);
    }
    this.enqueue(async () => {
      if (event.type === 'ping') return;
      if (event.type === 'playback') {
        if (this.closingSpeechId === event.speech_id) {
          this.close();
          this.disconnect();
          return;
        }
        const turn = this.playback.get(event.speech_id);
        if (!turn) return;
        this.playback.delete(event.speech_id);
        if (this.speech?.id === event.speech_id) {
          this.speech.controller.abort();
          this.speech = undefined;
          this.talking = false;
          clearTimeout(this.timer);
          const current = this.view.turns.at(-1);
          if (
            current?.id === turn &&
            current.answer_status === 'waiting' &&
            this.committedTurn !== turn
          ) {
            this.committedTurn = null;
            this.listeningTurn = turn;
            this.capturedTurn = null;
            await this.resetRecognition();
          }
        }
        await this.service.recordVoicePlayback(await this.identity(), this.id, turn, {
          speech_id: event.speech_id,
          played_ms: event.played_ms,
          interrupted: event.interrupted,
        });
        return;
      }
      if (event.type === 'repeat') {
        this.say(true);
        return;
      }
      if (event.type === 'interrupt') {
        const turn = this.view.turns.at(-1);
        if (this.speech && turn?.answer_status === 'waiting' && this.committedTurn !== turn.id) {
          this.stopSpeech();
          this.listeningTurn = turn.id;
          this.capturedTurn = null;
          await this.resetRecognition();
        }
        return;
      }
      if (event.type === 'hold') {
        this.arm();
        return;
      }
      if (event.type === 'speech_start') {
        if (restart) await this.resetRecognition(true, true);
      } else if (event.type === 'speech_end') {
        if (activityRevision !== this.activityRevision || this.committedTurn) return;
        this.talking = false;
        this.stoppedAt = Date.now();
        this.arm();
      } else if (event.type === 'commit') {
        if (!this.manual || this.view.turns.at(-1)?.answer_status !== 'waiting') return;
        this.hold = false;
        if (this.final) await this.submit();
        else this.waitForFinal();
      }
    });
  }
  private preservePreviousDraft() {
    this.send({
      type: 'error',
      code: 'voice_previous_draft',
      message: '当前问题已更新，上一题未提交的语音草稿仍保留在本地，不会提交给新题。',
      retryable: true,
    });
  }
  private arm() {
    if (this.flushing) return;
    clearTimeout(this.timer);
    if (!this.canCapture() || this.talking || this.hold || this.manual || !this.text) return;
    // A final ASR sentence remains draft until sustained silence or an explicit end.
    const unfinished =
      /(?:然后|因为|所以|但是|比如|首先|其次|以及|还有|我想|让我想想)[，,。.!！?？\s]*$/.test(
        this.text,
      );
    // A short false start before an introduction often becomes final before the speaker resumes.
    const shortIntro =
      this.view.turns.at(-1)?.stage === 'introduction' &&
      this.text.replace(/[\s\p{P}]/gu, '').length < 15;
    const delay = shortIntro
      ? Math.max(this.silenceMs, 6000)
      : unfinished
        ? Math.max(this.silenceMs, 4500)
        : this.silenceMs;
    const remaining = Math.max(10, delay - (Date.now() - Math.max(this.stoppedAt, this.changedAt)));
    this.timer = setTimeout(
      () =>
        this.enqueue(async () => {
          if (!this.canCapture() || this.talking || this.hold || this.manual) return;
          if (Date.now() - Math.max(this.stoppedAt, this.changedAt) < delay) {
            this.arm();
            return;
          }
          if (!this.final) this.waitForFinal();
          else await this.submit();
        }),
      remaining,
    );
  }
  private waitForFinal() {
    if (this.flushing) return;
    this.flushing = true;
    this.asr?.finish();
    clearTimeout(this.timer);
    const epoch = this.asrEpoch;
    this.timer = setTimeout(
      () =>
        this.enqueue(async () => {
          if (epoch !== this.asrEpoch || !this.flushing) return;
          this.send({
            type: 'error',
            code: 'voice_final_pending',
            message: '暂未收到最终转写，未提交草稿仍保留，可继续说话或切回文字确认。',
            retryable: true,
          });
          this.manual = false;
          this.committedTurn = null;
          await this.resetRecognition(true);
          this.send({ type: 'status', state: 'listening' });
        }),
      8000,
    );
  }
  private async resetRecognition(preserveText = false, keepBuffered = false) {
    this.recognitionPrefix = preserveText ? this.text : '';
    this.recognitionText = '';
    this.recognitionFinal = false;
    this.final = false;
    this.flushing = false;
    const epoch = ++this.asrEpoch;
    this.asr?.close();
    this.asr = undefined;
    if (!keepBuffered) {
      this.pendingAudio = [];
      this.pendingBytes = 0;
    }
    const acceptsResult = () => {
      const current = this.view.turns.at(-1);
      return (
        !this.closed &&
        !this.speech &&
        epoch === this.asrEpoch &&
        this.view.status === 'in_progress' &&
        current?.answer_status === 'waiting' &&
        current.id === this.listeningTurn &&
        (!this.committedTurn || this.manual)
      );
    };
    const stream = await this.provider.recognize(
      (result) => {
        if (!acceptsResult()) return;
        this.enqueue(async () => {
          if (!acceptsResult()) return;
          // Providers may send cumulative text or a fresh sentence after a final endpoint.
          if (
            this.recognitionFinal &&
            result.text &&
            this.recognitionText &&
            !result.text.startsWith(this.recognitionText) &&
            !this.recognitionText.startsWith(result.text)
          )
            this.recognitionPrefix = this.text;
          if (result.text || !this.recognitionFinal) this.recognitionText = result.text;
          this.recognitionFinal = result.final;
          const completeText = this.recognitionPrefix + this.recognitionText;
          const done =
            result.final && /(?:回答结束|我的回答完毕|我说完了)[。！!，,\s]*$/.test(completeText);
          const text = done
            ? completeText.replace(/(?:回答结束|我的回答完毕|我说完了)[。！!，,\s]*$/, '').trim()
            : completeText;
          if (text.length > INTERVIEW_MAX_ANSWER)
            throw new ServiceError(
              'unsupported_input',
              400,
              '语音回答已超过字数上限，草稿已保留，请使用文字缩短后提交。',
            );
          if (this.text !== text) this.changedAt = Date.now();
          this.text = text;
          this.final = result.final;
          if (text.trim()) this.capturedTurn ??= this.view.turns.at(-1)!.id;
          this.send({
            type: 'transcript',
            text: maskSensitiveAnswer(text),
            final: result.final,
            turn_id: this.capturedTurn ?? this.listeningTurn,
          });
          if (done) {
            this.committedTurn = this.capturedTurn ?? this.listeningTurn;
            this.talking = false;
            this.hold = false;
            this.manual = true;
          }
          if (this.final && (this.manual || (this.flushing && !this.talking))) {
            this.flushing = false;
            this.manual = false;
            await this.submit();
          } else if (!this.flushing) this.arm();
        });
      },
      () => {
        if (!this.closed && epoch === this.asrEpoch)
          this.enqueue(async () => {
            throw new ServiceError(
              'voice_asr_failed',
              502,
              '语音识别连接失败，草稿已保留，请重新连接或使用文字。',
              true,
            );
          });
      },
    );
    if (this.closed || epoch !== this.asrEpoch) {
      stream.close();
      return;
    }
    this.asr = stream;
    for (const chunk of this.pendingAudio) stream.write(chunk);
    this.pendingAudio = [];
    this.pendingBytes = 0;
  }
  private async submit() {
    clearTimeout(this.timer);
    if (this.talking || this.hold || this.closed || this.speech) return;
    const text = maskSensitiveAnswer(this.text.trim());
    if (!text || interviewRequestLimit(text)) {
      // Leave the transcript visible as an explanation, but start the next
      // utterance fresh on the same question, without submitting a non-answer.
      this.text = '';
      if (text) this.resetStatistics(null);
      this.manual = false;
      this.committedTurn = null;
      this.capturedTurn = null;
      await this.resetRecognition();
      this.send({ type: 'status', state: 'listening' });
      return;
    }
    const captured = this.capturedTurn ?? this.listeningTurn;
    if (!captured) return;
    // Set the gate before the first await: silence, manual completion and late ASR share one write.
    this.committedTurn = captured;
    const principal = await this.identity();
    const current = await this.service.read(principal, this.id);
    if (this.closed) return;
    const turn = current.turns.at(-1);
    if (
      current.status !== 'in_progress' ||
      turn?.id !== captured ||
      turn.answer_status !== 'waiting' ||
      current.generation_status === 'pending'
    ) {
      this.publish(current, true);
      return;
    }
    this.send({
      type: 'submitting',
      text,
      turn_id: turn.id,
      expected_revision: 1,
      expected_text: text,
    });
    this.send({ type: 'status', state: 'thinking' });
    const next = await this.service.answer(
      principal,
      this.id,
      turn.id,
      { version: current.version, text, input_mode: 'voice' },
      randomUUID(),
    );
    this.flushStatistics(true);
    this.resetStatistics(null);
    this.text = '';
    this.recognitionPrefix = '';
    this.final = false;
    this.manual = false;
    this.capturedTurn = null;
    this.listeningTurn = null;
    this.publish(next, true);
    if (next.status === 'in_progress') await this.resetRecognition();
  }
  private publish(next: Interview, force = false) {
    const changed = force || this.view?.version !== next.version;
    const previous = this.view?.turns.at(-1)?.id;
    this.view = next;
    const current = next.turns.at(-1);
    if (current?.id !== previous || current?.answer_status !== 'waiting') {
      if (this.text.trim() && this.capturedTurn) this.preservePreviousDraft();
      this.text = '';
      this.recognitionPrefix = '';
      this.capturedTurn = null;
      this.listeningTurn = null;
      this.talking = false;
      this.manual = false;
      clearTimeout(this.timer);
      ++this.asrEpoch;
      if (this.speech && this.speech.turn !== current?.id) this.stopSpeech();
      if (current?.answer_status === 'answered') this.committedTurn = current.id;
    }
    if (changed) this.send({ type: 'interview', interview: next });
    if (next.status === 'completed' && next.closing_message && current) {
      if (this.closing) return;
      this.closing = true;
      clearInterval(this.poll);
      clearTimeout(this.timer);
      clearTimeout(this.expire);
      ++this.asrEpoch;
      this.asr?.close();
      this.asr = undefined;
      this.pendingAudio = [];
      this.expire = setTimeout(() => {
        this.close();
        this.disconnect();
      }, 15000);
      this.speak(next.closing_message, current.id, true);
      return;
    }
    if (next.status !== 'in_progress' && next.status !== 'ready') {
      this.stopSpeech();
      this.send({ type: 'status', state: next.status === 'paused' ? 'paused' : 'closed' });
      this.close();
      this.disconnect();
      return;
    }
    if (changed) {
      this.armExpiry(next);
      if (next.generation_status === 'failed')
        this.send({
          type: 'error',
          code: 'voice_generation_failed',
          message: '面试官生成失败，回答已保存。可以重试生成或结束面试。',
          retryable: true,
        });
      this.send({
        type: 'status',
        state: current?.answer_status === 'answered' ? 'thinking' : 'listening',
      });
      this.say();
    }
  }
  private say(repeat = false) {
    const turn = this.view.turns.at(-1);
    if (
      !turn ||
      turn.answer_status !== 'waiting' ||
      this.view.status !== 'in_progress' ||
      this.view.generation_status === 'pending' ||
      this.talking ||
      this.text
    )
      return;
    const text =
      this.view.clarification || [turn.acknowledgement, turn.text].filter(Boolean).join(' ');
    const key = `${turn.id}:${text}`;
    if (!repeat && this.spoken.has(key)) return;
    this.spoken.add(key);
    this.speak(text, turn.id);
  }
  private speak(text: string, turnId: string, closing = false) {
    this.stopSpeech();
    this.listeningTurn = null;
    const id = randomUUID(),
      controller = new AbortController();
    this.speech = { id, turn: turnId, controller };
    if (closing) this.closingSpeechId = id;
    else this.playback.set(id, turnId);
    if (this.playback.size > 12) this.playback.delete(this.playback.keys().next().value!);
    this.send({ type: 'speech_start', speech_id: id, turn_id: turnId, text });
    void this.provider
      .speak(text, controller.signal, (pcm) => {
        if (!this.closed && !controller.signal.aborted && this.speech?.id === id)
          this.send({ type: 'audio', speech_id: id, pcm: Buffer.from(pcm).toString('base64') });
      })
      .then(() => {
        if (!this.closed && !controller.signal.aborted && this.speech?.id === id)
          this.send({ type: 'speech_end', speech_id: id });
      })
      .catch(async () => {
        if (!this.closed && !controller.signal.aborted) {
          this.stopSpeech();
          if (closing) {
            this.close();
            this.disconnect();
            return;
          }
          const current = this.view.turns.at(-1);
          if (
            this.view.status === 'in_progress' &&
            current?.id === turnId &&
            current.answer_status === 'waiting' &&
            this.committedTurn !== turnId
          ) {
            this.committedTurn = null;
            this.listeningTurn = turnId;
            this.capturedTurn = null;
            try {
              await this.resetRecognition();
            } catch {
              this.enqueue(async () => {
                throw new ServiceError(
                  'voice_asr_failed',
                  502,
                  '语音识别连接失败，草稿已保留，请重新连接或使用文字。',
                  true,
                );
              });
              return;
            }
            if (this.closed || this.listeningTurn !== turnId) return;
          }
          this.send({
            type: 'error',
            code: 'voice_tts_failed',
            message: '语音播报失败，题目已保留在页面，可继续语音回答或切回文字作答。',
            retryable: true,
          });
          this.send({ type: 'status', state: 'listening' });
        }
      });
  }
  private stopSpeech() {
    const speech = this.speech;
    this.speech = undefined;
    speech?.controller.abort();
    if (speech) this.send({ type: 'interrupted', speech_id: speech.id });
  }
  close() {
    if (this.closed) return;
    const turn = this.view?.turns.find((t) => t.id === this.statisticsTurn);
    this.flushStatistics(
      Boolean(
        turn?.answer_status === 'answered' &&
          this.text.trim() &&
          turn.answer_text?.includes(maskSensitiveAnswer(this.text.trim())),
      ),
    );
    this.closed = true;
    clearInterval(this.poll);
    clearTimeout(this.timer);
    clearTimeout(this.expire);
    ++this.asrEpoch;
    this.asr?.close();
    this.asr = undefined;
    this.pendingAudio = [];
    this.speech?.controller.abort();
    this.speech = undefined;
  }
}
