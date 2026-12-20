import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const settings=['IDENTITY_DB_PASSWORD','CONTENT_DB_PASSWORD','LEARNING_DB_PASSWORD','GAME_DB_PASSWORD','ASSESSMENT_DB_PASSWORD','RABBITMQ_PASSWORD','INTERNAL_SERVICE_TOKEN'];
if (!existsSync('.env')) {
  const lines=settings.map(name=>name+'='+randomBytes(24).toString('hex'));
  lines.push('DEMO_PASSWORD=TriceDemo2026!', 'BTL_PORT=18080','ASSESSMENT_MODE=fixture','LEARNING_REWARD_DELAY_MS=0');
  writeFileSync('.env',lines.join('\n')+'\n',{flag:'wx',mode:0o600});
}
mkdirSync('keys',{recursive:true});
const privateExists=existsSync('keys/private.pem');
const publicExists=existsSync('keys/public.pem');
if(privateExists!==publicExists) throw new Error('The demo identity key pair is incomplete.');
if(!privateExists) {
  const keys=generateKeyPairSync('rsa',{modulusLength:2048,
    publicKeyEncoding:{type:'spki',format:'pem'},privateKeyEncoding:{type:'pkcs8',format:'pem'}});
  writeFileSync('keys/private.pem',keys.privateKey,{flag:'wx',mode:0o600});
  writeFileSync('keys/public.pem',keys.publicKey,{flag:'wx',mode:0o644});
}
console.log('Demo configuration ready. Azure mode requires AZURE_SPEECH_KEY and AZURE_SPEECH_REGION in .env.');
