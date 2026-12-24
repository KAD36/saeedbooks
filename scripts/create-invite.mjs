import fs from 'node:fs';
import path from 'node:path';
import { isBlobEnabled } from '../lib/storage.js';
import { createSingleUseInvite } from '../lib/security.js';

function loadEnvLocalIfMissing() {
  const envPath = path.join(process.cwd(), '.env.local');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq === -1) continue;
    const k = t.slice(0, eq).trim();
    const v = t.slice(eq + 1).trim();
    if (!(k in process.env)) process.env[k] = v;
  }
}

loadEnvLocalIfMissing();

const args = process.argv.slice(2);
function readFlag(prefix, fallback = '') {
  const hit = args.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : fallback;
}

const defaultGate = process.env.GATE_ENTRY_SLUG ? `/e/${process.env.GATE_ENTRY_SLUG}` : '/fc-portal';
const baseUrl = readFlag('--url=', `http://localhost:3001${defaultGate}`).replace(/\/+$/, '');
const label = readFlag('--label=', 'مسؤول جامعة السعيد').trim();
const ttlMinutes = Number(readFlag('--minutes=', '120'));
const pin = readFlag('--pin=', '').trim();

if (pin && (pin.length < 4 || pin.length > 24)) {
  console.error('Error: --pin must be between 4 and 24 characters.');
  process.exit(1);
}

if (!(process.env.AUTH_SESSION_SECRET || '').trim() || process.env.AUTH_SESSION_SECRET.trim().length < 32) {
  console.error('Error: AUTH_SESSION_SECRET must be set (>= 32 chars) in environment or .env.local.');
  process.exit(1);
}

if (/^https:\/\//i.test(baseUrl) && !isBlobEnabled()) {
  console.warn('Warning: BLOB_READ_WRITE_TOKEN is not set; this invite was stored locally only and will not verify on Vercel Blob.');
}

const { token, expiresAt, requiresPin } = await createSingleUseInvite({
  label,
  ttlMinutes,
  pin,
  actor: 'owner-cli',
  persist: true,
});

console.log('\n=== رابط دخول مؤقت مقيد بجهاز واحد (للمالك فقط) ===');
console.log(`المستلم: ${label}`);
console.log(`يتطلب رمز PIN: ${requiresPin ? 'نعم' : 'لا'}`);
console.log(`صالح حتى: ${expiresAt}`);
console.log(`\n${baseUrl}#invite=${encodeURIComponent(token)}\n`);
