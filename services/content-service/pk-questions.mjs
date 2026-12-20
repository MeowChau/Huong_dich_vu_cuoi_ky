import { readFile } from 'node:fs/promises';

export async function seedPkQuestions(db) {
  const snapshot = JSON.parse(await readFile(new URL('./pk-questions.json',import.meta.url),'utf8'));
  await db.query(
    'INSERT INTO questions(id,source_question_id,hsk,prompt,options,answer,is_game_question) ' +
    'SELECT gen_random_uuid(),"sourceId","hskLevel",prompt,options,answer,true FROM jsonb_to_recordset($1::jsonb) ' +
    'AS source("sourceId" int,"hskLevel" int,prompt text,options jsonb,answer text) ' +
    'ON CONFLICT(source_question_id) DO UPDATE SET hsk=excluded.hsk,prompt=excluded.prompt,options=excluded.options,answer=excluded.answer',
    [JSON.stringify(snapshot.items)]
  );
}
