import type { VideoAnalysisReport, VideoFrameAnalysis, VideoFrameInput } from '@interviewlab/core';
import { ApiClientError } from '../../lib/api/http';

export interface SamplingContext {
  turnId: string | null;
  active: boolean;
  visible: boolean;
  cameraReady: boolean;
}
export interface SamplingStatus {
  state: 'checking' | 'waiting' | 'uploading' | 'unavailable' | 'limit' | 'error';
  message: string;
}
interface SamplingDependencies {
  context: () => SamplingContext;
  read: (signal: AbortSignal) => Promise<VideoAnalysisReport>;
  upload: (input: VideoFrameInput, signal: AbortSignal) => Promise<VideoFrameAnalysis>;
  capture: () => Promise<string | null>;
  status: (value: SamplingStatus) => void;
  now?: () => number;
  uuid?: () => string;
}
/** One in-flight request, no image queue, no automatic POST retries. Owns no camera tracks. */
export class VideoFrameSampler {
  private busy = false;
  private disposed = false;
  private available: boolean | null = null;
  private counts = new Map<string, number>();
  private total = 0;
  private nextAt = 0;
  private needsRead = true;
  private controller: AbortController | null = null;
  private now: () => number;
  constructor(private deps: SamplingDependencies) {
    this.now = deps.now ?? Date.now;
  }
  private eligible(context: SamplingContext) {
    return (
      !this.disposed &&
      context.active &&
      context.visible &&
      context.cameraReady &&
      Boolean(context.turnId)
    );
  }
  dispose() {
    this.disposed = true;
    this.controller?.abort();
  }
  private emit(state: SamplingStatus['state'], message: string) {
    if (!this.disposed) this.deps.status({ state, message });
  }
  async tick() {
    const context = { ...this.deps.context() };
    if (
      !this.eligible(context) ||
      this.busy ||
      this.available === false ||
      this.now() < this.nextAt
    )
      return;
    this.busy = true;
    const controller = new AbortController();
    this.controller = controller;
    try {
      if (this.needsRead) {
        this.emit('checking', '正在检查画面分析服务…');
        const report = await this.deps.read(controller.signal);
        if (this.disposed) return;
        this.available = report.available;
        if (!report.available) {
          this.emit('unavailable', '画面分析服务尚未配置，本机预览与面试可继续。');
          return;
        }
        this.counts.clear();
        for (const sample of report.samples)
          this.counts.set(sample.turn_id, (this.counts.get(sample.turn_id) ?? 0) + 1);
        this.total = report.coverage.total;
        this.needsRead = report.coverage.pending > 0;
        // Wait a full sampling interval after consent/reconnect; never burst after tab restoration.
        this.nextAt = this.now() + 15000;
        this.emit('waiting', `画面分析已开启，已登记${this.total}张；作答时每15秒最多采样一张。`);
        return;
      }
      if (this.total >= 30 || (this.counts.get(context.turnId!) ?? 0) >= 3) {
        this.emit(
          'limit',
          this.total >= 30
            ? '本场已达到30张采样上限，已完成结果会用于报告。'
            : '本题已达到3张采样上限，下一题继续。',
        );
        return;
      }
      const capturedAt = new Date(this.now()).toISOString();
      const image = await this.deps.capture();
      const latest = this.deps.context();
      if (!this.eligible(latest) || latest.turnId !== context.turnId) return;
      this.nextAt = this.now() + 15000;
      if (!image) {
        this.emit('waiting', '摄像头画面尚未就绪，本次采样已跳过。');
        return;
      }
      const input: VideoFrameInput = {
        sample_id: (this.deps.uuid ?? (() => crypto.randomUUID()))(),
        turn_id: context.turnId!,
        captured_at: capturedAt,
        consent: true,
        image_base64: image,
      };
      this.total++;
      this.counts.set(context.turnId!, (this.counts.get(context.turnId!) ?? 0) + 1);
      this.emit('uploading', '正在分析一张摄像头截图，面试可继续。');
      const result = await this.deps.upload(input, controller.signal);
      if (result.status === 'failed')
        this.emit('error', '上一张截图分析失败，已跳过；后续采样不影响面试。');
      else this.emit('waiting', `已登记${this.total}张截图，面试结束后展示画面反馈。`);
      if (result.status === 'pending') this.needsRead = true;
    } catch (error) {
      if (this.disposed) return;
      this.nextAt = this.now() + 30000;
      this.needsRead = true; // Reconcile an ambiguous timeout before reserving another image.
      if (error instanceof ApiClientError && [401, 403, 404, 501].includes(error.status)) {
        this.available = false;
        this.emit(
          error.status === 501 ? 'unavailable' : 'error',
          error.status === 501
            ? '画面分析服务不可用，本机预览与面试可继续。'
            : '画面分析已停止，请确认登录和面试状态后重新开启。',
        );
      } else this.emit('error', '本次截图未完成，稍后检查状态；语音和回答提交可继续。');
    } finally {
      this.busy = false;
      if (this.controller === controller) this.controller = null;
    }
  }
}

/** Draws only the supplied camera preview; never accepts the screen-sharing preview. */
export async function captureCameraFrame(video: HTMLVideoElement | null): Promise<string | null> {
  if (!video || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0)
    return null;
  const stream = video.srcObject as MediaStream | null;
  if (!stream?.getVideoTracks().some((t) => t.readyState === 'live' && t.enabled && !t.muted))
    return null;
  const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
  canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
  try {
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.7),
    );
    if (!blob || blob.type !== 'image/jpeg' || blob.size > 200000) return null;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}
