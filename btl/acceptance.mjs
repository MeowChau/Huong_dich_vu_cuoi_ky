import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {randomUUID,sign} from 'node:crypto';
import {setTimeout as pause} from 'node:timers/promises';

const values=Object.fromEntries((await readFile(new URL('./.env',import.meta.url),'utf8')).split(/\r?\n/)
  .filter(line=>line.includes('=')).map(line=>[line.slice(0,line.indexOf('=')),line.slice(line.indexOf('=')+1)]));
const base=process.env.BTL_URL || 'http://127.0.0.1:' + (values.BTL_PORT || '18080');
const password=values.DEMO_PASSWORD;
const assessmentMode=process.env.ASSESSMENT_MODE || values.ASSESSMENT_MODE || 'fixture';
const assessmentAudioPath=process.env.BTL_ASSESSMENT_WAV;
const assessmentReference=process.env.BTL_ASSESSMENT_REFERENCE?.trim() || '你好';
if (assessmentMode==='azure' && !assessmentAudioPath) {
  throw new Error('Azure yêu cầu BTL_ASSESSMENT_WAV là bản WAV PCM chứa lời đọc BTL_ASSESSMENT_REFERENCE.');
}
const assessmentAudio=assessmentAudioPath ? (await readFile(assessmentAudioPath)).toString('base64') : wav();
const report={startedAt:new Date().toISOString(),requests:[],faults:[],checks:{}};
const resultDir=new URL('./evidence/local/',import.meta.url);
function compose(args,env={}) {
  const result=spawnSync('docker',['compose',...args],{cwd:new URL('.',import.meta.url),encoding:'utf8',
    env:{...process.env,...env},timeout:90000});
  assert.equal(result.status,0,result.stderr||result.error?.message);
  return result.stdout;
}
async function api(name,path,{status=200,method='GET',token,body,record=true}={}) {
  const started=performance.now();
  const response=await fetch(base+path,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),
    ...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(7000)});
  const elapsedMs=Math.round(performance.now()-started);
  if (record) report.requests.push({name,path,method,expected:status,status:response.status,elapsedMs});
  const text=await response.text();
  assert.equal(response.status,status,name+': '+text.slice(0,400));
  return text ? JSON.parse(text) : null;
}
async function until(fun,ms=30000) {
  const start=performance.now();
  let last;
  while(performance.now()-start<ms) {
    last=await fun();
    if(last) return last;
    await pause(160);
  }
  throw new Error('Timed out while waiting for a state change');
}
async function login(address) {
  return api('Đăng nhập '+address,'/identity/v1/sessions',{method:'POST',body:{email:address,password},status:201});
}
function wav() {
  const file=Buffer.alloc(32044);
  file.write('RIFF',0); file.writeUInt32LE(file.length-8,4); file.write('WAVEfmt ',8);
  file.writeUInt32LE(16,16); file.writeUInt16LE(1,20); file.writeUInt16LE(1,22);
  file.writeUInt32LE(16000,24); file.writeUInt32LE(32000,28); file.writeUInt16LE(2,32);
  file.writeUInt16LE(16,34); file.write('data',36); file.writeUInt32LE(32000,40);
  return file.toString('base64');
}
async function smoke() {
  for(const service of ['identity','content','learning','game','assessment','']) await api('Health '+service,(service?'/'+service:'')+'/health');
  const protectedPath='/learning/v1/profiles/me';
  const absent=await api('Gateway chặn yêu cầu thiếu JWT',protectedPath,{status:401});
  assert.equal(absent.code,'GATEWAY_UNAUTHENTICATED');
  const malformed=await api('Gateway chặn JWT sai định dạng',protectedPath,{status:401,token:'invalid'});
  assert.equal(malformed.code,'GATEWAY_UNAUTHENTICATED');
  const email='smoke-'+randomUUID()+'@example.test';
  const registration={email,password,firstName:'Nghiệm thu'};
  const registered=await api('Đăng ký học viên','/identity/v1/users',{method:'POST',status:201,body:registration});
  await api('Từ chối email trùng','/identity/v1/users',{method:'POST',status:422,body:registration});
  const a=await login(email), admin=await login('admin@demo.test');
  const [jwtHeader,jwtPayload,jwtSignature]=a.accessToken.split('.');
  const signature=Buffer.from(jwtSignature,'base64url');
  signature[0]^=1;
  const badSignature=await api('Gateway chặn JWT sai chữ ký',protectedPath,{
    status:401,token:[jwtHeader,jwtPayload,signature.toString('base64url')].join('.')
  });
  assert.equal(badSignature.code,'GATEWAY_UNAUTHENTICATED');

  const claims=JSON.parse(Buffer.from(jwtPayload,'base64url').toString('utf8'));
  const expiredClaims=Buffer.from(JSON.stringify({...claims,exp:Math.floor(Date.now()/1000)-60})).toString('base64url');
  const expiredInput=jwtHeader+'.'+expiredClaims;
  const demoKey=await readFile(new URL('./keys/private.pem',import.meta.url));
  const expiredSignature=sign('RSA-SHA256',Buffer.from(expiredInput),demoKey).toString('base64url');
  const expired=await api('Gateway chặn JWT hết hạn',protectedPath,{status:401,token:expiredInput+'.'+expiredSignature});
  assert.equal(expired.code,'GATEWAY_UNAUTHENTICATED');

  await api('Hồ sơ tài khoản','/identity/v1/users/'+registered.id,{token:a.accessToken});
  const {items}=await api('Danh sách từ vựng','/content/v1/vocabulary');
  const question='f113e320-7c04-4c30-a88c-000000000001';
  const clean=await api('Câu hỏi công khai','/content/v1/questions/'+question);
  assert(!('answer' in clean));
  await api('Từ chối bộ luyện có câu hỏi lặp','/content/v1/practice-sets',{
    method:'POST',status:422,token:admin.accessToken,body:{title:'Bộ bị lặp',questionIds:[question,question]}
  });
  const profile=await api('Gateway chuyển tiếp JWT hợp lệ',protectedPath,{token:a.accessToken});
  assert.equal(profile.userId,registered.id);
  const studentWithoutAdminRole=await api('Content kiểm tra quyền quản trị','/content/v1/question-bank',{token:a.accessToken,status:403});
  assert.equal(studentWithoutAdminRole.code,'FORBIDDEN');
  await api('Mục tiêu HSK sai','/learning/v1/profiles/me/goals',{method:'PATCH',status:422,token:a.accessToken,body:{targetHskLevel:0}});
  await api('Lưu từ cần ôn','/learning/v1/vocabulary-progress',{
    method:'POST',status:201,token:a.accessToken,body:{vocabularyId:items[0].id,status:'needs_review'}
  });
  const ticket=await api('Bắt đầu ghép trận','/game/v1/matchmaking-tickets',{method:'POST',status:201,token:a.accessToken,body:{hskLevel:1}});
  await api('Từ chối ghép trận lặp','/game/v1/matchmaking-tickets',{method:'POST',status:409,token:a.accessToken,body:{hskLevel:1}});
  await api('Hủy ghép trận','/game/v1/matchmaking-tickets/'+ticket.ticketId,{method:'DELETE',status:204,token:a.accessToken});
  const file=await api('Tải WAV lên Content','/content/v1/audio-files',{method:'POST',status:201,token:a.accessToken,body:{audioBase64:assessmentAudio}});
  const endpoint='/learning/v1/assessment-requests';
  await api('Từ chối thiếu câu mẫu',endpoint,{method:'POST',status:422,token:a.accessToken,body:{audioFileId:file.id}});
  const job=await api('Tạo yêu cầu phát âm',endpoint,{method:'POST',status:202,token:a.accessToken,body:{audioFileId:file.id,referenceText:assessmentReference}});
  const completed=await until(async()=>{
    const row=await api('Đọc kết quả phát âm',endpoint+'/'+job.requestId,{token:a.accessToken,record:false});
    if(row.status==='FAILED') throw new Error('Assessment failed: '+JSON.stringify(row.result));
    return row.status==='COMPLETED' && row;
  },35000);
  const aiChecks = compose(['exec','-T','ai-assessment','node','-e',
    "const id=process.argv[1], token=process.env.INTERNAL_SERVICE_TOKEN;" +
    "(async()=>{const result=[];for(const [method,suffix] of [['GET',''],['GET','/result'],['DELETE',''],['POST','/retries']]){" +
    "const r=await fetch('http://127.0.0.1:3000/internal/v1/assessments/'+id+suffix,{method,headers:{authorization:'Bearer '+token}});result.push(r.status);}console.log(JSON.stringify(result));})().catch(()=>process.exit(1));",
    job.requestId]);
  report.checks.aiInternal=JSON.parse(aiChecks.trim());
  assert.deepEqual(report.checks.aiInternal,[200,200,409,409]);
  assert.equal(completed.result.provider,assessmentMode==='azure'?'azure-speech':'fixture');
  report.assessmentProvider=completed.result.provider;
  report.assessmentScore=completed.result.score;
  await api('Thu hồi phiên','/identity/v1/sessions/'+a.sessionId,{method:'DELETE',status:204,token:a.accessToken});
  await api('Phiên thu hồi bị chặn tại Identity','/identity/v1/users/'+registered.id,{status:401,token:a.accessToken});
}
async function runMatch(label,{beforeFinish=async()=>{},onFinished=async()=>{}}={}) {
  const players=await Promise.all(['A','B'].map(async name=>{
    const email='pk-'+randomUUID()+'@example.test';
    await api('Tài khoản PK thử','/identity/v1/users',{method:'POST',status:201,body:{email,password,firstName:name},record:false});
    return login(email);
  }));
  const tickets=await Promise.all(players.map(person=>api('Ghép trận '+label,'/game/v1/matchmaking-tickets',{
    method:'POST',status:201,token:person.accessToken,body:{hskLevel:1},record:false
  })));
  const id=tickets.find(ticket=>ticket.matchId)?.matchId ?? (await until(async()=>{
    const found=await api('Phiếu ghép trận','/game/v1/matchmaking-tickets/'+tickets[0].ticketId,{token:players[0].accessToken,record:false});
    return found.matchId && found;
  })).matchId;
  const endpoint='/game/v1/matches/'+id;
  for (const player of players) await api('Sẵn sàng',endpoint+'/ready',{method:'POST',token:player.accessToken,body:{},record:false});
  const get=()=>api('Đọc trạng thái trận',endpoint,{token:players[0].accessToken,record:false});
  const {questionCount}=await get();
  assert.equal(questionCount,10);
  const questionIds=new Set();
  const turnsByPlayer=new Map();
  let previousPlayer;
  for (let turn=0;turn<questionCount;turn++) {
    const match=await until(async()=>{
      const row=await get();
      return row.stage==='question' && row.turnIndex===turn && row;
    },15000);
    assert.notEqual(match.activeUserId,previousPlayer);
    previousPlayer=match.activeUserId;
    turnsByPlayer.set(previousPlayer,(turnsByPlayer.get(previousPlayer) ?? 0)+1);
    assert(!questionIds.has(match.question.id));
    questionIds.add(match.question.id);
    if(turn===questionCount-1) await beforeFinish();
    const active=players.find(player=>player.user.id===match.activeUserId);
    const other=players.find(player=>player.user.id!==match.activeUserId);
    const input={questionId:match.question.id,optionId:match.question.options[0].id};
    if(turn===0) await api('Sai người trả lời',endpoint+'/answers',{method:'POST',status:409,token:other.accessToken,body:input});
    await api('Nộp đáp án',endpoint+'/answers',{method:'POST',status:201,token:active.accessToken,body:input,record:false});
    if(turn===0) await api('Từ chối đáp án lặp',endpoint+'/answers',{method:'POST',status:409,token:active.accessToken,body:input});
  }
  assert.deepEqual([...turnsByPlayer.values()],[5,5]);
  const first=await until(async()=>{const row=await get();return row.stage==='finished' && row;},12000);
  const recoveryStart=await onFinished(first);
  const final=await until(async()=>{
    const row=await get();
    return row.rewards?.every(reward=>reward.status==='APPLIED') && row;
  },35000);
  const finish=performance.now();
  assert.deepEqual(final.scores,first.scores);
  const otherSide=await api('Người chơi thứ hai nhận cùng kết quả',endpoint,{token:players[1].accessToken});
  assert.deepEqual(otherSide.scores,final.scores);
  const ledger=compose(['exec','-T','learning-db','psql','-U','learning_owner','-d','learning','-Atc',
    "SELECT count(*) FROM rewards WHERE match_id='"+id+"' AND amount>0;"]).trim();
  assert.equal(Number(ledger),2);
  if (label==='baseline') {
    const duplicate=compose(['exec','-T','game-db','psql','-U','game_owner','-d','game','-Atc',
      "WITH e AS (SELECT gen_random_uuid() AS id,data FROM outbox WHERE topic='MatchCompleted' AND data->>'matchId'='"+id+"' LIMIT 1) INSERT INTO outbox(id,topic,data) SELECT id,'MatchCompleted',jsonb_set(data,'{eventId}',to_jsonb(id)) FROM e RETURNING id;"])
      .trim().split(/\r?\n/)[0];
    assert.match(duplicate,/^[0-9a-f-]{36}$/);
    await until(async()=>compose(['exec','-T','learning-db','psql','-U','learning_owner','-d','learning','-Atc',
      "SELECT count(*) FROM inbox WHERE event_id='"+duplicate+"';"]).trim()==='1',10000);
    const after=compose(['exec','-T','learning-db','psql','-U','learning_owner','-d','learning','-Atc',
      "SELECT count(*) FROM rewards WHERE match_id='"+id+"' AND amount>0;"]).trim();
    assert.equal(Number(after),2);
    report.checks.duplicateReward={processedEvent:duplicate,ledgerEntries:Number(after)};
  }
  const reward=final.rewards.reduce((sum,item)=>sum+item.spiritStonesAwarded,0);
  report.faults.push({scenario:label,matchId:id,firstRewardStates:first.rewards.map(item=>item.status),
    finalRewardStates:final.rewards.map(item=>item.status),scores:final.scores.map(item=>item.score),ledgerEntries:Number(ledger),totalAwarded:reward,
    settlementMs:Math.round(Date.now()-Date.parse(first.completedAt)-(performance.now()-finish)),
    recoveryAfterRestartMs:recoveryStart===undefined?null:Math.round(finish-recoveryStart)});
}
try {
  await smoke();
  await runMatch('baseline');
  if(process.argv.includes('--faults')){
    await runMatch('learning-stopped',{
      beforeFinish:()=>{
        compose(['stop','learning-progress']);
      },
      onFinished:async row=>{
        assert(row.rewards.every(reward=>reward.status==='PENDING'));
        await api('Learning đang tắt','/learning/health',{status:503}).catch(error=>{
          if(!/HTTP|fetch|502/.test(error.message)) throw error;
        });
        const started=performance.now();
        compose(['start','learning-progress']);
        return started;
      }
    });
    compose(['pause','content']);
    try {
      await api('Content quá thời gian chờ','/content/v1/vocabulary',{status:504});
    } finally { compose(['unpause','content']); }
    compose(['up','-d','--no-deps','--force-recreate','--wait','learning-progress'],{LEARNING_REWARD_DELAY_MS:'5000'});
    try {
      await runMatch('learning-slow',{onFinished:row=>assert(row.rewards.every(reward=>reward.status==='PENDING'))});
      assert(report.faults.at(-1).settlementMs>=4500);
    } finally {
      compose(['up','-d','--no-deps','--force-recreate','--wait','learning-progress'],{LEARNING_REWARD_DELAY_MS:'0'});
    }
  }
  report.passed=true;
} catch(error) {
  report.passed=false;
  report.failure=error.message;
  if(process.argv.includes('--faults')) {
    try { compose(['start','learning-progress']); } catch { /* preserve test failure */ }
  }
  throw error;
} finally {
  await mkdir(resultDir,{recursive:true});
  await writeFile(new URL('acceptance.json',resultDir),JSON.stringify(report,null,2)+'\n');
  console.log('Requests:',report.requests.length,'scenarios:',report.faults.length,'passed:',report.passed);
}
