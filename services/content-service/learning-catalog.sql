ALTER TABLE topics
  ADD COLUMN source_key text,
  ADD COLUMN title_vi text,
  ADD COLUMN title_cn text,
  ADD COLUMN pinyin text,
  ADD COLUMN hsk int,
  ADD COLUMN source_set_count int,
  ADD COLUMN published boolean NOT NULL DEFAULT true;

ALTER TABLE vocabulary
  ADD COLUMN source_id int,
  ADD COLUMN published boolean NOT NULL DEFAULT true;

CREATE INDEX vocabulary_published_topic_idx ON vocabulary(topic_id, hsk) WHERE published;
