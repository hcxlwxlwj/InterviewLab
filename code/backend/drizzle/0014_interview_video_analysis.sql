CREATE TABLE interview_video_frames (
 interview_id uuid NOT NULL REFERENCES interviews(id) ON DELETE CASCADE,
 sample_id uuid NOT NULL, turn_id uuid NOT NULL REFERENCES interview_turns(id) ON DELETE CASCADE,
 captured_at timestamptz NOT NULL, input_digest text NOT NULL, request_key text NOT NULL,
 status text NOT NULL CHECK (status IN ('pending','succeeded','failed')),
 observation jsonb, error_code text, attempts integer NOT NULL DEFAULT 1,
 execution_token uuid NOT NULL, lease_until timestamptz NOT NULL,
 PRIMARY KEY(interview_id,sample_id), UNIQUE(interview_id,request_key)
);
