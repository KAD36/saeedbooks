import fs from 'node:fs';
import path from 'node:path';
import { createInviteToken } from '../lib/security.js';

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
const baseUrl = (args.find((a) => a.startsWith('--url='))?.split('=')[1] || 'http://localhost:3001/fc-portal').replace(/\/+$/, '');
const label = args.find((a) => a.startsWith('--label='))?.split('=')[1] || 'دخول مسؤول جامعة السعيد';
const ttlMinutes = Number(args.find((a) => a.startsWith('--minutes='))?.split('=')[1] || 120);

if (!(process.env.AUTH_SESSION_SECRET || '').trim() || process.env.AUTH_SESSION_SECRET.trim().length < 32) {
  console.error('Error: AUTH_SESSION_SECRET must be set (>= 32 chars) in environment or .env.local.');
  process.exit(1);
}

const { token, expiresAt } = createInviteToken({ label, ttlMinutes });
console.log('\n=== رابط دخول مؤقت لمرة واحدة ===');
console.log(`الوصف: ${label}`);
console.log(`صالح حتى: ${expiresAt}`);
console.log(`\n${baseUrl}?invite=${encodeURIComponent(token)}\n`);
