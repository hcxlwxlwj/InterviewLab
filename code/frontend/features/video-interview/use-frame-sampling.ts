'use client';
import { useEffect, useRef, useState, type RefObject } from 'react';
import type { Interview } from '@interviewlab/core';
import { interviewsApi } from '../../lib/api/interviews';
import {
  captureCameraFrame,
  VideoFrameSampler,
  type SamplingContext,
  type SamplingStatus,
} from './frame-sampler';
export function useFrameSampling(
  interview: Interview | undefined,
  camera: MediaStream | null,
  video: RefObject<HTMLVideoElement | null>,
  suspended: boolean,
) {
  const [consent, updateConsent] = useState(false);
  const samplerRef = useRef<VideoFrameSampler | null>(null);
  const [status, setStatus] = useState<SamplingStatus>({ state: 'waiting', message: '' });
  const turn = interview?.turns.at(-1);
  const context = useRef<SamplingContext>({
    turnId: null,
    active: false,
    visible: false,
    cameraReady: false,
  });
  const track = camera?.getVideoTracks()[0];
  // The sampler reads fresh business state after encoding too, avoiding late old-question uploads.
  context.current = {
    turnId: turn?.id ?? null,
    active:
      interview?.configuration.interaction_mode === 'realtime_video' &&
      interview.status === 'in_progress' &&
      turn?.answer_status === 'waiting' &&
      !suspended,
    visible: true,
    cameraReady: Boolean(track && track.readyState === 'live' && track.enabled && !track.muted),
  };
  useEffect(() => {
    if (!consent || !interview?.id) return;
    const id = interview.id;
    const sampler = new VideoFrameSampler({
      context: () => ({
        ...context.current,
        visible: document.visibilityState === 'visible',
        cameraReady:
          context.current.cameraReady &&
          Boolean(
            video.current?.srcObject &&
              (video.current.srcObject as MediaStream)
                .getVideoTracks()
                .some((t) => t.readyState === 'live' && t.enabled && !t.muted),
          ),
      }),
      read: (signal) => interviewsApi.videoAnalysis(id, signal),
      upload: (input, signal) => interviewsApi.analyzeVideoFrame(id, input, signal),
      capture: () => captureCameraFrame(video.current),
      status: setStatus,
    });
    samplerRef.current = sampler;
    void sampler.tick();
    const timer = setInterval(() => void sampler.tick(), 1000);
    return () => {
      clearInterval(timer);
      sampler.dispose();
      if (samplerRef.current === sampler) samplerRef.current = null;
    };
  }, [consent, interview?.id, video]);
  function setConsent(enabled: boolean) {
    if (!enabled) {
      context.current.active = false;
      samplerRef.current?.dispose();
    }
    updateConsent(enabled);
  }
  return { consent, setConsent, status };
}
