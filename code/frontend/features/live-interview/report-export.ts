import { reportPrintStyle } from './report-print-style';
import { failureMessage, unscoredMessage, reviewGuide } from './report-reasons';
import { reviewAdvice } from './review-advice';
import { reportGuidance } from './report-guidance';
import {
  FEEDBACK_DIMENSIONS,
  OBSERVED_INTERVIEW_VERSION,
  reportFeedback,
  feedbackScore,
  isQuestionScoringVersion,
  maskSensitiveAnswer,
  maskedEvidenceQuote,
  type InterviewEvidence,
  reportEvidenceCoverage,
  REPORT_INDICATORS,
  REPORT_RUBRIC,
  FRONTEND_RUBRIC_VERSION,
  type Interview,
  type InterviewReport,
  type InterviewFinding,
} from '@interviewlab/core';

const escape = (value: unknown) =>
  maskSensitiveAnswer(String(value ?? '')).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
const list = (items: string[]) => `<ul>${items.map((s) => `<li>${escape(s)}</li>`).join('')}</ul>`;
function deliveryFeedbackHtml(report: InterviewReport): string {
  const recommendations =
    report.delivery_feedback?.recommendations.filter((r) => r.category === 'video') ?? [];
  if (!recommendations.length) return '';
  return `<h2>视频观察</h2>${recommendations.map((r) => `<p>${escape(r.title)}</p>`).join('')}`;
}

/** A complete printable snapshot; all interview/model text is escaped, with no remote assets. */
export function reportExportHtml(interview: Interview, report: InterviewReport): string {
  const quote = (ref: InterviewEvidence) => escape(maskedEvidenceQuote(ref, interview.turns));
  const findings = (items: InterviewFinding[]) =>
    items
      .map(
        (f) =>
          `<article><p>${escape(f.text)}</p>${f.evidence_refs.map((r) => `<blockquote>“${quote(r)}”</blockquote>`).join('')}</article>`,
      )
      .join('');

  const progress = report.analysis_progress;
  const summary = report.summary;
  const feedback = reportFeedback(report);
  const speech = report.speech_expression;
  const speechHtml = speech
    ? `<h2>口语表达观察</h2><p>按本场 ${speech.voice_answers} 道语音回答的转写统计，不计入评分。</p>` +
      (speech.observations
        .map(
          (item) =>
            `<h3>${escape(item.label)} · ${item.count} 处，涉及 ${item.answer_count} 道回答</h3><blockquote>${quote(item.example)}</blockquote>${item.suggestion ? `<p>${escape(item.suggestion)}</p>` : ''}`,
        )
        .join('') || '<p>转写中未识别到本栏关注的表达。</p>')
    : '';
  const templateTotal = { ...feedbackScore(feedback), score: report.overall_score };
  const normalized =
    report.analysis_metadata?.scoring_rubric_version === OBSERVED_INTERVIEW_VERSION;
  const weighting =
    !normalized && reportEvidenceCoverage(report)
      ? '按固定六维权重计分'
      : `已评价权重 ${templateTotal.coverage}/100，按已评价维度加权`;
  const coverage = reportEvidenceCoverage(report);
  const questionCount = new Set(interview.turns.map((t) => t.main_question_index)).size;
  const rows = FEEDBACK_DIMENSIONS.flatMap((d) => {
    const a = feedback?.assessments.find((item) => item.dimension === d.key);
    if (!a) return [];
    const missing = coverage && !a.evidence_refs.length && a.score === 0;
    const score = Number(a.score.toFixed(2));
    const points = Number(((a.score * d.weight) / 100).toFixed(3));
    return [
      `<tr><td>${escape(d.short)}</td><td>${d.weight}%</td><td>${missing ? '未展示' : score}</td><td><svg class="bar" viewBox="0 0 100 5"><rect width="100" height="5" rx="2" fill="#e1e8ef"/><rect width="${score}" height="5" rx="2" fill="#22857f"/></svg></td><td>${points} / ${d.weight}</td></tr>`,
    ];
  });
  const calculation =
    coverage && feedback
      ? feedback.assessments.reduce(
          (sum, a) =>
            sum + a.score * (FEEDBACK_DIMENSIONS.find((d) => d.key === a.dimension)?.weight ?? 0),
          0,
        ) / (normalized ? coverage.observedWeight : 100)
      : null;
  const scores = rows.length
    ? `<h2>评分明细</h2><table class="summary"><thead><tr><th>能力维度</th><th>权重</th><th colspan="2">维度分（百分制）</th><th>加权分 / 满分</th></tr></thead><tbody>${rows.join('')}</tbody></table>
    <p class="muted">综合分：${templateTotal.score === null ? '暂不计算' : templateTotal.score + '/100'} · ${weighting}${calculation === null ? '' : '，加权合计 ' + Number(calculation.toFixed(3)) + ' 分'}，最终结果四舍五入。</p>`
    : '';
  const templateHtml = feedback?.assessments.length
    ? `<h2 class="${coverage && summary?.strengths.length ? 'chapter' : ''}">维度评语与回答依据</h2>${FEEDBACK_DIMENSIONS.map(
        (d) => {
          const a = feedback.assessments.find((item) => item.dimension === d.key);
          return a
            ? `<article><h4>${escape(d.label)}</h4><p>${escape(a.text)}</p>${a.evidence_refs.map((r) => `<blockquote>“${quote(r)}”</blockquote>`).join('')}</article>`
            : '';
        },
      ).join('')}`
    : '';
  const sources =
    report.analysis_metadata?.scoring_rubric_version === FRONTEND_RUBRIC_VERSION
      ? '<h2>评分方法来源</h2>' + list(REPORT_RUBRIC.methods.map((m) => m.name + ' · ' + m.url))
      : '';
  const actions = feedback?.action_plan
    .map(
      (a) =>
        `<article><h3>${{ short_term: '短期（1周）', medium_term: '中期（1月）', long_term: '长期（持续练习）' }[a.horizon]}</h3><p>${escape(a.action)}</p><p>验收方式：${escape(a.acceptance)}</p></article>`,
    )
    .join('');
  const advice = actions || (report.next_steps?.length ? list(report.next_steps) : '');
  const nonce =
    typeof document === 'undefined'
      ? ''
      : document.querySelector<HTMLScriptElement>('script[nonce]')?.nonce;
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${escape(interview.job_title)} · 面试复盘报告</title><style${nonce && /^[a-zA-Z0-9+/_=-]+$/.test(nonce) ? ' nonce="' + nonce + '"' : ''}>${reportPrintStyle}</style></head>
  <body><header><div><small>InterviewLab　/　面试复盘报告</small><h1>${escape(interview.job_title)}</h1><time>${escape(interview.ended_at ? new Date(interview.ended_at).toLocaleString('zh-CN') : '结束时间未记录')}${report.is_partial ? '　·　部分复盘' : ''}</time></div><div class="score">综合得分<b>${templateTotal.score ?? '—'}</b>满分 100</div></header>
  <div class="stats"><span>主问题<b>${questionCount}</b></span><span>已分析回合<b>${progress?.completed ?? report.evaluations.length}</b></span><span>正式评分题数<b>${report.question_scores?.length ?? '—'}</b></span><span>已观察权重<b>${coverage ? coverage.observedWeight + '%' : '—'}</b></span></div>
  ${progress?.pending || progress?.failed ? `<p>待处理 ${progress.pending} 题 · 待重试 ${progress.failed} 题</p>` : ''}
  ${summary ? `<h2>总体印象</h2>${findings([summary.overview])}` : `<p>${report.summary_status === 'failed' ? '总结生成失败，逐题结果仍保留。' : report.summary_status === 'not_applicable' ? '暂无足够证据生成总结。' : '总结尚未生成。'}</p>`}
  ${scores}
  <div class="note">${reportGuidance(interview, report)
    .map((t) => '<p>' + escape(t) + '</p>')
    .join('')}</div>
  ${summary ? `<h2 class="${coverage && summary.strengths.length ? 'chapter' : ''}">做得好的地方</h2>${findings(summary.strengths) || '<p>暂无足够依据归纳优势。</p>'}<h2>优先改进</h2>${summary.improvements.map((f) => `<div class="improvement">${findings([f])}<p class="goal">练习目标 · ${escape(f.retry_goal)}</p></div>`).join('') || '<p>暂无已确认的优先改进项。</p>'}` : ''}
  ${advice ? '<h2>针对性改进建议</h2>' + advice : ''}
  ${feedback?.next_expectation ? '<h2>下一步期待</h2><p>' + escape(feedback.next_expectation) + '</p>' : ''}
  ${summary?.limitations.length ? '<h3>分析局限</h3>' + list(summary.limitations) : ''}
  ${templateHtml}
  ${speechHtml}
  ${report.question_scores?.length ? '<h2>逐题得分</h2>' : ''}${(report.question_scores ?? []).map((q) => `<h3>第 ${q.main_question_index} 题：${Math.round(q.score)} / 100</h3><p>主问题及追问合并评分</p><table><tbody>${q.assessments.map((a) => `<tr><td>${escape(FEEDBACK_DIMENSIONS.find((d) => d.key === a.dimension)?.short ?? a.dimension)}</td><td>${Math.round(a.score)}</td><td>${escape(a.text)}</td></tr>`).join('')}</tbody></table>`).join('')}

  <h2 class="${coverage && interview.turns.length > 2 ? 'chapter' : ''}">逐题复盘与原回答</h2><p>未计分和待重试的题目不作为零分。</p>${interview.turns
    .map((turn) => {
      const e = report.evaluations.find(
        (v) => v.turn_id === turn.id && v.revision === turn.revision,
      );
      const guide = reviewGuide(report, turn);
      const unscored =
        isQuestionScoringVersion(e?.question_scoring_version) &&
        !e?.feedback_assessments?.length &&
        !report.question_scores?.some((q) => q.turn_ids.includes(turn.id));
      return `<section><h3>${turn.main_question_index}${turn.follow_up_index ? `.${turn.follow_up_index}` : ''}. ${escape(turn.text)}</h3><div class="answer">${escape(turn.answer_status === 'answered' ? turn.answer_text : turn.answer_status === 'skipped' ? '已跳过，不进行评价。' : '未提交回答，不进行评价。')}</div>${
        e
          ? `${unscored ? '<p>' + escape(unscoredMessage(e)) + '</p>' : ''}${e.indicator_assessments?.length ? '<h4>本题行为指标</h4>' : ''}${(
              e.indicator_assessments ?? []
            )
              .map((a) => {
                const indicator = REPORT_INDICATORS.find((i) => i.id === a.indicator_id);
                return `<h4>${escape(indicator?.title ?? a.indicator_id)} · ${a.level === null ? '未观察' : `${a.level} / 4 档`}</h4><p>${escape(a.text)}</p>${a.level === null ? '' : `<p>评分依据：${escape(indicator?.anchors[a.level])}</p>`}${a.evidence_refs.map((r) => `<blockquote>“${quote(r)}”</blockquote>`).join('')}`;
              })
              .join(
                '',
              )}${e.strengths.length ? '<h4>已说明的内容</h4>' + findings(e.strengths) : ''}${reviewAdvice(e).length ? `<h4>改进建议</h4>${list(reviewAdvice(e))}` : ''}${list(e.limitations)}`
          : turn.answer_status === 'answered'
            ? report.missing_turn_ids.includes(turn.id)
              ? '<p>' + escape(failureMessage(report, turn.id)) + '</p>'
              : '<p>本题分析尚未生成，原回答已保留。</p>'
            : ''
      }${e?.local_basis ? '<p>本地评分依据 · ' + escape(e.local_basis) + '</p>' : ''}${guide ? '<h4>题库复习清单（仅供自查） · ' + escape(guide.question_id) + ' v' + escape(guide.version) + '</h4>' + list(guide.points) : ''}</section>`;
    })
    .join(
      '',
    )}${sources}${deliveryFeedbackHtml(report)}<footer>InterviewLab · 报告仅供个人练习复盘。包含个人回答，请妥善保存。</footer></body></html>`;
}

/** Use the browser's local PDF renderer; no private report is uploaded or persisted by an export service. */
export async function printReport(interview: Interview, report: InterviewReport): Promise<void> {
  const frame = document.createElement('iframe');
  frame.title = '面试报告打印预览';
  frame.style.cssText = 'position:fixed;width:210mm;height:297mm;left:-10000px;border:0';
  document.body.appendChild(frame);
  try {
    await new Promise<void>((resolve, reject) => {
      frame.onload = () => resolve();
      frame.onerror = () => reject(new Error('报告预览加载失败，请重试。'));
      frame.srcdoc = reportExportHtml(interview, report);
    });
    const target = frame.contentWindow;
    if (!target) throw new Error('浏览器无法打开打印预览，请重试。');
    await target.document.fonts.ready;
    target.addEventListener('afterprint', () => frame.remove(), { once: true });
    target.focus();
    target.print();
    setTimeout(() => frame.remove(), 300000);
  } catch (error) {
    frame.remove();
    throw error;
  }
}
