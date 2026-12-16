'use client';
import {
  maskSensitiveAnswer,
  REPORT_INDICATORS,
  type InterviewEvaluation,
} from '@interviewlab/core';
import { EvidenceLink } from './report-evidence';

export function IndicatorRatings({ evaluation }: { evaluation: InterviewEvaluation }) {
  if (!evaluation.indicator_assessments) return null;
  return (
    <section className="report-indicator-ratings" aria-label="本题指标评分">
      <h3>本题行为指标</h3>
      {evaluation.indicator_assessments.map((rating) => {
        const indicator = REPORT_INDICATORS.find((i) => i.id === rating.indicator_id);
        return (
          <article key={rating.indicator_id}>
            <h4>
              {indicator?.title ?? rating.indicator_id} ·{' '}
              {rating.level === null ? '未观察' : `${rating.level} / 4 档`}
            </h4>
            <p>{maskSensitiveAnswer(rating.text)}</p>
            <EvidenceLink refs={rating.evidence_refs} />
            {rating.level !== null && (
              <p className="report-anchor">评分依据：{indicator?.anchors[rating.level]}</p>
            )}
          </article>
        );
      })}
    </section>
  );
}
