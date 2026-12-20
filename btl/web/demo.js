'use strict';
let token, user, socket, current, previousQuestion;
const output = id => document.getElementById(id);
async function api(path, method='GET', data) {
  const response=await fetch(path,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),
    ...(data?{'Content-Type':'application/json'}:{})},body:data?JSON.stringify(data):undefined});
  const result=await response.json();
  if(!response.ok) throw new Error(result.message ?? 'HTTP '+response.status);
  return result;
}
function handle(action) {
  output('error').textContent='';
  return action().catch(error=>{output('error').textContent=error.message;});
}
function render(match) {
  current=match;
  output('room').textContent=match.stage+' · Trận '+match.roomId;
  output('ready').disabled=match.stage!=='waiting'||match.readyUserIds.includes(user.id);
  output('question').textContent=match.question?.prompt ?? '';
  if (match.stage!=='question' || previousQuestion!==match.question?.id) {
    previousQuestion=match.stage==='question'?match.question.id:undefined;
    output('choices').replaceChildren();
    if (match.stage==='question') for (const option of match.question.options) {
      const button=document.createElement('button');
      button.type='button';
      button.textContent=option.text;
      button.disabled=match.activeUserId!==user.id;
      button.addEventListener('click',()=>handle(async()=>{
        await api('/game/v1/matches/'+match.roomId+'/answers','POST',{questionId:match.question.id,optionId:option.id});
        for(const child of output('choices').children) child.disabled=true;
      }));
      output('choices').append(button);
    }
  }
  output('scores').textContent=[...match.scores.map(score=>(score.userId===user.id?'Bạn':'Đối thủ')+': '+score.score),
    ...(match.rewards??[]).map(reward=>(reward.userId===user.id?'Bạn':'Đối thủ')+' · '+reward.status+' · '+reward.spiritStonesAwarded+' Linh Thạch')].join('\n');
}
output('login').addEventListener('submit',event=>{
  event.preventDefault();
  handle(async()=>{
    const fields=new FormData(event.currentTarget);
    const login=await api('/identity/v1/sessions','POST',{email:fields.get('email'),password:fields.get('password')});
    token=login.accessToken;
    user=login.user;
    current=undefined;
    socket?.disconnect();
    socket=io('/game',{auth:{token}});
    const update=match=>render(match);
    for (const name of ['match_found','player_ready_update','game_started','answer_result','turn_changed','game_finished','match_cancelled']) socket.on(name,update);
    socket.on('connect_error',()=>{output('error').textContent='Kết nối PK chưa sẵn sàng';});
    output('profile').textContent='Đã đăng nhập '+user.firstName;
  });
});
output('match').onclick=()=>handle(async()=>{
  if(!user) throw new Error('Hãy đăng nhập trước');
  const ticket=await api('/game/v1/matchmaking-tickets','POST',{hskLevel:1});
  if(ticket.matchId) render(await api('/game/v1/matches/'+ticket.matchId));
  else output('room').textContent='Đang đợi đối thủ cùng HSK';
});
output('ready').onclick=()=>handle(async()=>render(await api('/game/v1/matches/'+current.roomId+'/ready','POST',{})));
output('assessment').addEventListener('submit',event=>{
  event.preventDefault();
  handle(async()=>{
    const fields=new FormData(event.currentTarget), audio=fields.get('audio');
    if(audio.size>1_950_000) throw new Error('Bản ghi tối đa 1,95 MB');
    const encoded=await new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve(String(reader.result).split(',')[1]);
      reader.onerror=reject;
      reader.readAsDataURL(audio);
    });
    const file=await api('/content/v1/audio-files','POST',{audioBase64:encoded});
    const job=await api('/learning/v1/assessment-requests','POST',{kind:'pronunciation',referenceText:fields.get('reference'),audioFileId:file.id});
    for(let round=0;round<140;round++){
      const state=await api('/learning/v1/assessment-requests/'+job.requestId);
      output('speech').textContent=JSON.stringify(state,null,2);
      if(['COMPLETED','FAILED','CANCELLED'].includes(state.status)) return;
      await new Promise(resolve=>setTimeout(resolve,1000));
    }
  });
});
