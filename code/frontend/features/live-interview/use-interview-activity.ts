import { useEffect, useRef } from 'react';
import type { Interview, InterviewActivityStage } from '@interviewlab/core';
import { interviewsApi } from '../../lib/api/interviews';

export function useInterviewActivity(view: Interview | null, stage: InterviewActivityStage | null) {
  const session = useRef<string | null>(null);
  const turn = view?.turns.at(-1);
  const generation = view?.generation_id ?? turn?.generation_id;
  useEffect(() => {
    if (!view || !turn || !generation || !stage) return;
    session.current ??= crypto.randomUUID();
    const controller = new AbortController();
    let sending = false;
    const send = async () => {
      if (sending) return;
      sending = true;
      try {
        await interviewsApi.activity(
          view.id,
          {
            session_id: session.current!,
            turn_id: turn.id,
            generation_id: generation,
            stage,
          },
          controller.signal,
        );
      } catch {
        // A lost lease expires on the server; the authoritative interview read still reports errors.
      } finally {
        sending = false;
      }
    };
    void send();
    const timer = setInterval(() => void send(), 4000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [view?.id, turn?.id, generation, stage]);
}
