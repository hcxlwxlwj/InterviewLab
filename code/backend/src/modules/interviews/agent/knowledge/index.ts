/** 面试专业知识入口：读取已发布岗位模板和适用题目，保留内容版本。 */
import { withReportReference } from '../../frontend-reference';
import type { InterviewKnowledgeProvider } from '@interviewlab/core';
import { getJob, localKnowledgeRetriever } from '../../../../content/index';
import { ServiceError } from '../../../../foundation/errors';

const DIFFICULTY_ORDER = ['基础', '进阶', '挑战'];

/** Structured view of the same published catalog used to build the vector index. */
export const structuredInterviewKnowledge: InterviewKnowledgeProvider = {
  async read(config) {
    const job = getJob(config.job);
    if (!job || !job.stages.includes(config.career_stage))
      throw new ServiceError('unsupported_input', 400, '岗位或招聘阶段不可用');
    const result = await localKnowledgeRetriever.retrieve({
      job_id: job.id,
      stage: config.career_stage,
      interview_type: config.interview_type,
    });
    const questions = [...result.items]
      .sort(
        (a, b) => DIFFICULTY_ORDER.indexOf(a.difficulty) - DIFFICULTY_ORDER.indexOf(b.difficulty),
      )
      .map(withReportReference);
    return {
      content_version: `${job.id}:${job.version}`,
      questions,
      sources: result.sources,
      missing_reason: questions.length ? null : '暂无适用的已发布专业题目，使用通用流程提问。',
    };
  },
};
