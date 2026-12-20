import { execFileSync } from 'node:child_process';
import { TEST_ACCOUNT_EMAIL_PATTERN } from '../services/common/test-account.mjs';

function query(service, user, database, sql) {
  return execFileSync('docker',['compose','exec','-T',service,'psql','-U',user,'-d',database,
    '-v','ON_ERROR_STOP=1','-Atc',sql],{ cwd: new URL('.',import.meta.url),encoding:'utf8',timeout:12000 }).trim();
}

const result=query('identity-db','identity_owner','identity',
  "SELECT id FROM users WHERE email ~ '"+TEST_ACCOUNT_EMAIL_PATTERN+"'");
const ids=result ? result.split(/\r?\n/) : [];
if (!ids.every(id=>/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id))) {
  throw new Error('Danh sách tài khoản kiểm thử không hợp lệ');
}
if (ids.length) {
  const values=ids.map(id=>"('"+id+"')").join(',');
  query('game-db','game_owner','game',
    'INSERT INTO leaderboard_test_players(user_id) VALUES '+values+' ON CONFLICT DO NOTHING');
}
console.log('Đã loại khỏi xếp hạng các trận liên quan đến '+ids.length+' tài khoản kiểm thử trên BTL.');
