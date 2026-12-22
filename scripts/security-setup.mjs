import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { hashPasswordScrypt } from '../lib/security.js';

function randomBase32(len = 20) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bytes = crypto.randomBytes(len);
  let out = '';
  for (const b of bytes) out += alphabet[b % 32];
  return out;
}

const args = process.argv.slice(2);
const usernameArg = args.find((a) => a.startsWith('--user='))?.split('=')[1] || 'alsaeed-editor';
const passwordArg = args.find((a) => a.startsWith('--password='))?.split('=')[1] || crypto.randomBytes(14).toString('base64url');
const withTotp = args.includes('--totp');
const writeLocal = args.includes('--write-local');

const sessionSecret = crypto.randomBytes(32).toString('hex');
const passwordHash = hashPasswordScrypt(passwordArg);
const totpSecret = withTotp ? randomBase32(20) : '';

console.log('\n=== Future Coders · إعدادات أمان لوحة إدارة الكتب ===\n');
console.log(`ADMIN_USERNAME=${usernameArg}`);
console.log(`ADMIN_PASSWORD=${passwordArg}  (احفظها وأرسلها للمسؤول عبر قناة آمنة، ولا تحفظها في Git)`);
console.log(`ADMIN_PASSWORD_HASH=${passwordHash}`);
console.log(`AUTH_SESSION_SECRET=${sessionSecret}`);
if (totpSecret) {
  const label = encodeURIComponent(`AlSaeedBooks:${usernameArg}`);
  const otpauth = `otpauth://totp/${label}?secret=${totpSecret}&issuer=${encodeURIComponent('Future Coders - AlSaeed Books')}`;
  console.log(`ADMIN_TOTP_SECRET=${totpSecret}`);
  console.log(`2FA otpauth URI (للتطبيقات مثل Google/Microsoft Authenticator):\n${otpauth}`);
}

if (writeLocal) {
  const envLocalPath = path.join(process.cwd(), '.env.local');
  const lines = [
    'APP_MODE=both',
    'ADMIN_PATH=/fc-portal',
    `ADMIN_USERNAME=${usernameArg}`,
    `ADMIN_PASSWORD_HASH=${passwordHash}`,
    `AUTH_SESSION_SECRET=${sessionSecret}`,
    totpSecret ? `ADMIN_TOTP_SECRET=${totpSecret}` : '# ADMIN_TOTP_SECRET=',
  ];
  fs.writeFileSync(envLocalPath, lines.join('\n') + '\n', 'utf8');
  console.log(`\nتمت كتابة ملف .env.local المحلي للتجربة بنجاح (${envLocalPath}).`);
}
