CREATE TABLE exam_attempts (
 id uuid PRIMARY KEY,
 user_id uuid NOT NULL REFERENCES profiles(user_id),
 exam_id int NOT NULL,
 snapshot jsonb NOT NULL,
 answers jsonb NOT NULL DEFAULT '{}',
 started_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL,
 submitted_at timestamptz,
 result jsonb
);
CREATE UNIQUE INDEX one_active_attempt_per_exam ON exam_attempts(user_id,exam_id) WHERE submitted_at IS NULL;
CREATE INDEX exam_attempt_history_owner ON exam_attempts(user_id,submitted_at DESC);
ALTER TABLE assessed ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE assessed ADD COLUMN reference_text text;
