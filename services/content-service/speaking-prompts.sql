CREATE TABLE speaking_prompts (
  id int PRIMARY KEY,
  source_set_id int NOT NULL,
  hsk int NOT NULL CHECK (hsk BETWEEN 1 AND 9),
  title text NOT NULL,
  hanzi text NOT NULL,
  pinyin text,
  meaning text,
  position int NOT NULL
);
