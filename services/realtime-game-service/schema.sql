CREATE TABLE tickets(id uuid PRIMARY KEY, user_id uuid NOT NULL, level int NOT NULL, status text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), match_id uuid);
CREATE UNIQUE INDEX tickets_waiting_user ON tickets(user_id) WHERE status='WAITING';
CREATE TABLE matches(id uuid PRIMARY KEY, level int NOT NULL, users uuid[] NOT NULL, stage text NOT NULL, state jsonb NOT NULL,
 deadline bigint NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX match_deadlines ON matches(deadline) WHERE stage IN ('waiting','question','reveal');
CREATE TABLE reward_receipts(match_id uuid REFERENCES matches(id), user_id uuid, amount int NOT NULL, balance int NOT NULL, PRIMARY KEY(match_id,user_id));
