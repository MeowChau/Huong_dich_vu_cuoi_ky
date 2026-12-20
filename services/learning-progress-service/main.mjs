import {randomUUID} from 'node:crypto';
import {connect, transaction, emit} from '../common/db.mjs';
import {broker} from '../common/broker.mjs';
import {call, env, fail, hsk, identifier, pause, start, studyDay, text, viewer} from '../common/runtime.mjs';

import {examAttemptRoutes} from './exam-attempts.mjs';

const db = await connect(new URL('./schema.sql',import.meta.url),[['002-attempts',new URL('./attempts.sql',import.meta.url)]]);
async function profile(client,userId,level=1) {
  await client.query('INSERT INTO profiles(user_id,level,target) VALUES($1,$2,$2) ON CONFLICT DO NOTHING',[userId,level]);
}
async function updateStudyProfile(user, current, target) {
  await profile(db,user.id,hsk(user.level));
  const {rows:[updated]}=await db.query(
    'UPDATE profiles SET level=COALESCE($2::int,level),target=COALESCE($3::int,target) ' +
    'WHERE user_id=$1 AND COALESCE($3::int,target)>=COALESCE($2::int,level) ' +
    'RETURNING level AS "currentHskLevel",target AS "targetHskLevel"',
    [user.id,current,target]
  );
  if (!updated) fail(422,'TARGET_BELOW_CURRENT','Mục tiêu HSK không được thấp hơn trình độ hiện tại');
  return updated;
}
const queue=broker(db,'learning',['AccountCreated','MatchCompleted','AssessmentCompleted','AssessmentFailed','AssessmentRetried'],
  async (topic,event) => {
    if (topic==='MatchCompleted' && process.env.DEMO_FAULTS==='true') await pause(Math.min(15000,Number(process.env.LEARNING_REWARD_DELAY_MS)||0));
    await transaction(db,async c => {
      const saved=await c.query('INSERT INTO inbox VALUES($1) ON CONFLICT DO NOTHING',[identifier(event.eventId)]);
      if (!saved.rowCount) return;
      if (topic==='AccountCreated') {
        await profile(c,identifier(event.userId),hsk(event.level));
      } else if (topic==='MatchCompleted') {
        const matchId=identifier(event.matchId);
        const completedAt=new Date(event.completedAt);
        if (!Number.isFinite(completedAt.getTime()) || !Array.isArray(event.players) || event.players.length!==2 ||
            event.players[0].id===event.players[1].id) fail(422,'INVALID_MATCH_EVENT','Sự kiện trận không hợp lệ');
        const day=studyDay(completedAt);
        for (const player of [...event.players].sort((a,b)=>a.id.localeCompare(b.id))) {
          const userId=identifier(player.id);
          if (!Number.isInteger(player.amount) || player.amount<0 || player.amount>1000) fail(422,'INVALID_REWARD','Khoản thưởng không hợp lệ');
          await profile(c,userId);
          await c.query('SELECT user_id FROM profiles WHERE user_id=$1 FOR UPDATE',[userId]);
          const {rows:[previous]}=await c.query("SELECT amount FROM rewards WHERE match_id=$1 AND user_id=$2 AND reward_type='pk'",[matchId,userId]);
          if (previous) continue;
          const {rows:[usage]}=await c.query("SELECT count(*)::int AS count FROM rewards WHERE user_id=$1 AND day=$2 AND reward_type='pk' AND amount>0",[userId,day]);
          const amount=usage.count<3 ? player.amount : 0;
          await c.query("INSERT INTO rewards VALUES($1,$2,'pk',$3,$4)",[matchId,userId,day,amount]);
          const {rows:[wallet]}=await c.query('UPDATE profiles SET balance=balance+$2 WHERE user_id=$1 RETURNING balance',[userId,amount]);
          await emit(c,'RewardApplied',{matchId,userId,amount,balance:wallet.balance});
        }
      } else {
        const state=topic==='AssessmentCompleted'?'COMPLETED':topic==='AssessmentRetried'?'PENDING': event.cancelled?'CANCELLED':'FAILED';
        if (!Number.isSafeInteger(event.version) || event.version<0) fail(422,'INVALID_ASSESSMENT_VERSION','Phiên bản đánh giá không hợp lệ');
        await c.query('UPDATE assessed SET status=$2,result=$3,version=$4 WHERE id=$1 AND version<$4',
          [identifier(event.requestId),state,JSON.stringify(event.result ?? null),event.version]);
      }
    });
  });

await start('learning',db,route=>{
  examAttemptRoutes(route,db,profile);
  route('get','/v1/profiles/me',async req=>{
    const user=viewer(req);
    await profile(db,user.id,hsk(user.level));
    const {rows:[row]}=await db.query('SELECT * FROM profiles WHERE user_id=$1',[user.id]);
    const {rows:[activity]}=await db.query('SELECT count(*)::int AS days, bool_or(day=$2::date) AS today FROM checkins WHERE user_id=$1',[user.id,studyDay()]);
    return {data:{userId:row.user_id,currentHskLevel:row.level,targetHskLevel:row.target,spiritStoneBalance:row.balance,studyDays:activity.days,checkedInToday:activity.today??false}};
  });
  route('patch','/v1/profiles/me',async req=>{
    const user=viewer(req);
    const {currentHskLevel,targetHskLevel}=req.body ?? {};
    if (currentHskLevel===undefined && targetHskLevel===undefined) {
      fail(422,'EMPTY_PROFILE_UPDATE','Chọn trình độ hoặc mục tiêu HSK để lưu');
    }
    if ((currentHskLevel!==undefined && !Number.isInteger(currentHskLevel)) ||
        (targetHskLevel!==undefined && !Number.isInteger(targetHskLevel))) {
      fail(422,'INVALID_HSK_LEVEL','Cấp HSK phải là số nguyên từ 1 đến 9');
    }
    return {data:await updateStudyProfile(user,
      currentHskLevel===undefined?null:hsk(currentHskLevel),
      targetHskLevel===undefined?null:hsk(targetHskLevel))};
  });
  route('patch','/v1/profiles/me/goals',async req=>{
    const user=viewer(req);
    const {targetHskLevel}=await updateStudyProfile(user,null,hsk(req.body?.targetHskLevel));
    return {data:{targetHskLevel}};
  });
  route('post','/v1/check-ins',async req=>{
    const user=viewer(req);
    return transaction(db,async c=>{
      await profile(c,user.id,hsk(user.level));
      const day=studyDay();
      const result=await c.query('INSERT INTO checkins VALUES($1,$2) ON CONFLICT DO NOTHING',[user.id,day]);
      if (result.rowCount) await c.query('UPDATE profiles SET balance=balance+3 WHERE user_id=$1',[user.id]);
      return {status:result.rowCount?201:200,data:{day,alreadyCheckedIn:!result.rowCount,spiritStonesAwarded:result.rowCount?3:0}};
    });
  });
  route('post','/v1/vocabulary-progress',async req=>{
    const user=viewer(req), word=identifier(req.body?.vocabularyId), state=req.body?.status;
    if (!['needs_review','remembered'].includes(state)) fail(422,'INVALID_PROGRESS','Trạng thái ôn tập không hợp lệ');
    await call(env('CONTENT_SERVICE_URL'),'/internal/v1/vocabulary/'+word);
    await profile(db,user.id,hsk(user.level));
    await db.query('INSERT INTO vocabulary_progress VALUES($1,$2,$3) ON CONFLICT(user_id,word_id) DO UPDATE SET status=excluded.status',[user.id,word,state]);
    return {data:{vocabularyId:word,status:state}};
  });
  route('get','/v1/vocabulary-progress',async req=>{
    const user=viewer(req);
    const {rows}=await db.query('SELECT word_id AS "vocabularyId",status FROM vocabulary_progress WHERE user_id=$1 ORDER BY word_id',[user.id]);
    return {data:{items:rows}};
  });
  route('get','/v1/leaderboard',async req=>{
    viewer(req);
    const {rows}=await db.query('SELECT user_id AS "userId",balance AS "totalSpiritStones" FROM profiles ORDER BY balance DESC,user_id LIMIT 25');
    return {data:{items:rows}};
  });
  route('post','/v1/assessment-requests',async req=>{
    const user=viewer(req), requestId=req.body?.requestId?identifier(req.body.requestId):randomUUID();
    if (req.body?.kind && req.body.kind!=='pronunciation') fail(422,'ASSESSMENT_INPUT_MISMATCH','Cần bài chấm phát âm');
    const payload={requestId,userId:user.id,audioFileId:identifier(req.body?.audioFileId,'tệp ghi âm'),
      referenceText:text(req.body?.referenceText,'câu mẫu',500)};
    return transaction(db,async c=>{
      await profile(c,user.id,hsk(user.level));
      const inserted=await c.query("INSERT INTO assessed(id,user_id,status,reference_text) VALUES($1,$2,'PENDING',$3) ON CONFLICT DO NOTHING",[requestId,user.id,payload.referenceText]);
      if (!inserted.rowCount) fail(409,'REQUEST_EXISTS','Mã yêu cầu đã tồn tại, hãy tra cứu yêu cầu');
      await emit(c,'AssessmentRequested',payload);
      return {status:202,data:{requestId,status:'PENDING'}};
    });
  });
  route('get','/v1/assessment-requests',async req=>{
    const user=viewer(req);
    const {rows}=await db.query('SELECT id AS "requestId",status,result,created_at AS "createdAt",reference_text AS "referenceText" FROM assessed WHERE user_id=$1 ORDER BY created_at DESC,id LIMIT 30',[user.id]);
    return {data:{items:rows}};
  });
  route('get','/v1/assessment-requests/:id',async req=>{
    const user=viewer(req);
    const {rows:[row]}=await db.query('SELECT id AS "requestId",status,result FROM assessed WHERE id=$1 AND user_id=$2',[identifier(req.params.id),user.id]);
    if (!row) fail(404,'ASSESSMENT_NOT_FOUND','Không tìm thấy yêu cầu của học viên');
    return {data:row};
  });
  route('get','/internal/v1/matches/:id/rewards',async req=>{
    const {internal}=await import('../common/runtime.mjs');
    internal(req);
    const {rows}=await db.query('SELECT user_id AS "userId",amount FROM rewards WHERE match_id=$1 ORDER BY user_id',[identifier(req.params.id)]);
    return {data:{items:rows}};
  });
},{close:()=>queue.close()});
