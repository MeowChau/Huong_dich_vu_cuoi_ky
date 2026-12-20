import { randomUUID } from 'node:crypto';
import { transaction } from '../common/db.mjs';
import { call, env, fail, hsk, identifier, viewer } from '../common/runtime.mjs';
import { gradeExam } from './exam-score.mjs';

const draft = row => ({
  id:row.id, examId:row.exam_id, title:row.snapshot.title, hskLevel:row.snapshot.hskLevel,
  expiresAt:row.expires_at, serverNow:Date.now(), answers:row.answers,
  questions:row.snapshot.questions.map(({id,prompt,options})=>({id,prompt,options})),
});
const history = row => ({
  id:row.id, kind:'exam', sourceId:row.exam_id, title:row.snapshot.title, hskLevel:row.snapshot.hskLevel,
  skills:['Reading'], submittedAt:row.submitted_at, durationSeconds:Math.max(0,Math.floor((Math.min(row.submitted_at.getTime(),row.expires_at.getTime())-row.started_at.getTime())/1000)),
  accuracyPercent:row.result.accuracyPercent, correctCount:row.result.correctCount, totalQuestions:row.result.totalQuestions,
  gradedCount:row.result.totalQuestions, answeredCount:row.result.answeredCount,
  unansweredCount:row.result.totalQuestions-row.result.answeredCount, ungradedCount:0,
  totalScore:null, maxScore:100, passScore:null, eligible:false, passed:false, reasons:[], gradingStatus:'graded',
  writingProgress:{completed:0,total:0,correctStrokes:0,totalStrokes:0,mistakes:0},
  speaking:{score:null,gradedCount:0,totalCount:0},
});
function examId(value) {
  const id=Number(value);
  if (!Number.isInteger(id)||id<1||id>2147483647) fail(422,'INVALID_EXAM_ID','Mã đề thi không hợp lệ');
  return id;
}
function date(value) {
  if (!value) return null;
  if (typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value))
    ||new Date(value).toISOString().slice(0,10)!==value) fail(422,'INVALID_FILTER_DATE','Ngày lọc không hợp lệ');
  return value;
}
async function find(executor,id,userId,lock=false) {
  const {rows:[row]}=await executor.query('SELECT * FROM exam_attempts WHERE id=$1 AND user_id=$2'+(lock?' FOR UPDATE':''),[identifier(id),userId]);
  if (!row) fail(404,'ATTEMPT_NOT_FOUND','Không tìm thấy lượt làm của học viên');
  return row;
}
async function submit(client,row) {
  if (row.submitted_at) return row;
  const result=gradeExam(row.snapshot.questions,row.answers);
  const {rows:[saved]}=await client.query('UPDATE exam_attempts SET submitted_at=now(), result=$2 WHERE id=$1 RETURNING *',[row.id,JSON.stringify(result)]);
  return saved;
}

export function examAttemptRoutes(route,db,ensureProfile) {
  route('post','/v1/exams/:id/attempts',async req=>{
    const user=viewer(req);
    const id=examId(req.params.id);
    return transaction(db,async client=>{
      await ensureProfile(client,user.id,hsk(user.level));
      await client.query("SELECT pg_advisory_xact_lock(hashtext('exam:'||$1::text||':'||$2::text))",[user.id,id]);
      const {rows:[existing]}=await client.query('SELECT * FROM exam_attempts WHERE user_id=$1 AND exam_id=$2 AND submitted_at IS NULL FOR UPDATE',[user.id,id]);
      if (existing && existing.expires_at.getTime()>Date.now()) return {status:200,data:draft(existing)};
      if (existing) await submit(client,existing);
      const source=await call(env('CONTENT_SERVICE_URL'),'/internal/v1/exams/'+id);
      if (!source.questions?.length || !Number.isInteger(source.durationMinutes)) fail(503,'EXAM_CONTENT_UNAVAILABLE','Chưa nhận được nội dung đề thi');
      const {rows:[created]}=await client.query(
        "INSERT INTO exam_attempts(id,user_id,exam_id,snapshot,expires_at) VALUES($1,$2,$3,$4,now()+$5::int*interval '1 minute') RETURNING *",
        [randomUUID(),user.id,id,JSON.stringify(source),source.durationMinutes]);
      return {data:draft(created)};
    });
  });
  route('get','/v1/exam-attempts/:id',async req=>{
    const user=viewer(req);
    const row=await find(db,req.params.id,user.id);
    return {data:row.submitted_at?{id:row.id,submitted:true}:draft(row)};
  });
  route('patch','/v1/exam-attempts/:id/answers',async req=>{
    const user=viewer(req);
    const {questionId,optionId}=req.body ?? {};
    return transaction(db,async client=>{
      const row=await find(client,req.params.id,user.id,true);
      if (row.submitted_at||Date.now()>=row.expires_at.getTime()) fail(409,'ATTEMPT_CLOSED','Lượt làm đã nộp hoặc hết giờ');
      const question=row.snapshot.questions.find(question=>question.id===questionId);
      if (!question?.options.some(option=>option.id===optionId)) fail(422,'INVALID_ANSWER','Câu trả lời nằm ngoài đề thi');
      const {rows:[saved]}=await client.query('UPDATE exam_attempts SET answers=answers || $2::jsonb WHERE id=$1 RETURNING answers',
        [row.id,JSON.stringify({[questionId]:optionId})]);
      return {data:{answers:saved.answers}};
    });
  });
  route('post','/v1/exam-attempts/:id/submission',async req=>{
    const user=viewer(req);
    return transaction(db,async client=>{
      const row=await find(client,req.params.id,user.id,true);
      const saved=await submit(client,row);
      return {status:row.submitted_at?200:201,data:history(saved)};
    });
  });
  route('get','/v1/exam-attempts',async req=>{
    const user=viewer(req);
    const query=req.query;
    const from=date(query.from), to=date(query.to);
    if (from&&to&&from>to) fail(422,'INVALID_DATE_RANGE','Ngày bắt đầu phải trước ngày kết thúc');
    const limit=Math.min(25,Math.max(1,Number.parseInt(query.limit,10)||10));
    let page=Math.min(10000,Math.max(1,Number.parseInt(query.page,10)||1));
    const params=[user.id,String(query.search??'').slice(0,200),query.sourceId?examId(query.sourceId):null,query.hskLevel?hsk(query.hskLevel):null,from,to];
    const empty=(query.kind && query.kind!=='exam')||(query.skill&&query.skill!=='READING');
    const predicate="FROM exam_attempts WHERE user_id=$1 AND submitted_at IS NOT NULL AND ($2='' OR snapshot->>'title' ILIKE '%'||$2||'%') AND ($3::int IS NULL OR exam_id=$3) AND ($4::int IS NULL OR (snapshot->>'hskLevel')::int=$4) AND ($5::date IS NULL OR (submitted_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date >= $5) AND ($6::date IS NULL OR (submitted_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date <= $6)";
    const total=empty?0:(await db.query('SELECT count(*)::int AS total '+predicate,params)).rows[0].total;
    const totalPages=Math.max(1,Math.ceil(total/limit));
    page=Math.min(page,totalPages);
    const rows=total?(await db.query('SELECT * '+predicate+' ORDER BY submitted_at DESC,id LIMIT $7 OFFSET $8',[...params,limit,(page-1)*limit])).rows:[];
    return {data:{data:rows.map(history),total,page,limit,totalPages}};
  });
  route('get','/v1/exam-attempts/:id/result',async req=>{
    const row=await find(db,req.params.id,viewer(req).id);
    if (!row.submitted_at) fail(409,'ATTEMPT_NOT_SUBMITTED','Cần nộp bài trước khi xem đáp án');
    return {data:{...history(row),answers:row.answers,questions:row.result.items}};
  });
}
