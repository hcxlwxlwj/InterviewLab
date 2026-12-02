'use client';

import { useEffect, useState } from 'react';
import type { Interview, InterviewReport } from '@interviewlab/core';

export function isReportPending(report: InterviewReport) {
  return (
    ['pending', 'generating'].includes(report.status) ||
    (report.analysis_progress?.pending ?? 0) > 0 ||
    ['pending', 'generating'].includes(report.summary_status ?? '') ||
    report.advice_status === 'pending'
  );
}

export type ReportDisplayState = 'pending' | 'ready' | 'failed' | 'empty' | 'unrequested';
/** A ready database row can still have an unfinished advice task. */
export function reportDisplayState(report: InterviewReport | null): ReportDisplayState {
  if (!report) return 'unrequested';
  if (isReportPending(report)) return 'pending';
  if (
    report.status === 'failed' ||
    (report.analysis_progress?.failed ?? 0) > 0 ||
    Boolean(
      report.analysis_progress &&
        report.analysis_progress.completed < report.analysis_progress.total,
    ) ||
    report.missing_turn_ids.length > 0 ||
    report.summary_status === 'failed' ||
    report.advice_status === 'failed' ||
    (report.summary_status === 'ready' && !report.summary)
  )
    return 'failed';
  if (!(report.analysis_progress?.total ?? report.evaluations.length)) return 'empty';
  if (!report.summary && [undefined, 'not_requested'].includes(report.summary_status))
    return 'unrequested';
  return 'ready';
}

export function reportRetryScope(report: InterviewReport | null): 'missing' | 'summary' | 'advice' {
  if (
    !report ||
    report.missing_turn_ids.length ||
    (report.analysis_progress?.failed ?? 0) > 0 ||
    report.status === 'failed'
  )
    return 'missing';
  if (
    report.summary_status === 'failed' ||
    (!report.summary && report.summary_status !== 'not_applicable')
  )
    return 'summary';
  return 'advice';
}

/** The server seals the interview and its report in the final submission transaction. */
export function reportWaitRemaining(
  interview: Interview | null,
  report: InterviewReport | null,
  now: number,
) {
  if (!interview?.ended_at || !report || !isReportPending(report)) return 0;
  if (!interview.turns.some((turn) => turn.answer_status === 'answered')) return 0;
  const end = Date.parse(interview.ended_at);
  return Number.isFinite(end) ? Math.max(0, end + 30_000 - now) : 0;
}

export function useReportWaiting(interview: Interview | null, report: InterviewReport | null) {
  const [, wake] = useState(0);
  const [entered, setEntered] = useState<string | null>(null);
  const remaining = reportWaitRemaining(interview, report, Date.now());
  useEffect(() => {
    if (interview?.ended_at && remaining === 0) setEntered(interview.id);
  }, [interview?.ended_at, interview?.id, remaining]);
  const deadline = remaining > 0 ? interview?.ended_at : null;
  useEffect(() => {
    if (!deadline) return;
    const update = () => wake((n) => n + 1);
    const timer = window.setTimeout(
      update,
      Math.max(0, Date.parse(deadline) + 30_000 - Date.now()),
    );
    window.addEventListener('focus', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, [deadline]);
  return remaining > 0 && entered !== interview?.id;
}

export function Generating({ children }: { children: React.ReactNode }) {
  return (
    <p role="status" className="report-module-pending">
      {children}
    </p>
  );
}
