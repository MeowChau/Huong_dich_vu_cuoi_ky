CREATE TABLE vocabulary(id uuid PRIMARY KEY, hanzi text NOT NULL, pinyin text NOT NULL, meaning text NOT NULL, hsk int NOT NULL, UNIQUE(hanzi,hsk));
CREATE TABLE questions(id uuid PRIMARY KEY, hsk int NOT NULL, prompt text NOT NULL, options jsonb NOT NULL, answer text NOT NULL);
CREATE TABLE practice_sets(id uuid PRIMARY KEY, title text NOT NULL, question_ids uuid[] NOT NULL);
CREATE TABLE audio(id uuid PRIMARY KEY, owner_id uuid NOT NULL, data bytea NOT NULL);
CREATE TABLE audio_grants(id uuid PRIMARY KEY, audio_id uuid NOT NULL REFERENCES audio(id), expires_at timestamptz NOT NULL);
