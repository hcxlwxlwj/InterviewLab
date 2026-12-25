/** 仅在已校验的作答没有任何维度分时，按切题程度和可核查的原文给部分分。 */
import {
  OFF_TOPIC_BASIS,
  responseCanSupportScore,
  type InterviewEvaluation,
  type InterviewTurn,
} from '@interviewlab/core';

export function scorePartialAnswer(value: InterviewEvaluation, turn: InterviewTurn) {
  const row = value.response_assessments?.find(
    (r) => r.turn_id === turn.id && r.revision === turn.revision,
  );
  if (!row || !value.feedback_observations || value.feedback_assessments?.length) return;
  const { kind, dimensions } = row.question_scope;
  if (!dimensions.length || kind === 'administrative' || kind === 'protocol') return;
  const raw = turn.answer_text?.trim() ?? '';
  const unrelated =
    turn.input_mode === 'text_fallback' &&
    turn.follow_up_index === 0 &&
    row.act === 'off_topic' &&
    row.response_eligibility === 'non_answer' &&
    row.relevance === 'nonresponsive' &&
    dimensions.length === 1 &&
    raw.length <= 1500;
  if (!unrelated && !responseCanSupportScore(row)) return;
  const unknown = row.act === 'dont_know';
  if (unknown && !['technical', 'business'].includes(turn.stage ?? '')) return;
  if (
    !unrelated &&
    !unknown &&
    row.sufficiency !== 'needs_detail' &&
    row.sufficiency !== 'not_demonstrated' &&
    row.relevance !== 'partial'
  )
    return;
  // Never infer technical mastery from a claim or score unrelated dimensions.
  const allowed = unrelated
    ? dimensions
    : dimensions.filter((d) =>
        unknown
          ? d === 'professional_foundation'
          : d !== 'professional_foundation' || row.knowledge_evidence === 'demonstrated',
      );
  const dimension =
    kind === 'experience_detail' && allowed.includes('project_reflection')
      ? 'project_reflection'
      : (allowed.find((d) => d !== 'communication') ?? allowed[0]);
  const observation = value.feedback_observations.find((o) => o.dimension === dimension);
  if (!dimension || !observation || observation.status !== 'insufficient_evidence') return;
  const strength = value.strengths.flatMap((s) => s.evidence_refs)[0];
  const quote = strength ?? value.gaps.flatMap((g) => g.evidence_refs)[0];
  if (!raw || (!quote && !unrelated && raw.length > 1500)) return;
  const ref = quote ?? { turn_id: turn.id, revision: turn.revision, quote: raw };
  if (
    ref.turn_id !== turn.id ||
    ref.revision !== turn.revision ||
    !raw.includes(ref.quote.trim()) ||
    !/[\p{L}\p{N}]/u.test(ref.quote)
  )
    return;
  const score =
    unrelated || unknown
      ? 0
      : row.sufficiency === 'not_demonstrated'
        ? 15
        : row.relevance === 'partial'
          ? 25
          : strength
            ? 45
            : 35;
  const basis = unrelated
    ? '未回应所问内容'
    : unknown
      ? '明确表示不会'
      : row.sufficiency === 'not_demonstrated'
        ? '尚未展示所问内容'
        : row.relevance === 'partial'
          ? '仅回应部分问题'
          : strength
            ? '已给出相关内容，细节不足'
            : '回应了问题，仍需补充细节';
  const text = `${basis}。${row.explanation}`;
  value.local_basis = unrelated ? OFF_TOPIC_BASIS : `部分评分规则 v1 · ${basis}（${score} 分）`;
  value.feedback_assessments = [{ dimension, score, text, evidence_refs: [ref] }];
  Object.assign(observation, { status: 'observed', text, evidence_refs: [ref] });
}
