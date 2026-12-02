import type { Interview, InterviewActivityStage } from '@interviewlab/core';

/** Only presentation state is sent; unsaved answer content stays in the browser. */
export function interviewActivityStage(
  view: Interview | null,
  draft: string,
  voice: { playing: boolean; talking: boolean; thinking: boolean },
): InterviewActivityStage | null {
  if (view?.status !== 'in_progress' || !view.turns.length) return null;
  if (view.turns.at(-1)?.answer_status !== 'waiting')
    return view.generation_status === 'pending' || voice.thinking ? 'thinking' : 'answer_complete';
  if (voice.playing) return 'question_speaking';
  if (voice.talking || draft.trim()) return 'answering';
  if (view.generation_status === 'pending' || voice.thinking) return 'thinking';
  return view.turns.at(-1)?.answer_status === 'waiting' ? 'awaiting_answer' : 'answer_complete';
}

/** Failed speech or a missing receipt cannot keep the report transition open forever. */
export function closingPresentationReady(elapsedMs: number, voiceActive: boolean, played: boolean) {
  return elapsedMs >= 15000 || (elapsedMs >= 2000 && (!voiceActive || played));
}
