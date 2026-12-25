import type { InterviewReport } from './live-interview';
import { FEEDBACK_DIMENSIONS } from './feedback-template';
import { OBSERVED_INTERVIEW_VERSION, reportFeedback } from './question-scoring';
export function summarizePerformance(reports: InterviewReport[]) {
  const ready = reports.filter(
    (r) =>
      r.status === 'ready' &&
      !r.needs_refresh &&
      (reportFeedback(r)?.assessments.some(
        (a) => Number.isFinite(a.score) && a.score >= 0 && a.score <= 100,
      ) ||
        Object.values(r.dimensions ?? {}).some(
          (d) =>
            d.status === 'observed' &&
            d.score !== null &&
            Number.isFinite(d.score) &&
            d.evidence_refs.length,
        )),
  );
  const version = (r: (typeof ready)[number]) =>
    r.analysis_metadata?.scoring_rubric_version === OBSERVED_INTERVIEW_VERSION
      ? OBSERVED_INTERVIEW_VERSION
      : (r.question_scoring_version ??
        r.analysis_metadata?.scoring_rubric_version ??
        r.analysis_metadata?.rubric_version);
  const rubric = ready[0] && version(ready[0]);
  const comparable = ready.filter((r) => version(r) === rubric);
  const modern = Boolean(ready[0] && reportFeedback(ready[0])?.assessments.length);
  const keys = modern
    ? FEEDBACK_DIMENSIONS.map((d) => d.key)
    : ([
        'technical_knowledge',
        'project_communication',
        'logical_expression',
        'coding_ability',
      ] as const);
  const dimensions = keys.map((key) => {
    const values = comparable.flatMap((r) => {
      if (modern) {
        const a = reportFeedback(r)?.assessments.find((a) => a.dimension === key);
        return a && Number.isFinite(a.score) && a.score >= 0 && a.score <= 100
          ? [{ score: a.score, interview_id: r.interview_id, explanation: a.text }]
          : [];
      }
      const d = r.dimensions[key as keyof InterviewReport['dimensions']];
      return d?.status === 'observed' &&
        d.score !== null &&
        Number.isFinite(d.score) &&
        d.evidence_refs.length
        ? [{ score: d.score, interview_id: r.interview_id, explanation: d.explanation }]
        : [];
    });
    return {
      key,
      count: values.length,
      score: values.length ? values.reduce((a, b) => a + b.score, 0) / values.length : null,
      sources: values,
    };
  });
  return {
    rubric,
    count: comparable.length,
    excluded: ready.length - comparable.length,
    dimensions,
  };
}
