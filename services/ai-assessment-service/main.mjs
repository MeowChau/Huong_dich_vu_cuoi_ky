import {connect, transaction, emit} from '../common/db.mjs';
import {broker} from '../common/broker.mjs';
import {call, env, fail, identifier, internal, start, text} from '../common/runtime.mjs';
import {assessAzurePronunciation,SpeechConfigurationError} from './azure-pronunciation.ts';

const db=await connect(new URL('./schema.sql',import.meta.url));
const queue=broker(db,'assessment',['AssessmentRequested'],async (_topic,event)=>{
  const id=identifier(event.requestId);
  identifier(event.userId);
  identifier(event.audioFileId);
  text(event.referenceText,'câu mẫu',500);
  await db.query('INSERT INTO jobs(id,payload) VALUES($1,$2) ON CONFLICT DO NOTHING',[id,JSON.stringify(event)]);
});
const mode=env('ASSESSMENT_MODE','azure');
if (mode!=='fixture' && mode!=='azure') throw new Error('Unsupported assessment mode');
if (mode==='fixture' && process.env.DEMO_FAULTS!=='true') throw new Error('Fixture mode requires demo configuration');

async function finish(c,row,status,result,topic,extra={}) {
  const updated=await c.query('UPDATE jobs SET status=$2,result=$3,version=version+1,lease_until=NULL WHERE id=$1 AND version=$4 RETURNING version',
    [row.id,status,JSON.stringify(result),row.version]);
  if (updated.rowCount) await emit(c,topic,{requestId:row.id,result,version:updated.rows[0].version,...extra});
}
let busy=false;
async function worker() {
  if (busy) return;
  busy=true;
  try {
    const job=await transaction(db,async c=>{
      const {rows:[job]}=await c.query("SELECT * FROM jobs WHERE (status='PENDING' AND due_at<=now()) OR (status='RUNNING' AND lease_until<=now()) ORDER BY due_at FOR UPDATE SKIP LOCKED LIMIT 1");
      if (!job) return null;
      if(job.attempts>=3) {
        await finish(c,job,'FAILED',{code:'TRIES_EXHAUSTED'},'AssessmentFailed');
        return null;
      }
      const {rows:[updated]}=await c.query("UPDATE jobs SET status='RUNNING',attempts=attempts+1,version=version+1,lease_until=now()+interval '120 seconds' WHERE id=$1 RETURNING *",[job.id]);
      return updated;
    });
    if (!job) return;
    const {audioFileId,userId,referenceText}=job.payload;
    const grant=await call(env('CONTENT_SERVICE_URL'),'/internal/v1/files/'+audioFileId+'/read-grants',{
      method:'POST', body:{userId}, timeout:1000
    }).catch(error=>({error}));
    let result, problem;
    try {
      if (grant.error) throw grant.error;
      const audio=await call(env('CONTENT_SERVICE_URL'),grant.path,{raw:true,timeout:3000});
      result=mode==='fixture'?{provider:'fixture',score:88,recognizedText:referenceText}:
        await assessAzurePronunciation(audio,referenceText,process.env.AZURE_SPEECH_KEY ?? '',process.env.AZURE_SPEECH_REGION ?? '');
    } catch(error) { problem=error; }
    await transaction(db,async c=>{
      if (!problem) return finish(c,job,'COMPLETED',result,'AssessmentCompleted');
      if (problem instanceof SpeechConfigurationError) {
        return finish(c,job,'FAILED',{code:'SPEECH_CONFIGURATION_ERROR',providerStatus:problem.providerStatus},'AssessmentFailed');
      }
      const status=problem.status ?? problem.getStatus?.() ?? 500;
      const transitory=status===429 || status>=500;
      if (transitory && job.attempts<3) {
        await c.query("UPDATE jobs SET status='PENDING',due_at=now()+$2::int*interval '1 second',lease_until=NULL WHERE id=$1 AND version=$3",[job.id,2**job.attempts,job.version]);
      } else await finish(c,job,'FAILED',{code:transitory?'PROVIDER_UNAVAILABLE':'INVALID_AUDIO'},'AssessmentFailed');
    });
  } catch(error) { console.error('assessment worker',error.code ?? error.message); }
  finally { busy=false; }
}
const timer=setInterval(worker,500);
const base='/internal/v1/assessments/:id';
async function get(c,id,lock=false) {
  const {rows:[row]}=await c.query('SELECT * FROM jobs WHERE id=$1'+(lock?' FOR UPDATE':''),[identifier(id)]);
  if (!row) fail(404,'ASSESSMENT_NOT_FOUND','Không tìm thấy tác vụ');
  return row;
}
await start('assessment',db,route=>{
  route('get',base,async req=>{
    internal(req);
    const row=await get(db,req.params.id);
    return {data:{requestId:row.id,status:row.status,attempts:row.attempts}};
  });
  route('get',base+'/result',async req=>{
    internal(req);
    const row=await get(db,req.params.id);
    if (row.status!=='COMPLETED') fail(409,'ASSESSMENT_NOT_READY','Kết quả chưa sẵn sàng');
    return {data:row.result};
  });
  route('delete',base,async req=>{
    internal(req);
    return transaction(db,async c=>{
      const row=await get(c,req.params.id,true);
      if (row.status==='CANCELLED') return {status:204};
      if (row.status!=='PENDING' || row.attempts>0) fail(409,'ASSESSMENT_ALREADY_STARTED','Tác vụ đã bắt đầu');
      await finish(c,row,'CANCELLED',null,'AssessmentFailed',{cancelled:true});
      return {status:204};
    });
  });
  route('post',base+'/retries',async req=>{
    internal(req);
    return transaction(db,async c=>{
      const row=await get(c,req.params.id,true);
      if (row.status!=='FAILED' || !['PROVIDER_UNAVAILABLE','TRIES_EXHAUSTED','SPEECH_CONFIGURATION_ERROR'].includes(row.result?.code)) {
        fail(409,'ASSESSMENT_NOT_RETRYABLE','Trạng thái tác vụ không cho phép thử lại');
      }
      const {rows:[updated]}=await c.query("UPDATE jobs SET status='PENDING',attempts=0,result=NULL,due_at=now(),version=version+1 WHERE id=$1 RETURNING version",[row.id]);
      await emit(c,'AssessmentRetried',{requestId:row.id,version:updated.version});
      return {status:202,data:{requestId:row.id,status:'PENDING'}};
    });
  });
},{close:async()=>{clearInterval(timer);await queue.close();}});
