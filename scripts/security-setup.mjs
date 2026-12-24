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
const usernameArg = args.find((a) => a.startsWith('--user='))?.split('=')[1] || 'futurecoders-owner';
const passwordArg = args.find((a) => a.startsWith('--password='))?.split('=')[1] || crypto.randomBytes(16).toString('base64url');
const withTotp = args.includes('--totp');
const writeLocal = args.includes('--write-local');

const sessionSecret = crypto.randomBytes(32).toString('hex');
const edgeOriginSecret = crypto.randomBytes(32).toString('hex');
const gateEntrySlug = crypto.randomBytes(16).toString('base64url');
const passwordHash = hashPasswordScrypt(passwordArg);
const totpSecret = withTotp ? randomBase32(20) : '';

console.log('\n=== Future Coders · إعدادات أمان المالك الحصري ===\n');
console.log(`OWNER_USERNAME=${usernameArg}`);
console.log(`OWNER_PASSWORD=${passwordArg}  (سري للمالك فقط — لا تشاركه ولا تحفظه في Git)`);
console.log(`OWNER_PASSWORD_HASH=${passwordHash}`);
console.log(`AUTH_SESSION_SECRET=${sessionSecret}`);
console.log(`EDGE_ORIGIN_SECRET=${edgeOriginSecret}`);
console.log(`GATE_ENTRY_SLUG=${gateEntrySlug}`);
if (totpSecret) {
  const label = encodeURIComponent(`FutureCoders-AlSaeed:${usernameArg}`);
  const otpauth = `otpauth://totp/${label}?secret=${totpSecret}&issuer=${encodeURIComponent('Future Coders - AlSaeed Books')}`;
  console.log(`OWNER_TOTP_SECRET=${totpSecret}`);
  console.log(`2FA otpauth URI (للتطبيقات مثل Google/Microsoft Authenticator):\n${otpauth}`);
}

if (writeLocal) {
  const envLocalPath = path.join(process.cwd(), '.env.local');
  const lines = [
    'APP_MODE=both',
    'ADMIN_PATH=/fc-portal',
    `OWNER_USERNAME=${usernameArg}`,
    `OWNER_PASSWORD_HASH=${passwordHash}`,
    `AUTH_SESSION_SECRET=${sessionSecret}`,
    `EDGE_ORIGIN_SECRET=${edgeOriginSecret}`,
    `GATE_ENTRY_SLUG=${gateEntrySlug}`,
    totpSecret ? `OWNER_TOTP_SECRET=${totpSecret}` : '# OWNER_TOTP_SECRET=',
  ];
  fs.writeFileSync(envLocalPath, lines.join('\n') + '\n', { encoding: 'utf8', mode: 0o600 });
  console.log(`\nتمت كتابة ملف .env.local المحلي للتجربة بنجاح (${envLocalPath}).`);
}
