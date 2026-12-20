import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';
import nodemailer from 'nodemailer';
import { emit, transaction } from '../common/db.mjs';
import { fail, text } from '../common/runtime.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
const google = new OAuth2Client();
function timeout(task, milliseconds) {
  let timer;
  return Promise.race([task, new Promise((_,reject) => {
    timer=setTimeout(()=>reject(new Error('Provider timeout')),milliseconds);
  })]).finally(()=>clearTimeout(timer));
}

export function accountRoutes(route,db,{email,password,hash,createSession}) {
  route('post','/v1/sessions/google',async req=>{
    const audience=process.env.GOOGLE_CLIENT_ID;
    if (!audience) fail(503,'GOOGLE_UNAVAILABLE','Đăng nhập Google chưa được cấu hình');
    const token=text(req.body?.idToken,'mã Google',16384);
    let profile;
    try {
      profile=(await timeout(google.verifyIdToken({idToken:token,audience}),5000)).getPayload();
    } catch(error) {
      if (error.message==='Provider timeout') fail(504,'GOOGLE_TIMEOUT','Google chưa phản hồi');
      if (error.response || error.code) fail(503,'GOOGLE_UNAVAILABLE','Chưa kết nối được Google');
      fail(401,'INVALID_GOOGLE_IDENTITY','Tài khoản Google không hợp lệ');
    }
    if (!profile?.sub || !profile.email_verified || !profile.email) fail(401,'INVALID_GOOGLE_IDENTITY','Google chưa xác minh email');
    const address=email(profile.email);
    const result=await transaction(db,async client=>{
      await client.query("SELECT pg_advisory_xact_lock(hashtext('google:'||$1::text))",[profile.sub]);
      const {rows:[linked]}=await client.query("SELECT u.* FROM users u JOIN external_identities e ON u.id=e.user_id WHERE e.provider='google' AND e.subject=$1",[profile.sub]);
      if (linked) return linked;
      const {rows:[created]}=await client.query(
        'INSERT INTO users(id,email,password,first_name) VALUES($1,$2,$3,$4) ON CONFLICT(email) DO NOTHING RETURNING *',
        [randomUUID(),address,hash(randomBytes(32).toString('base64url')),String(profile.given_name||'Học viên').slice(0,80)]);
      if (!created) fail(409,'ACCOUNT_ALREADY_EXISTS','Email đã có tài khoản. Hãy dùng hình thức đăng nhập hiện tại.');
      await client.query("INSERT INTO external_identities VALUES('google',$1,$2)",[profile.sub,created.id]);
      await emit(client,'AccountCreated',{userId:created.id,level:created.level});
      return created;
    });
    return {data:await createSession(result)};
  });

  route('post','/v1/password-resets',async (req,res)=>{
    const address=email(req.body?.email);
    const token=randomBytes(32).toString('base64url');
    const issued=await transaction(db,async client=>{
      const {rows:[user]}=await client.query('SELECT id FROM users WHERE email=$1 FOR UPDATE',[address]);
      if (!user) return false;
      const result=await client.query(
        "INSERT INTO password_resets(user_id,digest,expires_at) VALUES($1,$2,now()+interval '20 minutes') "+
        "ON CONFLICT(user_id) DO UPDATE SET digest=excluded.digest,created_at=now(),expires_at=excluded.expires_at "+
        "WHERE password_resets.created_at<now()-interval '1 minute'",
        [user.id,digest(token)]);
      return result.rowCount===1;
    });
    res.status(202).json({accepted:true});
    if (!issued || !process.env.SMTP_HOST) return;
    const reset=new URL('/reset-password',process.env.RESET_PUBLIC_URL || 'http://127.0.0.1:18080');
    reset.searchParams.set('hash',token);
    const transport=nodemailer.createTransport({host:process.env.SMTP_HOST,port:Number(process.env.SMTP_PORT || 1025),
      connectionTimeout:3500,greetingTimeout:3500,socketTimeout:6000});
    try {
      await transport.sendMail({from:'TriceHSK <no-reply@demo.test>',to:address,subject:'Đặt lại mật khẩu TriceHSK',
        text:'Mở liên kết trong vòng 20 phút: '+reset.href});
    } catch { console.error('Requested password reset email could not be delivered'); }
    finally { transport.close(); }
  });

  route('put','/v1/password-resets',async req=>{
    const token=text(req.body?.hash,'mã đặt lại mật khẩu',128);
    const secret=hash(password(req.body?.password));
    const tokenDigest=digest(token);
    await transaction(db,async client=>{
      const {rows:[reset]}=await client.query('SELECT user_id FROM password_resets WHERE digest=$1 AND expires_at>now()',[tokenDigest]);
      if (!reset) fail(422,'RESET_INVALID','Liên kết đã hết hạn hoặc đã được dùng');
      await client.query('SELECT 1 FROM users WHERE id=$1 FOR UPDATE',[reset.user_id]);
      const used=await client.query('DELETE FROM password_resets WHERE user_id=$1 AND digest=$2 AND expires_at>now()',[reset.user_id,tokenDigest]);
      if (!used.rowCount) fail(422,'RESET_INVALID','Liên kết đã hết hạn hoặc đã được dùng');
      await client.query('UPDATE users SET password=$2 WHERE id=$1',[reset.user_id,secret]);
      await client.query('DELETE FROM sessions WHERE user_id=$1',[reset.user_id]);
    });
    return {status:204};
  });
}
