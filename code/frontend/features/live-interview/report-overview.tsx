'use client';
import { DeliveryFeedbackPanel } from './report-delivery';
import { VoiceAnalysisPanel } from './report-voice';
import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { FileText } from 'lucide-react';
import {
  FEEDBACK_DIMENSIONS,
  feedbackScore,
  reportFeedback,
  type Interview,
  type InterviewReport,
} from '@interviewlab/core';
import { Button } from '../../components/ui/button';
import { AbilityRadar, TotalScore, QuestionCoverage } from './report-charts';
import { Generating, isReportPending } from './report-progress';
import { printReport } from './report-export';
import { ReportInsights } from './report-insights';
import { SpeechExpression } from './speech-expression';

function ReportHeading({ interview, report }: { interview: Interview; report: InterviewReport }) {
  const id = interview.id;
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  return (
    <>
      <div className="page-heading report-page-heading">
        <div>
          <h1>面试分析报告</h1>
          <p>{interview.job_title}</p>
        </div>
        <div className="page-actions">
          <Button variant="outline" size="sm" asChild>
            <Link href={`/reports/${id}/practice`}>逐题复盘</Link>
          </Button>
          <Button variant="outline" size="sm" asChild>
            <Link href="/me/interviews">
              <FileText size={14} />
              查看记录
            </Link>
          </Button>
          <Button
            variant="default"
            size="sm"
            disabled={exporting}
            onClick={async () => {
              setExporting(true);
              setExportError('');
              try {
                await printReport(interview, report);
              } catch {
                setExportError('无法打开打印预览，请重试并检查浏览器打印设置。');
              } finally {
                setExporting(false);
              }
            }}
          >
            {exporting ? '正在准备…' : '导出报告'}
          </Button>
          {(report.analysis_progress?.pending ?? 0) > 0 ? (
            <Generating>正在汇总评分</Generating>
          ) : (
            <TotalScore
              score={report.overall_score}
              coverage={feedbackScore(reportFeedback(report)).coverage}
            />
          )}
        </div>
      </div>
      {exportError && <p role="alert">{exportError}</p>}
    </>
  );
}

function summaryMessage(report: InterviewReport) {
  if (report.summary_status === 'failed') return '整场总结生成失败，已完成的逐题复盘仍可查看。';
  if (report.summary_status === 'not_requested' || !report.summary_status)
    return '整场总结尚未生成。';
  if (report.summary_status === 'not_applicable')
    return '本次没有足够的评价证据生成整场总结，可查看原回答和逐题分析。';
  if (report.status === 'failed') return '暂无成功的逐题分析，请先重试缺失分析。';
  return report.analysis_progress?.pending
    ? '逐题分析完成后整理整场总结。'
    : '正在整理整场总结与跨题评语。';
}

export function ReportSummary({
  report,
  busy,
  onRetry,
  onRetryAdvice,
  onSelect,
}: {
  report: InterviewReport;
  busy: boolean;
  onRetry: () => void;
  onRetryAdvice?: () => void;
  onSelect: (turnId: string) => void;
}) {
  return (
    <section className={report.summary ? 'report-summary-modules' : 'panel'} aria-label="整场总结">
      {!report.summary &&
        (['pending', 'generating'].includes(report.summary_status ?? '') ? (
          <Generating>{summaryMessage(report)}</Generating>
        ) : (
          <p role="status">{summaryMessage(report)}</p>
        ))}
      <ReportInsights
        report={report}
        onSelect={onSelect}
        onRetryAdvice={onRetryAdvice}
        busy={busy || ['pending', 'generating'].includes(report.status)}
      />
      {report.evaluations.length > 0 &&
        !report.summary &&
        ['failed', 'not_requested', undefined].includes(report.summary_status) && (
          <button className="live-button" disabled={busy} onClick={onRetry}>
            {report.summary_status === 'failed' ? '重试整场总结' : '生成整场总结'}
          </button>
        )}
    </section>
  );
}

export function ReportOverview({
  interview,
  report,
  busy,
  onRetrySummary,
  onRetryAdvice,
  onSelect,
  children,
}: {
  interview: Interview;
  report: InterviewReport;
  busy: boolean;
  onRetrySummary: () => void;
  onRetryAdvice?: () => void;
  onSelect: (turnId: string) => void;
  children: ReactNode;
}) {
  const id = interview.id;
  const reportPending = isReportPending(report);
  const scoringPending = (report.analysis_progress?.pending ?? 0) > 0;
  const assessments = scoringPending ? [] : (reportFeedback(report)?.assessments ?? []);
  return (
    <>
      <ReportHeading interview={interview} report={report} />
      {children}
      <div className="report-grid">
        <div className="report-stack">
          {scoringPending && <Generating>正在整理各维度评分</Generating>}
          {!!assessments.length && (
            <div className="report-visual-row">
              <section className="panel score-panel" aria-label="六维能力画像">
                <h2>能力画像</h2>
                <AbilityRadar
                  feedback={report.summary}
                  assessments={report.feedback_assessments}
                  pending={reportPending}
                />
                <details className="dimension-review">
                  <summary>查看维度评语和回答原文</summary>
                  {assessments.map((a) => (
                    <article key={a.dimension}>
                      <h3>{FEEDBACK_DIMENSIONS.find((d) => d.key === a.dimension)?.short}</h3>
                      <p>{a.text}</p>
                      {a.evidence_refs.map((ref) => {
                        const turn = interview.turns.find(
                          (t) => t.id === ref.turn_id && t.revision === ref.revision,
                        );
                        return (
                          turn && (
                            <button
                              type="button"
                              className="report-insight-link"
                              key={turn.id + ref.quote}
                              onClick={() => onSelect(turn.id)}
                            >
                              第 {turn.main_question_index} 题 · “{ref.quote}”
                            </button>
                          )
                        );
                      })}
                    </article>
                  ))}
                </details>
              </section>
              <QuestionCoverage
                turns={interview.turns}
                evaluations={report.evaluations}
                scores={report.question_scores}
                pending={reportPending}
                failedIds={report.missing_turn_ids}
                onSelect={onSelect}
              />
            </div>
          )}
          {report.speech_expression && (
            <SpeechExpression
              data={report.speech_expression}
              turns={interview.turns}
              onSelect={onSelect}
            />
          )}
          {(report.summary ||
            (report.analysis_progress?.total ?? report.evaluations.length) > 0) && (
            <ReportSummary
              report={report}
              busy={busy}
              onRetry={onRetrySummary}
              onRetryAdvice={onRetryAdvice}
              onSelect={onSelect}
            />
          )}
          <DeliveryFeedbackPanel feedback={report.delivery_feedback} interview={interview} />
          <VoiceAnalysisPanel analysis={report.voice_analysis} interview={interview} />
        </div>
      </div>
      <Link
        id="interview-details-trigger"
        className="report-details-action"
        href={`/reports/${id}/practice`}
      >
        <FileText size={18} /> 逐题复盘与重练
      </Link>
    </>
  );
}
