import { readFile } from 'node:fs/promises';
import { fail, hsk } from '../common/runtime.mjs';

export async function seedSpeakingPrompts(db) {
  const snapshot = JSON.parse(await readFile(new URL('./speaking-prompts.json', import.meta.url), 'utf8'));
  await db.query(
    'INSERT INTO speaking_prompts(id,source_set_id,hsk,title,hanzi,pinyin,meaning,position) ' +
    'SELECT id,"setId","hskLevel",title,hanzi,pinyin,meaning,position FROM jsonb_to_recordset($1::jsonb) ' +
    'AS item(id int,"setId" int,"hskLevel" int,title text,hanzi text,pinyin text,meaning text,position int) ' +
    'ON CONFLICT(id) DO UPDATE SET source_set_id=excluded.source_set_id, hsk=excluded.hsk, title=excluded.title, ' +
    'hanzi=excluded.hanzi, pinyin=excluded.pinyin, meaning=excluded.meaning, position=excluded.position',
    [JSON.stringify(snapshot.items.map((item, position) => ({ ...item, position })))],
  );
}

const fields = 'id, source_set_id AS "setId", hsk AS "hskLevel", title, hanzi, pinyin, meaning';

export function speakingPromptRoutes(route, db) {
  route('get','/v1/speaking-prompts',async req => {
    const level = req.query.hskLevel === undefined ? null : hsk(req.query.hskLevel);
    const { rows } = await db.query('SELECT ' + fields + ' FROM speaking_prompts WHERE ($1::int IS NULL OR hsk=$1) ORDER BY hsk,position LIMIT 200',[level]);
    return { data: { items: rows } };
  });
  route('get','/v1/speaking-prompts/:id',async req => {
    const id = Number(req.params.id);
    if (!/^\d+$/.test(req.params.id) || !Number.isInteger(id) || id<1 || id>2147483647) {
      fail(422,'INVALID_SPEAKING_PROMPT_ID','Mã câu luyện nói không hợp lệ');
    }
    const { rows: [item] } = await db.query('SELECT ' + fields + ' FROM speaking_prompts WHERE id=$1',[id]);
    if (!item) fail(404,'SPEAKING_PROMPT_NOT_FOUND','Không tìm thấy câu luyện nói');
    return { data: item };
  });
}
