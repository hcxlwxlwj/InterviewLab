import { z } from 'zod';
import type {
  VideoFrameInput,
  VideoFrameObservation,
  VideoFrameAnalysis,
  VideoAnalysisReport,
} from '@interviewlab/core';
export const observationSchema = z
  .object({
    quality: z.enum(['usable', 'dark', 'blurry', 'no_face', 'multiple_faces', 'obstructed']),
    head_direction: z.enum(['toward_camera', 'down', 'side', 'uncertain']),
    framing: z.enum(['centered', 'off_center', 'too_close', 'too_far', 'uncertain']),
  })
  .strict() satisfies z.ZodType<VideoFrameObservation>;
export const frameInputSchema = z
  .object({
    sample_id: z.uuid(),
    turn_id: z.uuid(),
    captured_at: z.iso.datetime(),
    consent: z.literal(true),
    image_base64: z
      .string()
      .min(8)
      .max(280000)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/),
  })
  .strict() satisfies z.ZodType<VideoFrameInput>;
export const frameSchema = z.object({
  sample_id: z.uuid(),
  turn_id: z.uuid(),
  captured_at: z.string(),
  status: z.enum(['pending', 'succeeded', 'failed']),
  observation: observationSchema.nullable(),
  error_code: z.string().nullable(),
}) satisfies z.ZodType<VideoFrameAnalysis>;
export const reportSchema = z.object({
  interview_id: z.uuid(),
  available: z.boolean(),
  finalized: z.boolean(),
  samples: z.array(frameSchema),
  coverage: z.object({
    total: z.number(),
    succeeded: z.number(),
    failed: z.number(),
    pending: z.number(),
    usable: z.number(),
  }),
  findings: z.array(
    z.object({ code: z.string(), sample_ids: z.array(z.uuid()), suggestion: z.string() }),
  ),
}) satisfies z.ZodType<VideoAnalysisReport>;
