import { useEffect, useRef } from 'react';
import { closingPresentationReady } from './interview-activity';

export function useClosingPresentation(
  id: string,
  terminal: boolean,
  voice: { active: boolean; closingPlayed: boolean },
  complete: () => void,
) {
  const latest = useRef({ voice, complete });
  latest.current = { voice, complete };
  useEffect(() => {
    if (!terminal) return;
    const started = Date.now();
    const timer = setInterval(() => {
      const { voice, complete } = latest.current;
      if (closingPresentationReady(Date.now() - started, voice.active, voice.closingPlayed)) {
        clearInterval(timer);
        complete();
      }
    }, 200);
    return () => clearInterval(timer);
  }, [id, terminal]);
}
