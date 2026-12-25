import {
  maskSensitiveAnswer,
  type InterviewEvaluation,
  type InterviewReport,
} from '@interviewlab/core';

const reasons = {
  timeout: '分析超时，请稍后重试。',
  validation: '分析结果未通过校验，请重试分析。',
  service: '分析服务暂时不可用，请稍后重试。',
  configuration: '分析服务配置异常，请联系管理员。',
  cancelled: '分析任务已取消，可重新分析。',
  revision: '分析结果与当前回答版本不一致，请重新分析。',
  missing: '未找到本次回答的分析结果，请重新分析。',
  unknown: '未记录具体原因，请重试分析。',
};

export function failureMessage(report: InterviewReport, turnId: string) {
  const failure = report.analysis_failures?.find((f) => f.turn_id === turnId);
  return '原回答已保留，本题未计分。' + (reasons[failure?.reason ?? 'unknown'] ?? reasons.unknown);
}

export function reviewGuide(
  report: InterviewReport,
  turn: { id: string; revision: number; knowledge_question_id: string | null },
) {
  return report.review_guides?.find(
    (g) =>
      g.turn_id === turn.id &&
      g.revision === turn.revision &&
      g.question_id === turn.knowledge_question_id,
  );
}

function currentResponse(evaluation?: InterviewEvaluation) {
  return evaluation?.response_assessments?.find(
    (r) => r.turn_id === evaluation.turn_id && r.revision === evaluation.revision,
  );
}
export function unscoredLabel(evaluation?: InterviewEvaluation) {
  const row = currentResponse(evaluation);
  if (
    row?.response_eligibility === 'answer' &&
    ['administrative', 'protocol'].includes(row.question_scope.kind)
  )
    return '信息确认';
  return '未计分';
}
export function unscoredMessage(evaluation?: InterviewEvaluation) {
  if (unscoredLabel(evaluation) === '信息确认') return '本题用于信息或流程确认，不计入能力评分。';
  const assessment = currentResponse(evaluation) ?? evaluation?.response_assessment;
  return (
    '本题未计分。' + maskSensitiveAnswer(assessment?.explanation.trim() || '缺少可核验的评分依据。')
  );
}
