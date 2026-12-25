import { ANALYSIS_FAILURE_REASONS } from '@interviewlab/core';
import { deliveryFeedbackSchema } from './delivery-schema';
import { voiceAnalysisSchema } from '../interviews/voice/observations';
import { z } from 'zod';
import type { InterviewReport, ReportRequest } from '@interviewlab/core';
import {
  summaryOutput,
  indicatorAssessmentOutput,
  feedbackAssessment,
  feedbackObservationOutput,
  responseAssessmentOutput,
  assessedResponseOutput,
} from './agent/core/guardrails';
import { turnSchema } from '../interviews/api-schemas';
const evidence = z.object({ turn_id: z.string(), revision: z.number().int(), quote: z.string() });
const finding = z.object({ text: z.string(), evidence_refs: z.array(evidence) });
export const reportRequestBody = z
  .object({
    version: z.number().int().positive(),
    scope: z.enum(['missing', 'summary', 'advice']).optional(),
  })
  .strict() satisfies z.ZodType<ReportRequest>;
const dimension = z.object({
  status: z.enum(['observed', 'not_observed']),
  score: z.number().int().min(0).max(100).nullable(),
  evidence_refs: z.array(evidence),
  explanation: z.string(),
});
export const reportSchema = z.object({
  speech_expression: z
    .object({
      voice_answers: z.number().int().positive(),
      observations: z.array(
        z.object({
          kind: z.enum(['filler', 'connector', 'restart', 'wording']),
          label: z.string(),
          count: z.number().int().positive(),
          answer_count: z.number().int().positive(),
          clustered_count: z.number().int().nonnegative().optional(),
          example: evidence,
          suggestion: z.string().optional(),
        }),
      ),
    })
    .optional(),

  delivery_feedback: deliveryFeedbackSchema.optional(),
  voice_analysis: voiceAnalysisSchema.optional(),
  feedback_observations: z.array(feedbackObservationOutput).length(6).optional(),
  advice_task_id: z.string().optional(),
  advice_status: z.enum(['pending', 'ready', 'failed']).optional(),
  next_steps: z.array(z.string()).optional(),
  question_scoring_version: z.string().optional(),
  feedback_assessments: z.array(feedbackAssessment).max(6).optional(),
  question_scores: z
    .array(
      z.object({
        turn_id: z.string(),
        main_question_index: z.number().int(),
        turn_ids: z.array(z.string()),
        score: z.number().min(0).max(100),
        assessments: z.array(feedbackAssessment).max(6),
      }),
    )
    .optional(),
  practice_history: z
    .array(
      z.object({
        interview_id: z.string(),
        original_turn_id: z.string(),
        ended_at: z.string().nullable(),
        scoring_version: z.string().nullable(),
        score: z.number().min(0).max(100).nullable(),
        assessments: z.array(feedbackAssessment),
        status: z.enum(['pending', 'generating', 'ready', 'failed']),
      }),
    )
    .optional(),
  answer_sources: z
    .array(
      z.object({
        original_turn_id: z.string(),
        retry_interview_id: z.string(),
        turn: z.lazy(() => turnSchema),
      }),
    )
    .optional(),
  needs_refresh: z.boolean().optional(),
  id: z.string(),
  interview_id: z.string(),
  version: z.number().int(),
  task_ids: z.array(z.string()),
  status: z.enum(['pending', 'generating', 'ready', 'failed']),
  scoring_status: z.enum(['uncalibrated', 'experimental']),
  overall_score: z.number().int().min(0).max(100).nullable(),
  dimensions: z.object({
    technical_knowledge: dimension,
    project_communication: dimension,
    coding_ability: dimension,
    logical_expression: dimension,
  }),
  evaluations: z.array(
    z.object({
      local_basis: z.string().min(1).max(240).optional(),
      response_assessment: responseAssessmentOutput.optional(),
      response_assessments: z.array(assessedResponseOutput).max(3).optional(),
      feedback_observations: z.array(feedbackObservationOutput).length(6).optional(),
      feedback_assessments: z.array(feedbackAssessment).max(6).optional(),
      question_scoring_version: z.string().optional(),
      next_steps: z.array(z.string()).optional(),
      advice_status: z.enum(['ready', 'failed']).optional(),
      turn_id: z.string(),
      revision: z.number().int(),
      scoring_rubric_version: z.string().optional(),
      indicator_assessments: z.array(indicatorAssessmentOutput).max(6).optional(),
      strengths: z.array(finding),
      gaps: z.array(finding),
      reference_points: z.array(z.string()),
      retry_goal: z.string(),
      dimensions: z.array(
        z.enum([
          'technical_knowledge',
          'project_communication',
          'coding_ability',
          'logical_expression',
        ]),
      ),
      limitations: z.array(z.string()),
    }),
  ),
  missing_turn_ids: z.array(z.string()),
  review_guides: z
    .array(
      z.object({
        turn_id: z.string(),
        revision: z.number().int(),
        question_id: z.string(),
        version: z.number(),
        points: z.array(z.string().max(120)).max(4),
      }),
    )
    .optional(),
  analysis_failures: z
    .array(
      z.object({
        turn_id: z.string(),
        reason: z.enum(ANALYSIS_FAILURE_REASONS),
      }),
    )
    .optional(),
  is_partial: z.boolean(),
  coverage: z.string(),
  analysis_progress: z
    .object({
      total: z.number().int().nonnegative(),
      completed: z.number().int().nonnegative(),
      failed: z.number().int().nonnegative(),
      pending: z.number().int().nonnegative(),
    })
    .optional(),
  summary_status: z
    .enum(['pending', 'generating', 'ready', 'failed', 'not_applicable', 'not_requested'])
    .optional(),
  summary: summaryOutput.nullable().optional(),
  analysis_metadata: z
    .object({
      model: z.string(),
      prompt_version: z.string(),
      rubric_version: z.string(),
      schema_version: z.string(),
      scoring_rubric_version: z.string().optional(),
      input_mode: z.enum(['text_fallback', 'voice', 'mixed']),
    })
    .optional(),
}) satisfies z.ZodType<InterviewReport>;
