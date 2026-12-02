import { z } from 'zod';
import type { DeliveryFeedback } from '@interviewlab/core';
export const deliveryFeedbackSchema = z.object({
  interview_id: z.uuid(),
  version: z.literal('delivery-feedback-v1'),
  finalized: z.boolean(),
  pending: z.boolean(),
  status: z.enum(['collecting', 'ready', 'partial', 'no_evidence']),
  coverage: z.object({
    transcript_turns: z.number(),
    voice_turns: z.number(),
    video_samples: z.number(),
  }),
  recommendations: z.array(
    z.object({
      id: z.string(),
      category: z.enum(['expression', 'voice', 'video']),
      title: z.string(),
      observation: z.string(),
      advice: z.string(),
      rewrite: z.object({ before: z.string(), after: z.string() }).nullable(),
      practice: z.string(),
      source_ids: z.array(z.string()),
      evidence: z.array(
        z.discriminatedUnion('type', [
          z.object({
            type: z.literal('transcript'),
            turn_id: z.uuid(),
            revision: z.number(),
            quote: z.string(),
          }),
          z.object({
            type: z.literal('audio_metric'),
            turn_id: z.uuid(),
            revision: z.number(),
            metric: z.string(),
            value: z.number(),
          }),
          z.object({
            type: z.literal('video_sample'),
            turn_id: z.uuid(),
            sample_id: z.uuid(),
            captured_at: z.string(),
          }),
        ]),
      ),
    }),
  ),
  practice_guides: z.array(
    z.object({ title: z.string(), instruction: z.string(), source_ids: z.array(z.string()) }),
  ),
  sources: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      url: z.url(),
      type: z.enum(['research', 'career_guidance', 'speaking_guidance']),
      application: z.string(),
    }),
  ),
  limitations: z.array(z.string()),
}) satisfies z.ZodType<DeliveryFeedback>;
