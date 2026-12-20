import assert from 'node:assert/strict';
import {io} from 'socket.io-client';
import {randomUUID} from 'node:crypto';
const origin='http://gateway:8080';
const pass='SocketTest-'+randomUUID();
async function login(){const email='ws-'+randomUUID()+'@example.test';
  const post=(path,body)=>fetch(origin+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  assert.equal((await post('/identity/v1/users',{email,password:pass,firstName:'Socket'})).status,201);
  const auth=await post('/identity/v1/sessions',{email,password:pass}); assert.equal(auth.status,201);
  return (await auth.json()).accessToken; }
const tokens=await Promise.all([login(),login()]);
const sockets=tokens.map(token=>io(origin+'/game',{auth:{token},transports:['websocket'],autoConnect:false}));
function next(socket,event,trigger){return new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Missing '+event)),8000);socket.once(event,body=>{clearTimeout(timer);resolve(body);});trigger?.();});}
try {
  const peers=await Promise.all(sockets.map(socket=>next(socket,'pk_connected',()=>socket.connect())));
  assert.notEqual(peers[0].userId,peers[1].userId);
  const results=sockets.map(socket=>next(socket,'match_found'));
  for(const socket of sockets){const reply=await socket.timeout(7000).emitWithAck('find_match',{hskLevel:1});assert.equal(reply.ok,true);}
  const [a,b]=await Promise.all(results);assert.equal(a.roomId,b.roomId);assert.equal(a.revision,b.revision);
  console.log(JSON.stringify({handshakes:peers.length,sharedMatch:a.roomId,matchedBoth:true,transport:'websocket'}));
} finally {sockets.forEach(socket=>socket.disconnect());}
