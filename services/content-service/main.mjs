import { randomUUID } from 'node:crypto';
import { connect, transaction } from '../common/db.mjs';
import { PK_QUESTION_COUNT } from '../common/pk-rules.mjs';
import { start, text, hsk, identifier, viewer, internal, fail } from '../common/runtime.mjs';

import {catalogRoutes,seedCatalog} from './catalog.mjs';
import {seedSpeakingPrompts,speakingPromptRoutes} from './speaking-prompts.mjs';
import {importLearningCatalog,listVocabulary} from './learning-catalog.mjs';
import {seedPkQuestions} from './pk-questions.mjs';

const db = await connect(new URL('./schema.sql',import.meta.url),[
  ['002-catalog',new URL('./catalog.sql',import.meta.url)],
  ['003-speaking-prompts',new URL('./speaking-prompts.sql',import.meta.url)],
  ['004-learning-catalog',new URL('./learning-catalog.sql',import.meta.url)],
  ['005-pk-question-bank',new URL('./pk-questions.sql',import.meta.url)],
]);
if (process.env.DEMO_SEED === 'true') {
  const lexicon = [
    ['你好','nǐ hǎo','Xin chào'],['谢谢','xièxie','Cảm ơn'],['再见','zàijiàn','Tạm biệt'],
    ['请问','qǐngwèn','Xin hỏi'],['对不起','duìbuqǐ','Xin lỗi'],['没关系','méiguānxi','Không sao'],
    ['今天','jīntiān','Hôm nay'],['明天','míngtiān','Ngày mai'],['老师','lǎoshī','Giáo viên'],['学生','xuésheng','Học viên']
  ];
  await transaction(db,async c => {
    for (const [index,[word,pinyin,meaning]] of lexicon.entries()) {
      await c.query('INSERT INTO vocabulary(id,hanzi,pinyin,meaning,hsk) VALUES($1,$2,$3,$4,1) ON CONFLICT DO NOTHING',[randomUUID(),word,pinyin,meaning]);
      const id = 'f113e320-7c04-4c30-a88c-' + String(index+1).padStart(12,'0');
      const options = [meaning, lexicon[(index+1)%10][2],lexicon[(index+2)%10][2]]
        .map((label, option) => ({id:String.fromCharCode(65+option),text:label}));
      await c.query('INSERT INTO questions(id,hsk,prompt,options,answer) VALUES($1,1,$2,$3,$4) ON CONFLICT DO NOTHING',
        [id,word+' nghĩa là gì?',JSON.stringify(options),'A']);
    }
  });
  await seedCatalog(db);
  await seedSpeakingPrompts(db);
  await importLearningCatalog(db);
  await seedPkQuestions(db);
}

await start('content',db,route => {
  catalogRoutes(route,db);
  speakingPromptRoutes(route,db);
  route('get','/v1/vocabulary',async req => ({data:await listVocabulary(db,req.query)}));
  route('post','/v1/vocabulary',async req => {
    viewer(req,'admin');
    const body=req.body ?? {};
    const topic=body.topicId ? identifier(body.topicId,'chủ đề') : null;
    if(topic && !(await db.query('SELECT 1 FROM topics WHERE id=$1',[topic])).rowCount) fail(422,'UNKNOWN_TOPIC','Chủ đề không tồn tại');
    const {rows:[item]} = await db.query('INSERT INTO vocabulary(id,hanzi,pinyin,meaning,hsk,topic_id) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(hanzi,hsk) DO NOTHING RETURNING *',
      [randomUUID(),text(body.hanzi,'chữ Hán'),text(body.pinyin,'pinyin'),text(body.meaning,'nghĩa'),hsk(body.hskLevel),topic]);
    if (!item) fail(409,'VOCABULARY_ALREADY_EXISTS','Từ vựng đã có');
    return {data:item};
  });
  route('get','/v1/questions/:id',async req => {
    const {rows:[row]} = await db.query('SELECT id,hsk,prompt,options FROM questions WHERE id=$1',[identifier(req.params.id)]);
    if (!row) fail(404,'QUESTION_NOT_FOUND','Không tìm thấy câu hỏi');
    return {data:row};
  });
  route('post','/v1/practice-sets',async req => {
    viewer(req,'admin');
    const ids=req.body?.questionIds;
    if (!Array.isArray(ids) || !ids.length || ids.length>50) fail(422,'INVALID_QUESTIONS','Cần từ 1 đến 50 câu hỏi');
    ids.forEach(id=>identifier(id));
    if (new Set(ids).size !== ids.length) fail(422,'DUPLICATE_QUESTION','Câu hỏi bị lặp');
    const found=await db.query('SELECT id FROM questions WHERE id=ANY($1::uuid[])',[ids]);
    if (found.rowCount!==ids.length) fail(422,'MISSING_QUESTION','Có câu hỏi không tồn tại');
    const {rows:[row]}=await db.query('INSERT INTO practice_sets VALUES($1,$2,$3) RETURNING *',
      [randomUUID(),text(req.body.title,'tên bộ luyện'),ids]);
    return {data:row};
  });
  route('get','/internal/v1/question-batches',async req => {
    internal(req);
    const {rows}=await db.query('SELECT id,hsk,prompt,options,answer FROM questions WHERE hsk=$1 AND is_game_question AND NOT archived ORDER BY random() LIMIT $2',
      [hsk(req.query.hskLevel),PK_QUESTION_COUNT]);
    if (rows.length<PK_QUESTION_COUNT) {
      fail(409,'QUESTION_POOL_INSUFFICIENT',
        'Ngân hàng cần ít nhất '+PK_QUESTION_COUNT+' câu được bật cho PK ở cấp HSK này.');
    }
    return {data:{questions:rows}};
  });
  route('get','/internal/v1/vocabulary/:id',async req => {
    internal(req);
    if (!(await db.query('SELECT id FROM vocabulary WHERE id=$1',[identifier(req.params.id)])).rowCount) fail(404,'VOCABULARY_NOT_FOUND','Từ vựng không tồn tại');
    return {data:{exists:true}};
  });
  route('post','/v1/audio-files',async req => {
    const user=viewer(req);
    const input=text(req.body?.audioBase64,'bản ghi âm',2_600_000);
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(input)) fail(422,'INVALID_AUDIO','Bản ghi âm không hợp lệ');
    const audio=Buffer.from(input,'base64');
    if (audio.length<44 || audio.toString('ascii',0,4)!=='RIFF' || audio.toString('ascii',8,12)!=='WAVE') fail(422,'INVALID_AUDIO','Cần tệp WAV');
    const id=randomUUID();
    await db.query('INSERT INTO audio VALUES($1,$2,$3)',[id,user.id,audio]);
    return {data:{id}};
  });
  route('post','/internal/v1/files/:id/read-grants',async req => {
    internal(req);
    const id=randomUUID();
    const result=await db.query("INSERT INTO audio_grants SELECT $1,id,now()+interval '2 minutes' FROM audio WHERE id=$2 AND owner_id=$3",
      [id,identifier(req.params.id),identifier(req.body?.userId)]);
    if (!result.rowCount) fail(404,'AUDIO_NOT_FOUND','Không tìm thấy bản ghi âm của học viên');
    return {data:{path:'/internal/v1/audio-grants/'+id}};
  });
  route('get','/internal/v1/audio-grants/:id',async (req,res) => {
    internal(req);
    const {rows:[row]}=await db.query('SELECT a.data FROM audio_grants g JOIN audio a ON a.id=g.audio_id WHERE g.id=$1 AND g.expires_at>now()',[identifier(req.params.id)]);
    if (!row) fail(404,'GRANT_EXPIRED','Quyền đọc đã hết hạn');
    res.type('audio/wav').send(row.data);
  });
});
