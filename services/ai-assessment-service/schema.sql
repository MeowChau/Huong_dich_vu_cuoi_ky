CREATE TABLE jobs(id uuid PRIMARY KEY, payload jsonb NOT NULL, status text NOT NULL DEFAULT 'PENDING', attempts int NOT NULL DEFAULT 0,
 version int NOT NULL DEFAULT 0, result jsonb, due_at timestamptz NOT NULL DEFAULT now(), lease_until timestamptz);
