'use client';
import { unscoredLabel } from './report-reasons';

import {
  reportFeedback,
  feedbackScore,
  isQuestionScoringVersion,
  maskSensitiveAnswer,
  type QuestionScore,
  FEEDBACK_DIMENSIONS,
  type InterviewReport,
  type InterviewEvaluation,
} from '@interviewlab/core';

export function TotalScore({ score, coverage = 100 }: { score: number | null; coverage?: number }) {
  return (
    <div className="report-total" aria-label={`综合得分：${score ?? '尚未评分'}`}>
      <div className="report-total-ring">
        <svg viewBox="0 0 100 100" aria-hidden="true">
          <circle cx="50" cy="50" r="43" />
          <circle
            className="report-total-value"
            cx="50"
            cy="50"
            r="43"
            pathLength="100"
            strokeDasharray={`${score ?? 0} 100`}
          />
        </svg>
        <span>
          <strong>{score ?? '—'}</strong>
          <small>/ 100</small>
        </span>
      </div>
      <div>
        <b>综合得分</b>
        {score === null ? (
          <small>本场回答不足以形成综合评分</small>
        ) : (
          coverage < 100 && <small>部分参考分 · 已评价权重 {coverage}/100</small>
        )}
      </div>
    </div>
  );
}

export function ReportDistribution({ report }: { report: InterviewReport }) {
  const strengths = report.summary?.strengths.length ?? 0;
  const gaps = report.summary?.improvements.length ?? 0;
  return (
    <div className="report-distribution">
      <b>表现概览</b>
      <div
        className="report-distribution-bar"
        aria-label={`主要优势 ${strengths} 项，优先提升 ${gaps} 项`}
      >
        <span style={{ flex: Math.max(strengths, 1) }}>主要优势 {strengths} 项</span>
        <span style={{ flex: Math.max(gaps, 1) }}>优先提升 {gaps} 项</span>
      </div>
      <b>已分析 {report.evaluations.length} 题</b>
    </div>
  );
}

function formatAbilityScore(score: number | null) {
  return score === null ? '尚未生成' : Number(score.toFixed(1)).toString();
}

export function AbilityRadar({
  feedback,
  pending = false,
  assessments,
  observations,
}: {
  assessments?: import('@interviewlab/core').FeedbackAssessment[];
  observations?: InterviewReport['feedback_observations'];
  feedback: InterviewReport['summary'];
  pending?: boolean;
}) {
  if (pending && !feedback?.feedback_template && !assessments?.length)
    return (
      <div className="radar-pending" role="status">
        <strong>能力画像正在整理</strong>
      </div>
    );
  const dimensions = Object.fromEntries(
    FEEDBACK_DIMENSIONS.map((d) => {
      const a = (assessments ?? feedback?.feedback_template?.assessments)?.find(
        (a) => a.dimension === d.key,
      );
      const observation = observations?.find((item) => item.dimension === d.key);
      const missing = a?.score === 0 && observation && observation.status !== 'observed';
      return [d.key, { score: a?.score ?? null, missing }];
    }),
  );
  const labels = Object.fromEntries(FEEDBACK_DIMENSIONS.map((d) => [d.key, d.short]));
  const entries = Object.entries(dimensions).filter(([, d]) => d.score !== null);
  if (!entries.length) return <p className="radar-pending">本次暂无能力画像。</p>;
  if (entries.length < 3)
    return (
      <div className="ability-bars" role="img" aria-label="已考察维度评分条形图">
        {entries.map(([key, d]) => (
          <div key={key}>
            <span>{labels[key]}</span>
            <strong>{formatAbilityScore(d.score)} / 100</strong>
            <meter min={0} max={100} value={d.score!} aria-label={labels[key]} />
          </div>
        ))}
      </div>
    );
  const point = (index: number, radius: number) => {
    const angle = (index * Math.PI * 2) / entries.length - Math.PI / 2;
    return [220 + Math.cos(angle) * radius, 200 + Math.sin(angle) * radius];
  };
  const observed = entries.flatMap(([, d], index) =>
    d.score === null ? [] : [{ index, score: d.score }],
  );
  return (
    <>
      <svg
        className="ability-radar"
        viewBox="0 0 440 410"
        role="img"
        aria-label={`能力雷达图：${entries.map(([key, d]) => `${labels[key]}${d.missing ? '未展示，计 0 分' : `${formatAbilityScore(d.score)} 分`}`).join('，')}`}
      >
        {[25, 50, 75, 100].map((level) => (
          <polygon
            key={level}
            className="radar-grid"
            points={entries.map((_, i) => point(i, level * 1.32).join(',')).join(' ')}
          />
        ))}
        {entries.map(([key], i) => (
          <line
            key={key}
            className="radar-grid"
            x1="220"
            y1="200"
            x2={point(i, 132)[0]}
            y2={point(i, 132)[1]}
          />
        ))}
        {observed.length === entries.length && (
          <polygon
            className="radar-area"
            points={observed
              .map(({ index, score }) => point(index, score * 1.32).join(','))
              .join(' ')}
          />
        )}
        {observed.map(({ index, score }) => (
          <g key={index}>
            {observed.length !== entries.length && (
              <line
                className="radar-spoke"
                x1="220"
                y1="200"
                x2={point(index, score * 1.32)[0]}
                y2={point(index, score * 1.32)[1]}
              />
            )}
            <circle
              className="radar-point"
              cx={point(index, score * 1.32)[0]}
              cy={point(index, score * 1.32)[1]}
              r="5"
            />
          </g>
        ))}
        {entries.map(([key, d], i) => {
          const [x, y] = point(i, 164);
          return (
            <text key={key} x={x} y={y} textAnchor="middle" dominantBaseline="middle">
              {labels[key]}
              <tspan x={x} dy="24" className="radar-label-score">
                {formatAbilityScore(d.score)}
                {d.missing ? '*' : ''}
              </tspan>
            </text>
          );
        })}
      </svg>
      {entries.some(([, d]) => d.missing) && (
        <p className="radar-caption">* 该维度缺少作答依据，按整场规则计 0 分。</p>
      )}
      <div className="ability-chips">
        {entries.map(([key, d]) => (
          <div key={key}>
            <span>{labels[key]}</span>
            <strong>{d.missing ? '0*' : formatAbilityScore(d.score)}</strong>
          </div>
        ))}
      </div>
    </>
  );
}

export function QuestionCoverage({
  turns,
  evaluations,
  onSelect,
  pending = false,
  failedIds = [],
  scores = [],
}: {
  turns: {
    id: string;
    main_question_index: number;
    follow_up_index: number;
    revision: number;
    answer_status: string;
    text?: string;
  }[];
  evaluations: InterviewEvaluation[];
  scores?: QuestionScore[];
  pending?: boolean;
  failedIds?: string[];
  onSelect: (id: string) => void;
}) {
  if (!turns.length) return null;
  const groups = [...new Set(turns.map((turn) => turn.main_question_index))].map((index) => {
    const group = turns.filter((turn) => turn.main_question_index === index);
    const turn = group.find((item) => !item.follow_up_index) ?? group[0];
    // The last answered follow-up determines whether the cumulative score is available.
    const latest = group.filter((item) => item.answer_status === 'answered').at(-1);
    const evaluation =
      latest && evaluations.find((e) => e.turn_id === latest.id && e.revision === latest.revision);
    const verified = scores.find((s) => s.main_question_index === index)?.score;
    const score = verified;
    const state =
      score !== undefined
        ? `${Math.round(score)} 分`
        : !latest
          ? '未作答'
          : failedIds.includes(latest.id)
            ? '待重试'
            : evaluation
              ? isQuestionScoringVersion(evaluation.question_scoring_version)
                ? unscoredLabel(evaluation)
                : '历史报告无单题分'
              : pending
                ? '分析中'
                : '尚未分析';
    return { turn, score, state, target: verified === undefined && latest ? latest.id : turn.id };
  });
  return (
    <section className="panel question-coverage">
      <h2>逐题表现</h2>
      <div className="question-score-list" role="group" aria-label="按题目查看分析详情">
        {groups.map(({ turn, score, state, target }) => {
          const question = maskSensitiveAnswer(turn.text ?? `第 ${turn.main_question_index} 题`);
          return (
            <button
              key={turn.id}
              onClick={() => onSelect(target)}
              aria-label={`第 ${turn.main_question_index} 题${turn.follow_up_index ? `追问 ${turn.follow_up_index}` : ''}，${state}`}
            >
              <span className="question-score-number">Q{turn.main_question_index}</span>
              <span className="question-score-main">
                <span className="question-score-question" title={question}>
                  {question}
                </span>
                {score !== undefined ? (
                  <meter
                    min={0}
                    max={100}
                    value={score}
                    aria-label={`第${turn.main_question_index}题 ${state}`}
                  />
                ) : (
                  <span className="question-score-empty-track" />
                )}
              </span>
              <strong>{state}</strong>
            </button>
          );
        })}
      </div>
    </section>
  );
}

export function FeedbackScoreTable({ report }: { report: InterviewReport }) {
  const feedback = reportFeedback(report);
  if (!feedback?.assessments.length) return null;
  const total = { ...feedbackScore(feedback), score: report.overall_score };
  return (
    <section className="template-score-summary">
      <h3>五、评分汇总</h3>
      <div className="template-score-table">
        <table>
          <thead>
            <tr>
              <th>评价维度</th>
              <th>权重</th>
              <th>得分</th>
              <th>评分依据（具体行为）</th>
            </tr>
          </thead>
          <tbody>
            {FEEDBACK_DIMENSIONS.map((d) => {
              const a = feedback?.assessments.find((a) => a.dimension === d.key);
              if (!a) return null;
              return (
                <tr key={d.key}>
                  <th scope="row">{d.label}</th>
                  <td>{d.weight}</td>
                  <td>{`${Math.round(((a.score * d.weight) / 100) * 10) / 10} / ${d.weight}`}</td>
                  <td>
                    {maskSensitiveAnswer(a.text)}
                    {!!a?.evidence_refs.length && (
                      <details className="report-evidence">
                        <summary>查看评分依据</summary>
                        {a.evidence_refs.map((r, i) => (
                          <blockquote key={i}>“{maskSensitiveAnswer(r.quote)}”</blockquote>
                        ))}
                      </details>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p>
        {total.score === null
          ? `暂无已评价维度，暂不计算综合分。`
          : `综合参考分 ${total.score} / 100${total.coverage < 100 ? `（按已评价权重 ${total.coverage}/100 归一化）` : ''}`}
      </p>
    </section>
  );
}
