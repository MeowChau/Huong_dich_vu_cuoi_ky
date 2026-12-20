import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { transaction } from '../common/db.mjs';
import { hsk, identifier } from '../common/runtime.mjs';

export async function importLearningCatalog(db) {
  const source = await readFile(new URL('./learning-catalog.json', import.meta.url),'utf8');
  const catalog = JSON.parse(source);
  const revision = 'learning-catalog:' + createHash('sha256').update(source).digest('hex');
  await transaction(db,async client=>{
    const version = await client.query('INSERT INTO migrations(id) VALUES($1) ON CONFLICT DO NOTHING RETURNING id',[revision]);
    if (!version.rowCount) return;
    await client.query(
      "INSERT INTO topics(name,source_key,title_vi,title_cn,pinyin,hsk,source_set_count,published) " +
      'SELECT key,key,"titleVi","titleCn",pinyin,"hskLevel","totalSets",true FROM jsonb_to_recordset($1::jsonb) ' +
      'AS source(key text,"titleVi" text,"titleCn" text,pinyin text,"hskLevel" int,"totalSets" int) ' +
      'ON CONFLICT(name) DO UPDATE SET source_key=excluded.source_key,title_vi=excluded.title_vi,title_cn=excluded.title_cn,' +
      'pinyin=excluded.pinyin,hsk=excluded.hsk,source_set_count=excluded.source_set_count,published=true',
      [JSON.stringify(catalog.topics)]
    );
    await client.query(
      'INSERT INTO vocabulary(id,source_id,hanzi,pinyin,meaning,hsk,topic_id,published) ' +
      'SELECT DISTINCT ON (source.hanzi,source."hskLevel") gen_random_uuid(),source.id,source.hanzi,source.pinyin,source.meaning,source."hskLevel",topics.id,true ' +
      'FROM jsonb_to_recordset($1::jsonb) AS source(id int,hanzi text,pinyin text,meaning text,"hskLevel" int,topic text) ' +
      'LEFT JOIN topics ON topics.source_key=source.topic ORDER BY source.hanzi,source."hskLevel",source.id ' +
      'ON CONFLICT(hanzi,hsk) DO UPDATE SET source_id=excluded.source_id,pinyin=excluded.pinyin,meaning=excluded.meaning,topic_id=excluded.topic_id,published=true',
      [JSON.stringify(catalog.vocabulary)]
    );
    await client.query(
      "UPDATE vocabulary SET published=false WHERE source_id IS NULL AND ((hanzi ~ '^测试[0-9a-f]{8}$' AND meaning IN ('Từ dùng khi demo','Từ demo đã cập nhật')) " +
      "OR (hanzi IN ('你好','谢谢','再见','请问','对不起','没关系','今天','明天','老师','学生') AND topic_id IN " +
      "(SELECT id FROM topics WHERE source_key IS NULL AND name IN ('Giao tiếp','Lớp học'))))"
    );
    await client.query(
      "UPDATE topics SET published=false WHERE source_key IS NULL AND (name ~ '^Kiểm thử [0-9a-f]{8}$' " +
      "OR (name IN ('Giao tiếp','Lớp học') AND NOT EXISTS (SELECT 1 FROM vocabulary v WHERE v.topic_id=topics.id AND v.published)))"
    );
  });
}

export async function listTopics(db) {
  const { rows } = await db.query(
    'SELECT t.id,COALESCE(t.title_vi,t.name) AS name,COALESCE(t.source_key,t.id::text) AS "topicKey",' +
    'COALESCE(t.title_vi,t.name) AS "titleVi",COALESCE(t.title_cn,\'\') AS "titleCn",COALESCE(t.pinyin,\'\') AS pinyin,' +
    'COALESCE(t.hsk,min(v.hsk),1) AS "hskLevel",COALESCE(t.source_set_count,0) AS "totalSets",count(v.id)::int AS "vocabularyCount" ' +
    'FROM topics t LEFT JOIN vocabulary v ON v.topic_id=t.id AND v.published WHERE t.published GROUP BY t.id ORDER BY t.hsk,t.name'
  );
  return rows;
}

export async function listVocabulary(db, query) {
  const level = query.hskLevel === undefined ? null : hsk(query.hskLevel);
  const topic = query.topicId ? identifier(query.topicId,'chủ đề') : null;
  const search = typeof query.search === 'string' ? query.search.trim().slice(0,500) : '';
  const limit = Math.min(100,Math.max(1,Number.parseInt(query.limit,10)||100));
  const requestedPage = Math.min(1000000,Math.max(1,Number.parseInt(query.page,10)||1));
  const params = [level,topic,search];
  const from = "FROM vocabulary WHERE published AND ($1::int IS NULL OR hsk=$1) AND ($2::uuid IS NULL OR topic_id=$2) " +
    "AND ($3='' OR strpos(lower(hanzi),lower($3))>0 OR strpos(lower(pinyin),lower($3))>0 OR strpos(lower(meaning),lower($3))>0)";
  const {rows:[{total}]} = await db.query('SELECT count(*)::int AS total '+from,params);
  const totalPages = Math.max(1,Math.ceil(total/limit));
  const page = Math.min(totalPages,requestedPage);
  const {rows:items} = await db.query('SELECT id,hanzi,pinyin,meaning,hsk,topic_id '+from+
    ' ORDER BY hsk,source_id NULLS LAST,hanzi,id LIMIT $4 OFFSET $5',[...params,limit,(page-1)*limit]);
  return {items,total,page,limit,totalPages};
}
