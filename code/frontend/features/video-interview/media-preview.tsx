'use client';
import { memo, useEffect, useRef, type RefObject } from 'react';

/** The room timer and live transcript must not reattach a playing media stream. */
export const MediaPreview = memo(function MediaPreview({
  stream,
  className,
  videoRef,
}: {
  stream: MediaStream;
  className?: string;
  videoRef?: RefObject<HTMLVideoElement | null>;
}) {
  const localVideo = useRef<HTMLVideoElement>(null);
  const video = videoRef ?? localVideo;
  useEffect(() => {
    const element = video.current;
    if (!element) return;
    if (element.srcObject !== stream) element.srcObject = stream;
    return () => {
      // Track ownership stays with useLocalMedia; detach only this preview.
      if (element.srcObject === stream) element.srcObject = null;
    };
  }, [stream, video]);
  return <video ref={video} autoPlay muted playsInline className={className} />;
});
