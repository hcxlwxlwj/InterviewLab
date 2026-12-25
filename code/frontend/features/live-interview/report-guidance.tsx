import { Info } from 'lucide-react';
import {
  OBSERVED_INTERVIEW_VERSION,
  reportEvidenceCoverage,
  type Interview,
  type InterviewReport,
} from '@interviewlab/core';

export function reportGuidance(interview: Interview, report: InterviewReport) {
  const notes = ['AI 参考分，未经专业校准。仅供练习复盘，不能预测录用结果。'];
  if (report.analysis_progress?.pending) return notes;
  const coverage = reportEvidenceCoverage(report);
  if (coverage) {
    const total = new Set(interview.turns.map((turn) => turn.main_question_index)).size;
    const { scoredQuestions, observedWeight } = coverage;
    const scope = `${total} 道主问题中有 ${scoredQuestions} 道可评分，已观察维度权重 ${observedWeight}/100。`;
    notes.push(
      observedWeight < 100
        ? (observedWeight ? '仅部分维度有评分依据。' : '本次未取得可评分的作答证据。') +
            scope +
            (report.analysis_metadata?.scoring_rubric_version === OBSERVED_INTERVIEW_VERSION
              ? '仅按有评分依据的维度加权，未展示维度不扣分。'
              : '整场按固定六维计分，未展示的维度计 0 分，不能据此判断实际能力。')
        : scope,
    );
  }
  if (report.overall_score !== null && report.overall_score < 60)
    notes.push('先从一道熟悉的题开始重练。试着用一句话说清结论，再补充一个具体例子。');
  return notes;
}

export function ReportGuidance({
  interview,
  report,
}: {
  interview: Interview;
  report: InterviewReport;
}) {
  return (
    <aside className="report-guidance" aria-label="评分说明">
      <Info size={18} aria-hidden="true" />
      <div>
        {reportGuidance(interview, report).map((note) => (
          <p key={note}>{note}</p>
        ))}
      </div>
    </aside>
  );
}
