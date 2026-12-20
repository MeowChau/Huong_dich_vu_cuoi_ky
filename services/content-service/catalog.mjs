import { randomUUID } from 'node:crypto';
import { listTopics } from './learning-catalog.mjs';
import { fail, hsk, identifier, internal, text, viewer } from '../common/runtime.mjs';

const examView = row => ({
  id: row.id, title: row.title, description: row.description, hskLevel: row.hsk,
  durationMinutes: row.minutes, totalQuestions: row.question_ids.length,
  sections: [{ id: 1, title: 'Đọc hiểu', skill: 'READING', order: 1, questionCount: row.question_ids.length, sectionQuestions: [] }],
  access: { isFree: true, isPurchased: false, canAttempt: true, price: 0, currency: 'VND' }
});

function numericId(value) {
  if (typeof value !== 'string' || !/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 2147483647) {
    fail(422, 'INVALID_EXAM_ID', 'Mã đề thi không hợp lệ');
  }
  return Number(value);
}

export async function seedCatalog(db) {
  const topics = await db.query("INSERT INTO topics(name) VALUES ('Giao tiếp'),('Lớp học') ON CONFLICT(name) DO NOTHING RETURNING id");
  if (topics.rowCount) await db.query("UPDATE vocabulary SET topic_id=(SELECT id FROM topics WHERE name=CASE WHEN hanzi IN ('老师','学生') THEN 'Lớp học' ELSE 'Giao tiếp' END) WHERE topic_id IS NULL");
  const { rows } = await db.query('SELECT id FROM questions WHERE hsk=1 ORDER BY id LIMIT 10');
  const samples = [['Đề luyện HSK 1 – Giao tiếp cơ bản', rows.slice(0,5)], ['Đề luyện HSK 1 – Ôn tập từ vựng', rows.slice(5,10)]];
  for (const [title, questions] of samples) {
    if (questions.length) await db.query('INSERT INTO exams(title,description,hsk,minutes,question_ids) VALUES($1,$2,1,10,$3) ON CONFLICT(title) DO NOTHING',
      [title, 'Đề luyện trắc nghiệm đọc hiểu dùng trong bản bài tập lớn.', questions.map(question=>question.id)]);
  }
}

export function catalogRoutes(route, db) {
  async function exam(id, withAnswers=false) {
    const {rows:[row]} = await db.query('SELECT * FROM exams WHERE id=$1 AND published',[numericId(id)]);
    if (!row) fail(404,'EXAM_NOT_FOUND','Không tìm thấy đề thi');
    if (!withAnswers) return examView(row);
    const {rows} = await db.query('SELECT id,prompt,options,answer FROM questions WHERE id=ANY($1::uuid[])',[row.question_ids]);
    const byId = new Map(rows.map(question=>[question.id,question]));
    const questions = row.question_ids.map(id=>byId.get(id));
    if (questions.some(question=>!question)) fail(409,'EXAM_CONTENT_UNAVAILABLE','Đề thiếu câu hỏi');
    return {...examView(row),questions};
  }
  route('get','/v1/topics',async () => ({data:{items:await listTopics(db)}}));
  route('post','/v1/topics',async req => {
    viewer(req,'admin');
    const {rows:[row]} = await db.query('INSERT INTO topics(name) VALUES($1) ON CONFLICT DO NOTHING RETURNING id,name',[text(req.body?.name,'tên chủ đề',100)]);
    if (!row) fail(409,'TOPIC_ALREADY_EXISTS','Chủ đề đã có');
    return {data:row};
  });
  route('patch','/v1/vocabulary/:id',async req => {
    viewer(req,'admin');
    const scope = identifier(req.params.id);
    const body = req.body ?? {};
    const topic = body.topicId == null ? null : identifier(body.topicId,'chủ đề');
    if (topic && !(await db.query('SELECT 1 FROM topics WHERE id=$1',[topic])).rowCount) fail(422,'UNKNOWN_TOPIC','Chủ đề không tồn tại');
    try {
      const {rows:[row]} = await db.query('UPDATE vocabulary SET hanzi=$2,pinyin=$3,meaning=$4,hsk=$5,topic_id=$6 WHERE id=$1 RETURNING *',
        [scope,text(body.hanzi,'chữ Hán'),text(body.pinyin,'pinyin'),text(body.meaning,'nghĩa'),hsk(body.hskLevel),topic]);
      if (!row) fail(404,'WORD_NOT_FOUND','Không tìm thấy từ vựng');
      return {data:row};
    } catch(error) {
      if (error.code === '23505') fail(409,'VOCABULARY_ALREADY_EXISTS','Từ vựng đã có');
      throw error;
    }
  });
  route('get','/v1/question-bank',async req => {
    viewer(req,'admin');
    const {rows}=await db.query('SELECT id,hsk,prompt,options,answer,is_game_question AS \"isGameQuestion\" FROM questions WHERE NOT archived ORDER BY hsk,is_game_question DESC,id LIMIT 100');
    return {data:{items:rows}};
  });
  route('get','/v1/exams',async req => {
    const search=String(req.query.search ?? '').trim().slice(0,100);
    const level=req.query.hskLevel ? hsk(req.query.hskLevel) : null;
    const limit=Math.min(30,Math.max(1,Number.parseInt(req.query.limit,10)||10));
    let page=Math.min(10000,Math.max(1,Number.parseInt(req.query.page,10)||1));
    const fragment="FROM exams WHERE published AND ($1::int IS NULL OR hsk=$1) AND ($2='' OR title ILIKE '%'||$2||'%')";
    const args=[level,search];
    const {rows:[{total}]}=await db.query('SELECT count(*)::int AS total '+fragment,args);
    const totalPages=Math.max(1,Math.ceil(total/limit));
    page=Math.min(page,totalPages);
    const {rows}=await db.query('SELECT * '+fragment+' ORDER BY hsk,id LIMIT $3 OFFSET $4',[...args,limit,(page-1)*limit]);
    return {data:{data:rows.map(examView),total,page,limit,totalPages}};
  });
  route('get','/v1/exams/:id',async req => ({data:await exam(req.params.id)}));
  route('get','/internal/v1/exams/:id',async req => {
    internal(req);
    return {data:await exam(req.params.id,true)};
  });
  route('post','/v1/exams',async req => {
    viewer(req,'admin');
    const {title,description='',hskLevel,durationMinutes,questionIds} = req.body ?? {};
    const level=hsk(hskLevel);
    if (!Number.isInteger(durationMinutes) || durationMinutes<1 || durationMinutes>180) fail(422,'INVALID_DURATION','Thời gian làm bài từ 1 đến 180 phút');
    if (!Array.isArray(questionIds) || !questionIds.length || questionIds.length>100) fail(422,'INVALID_QUESTIONS','Chọn từ 1 đến 100 câu hỏi');
    questionIds.forEach(id=>identifier(id,'câu hỏi'));
    if (new Set(questionIds).size!==questionIds.length) fail(422,'DUPLICATE_QUESTION','Câu hỏi bị lặp');
    const {rowCount}=await db.query('SELECT id FROM questions WHERE hsk=$1 AND NOT archived AND id=ANY($2::uuid[])',[level,questionIds]);
    if (rowCount!==questionIds.length) fail(422,'QUESTION_LEVEL_MISMATCH','Câu hỏi phải tồn tại và cùng cấp HSK');
    const {rows:[row]}=await db.query('INSERT INTO exams(title,description,hsk,minutes,question_ids) VALUES($1,$2,$3,$4,$5) ON CONFLICT(title) DO NOTHING RETURNING *',
      [text(title,'tên đề',150),String(description).trim().slice(0,600),level,durationMinutes,questionIds]);
    if (!row) fail(409,'EXAM_NAME_TAKEN','Tên đề thi đã được dùng');
    return {data:examView(row)};
  });
  route('patch','/v1/question-bank/:id/pk',async req => {
    viewer(req,'admin');
    const enabled=req.body?.isGameQuestion;
    if (typeof enabled!=='boolean') fail(422,'INVALID_PK_FLAG','Cần chọn có dùng câu hỏi cho PK hay không');
    const {rows:[question]}=await db.query(
      'UPDATE questions SET is_game_question=$2 WHERE id=$1 AND NOT archived RETURNING id',
      [identifier(req.params.id),enabled]
    );
    if (!question) fail(404,'QUESTION_NOT_FOUND','Không tìm thấy câu hỏi');
    return {data:{id:question.id,isGameQuestion:enabled}};
  });
  route('post','/v1/question-bank',async req => {
    viewer(req,'admin');
    const {prompt,options,answer,hskLevel,isGameQuestion=false}=req.body ?? {};
    if (typeof isGameQuestion!=='boolean') fail(422,'INVALID_PK_FLAG','Cờ dùng câu hỏi cho PK phải là true hoặc false');
    if (!Array.isArray(options)||options.length<2||options.length>6) fail(422,'INVALID_OPTIONS','Cần 2 đến 6 phương án');
    const choices=options.map((option,index)=>({id:String.fromCharCode(65+index),text:text(option,'phương án',180)}));
    if (!choices.some(option=>option.id===answer)||new Set(choices.map(option=>option.text)).size!==choices.length) {
      fail(422,'INVALID_CORRECT_OPTION','Phương án phải khác nhau và có một đáp án hợp lệ');
    }
    const id=randomUUID();
    await db.query('INSERT INTO questions(id,hsk,prompt,options,answer,is_game_question) VALUES($1,$2,$3,$4,$5,$6)',
      [id,hsk(hskLevel),text(prompt,'câu hỏi',500),JSON.stringify(choices),answer,isGameQuestion]);
    return {data:{id}};
  });
}
