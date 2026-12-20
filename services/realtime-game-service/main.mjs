import {randomUUID} from 'node:crypto';
import Redis from 'ioredis';
import {Server} from 'socket.io';
import {connect, transaction, emit} from '../common/db.mjs';
import {broker} from '../common/broker.mjs';
import {PK_QUESTION_COUNT} from '../common/pk-rules.mjs';
import {ApiError, call, env, fail, hsk, identifier, start, viewer} from '../common/runtime.mjs';
import {scoreAnswer,baseReward,winner} from './scoring.mjs';

const db=await connect(new URL('./schema.sql',import.meta.url),[
  ['002-leaderboard',new URL('./leaderboard.sql',import.meta.url)],
]);
const redis=new Redis(env('REDIS_URL'),{connectTimeout:1500,commandTimeout:1200,maxRetriesPerRequest:1,enableOfflineQueue:false});
redis.on('error',error=>console.error('game redis',error.message));
const TURN_MS=10000;
const REVEAL_MS=1500;
let socketServer;

function socketProblem(error) {
  if (error instanceof ApiError) {
    return {status:error.status,code:error.code,message:error.message};
  }
  console.error('game socket',error?.code ?? error?.name);
  return {status:503,code:'PK_UNAVAILABLE',message:'Phòng PK chưa sẵn sàng. Vui lòng thử lại.'};
}

function publicMatch(row) {
  const state=row.state;
  const active=state.questions[state.turn];
  return { roomId:row.id, matchId:row.id, hskLevel:row.level, stage:row.stage, deadline:Number(row.deadline),
    userIds:row.users, activeUserId:row.users[state.turn % 2], readyUserIds:state.ready, revision:state.revision, turnIndex:state.turn,
    serverNow:Date.now(), questionCount:state.questions.length,
    players:row.users.map((id,index)=>({id,name:state.names?.[id] || 'Học viên '+(index+1),photoUrl:null,hskLevel:row.level})),
    scores:row.users.map((id,index)=>({id,userId:id,score:state.scores[id],combo:state.combos[id],
      correctCount:state.correctCounts?.[id] ?? 0,totalQuestions:Math.floor((state.questions.length+1-index)/2)})),
    question: ['question','reveal'].includes(row.stage)&&active ? {
      id:active.id,prompt:active.prompt,options:active.options,
      ...(row.stage==='reveal'?{correctOptionId:active.answer}:{})
    }:null,
    ...(row.stage==='reveal'?{lastAnswer:state.lastAnswer}:{}),
    ...(row.stage==='finished'?{winnerId:state.winnerId,rewards:state.rewards,completedAt:state.completedAt,
      reason:state.reason ?? 'completed', durationInSeconds:state.startedAt ? Math.floor((Date.parse(state.completedAt)-state.startedAt)/1000) : 0}:{})
  };
}
function broadcast(event,row) {
  const view=publicMatch(row);
  for (const user of row.users) socketServer?.to('user:'+user).emit(event,view);
}
async function matchFor(c,id,userId,lock=false) {
  const {rows:[row]}=await c.query('SELECT * FROM matches WHERE id=$1'+(lock?' FOR UPDATE':''),[identifier(id)]);
  if (!row || (userId && !row.users.includes(userId))) fail(404,'MATCH_NOT_FOUND','Không tìm thấy trận của học viên');
  return row;
}
async function update(c,row) {
  row.state.revision++;
  await c.query('UPDATE matches SET state=$2,stage=$3,deadline=$4,updated_at=now() WHERE id=$1',
    [row.id,JSON.stringify(row.state),row.stage,row.deadline]);
  return row;
}
async function currentStudyLevel(authorization) {
  const profile=await call(env('LEARNING_SERVICE_URL'),'/v1/profiles/me',{headers:{authorization}});
  return hsk(profile.currentHskLevel);
}
async function findMatch(user,requestedLevel) {
  const level=hsk(requestedLevel ?? user.level);
  try { await redis.ping(); } catch { fail(503,'MATCHMAKING_UNAVAILABLE','Hàng đợi ghép trận chưa sẵn sàng'); }
  const result=await transaction(db,async c=>{
    await c.query("SELECT pg_advisory_xact_lock(hashtext('ticket:'||$1::text))",[user.id]);
    if (user.testAccount) {
      await c.query('INSERT INTO leaderboard_test_players(user_id) VALUES($1) ON CONFLICT DO NOTHING',[user.id]);
    }
    const {rows:[current]}=await c.query("SELECT id FROM matches WHERE users @> ARRAY[$1::uuid] AND stage IN('waiting','question','reveal')",[user.id]);
    if (current) fail(409,'MATCH_ALREADY_STARTED','Học viên đã ở trong một trận');
    await c.query("UPDATE tickets SET status='EXPIRED' WHERE user_id=$1 AND status='WAITING' AND created_at<now()-interval '45 seconds'",[user.id]);
    const {rows:[duplicate]}=await c.query("SELECT id FROM tickets WHERE user_id=$1 AND status='WAITING'",[user.id]);
    if (duplicate) fail(409,'ALREADY_QUEUED','Học viên đang ghép trận');
    const {rows:[ticket]}=await c.query("INSERT INTO tickets(id,user_id,level,status) VALUES($1,$2,$3,'WAITING') RETURNING id,level,created_at",[randomUUID(),user.id,level]);
    const queueKey='matchmaking:'+level;
    await redis.zremrangebyscore(queueKey,'-inf',Date.now()-45000);
    await redis.zadd(queueKey,Date.parse(ticket.created_at),ticket.id);
    if (user.name) await redis.set('pk:label:'+ticket.id,user.name,'EX',90);
    try {
      await c.query('SELECT pg_advisory_xact_lock($1,$2)',[510,level]);
      const {rows:waiting}=await c.query("SELECT id,user_id FROM tickets WHERE level=$1 AND status='WAITING' AND created_at>=now()-interval '45 seconds' ORDER BY created_at,id LIMIT 2 FOR UPDATE",[level]);
      if(waiting.length!==2) return {ticketId:ticket.id,status:'WAITING'};
      const order=await redis.zrange('matchmaking:'+level,0,-1);
      waiting.sort((a,b)=>order.indexOf(a.id)-order.indexOf(b.id));
      const {questions}=await call(env('CONTENT_SERVICE_URL'),'/internal/v1/question-batches?hskLevel='+level);
      if (!Array.isArray(questions) || questions.length!==PK_QUESTION_COUNT) fail(503,'CONTENT_BATCH_UNAVAILABLE','Chưa lấy đủ câu hỏi cho trận');
      const users=waiting.map(item=>item.user_id), blank=()=>Object.fromEntries(users.map(id=>[id,0]));
      const labels=await redis.mget(...waiting.map(item=>'pk:label:'+item.id));
      const names=Object.fromEntries(users.map((id,index)=>[id,labels[index]]));
      const row={id:randomUUID(),level,users,stage:'waiting',deadline:Date.now()+60000,
        state:{revision:1,ready:[],questions,names,turn:0,answers:{},scores:blank(),correctCounts:blank(),combos:blank(),submissions:blank()}};
      await c.query('INSERT INTO matches(id,level,users,stage,state,deadline) VALUES($1,$2,$3,$4,$5,$6)',
        [row.id,level,users,row.stage,JSON.stringify(row.state),row.deadline]);
      await c.query("UPDATE tickets SET status='MATCHED',match_id=$2 WHERE id=ANY($1::uuid[])",[waiting.map(item=>item.id),row.id]);
      return {ticketId:ticket.id,status:'MATCHED',match:row,matchedTickets:waiting.map(item=>item.id)};
    } catch(error) {
      await redis.zrem('matchmaking:'+level,ticket.id).catch(()=>{});
      throw error;
    }
  });
  if (result.match) {
    await redis.zrem('matchmaking:'+level,...result.matchedTickets).catch(()=>{});
    broadcast('match_found',result.match);
  }
  return {ticketId:result.ticketId,status:result.status,...(result.match?{matchId:result.match.id}:{})};
}
async function ready(userId,id) {
  const outcome=await transaction(db,async c=>{
    const match=await matchFor(c,id,userId,true);
    if (match.stage!=='waiting' || Date.now()>=Number(match.deadline)) fail(409,'MATCH_NOT_WAITING','Trận đã qua giai đoạn sẵn sàng');
    if(!match.state.ready.includes(userId)) match.state.ready.push(userId);
    if(match.state.ready.length===2) {
      match.stage='question';
      match.state.startedAt=Date.now();
      match.deadline=match.state.startedAt+TURN_MS;
    }
    return update(c,match);
  });
  broadcast(outcome.stage==='question'?'game_started':'player_ready_update',outcome);
  return publicMatch(outcome);
}
function reveal(row,now) {
  const state=row.state;
  const correct=state.questions[state.turn].answer;
  const id = row.users[state.turn % 2];
  const answer = state.answers[id];
  const scored = scoreAnswer(answer?.optionId===correct, state.combos[id], Number(row.deadline)-(answer?.at ?? now));
  state.scores[id] += scored.points;
  state.combos[id] = scored.combo;
  state.correctCounts ??= Object.fromEntries(row.users.map(userId=>[userId,0]));
  if (answer?.optionId===correct) state.correctCounts[id]++;
  state.lastAnswer = {userId:id,questionId:state.questions[state.turn].id,optionId:answer?.optionId ?? null,
    correct:answer?.optionId===correct,correctOptionId:correct};
  row.stage='reveal';
  row.deadline=now+REVEAL_MS;
}
async function answer(userId,id,input) {
  const outcome=await transaction(db,async c=>{
    const row=await matchFor(c,id,userId,true);
    const {questionId,optionId}=input??{};
    const question=row.state.questions[row.state.turn];
    if (row.state.answers[userId] && question.id===questionId) fail(409,'TURN_ALREADY_ANSWERED','Bạn đã trả lời lượt này');
    const now=Date.now();
    if (row.stage!=='question' || now>=Number(row.deadline)) fail(422,'ANSWER_EXPIRED','Lượt đã hết hạn');
    if (row.users[row.state.turn % 2] !== userId) fail(409,'TURN_NOT_OWNED','Chưa đến lượt của bạn');
    if (question.id!==questionId || !question.options.some(option=>option.id===optionId)) fail(422,'INVALID_ANSWER','Câu hỏi hoặc đáp án không hợp lệ');
    row.state.answers[userId]={optionId,at:now};
    row.state.submissions[userId]++;
    reveal(row,now);
    return update(c,row);
  });
  if(outcome.stage==='reveal') broadcast('answer_result',outcome);
  return {accepted:true,revision:outcome.state.revision};
}
async function cancelMatch(user,id) {
  const outcome=await transaction(db,async client=>{
    const active=id ? await matchFor(client,id,user.id,true) : (await client.query(
      "SELECT * FROM matches WHERE users @> ARRAY[$1::uuid] AND stage IN ('waiting','question','reveal') ORDER BY updated_at DESC LIMIT 1 FOR UPDATE",[user.id])).rows[0];
    if (!active) {
      const result=await client.query("UPDATE tickets SET status='CANCELLED' WHERE user_id=$1 AND status='WAITING' RETURNING id,level",[user.id]);
      return {tickets:result.rows};
    }
    if (active.stage==='cancelled') return {};
    if (active.stage==='finished') return {row:active};
    if (active.stage==='waiting') {
      active.stage='cancelled';
      await update(client,active);
      return {row:active,event:'match_cancelled'};
    }
    active.stage='finished';
    active.state.winnerId=active.users.find(id=>id!==user.id);
    active.state.reason='forfeit';
    active.state.completedAt=new Date().toISOString();
    active.state.rewards=active.users.map(userId=>({userId,status:'NOT_ELIGIBLE',spiritStonesAwarded:0}));
    await update(client,active);
    return {row:active,event:'game_finished'};
  });
  if (outcome.event) broadcast(outcome.event,outcome.row);
  if (outcome.tickets) await Promise.all(outcome.tickets.map(item=>redis.zrem('matchmaking:'+item.level,item.id).catch(()=>{})));
  return outcome.row?.stage==='finished'?{result:publicMatch(outcome.row)}:{};
}

let ticking=false;
async function tick() {
  if (ticking) return;
  ticking=true;
  try {
    for(let index=0;index<8;index++) {
      const item=await transaction(db,async c=>{
        const now=Date.now();
        const {rows:[row]}=await c.query("SELECT * FROM matches WHERE stage IN('waiting','question','reveal') AND deadline<=$1 ORDER BY deadline LIMIT 1 FOR UPDATE SKIP LOCKED",[now]);
        if(!row) return null;
        let event;
        if(row.stage==='waiting') {
          row.stage='cancelled';
          event='match_cancelled';
        } else if(row.stage==='question') {
          reveal(row,now);
          event='answer_result';
        } else if(row.state.turn+1<row.state.questions.length) {
          row.state.turn++;
          row.state.answers={};
          row.stage='question';
          row.deadline=now+TURN_MS;
          event='turn_changed';
        } else {
          row.stage='finished';
          row.state.winnerId=winner(row.users,row.state.scores);
          row.state.completedAt=new Date(now).toISOString();
          const eligible=row.users.every(id=>row.state.submissions[id]>=2);
          const players=row.users.map(id=>({id,amount:eligible?baseReward(row.level,row.state.winnerId===null?null:row.state.winnerId===id):0}));
          row.state.rewards=players.map(player=>({userId:player.id,status:'PENDING',spiritStonesAwarded:0}));
          await emit(c,'MatchCompleted',{matchId:row.id,completedAt:row.state.completedAt,players});
          event='game_finished';
        }
        await update(c,row);
        return {row,event};
      });
      if(!item) break;
      broadcast(item.event,item.row);
    }
  } catch(error) {console.error('game clock',error.message);}
  finally {ticking=false;}
}
const clock=setInterval(tick,250);
const queue=broker(db,'game',['RewardApplied'],async (_topic,event)=>{
  const result=await transaction(db,async c=>{
    const row=await matchFor(c,event.matchId,null,true);
    if(row.stage!=='finished' || !row.users.includes(event.userId) ||
      !Number.isSafeInteger(event.amount) || event.amount<0 || !Number.isSafeInteger(event.balance)) {
      fail(422,'INVALID_REWARD_EVENT','Xác nhận thưởng không hợp lệ');
    }
    const receipt=await c.query('INSERT INTO reward_receipts VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',
      [row.id,event.userId,event.amount,event.balance]);
    if(!receipt.rowCount) return null;
    row.state.rewards=row.state.rewards.map(item=>item.userId===event.userId?{
      userId:event.userId,status:event.amount>0?'APPLIED':'NOT_ELIGIBLE',spiritStonesAwarded:event.amount,spiritStoneBalance:event.balance
    }:item);
    return update(c,row);
  });
  if (result) broadcast('game_finished',result);
});

await start('game',db,route=>{
  route('post','/v1/matchmaking-tickets',async req=>{
    const user=viewer(req);
    const level=req.body?.hskLevel ?? await currentStudyLevel(req.headers.authorization);
    return {data:await findMatch(user,level)};
  });
  route('get','/v1/matchmaking-tickets/:id',async req=>{
    const {rows:[row]}=await db.query('SELECT id AS "ticketId",status,match_id AS "matchId" FROM tickets WHERE id=$1 AND user_id=$2',[identifier(req.params.id),viewer(req).id]);
    if(!row) fail(404,'TICKET_NOT_FOUND','Không tìm thấy phiếu ghép trận');
    return {data:row};
  });
  route('delete','/v1/matchmaking-tickets/:id',async req=>{
    const id=identifier(req.params.id), user=viewer(req);
    const {rows:[row]}=await db.query("UPDATE tickets SET status='CANCELLED' WHERE id=$1 AND user_id=$2 AND status='WAITING' RETURNING level",[id,user.id]);
    if(!row) {
      const {rows:[item]}=await db.query('SELECT status FROM tickets WHERE id=$1 AND user_id=$2',[id,user.id]);
      if (!item) fail(404,'TICKET_NOT_FOUND','Không tìm thấy phiếu ghép trận');
      if (item.status==='MATCHED') fail(409,'MATCH_ALREADY_STARTED','Phiếu đã được ghép trận');
    } else await redis.zrem('matchmaking:'+row.level,id).catch(()=>{});
    return {status:204};
  });
  route('get','/v1/leaderboard',async req=>{
    viewer(req);
    const {rows}=await db.query(
      "WITH history AS (SELECT m.state,m.updated_at,u.user_id FROM matches m CROSS JOIN LATERAL unnest(m.users) u(user_id) WHERE m.stage='finished' AND NOT EXISTS (SELECT 1 FROM leaderboard_test_players t WHERE t.user_id=ANY(m.users))) "+
      "SELECT user_id AS \"userId\",coalesce((array_agg(state->'names'->>user_id::text ORDER BY updated_at DESC) FILTER (WHERE state->'names'->>user_id::text IS NOT NULL))[1],'Học viên') AS name,"+
      "count(*)::int AS matches,count(*) FILTER (WHERE state->>'winnerId'=user_id::text)::int AS wins,"+
      "count(*) FILTER (WHERE state->>'winnerId' IS NULL)::int AS draws, sum(coalesce((state->'scores'->>user_id::text)::int,0))::int AS score "+
      "FROM history GROUP BY user_id ORDER BY wins DESC,score DESC,user_id LIMIT 50");
    return {data:{items:rows}};
  });
  route('get','/v1/matches',async req=>{
    const {rows}=await db.query('SELECT * FROM matches WHERE users @> ARRAY[$1::uuid] ORDER BY updated_at DESC LIMIT 25',[viewer(req).id]);
    return {data:{items:rows.map(publicMatch)}};
  });
  route('get','/v1/matches/:id',async req=>({data:publicMatch(await matchFor(db,req.params.id,viewer(req).id))}));
  route('post','/v1/matches/:id/ready',async req=>({status:200,data:await ready(viewer(req).id,req.params.id)}));
  route('post','/v1/matches/:id/answers',async req=>({data:await answer(viewer(req).id,req.params.id,req.body)}));
},{
  attach(server) {
    const io=new Server(server,{serveClient:true});
    socketServer=io.of('/game');
    socketServer.use(async(socket,next)=>{
      try {
        const token=socket.handshake.auth?.token;
        const bearer=typeof token==='string'?token:'';
        const authorization=bearer.startsWith('Bearer ')?bearer:'Bearer '+bearer;
        const user=viewer({headers:{authorization}});
        if (!socket.handshake.query.roomId) {
          user.level=await currentStudyLevel(authorization).catch(error=>{
            if (error.status>=500) return user.level;
            throw error;
          });
        }
        socket.data.user=user;
        socket.data.authorization=authorization;
        next();
      } catch(error) {
        const problem=socketProblem(error);
        next(Object.assign(new Error(problem.code),{data:problem}));
      }
    });
    socketServer.on('connection',socket=>{
      const user=socket.data.user;
      socket.join('user:'+user.id);
      const presence=()=>new Set([...socketServer.sockets.values()].filter(peer=>peer.data.user.level===user.level).map(peer=>peer.data.user.id)).size;
      socket.emit('pk_connected',{userId:user.id,hskLevel:user.level,count:presence()});
      socket.join('level:'+user.level);
      socketServer.to('level:'+user.level).emit('online_count_update',{hskLevel:user.level,count:presence()});
      socket.on('disconnect',()=>socketServer.to('level:'+user.level).emit('online_count_update',{hskLevel:user.level,count:presence()}));
      const use=(event,handler)=>socket.on(event,async (body,ack)=>{
        try {const value=await handler(body??{});if(typeof ack==='function') ack({ok:true,...value});}
        catch(error){if(typeof ack==='function') ack({ok:false,...socketProblem(error)});}
      });
      use('find_match',async body=>{
        if (body.roomId) {
          const row=await matchFor(db,body.roomId,user.id);
          if (row.stage==='cancelled') broadcast('match_cancelled',row);
          else if (row.stage==='finished') {
            broadcast('game_finished',row);
          } else {
            broadcast('match_found',row);
            if (row.stage==='question') broadcast('turn_changed',row);
            if (row.stage==='reveal') broadcast('answer_result',row);
          }
          return {};
        }
        const level=await currentStudyLevel(socket.data.authorization);
        if (body.hskLevel!==undefined && hsk(body.hskLevel)!==level) fail(403,'HSK_LEVEL_MISMATCH','Hãy ghép trận theo trình độ hiện tại');
        return findMatch(user,level);
      });
      use('cancel_match',body=>cancelMatch(user,body.roomId));
      use('player_ready',async body=>({match:await ready(user.id,body.roomId)}));
      use('submit_answer',body=>answer(user.id,body.roomId,body));
    });
  },
  health:()=>redis.ping(),
  async close() {clearInterval(clock);socketServer?.disconnectSockets(true);redis.disconnect();await queue.close();}
});
