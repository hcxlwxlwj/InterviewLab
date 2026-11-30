import type { Interview } from './live-interview';
import { interviewDeadline, interviewDurationMinutes } from './live-interview';

export type InterviewActivityStage =
  | 'thinking'
  | 'question_speaking'
  | 'awaiting_answer'
  | 'answering'
  | 'answer_complete';

export interface InterviewActivity {
  session_id: string;
  turn_id: string;
  generation_id: string;
  stage: InterviewActivityStage;
}

/** A live answer may use three more minutes after the normal two-minute grace. */
export function interviewAbsoluteDeadline(interview: Interview): number {
  return interviewDeadline(interview.started_at!, interviewDurationMinutes(interview)) + 180000;
}

/** Business timing is independent of model availability and never interrupts at the target. */
export function interviewTimeDecision(
  interview: Interview,
  activeStage?: InterviewActivityStage,
  now = Date.now(),
): 'continue' | 'wait_for_question' | 'wait_for_answer' | 'finish' {
  if (!interview.started_at || !interview.target_at) return 'continue';
  const target = Date.parse(interview.target_at);
  const deadline = interviewDeadline(interview.started_at, interviewDurationMinutes(interview));
  if (now >= interviewAbsoluteDeadline(interview)) return 'finish';
  if (now < target - 30000) return 'continue';
  const last = interview.turns.at(-1);
  if (interview.status === 'paused') return now >= deadline ? 'finish' : 'continue';
  if (last?.answer_status !== 'waiting') return 'finish';
  if (activeStage === 'question_speaking') return 'wait_for_question';
  if (activeStage === 'answering') return 'wait_for_answer';
  if (last?.answer_status === 'waiting') return now >= deadline ? 'finish' : 'wait_for_answer';
  return 'finish';
}

export function interviewClosingMessage(reason: string | null): string {
  if (reason?.startsWith('participation:'))
    return '我们先结束这次面试，感谢你的参与。已保存的回答会用于本次复盘。';
  if (reason === 'target_time_reached' || reason === 'hard_deadline')
    return '今天的面试时间到了，我们就交流到这里。感谢你的分享，接下来会根据已保存的回答整理复盘。';
  return '今天的面试就到这里，感谢你的分享。接下来会根据本次回答整理复盘，帮助你准备下一次练习。';
}
