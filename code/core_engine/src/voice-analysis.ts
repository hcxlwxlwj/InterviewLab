/** PCM statistics contain aggregate numbers only, never audio samples. */
export interface VoiceCaptureObservation {
  capture_id: string;
  sequence: number;
  finalized: boolean;
  text_chars: number;
  captured_ms: number;
  speaking_ms: number;
  answer_ms: number;
  pause_ms: number;
  pause_count: number;
  energy_ms: number;
  voiced_samples: number;
  clipped_samples: number;
  discontinuities: number;
}
export interface VoiceDeliveryMetrics {
  captured_duration_ms: number;
  speaking_duration_ms: number;
  answer_duration_ms: number;
  pause_duration_ms: number;
  pause_count: number;
  observed_text_chars: number;
  speech_rate_chars_per_minute: number | null;
  mean_volume_dbfs: number | null;
  clipping_ratio: number | null;
}
export interface VoiceAnalysisReport {
  interview_id: string;
  finalized: boolean;
  pending: boolean;
  status: 'collecting' | 'ready' | 'partial' | 'not_collected';
  method: 'pcm-energy-v1';
  coverage: { voice_answer_turns: number; observed_turns: number; partial_turns: number };
  metrics: VoiceDeliveryMetrics | null;
  turns: {
    turn_id: string;
    answer_revision: number;
    status: 'complete' | 'partial' | 'not_collected';
    metrics: VoiceDeliveryMetrics | null;
  }[];
}
export function voiceTextChars(text: string): number {
  return Array.from(text.replace(/[^\p{L}\p{N}]/gu, '')).length;
}
/** Constant-memory energy VAD. Packet duration comes from PCM samples, not network delay. */
export class VoiceStatistics {
  private capturedMs = 0;
  private speakingMs = 0;
  private answerMs = 0;
  private silenceMs = 0;
  private pauseMs = 0;
  private pauseCount = 0;
  private energyMs = 0;
  private voicedSamples = 0;
  private clippedSamples = 0;
  private speaking = false;
  private lastPacketAt: number | null = null;
  private gaps = 0;
  add(rms: number, samples: number, clippedSamples: number, now = Date.now()) {
    if (this.lastPacketAt !== null && now - this.lastPacketAt > 1000) {
      this.suspend();
      this.gaps++;
    }
    this.lastPacketAt = now;
    const duration = samples / 16;
    this.capturedMs += duration;
    if (rms > 0.018) {
      this.answerMs += duration + (this.speaking ? this.silenceMs : 0);
      if (this.speaking && this.silenceMs >= 800) {
        this.pauseMs += this.silenceMs;
        this.pauseCount++;
      }
      this.speaking = true;
      this.silenceMs = 0;
      this.speakingMs += duration;
      this.energyMs += rms * rms * duration;
      this.voicedSamples += samples;
      this.clippedSamples += clippedSamples;
    } else if (this.speaking) this.silenceMs += duration;
  }
  /** Excludes intentional hold/mute, playback and transport gaps from pause measurements. */
  suspend() {
    this.silenceMs = 0;
    this.speaking = false;
    this.lastPacketAt = null;
  }
  snapshot(
    captureId: string,
    sequence: number,
    text: string,
    finalized: boolean,
  ): VoiceCaptureObservation {
    return {
      capture_id: captureId,
      sequence,
      finalized,
      text_chars: voiceTextChars(text),
      captured_ms: this.capturedMs,
      speaking_ms: this.speakingMs,
      answer_ms: this.answerMs,
      pause_ms: this.pauseMs,
      pause_count: this.pauseCount,
      energy_ms: this.energyMs,
      voiced_samples: this.voicedSamples,
      clipped_samples: this.clippedSamples,
      discontinuities: this.gaps,
    };
  }
}
export function voiceDeliveryMetrics(
  samples: VoiceCaptureObservation[],
  textChars: number,
): VoiceDeliveryMetrics | null {
  if (!samples.length) return null;
  const sum = (
    key:
      | 'captured_ms'
      | 'speaking_ms'
      | 'answer_ms'
      | 'pause_ms'
      | 'pause_count'
      | 'energy_ms'
      | 'voiced_samples'
      | 'clipped_samples'
      | 'text_chars',
  ) => samples.reduce((total, s) => total + s[key], 0);
  const speaking = sum('speaking_ms'),
    pauses = sum('pause_ms');
  const observed = Math.min(textChars, sum('text_chars'));
  return {
    captured_duration_ms: Math.round(sum('captured_ms')),
    speaking_duration_ms: Math.round(speaking),
    answer_duration_ms: Math.round(sum('answer_ms')),
    pause_duration_ms: Math.round(pauses),
    pause_count: sum('pause_count'),
    observed_text_chars: observed,
    speech_rate_chars_per_minute:
      speaking > 0 && observed > 0 ? Math.round((observed * 60000) / sum('answer_ms')) : null,
    mean_volume_dbfs:
      speaking > 0 ? Math.round(10 * Math.log10(sum('energy_ms') / speaking) * 10) / 10 : null,
    clipping_ratio:
      sum('voiced_samples') > 0 ? sum('clipped_samples') / sum('voiced_samples') : null,
  };
}
