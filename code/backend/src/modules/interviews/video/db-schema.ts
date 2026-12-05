import { sql } from 'drizzle-orm';
import {
  pgTable,
  uuid,
  text,
  timestamp,
  integer,
  jsonb,
  primaryKey,
  unique,
  check,
} from 'drizzle-orm/pg-core';
import { interviews, interviewTurns } from '../db-schema';
import type { VideoFrameObservation } from '@interviewlab/core';
export const videoFrames = pgTable(
  'interview_video_frames',
  {
    interview_id: uuid()
      .notNull()
      .references(() => interviews.id, { onDelete: 'cascade' }),
    sample_id: uuid().notNull(),
    turn_id: uuid()
      .notNull()
      .references(() => interviewTurns.id, { onDelete: 'cascade' }),
    captured_at: timestamp({ withTimezone: true }).notNull(),
    input_digest: text().notNull(),
    request_key: text().notNull(),
    status: text().notNull(),
    model: text().notNull().default('unknown'),
    observation: jsonb().$type<VideoFrameObservation>(),
    error_code: text(),
    attempts: integer().notNull().default(1),
    execution_token: uuid().notNull(),
    lease_until: timestamp({ withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.interview_id, t.sample_id] }),
    unique('interview_video_frames_interview_id_request_key_key').on(t.interview_id, t.request_key),
    check(
      'interview_video_frames_status_check',
      sql.raw("status IN ('pending','succeeded','failed')"),
    ),
  ],
);
