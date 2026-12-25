'use client';
import { DeliveryFeedbackPanel } from './report-delivery';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { RotateCcw } from 'lucide-react';
import {
  isQuestionScoringVersion,
  maskSensitiveAnswer,
  type Interview,
  type InterviewEvaluation,
  type InterviewFinding,
  type InterviewReport,
  type InterviewTurn,
} from '@interviewlab/core';
import { Button } from '../../components/ui/button';
import { IndicatorRatings } from './report-standard';
import { QuestionScorecard, PracticeHistory } from './question-scores';
import { ReviewConversationTurn } from './review-conversation';
import { SpeechExpression } from './speech-expression';
import { failureMessage, unscoredMessage, reviewGuide } from './report-reasons';
import { reviewAdvice } from './review-advice';
import { Generating, isReportPending } from './report-progress';
import { ReportBackLink, ReportNavigation } from './report-navigation';
import { EvidenceLink, ReportEvidence } from './report-evidence';
import { ReportGuidance } from './report-guidance';

export type StartReportPractice = (
  interviewId: string,
  input: { turn_id: string; revision: number; goal: string },
) => void;

function Findings({ items }: { items: InterviewFinding[] }) {
  return (
    <>
      {items.map((finding, i) => (
        <div key={i}>
          <p>{maskSensitiveAnswer(finding.text)}</p>
          <EvidenceLink refs={finding.evidence_refs} />
        </div>
      ))}
    </>
  );
}

function EvaluationAdvice({ evaluation }: { evaluation: InterviewEvaluation }) {
  const advice = reviewAdvice(evaluation);
  return advice.length ? (
    <section className="review-training-goal">
      <h3>改进建议</h3>
      {advice.map((text, index) => (
        <div key={index}>
          <p>{maskSensitiveAnswer(text)}</p>
          <EvidenceLink
            refs={evaluation.gaps.flatMap((gap) =>
              gap.text.trim() === text ? gap.evidence_refs : [],
            )}
          />
        </div>
      ))}
    </section>
  ) : null;
}

function ReviewBasis({ turn, report }: { turn: InterviewTurn; report: InterviewReport }) {
  const guide = reviewGuide(report, turn);
  const basis = report.evaluations.find(
    (e) => e.turn_id === turn.id && e.revision === turn.revision,
  )?.local_basis;
  return (
    <>
      {basis && <p>本地评分依据 · {maskSensitiveAnswer(basis)}</p>}
      {guide && (
        <details
          className="dimension-review"
          open={report.missing_turn_ids.includes(turn.id) || undefined}
        >
          <summary>题库复习清单 · {guide.points.length} 项</summary>
          <p>请对照原回答自查。以下要点仅供复习，不代表本题扣分项。</p>
          <ul>
            {guide.points.map((point) => (
              <li key={point}>{maskSensitiveAnswer(point)}</li>
            ))}
          </ul>
          <small>
            题库来源 · {guide.question_id} v{guide.version}
          </small>
        </details>
      )}
    </>
  );
}

function PracticeResultScore({ report }: { report: InterviewReport }) {
  const score = report.question_scores?.[0];
  const failedTurn = report.missing_turn_ids[0];

  if (score) return <QuestionScorecard score={score.score} assessments={score.assessments} />;
  if (failedTurn) return <p role="status">{failureMessage(report, failedTurn)}</p>;
  return (
    <p role="status">
      {isReportPending(report)
        ? '本题评分生成中…'
        : report.status === 'failed'
          ? failureMessage(report, '')
          : isQuestionScoringVersion(report.question_scoring_version)
            ? unscoredMessage(report.evaluations.at(-1))
            : '历史练习没有本版评分。'}
    </p>
  );
}

export function PracticeResult({
  interview,
  report,
  busy,
  retryScore,
  startPractice,
  notice,
}: {
  interview: Interview;
  report: InterviewReport;
  busy: boolean;
  retryScore: () => void;
  startPractice: StartReportPractice;
  notice: ReactNode;
}) {
  const evaluation = report.evaluations.at(-1);
  const parentId = interview.parent_interview_id!;
  return (
    <ReportEvidence turns={interview.turns}>
      <section className="panel">
        <h1>单题重练结果</h1>
        <ReportGuidance interview={interview} report={report} />
        <p>{maskSensitiveAnswer(interview.turns[0]?.text ?? '')}</p>
        <Link href={`/reports/${parentId}/practice`}>返回原面试逐题复盘</Link>
        <PracticeResultScore report={report} />
        {interview.turns.map((t) => (
          <ReviewBasis key={t.id} turn={t} report={report} />
        ))}
        {report.status === 'failed' || report.analysis_progress?.failed ? (
          <button className="live-button" disabled={busy} onClick={retryScore}>
            重试本题评分
          </button>
        ) : null}
        {evaluation && (
          <>
            {!!evaluation.strengths.length && <h3>做得好的地方</h3>}
            <Findings items={evaluation.strengths} />
            <EvaluationAdvice evaluation={evaluation} />
            {report.advice_status === 'failed' && <p>个性化建议暂不可用，本题评分已保留。</p>}
          </>
        )}
        <section className="review-saved-answer">
          <h3>本次回答</h3>
          {interview.turns.map((turn) => (
            <p id={`turn-${turn.id}`} key={turn.id}>
              {maskSensitiveAnswer(turn.answer_text ?? '')}
            </p>
          ))}
        </section>
        <button
          className="live-button"
          disabled={busy}
          onClick={() =>
            startPractice(parentId, {
              turn_id: interview.parent_turn_id!,
              revision: interview.parent_revision!,
              goal: interview.retry_goal ?? '围绕原题补充具体依据',
            })
          }
        >
          再次重练本题
        </button>
        {notice}
      </section>
      {report.speech_expression && (
        <SpeechExpression
          data={report.speech_expression}
          turns={interview.turns}
          onSelect={(id) =>
            document.getElementById(`turn-${id}`)?.scrollIntoView({ block: 'center' })
          }
        />
      )}

      <DeliveryFeedbackPanel feedback={report.delivery_feedback} interview={interview} />
      <section className="panel">
        <PracticeHistory
          report={report}
          turnIds={interview.parent_turn_id ? [interview.parent_turn_id] : undefined}
          originalId={parentId}
        />
      </section>
    </ReportEvidence>
  );
}

function TurnEvaluation({
  evaluation,
  hasQuestionScore,
}: {
  evaluation: InterviewEvaluation;
  hasQuestionScore: boolean;
}) {
  return (
    <>
      {!hasQuestionScore &&
        !evaluation.feedback_assessments?.length &&
        isQuestionScoringVersion(evaluation.question_scoring_version) && (
          <p>{unscoredMessage(evaluation)}</p>
        )}
      {!hasQuestionScore && <IndicatorRatings evaluation={evaluation} />}
      {!!evaluation.strengths.length && (
        <section className="review-feedback-section">
          <h3>亮点</h3>
          <Findings items={evaluation.strengths} />
        </section>
      )}
      <EvaluationAdvice evaluation={evaluation} />
    </>
  );
}

function MissingTurnEvaluation({ turnId, report }: { turnId: string; report: InterviewReport }) {
  if (report.missing_turn_ids.includes(turnId))
    return <p role="status">{failureMessage(report, turnId)}</p>;
  if (isReportPending(report)) return <Generating>本题分析正在生成。</Generating>;
  return <p>本题分析尚未完成。</p>;
}

export function PracticeReportTurn({
  id,
  turn,
  retryMissing,
  report,
  busy,
  startPractice,
}: {
  id: string;
  turn: InterviewTurn;
  retryMissing?: () => void;
  report: InterviewReport;
  busy: boolean;
  startPractice: StartReportPractice;
}) {
  if (turn.answer_status !== 'answered')
    return <ReviewConversationTurn turn={turn}>{null}</ReviewConversationTurn>;
  const questionScore = report.question_scores?.find((score) => score.turn_ids.includes(turn.id));
  const evaluation = report.evaluations.find(
    (item) => item.turn_id === turn.id && item.revision === turn.revision,
  );
  const isScoredTurn = questionScore?.turn_id === turn.id;
  return (
    <ReviewConversationTurn turn={turn} score={isScoredTurn ? questionScore.score : undefined}>
      {questionScore && isScoredTurn && (
        <>
          <QuestionScorecard score={questionScore.score} assessments={questionScore.assessments} />
          <section className="review-history">
            <PracticeHistory report={report} turnIds={questionScore.turn_ids} originalId={id} />
          </section>
        </>
      )}
      {evaluation ? (
        <TurnEvaluation evaluation={evaluation} hasQuestionScore={Boolean(questionScore)} />
      ) : (
        <MissingTurnEvaluation turnId={turn.id} report={report} />
      )}
      <ReviewBasis turn={turn} report={report} />
      {retryMissing && report.missing_turn_ids.includes(turn.id) && (
        <button
          className="live-button secondary"
          disabled={busy || isReportPending(report)}
          onClick={retryMissing}
        >
          重试缺失的逐题分析
        </button>
      )}
      {(turn.follow_up_index === 0 || isScoredTurn) && (
        <button
          className="live-button secondary"
          disabled={busy}
          onClick={() =>
            startPractice(id, {
              turn_id: turn.id,
              revision: turn.revision,
              goal: evaluation?.retry_goal ?? '围绕原题补充本人行动及验证依据',
            })
          }
        >
          重练这一题
        </button>
      )}
    </ReviewConversationTurn>
  );
}

export function PracticeReportPage({
  id,
  retryMissing,
  interview,
  report,
  busy,
  startPractice,
  onSelect,
  notice,
}: {
  id: string;
  interview: Interview;
  report: InterviewReport;
  busy: boolean;
  startPractice: StartReportPractice;
  onSelect: (turnId: string) => void;
  notice: ReactNode;
  retryMissing?: () => void;
}) {
  return (
    <ReportEvidence turns={interview.turns}>
      <section className="report-practice-page">
        <ReportBackLink />
        <div className="report-dialog-heading">
          <div>
            <h1>逐题复盘与重练</h1>
          </div>
        </div>
        <ReportGuidance interview={interview} report={report} />
        <ReportNavigation id={id} current="practice" />
        {notice}
        {isReportPending(report) && (
          <p className="notice" role="status">
            逐题分析正在生成，已完成的评分和原回答可先查看。
          </p>
        )}
        <section className="report-detail">
          <div id="review-panel">
            <div className="turn-reviews">
              <nav className="review-question-index" aria-label="按主问题浏览">
                {interview.turns
                  .filter((turn) => !turn.follow_up_index)
                  .map((turn) => (
                    <a key={turn.id} href={`#turn-${turn.id}`} onClick={() => onSelect(turn.id)}>
                      第 {turn.main_question_index} 题
                    </a>
                  ))}
              </nav>
              {interview.turns.map((turn) => (
                <PracticeReportTurn
                  key={turn.id}
                  retryMissing={retryMissing}
                  id={id}
                  turn={turn}
                  report={report}
                  busy={busy}
                  startPractice={startPractice}
                />
              ))}
            </div>
          </div>
        </section>
        <div className="report-dialog-footer">
          {' '}
          <Button size="sm" asChild>
            <Link href={`/interview/setup?job=${encodeURIComponent(interview.configuration.job)}`}>
              <RotateCcw size={14} />
              重新面试
            </Link>
          </Button>
        </div>
      </section>
    </ReportEvidence>
  );
}
