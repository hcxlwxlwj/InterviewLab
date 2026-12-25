/** 报告专业知识入口：只接纳冻结版本内、来源可追溯的评价参考。 */
import type {
  InterviewSnapshot,
  InterviewRetrieval,
  InterviewReport,
  InterviewTurn,
} from '@interviewlab/core';

export function professionalEvaluationReferences(
  snapshot: InterviewSnapshot,
  retrieval?: InterviewRetrieval,
) {
  const allowedSources = new Set(snapshot.knowledge.sources.map((s) => s.id));
  return retrieval?.release === snapshot.knowledge.content_version
    ? retrieval.chunks
        .filter(
          (c) =>
            ['professional', 'question', 'evaluation_reference'].includes(c.kind ?? '') &&
            c.source_refs.length > 0 &&
            c.source_refs.every((source) => allowedSources.has(source)),
        )
        .slice(0, 5)
    : [];
}

// Use the confirmed gap to choose what to practise. Observation points are prompts,
// not evidence that the candidate made an error.
export function guideAdvice(report: InterviewReport, turns: InterviewTurn[]) {
  const next_steps: string[] = [];
  for (const guide of report.review_guides ?? []) {
    const turn = turns.find(
      (t) =>
        t.id === guide.turn_id &&
        t.revision === guide.revision &&
        t.knowledge_question_id === guide.question_id,
    );
    if (!turn || turn.follow_up_index !== 0 || !guide.points.length) continue;
    const current = report.evaluations.find(
      (e) => e.turn_id === turn.id && e.revision === turn.revision,
    );
    if (!current?.gaps.length || !current.feedback_assessments?.length || current.local_basis)
      continue;
    if (
      turns.some(
        (t) =>
          t.main_question_index === turn.main_question_index &&
          t.follow_up_index > 0 &&
          t.answer_status === 'answered',
      )
    )
      continue;
    next_steps.push(
      `重练第 ${turn.main_question_index} 题：${current.retry_goal}；验收：对照题库自查「${guide.points[0]}」，标出回答中对应的原话。`,
    );
    if (next_steps.length === 2) break;
  }
  return next_steps.length ? { next_steps } : undefined;
}
