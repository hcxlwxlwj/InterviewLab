import type { InterviewEvaluation } from '@interviewlab/core';

/** Use one source for the next action instead of repeating gaps, goals and references. */
export function reviewAdvice(
  evaluation: Pick<InterviewEvaluation, 'retry_goal' | 'gaps' | 'reference_points'> &
    Partial<Pick<InterviewEvaluation, 'turn_id' | 'revision' | 'response_assessments'>>,
): string[] {
  const current = evaluation.response_assessments?.find(
    (r) => r.turn_id === evaluation.turn_id && r.revision === evaluation.revision,
  );
  if (
    current?.response_eligibility === 'answer' &&
    ['administrative', 'protocol'].includes(current.question_scope.kind)
  )
    return [];
  if (
    current?.response_eligibility === 'non_answer' &&
    current.question_scope.kind === 'experience_detail'
  )
    return ['请用自己的经历直接回答，说明你本人负责的部分和具体做法。'];
  const goal = evaluation.retry_goal.trim();
  if (goal) return [goal];
  const gaps = evaluation.gaps.map((item) => item.text.trim()).filter(Boolean);
  return [
    ...new Set(
      gaps.length ? gaps : evaluation.reference_points.map((text) => text.trim()).filter(Boolean),
    ),
  ];
}
