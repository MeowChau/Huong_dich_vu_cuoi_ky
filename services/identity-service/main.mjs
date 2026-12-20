import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import jwt from 'jsonwebtoken';
import { connect, transaction, emit } from '../common/db.mjs';
import { broker } from '../common/broker.mjs';
import { env, fail, viewer, start, identifier, text } from '../common/runtime.mjs';
import { isTestAccount } from '../common/test-account.mjs';

import {accountRoutes} from './account.mjs';

const db = await connect(new URL('./schema.sql', import.meta.url),[['002-account',new URL('./account.sql',import.meta.url)]]);
const queue = broker(db, 'identity', []);
const key = readFileSync(env('JWT_PRIVATE_KEY_PATH'));
const email = value => {
  const canonical = text(value, 'email').toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(canonical)) fail(422,'INVALID_EMAIL','Email không hợp lệ');
  return canonical;
};
function password(value) {
  if (typeof value !== 'string' || value.length < 10 || value.length > 128) fail(422,'WEAK_PASSWORD','Mật khẩu phải có từ 10 đến 128 ký tự');
  return value;
}
function hash(value, salt = randomBytes(16).toString('hex')) {
  return salt + ':' + scryptSync(value, salt, 64).toString('hex');
}
function check(value, saved) {
  if (typeof value !== 'string' || value.length > 128) return false;
  const expected = Buffer.from(saved);
  const derived = Buffer.from(hash(value, saved.split(':')[0]));
  return timingSafeEqual(derived, expected);
}
const placeholder = hash('random-dummy-value-' + randomUUID());
function publicUser(row) {
  return { id: row.id, email: row.email, firstName: row.first_name, role: row.role, currentHskLevel: row.level };
}
async function add({address, secret, name, role = 'student'}, seed = false) {
  return transaction(db, async client => {
    const { rows:[row] } = await client.query('INSERT INTO users(id,email,password,first_name,role) VALUES ($1,$2,$3,$4,$5) ON CONFLICT(email) DO NOTHING RETURNING *',
      [randomUUID(), address, hash(secret), name, role]);
    if (!row && !seed) fail(422,'EMAIL_ALREADY_EXISTS','Email đã có tài khoản');
    if (row && role === 'student') await emit(client,'AccountCreated',{userId:row.id,level:row.level});
    return row && publicUser(row);
  });
}
if (process.env.DEMO_SEED === 'true') {
  const secret = env('DEMO_PASSWORD');
  await add({address:'admin@demo.test',secret,name:'Quản trị viên',role:'admin'},true);
  await add({address:'chau@demo.test',secret,name:'Châu'},true);
  await add({address:'hung@demo.test',secret,name:'Hùng'},true);
}

async function createSession(row) {
  const sid = randomUUID();
  await db.query("INSERT INTO sessions VALUES($1,$2,now()+interval '30 minutes')",[sid,row.id]);
  const testAccount=process.env.DEMO_SEED==='true' && isTestAccount(row.email);
  const accessToken = jwt.sign({sid,role:row.role,level:row.level,name:row.first_name,testAccount},key,{
    subject:row.id,algorithm:'RS256',expiresIn:'30m',issuer:'tricehsk-identity',audience:'tricehsk-web'
  });
  return {sessionId:sid,accessToken,user:publicUser(row)};
}

await start('identity',db,route => {
  accountRoutes(route,db,{email,password,hash,createSession});
  route('post','/v1/users',async ({body}) => ({
    data:await add({address:email(body?.email),secret:password(body?.password),name:text(body?.firstName,'tên',80)})
  }));
  route('post','/v1/sessions',async ({body}) => {
    const { rows:[row] } = await db.query('SELECT * FROM users WHERE email=$1',[email(body?.email)]);
    if (!check(body?.password,row?.password ?? placeholder) || !row) fail(401,'INVALID_LOGIN','Thông tin đăng nhập không hợp lệ');
    return {data:await createSession(row)};
  });
  route('get','/v1/users/:userId',async req => {
    const caller = viewer(req);
    const id = identifier(req.params.userId);
    if (caller.id !== id && caller.role !== 'admin') fail(403,'FORBIDDEN','Tài khoản không thuộc phạm vi truy cập');
    const { rows:[session] } = await db.query('SELECT 1 FROM sessions WHERE id=$1 AND user_id=$2 AND expires_at>now()',[caller.session,caller.id]);
    if (!session) fail(401,'SESSION_REVOKED','Phiên không còn hiệu lực');
    const { rows:[row] } = await db.query('SELECT * FROM users WHERE id=$1',[id]);
    if (!row) fail(404,'USER_NOT_FOUND','Không tìm thấy tài khoản');
    return {data:publicUser(row)};
  });
  route('delete','/v1/sessions/:sessionId',async req => {
    const caller = viewer(req);
    await db.query('DELETE FROM sessions WHERE id=$1 AND user_id=$2',[identifier(req.params.sessionId),caller.id]);
    return {status:204};
  });
},{close:()=>queue.close()});
