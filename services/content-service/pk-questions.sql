ALTER TABLE questions
  ADD COLUMN source_question_id int UNIQUE,
  ADD COLUMN is_game_question boolean NOT NULL DEFAULT false,
  ADD COLUMN archived boolean NOT NULL DEFAULT false;

CREATE INDEX questions_pk_hsk_idx ON questions(hsk) WHERE is_game_question AND NOT archived;

UPDATE questions
SET archived = true
WHERE prompt ~ '^Câu demo [0-9a-f]{8}$'
  AND answer = 'A'
  AND options = '[{"id":"A","text":"A demo"},{"id":"B","text":"B demo"},{"id":"C","text":"C demo"},{"id":"D","text":"D demo"}]'::jsonb;
