import crypto from 'node:crypto';
import { appendActivity, getSecurityState, saveSecurityState } from './storage.js';

const SESSION_TTL_SECONDS = 12 * 60 * 60; // 12 hours
const MAX_LOGIN_ATTEMPTS = 5;
const MAX_IP_ATTEMPTS = 15;
const LOCKOUT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes

// Ephemeral fallback secret for local dev only if AUTH_SESSION_SECRET is unset
const DEV_EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

export function getSessionSecret() {
  const configured = (process.env.AUTH_SESSION_SECRET || '').trim();
  if (configured.length >= 32) return configured;
  if (process.env.VERCEL === '1') {
    throw new Error('AUTH_SESSION_SECRET is missing or shorter than 32 characters in production.');
  }
  return DEV_EPHEMERAL_SECRET;
}

export function isAuthConfigured() {
  const user = (process.env.ADMIN_USERNAME || '').trim();
  const hash = (process.env.ADMIN_PASSWORD_HASH || '').trim();
  return Boolean(user && hash.startsWith('scrypt$'));
}

export function hashPasswordScrypt(password, saltHex = crypto.randomBytes(16).toString('hex')) {
  const derived = crypto.scryptSync(String(password), Buffer.from(saltHex, 'hex'), 64, {
    N: 16384,
    r: 8,
    p: 1,
  });
  return `scrypt$${saltHex}$${derived.toString('hex')}`;
}

export function verifyPasswordScrypt(password, storedHash) {
  if (!storedHash || !storedHash.startsWith('scrypt$')) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3) return false;
  const [, saltHex, hashHex] = parts;
  if (!saltHex || !hashHex) return false;
  const candidate = crypto.scryptSync(String(password), Buffer.from(saltHex, 'hex'), 64, {
    N: 16384,
    r: 8,
    p: 1,
  });
  const expected = Buffer.from(hashHex, 'hex');
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
}

export function safeEqualString(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

// RFC 6238 TOTP (6-digit, 30s period, SHA-1) with +-1 step drift
function decodeBase32(base32Str) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = String(base32Str || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of clean) {
    value = (value << 5) | alphabet.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function totpForStep(secretBytes, stepCounter) {
  const msg = Buffer.alloc(8);
  msg.writeUInt32BE(Math.floor(stepCounter / 0x100000000), 0);
  msg.writeUInt32BE(stepCounter >>> 0, 4);
  const hmac = crypto.createHmac('sha1', secretBytes).update(msg).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const bin =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(bin % 1000000).padStart(6, '0');
}

export function isTotpEnabled() {
  return Boolean((process.env.ADMIN_TOTP_SECRET || '').trim());
}

export function verifyTotpCode(code) {
  const secret = (process.env.ADMIN_TOTP_SECRET || '').trim();
  if (!secret) return true;
  const cleanCode = String(code || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(cleanCode)) return false;
  const secretBytes = decodeBase32(secret);
  const currentStep = Math.floor(Date.now() / 30000);
  for (let drift = -1; drift <= 1; drift += 1) {
    if (safeEqualString(totpForStep(secretBytes, currentStep + drift), cleanCode)) {
      return true;
    }
  }
  return false;
}

function base64UrlEncode(input) {
  return Buffer.from(input).toString('base64url');
}

function base64UrlDecode(str) {
  return Buffer.from(str, 'base64url').toString('utf8');
}

function signPayload(payloadObj) {
  const body = base64UrlEncode(JSON.stringify(payloadObj));
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifySignedPayload(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', getSessionSecret()).update(body).digest('base64url');
  if (!safeEqualString(sig, expectedSig)) return null;
  try {
    const data = JSON.parse(base64UrlDecode(body));
    if (!data || typeof data.exp !== 'number' || Date.now() > data.exp) return null;
    return data;
  } catch {
    return null;
  }
}

export function uaFingerprint(request) {
  const ua = request.headers.get('user-agent') || 'unknown';
  return crypto.createHash('sha256').update(ua).digest('hex').slice(0, 16);
}

export function getClientIp(request) {
  const fwd = request.headers.get('x-forwarded-for') || request.headers.get('x-real-ip') || '127.0.0.1';
  return fwd.split(',')[0].trim();
}

export function maskIp(ip) {
  if (ip.includes('.')) {
    const parts = ip.split('.');
    return `${parts[0]}.${parts[1]}.*.*`;
  }
  return `${ip.slice(0, 8)}:***`;
}

export function parseCookies(request) {
  const raw = request.headers.get('cookie') || '';
  const map = {};
  for (const pair of raw.split(';')) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    map[key] = decodeURIComponent(val);
  }
  return map;
}

export function isHttpsRequest(request) {
  const proto = request.headers.get('x-forwarded-proto') || '';
  if (proto) return proto.split(',')[0].trim() === 'https';
  try {
    return new URL(request.url).protocol === 'https:';
  } catch {
    return false;
  }
}

export function getSessionCookieName(request) {
  return isHttpsRequest(request) ? '__Host-saeed_session' : 'saeed_session';
}

export function createSessionCookieHeader(request, username) {
  const now = Date.now();
  const csrf = crypto.randomBytes(24).toString('base64url');
  const token = signPayload({
    typ: 'session',
    sub: username,
    role: 'admin',
    csrf,
    uaHash: uaFingerprint(request),
    iat: now,
    exp: now + SESSION_TTL_SECONDS * 1000,
  });
  const secure = isHttpsRequest(request) ? '; Secure' : '';
  const cookieName = getSessionCookieName(request);
  return {
    csrf,
    cookieHeader: `${cookieName}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_TTL_SECONDS}${secure}`,
  };
}

export function clearSessionCookieHeader(request) {
  const secure = isHttpsRequest(request) ? '; Secure' : '';
  const cookieName = getSessionCookieName(request);
  return `${cookieName}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`;
}

export function verifyRequestSession(request) {
  if (!isAuthConfigured()) return null;
  const cookies = parseCookies(request);
  const rawToken = cookies['__Host-saeed_session'] || cookies['saeed_session'];
  if (!rawToken) return null;
  const data = verifySignedPayload(rawToken);
  if (!data || data.typ !== 'session' || data.role !== 'admin') return null;
  if (data.uaHash && data.uaHash !== uaFingerprint(request)) return null;
  return data;
}

export function verifySameOriginAndCsrf(request, session) {
  const method = (request.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;

  const fetchSite = request.headers.get('sec-fetch-site');
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') return false;

  const reqHost = request.headers.get('x-forwarded-host') || request.headers.get('host');
  const origin = request.headers.get('origin');
  if (origin && reqHost) {
    try {
      if (new URL(origin).host !== reqHost) return false;
    } catch {
      return false;
    }
  }

  if (session) {
    const csrfHeader = request.headers.get('x-csrf-token') || '';
    if (!safeEqualString(csrfHeader, session.csrf)) return false;
  }
  return true;
}

export async function checkRateLimit(request, username) {
  const ip = getClientIp(request);
  const key = crypto.createHash('sha256').update(`${ip}:${String(username || '').toLowerCase()}`).digest('hex').slice(0, 20);
  const ipKey = crypto.createHash('sha256').update(`${ip}:__global__`).digest('hex').slice(0, 20);
  const sec = await getSecurityState();
  const now = Date.now();
  const rec = sec.failedAttempts[key];
  const ipRec = sec.failedAttempts[ipKey];

  const lockedUntil = Math.max(rec?.lockedUntil || 0, ipRec?.lockedUntil || 0);
  if (lockedUntil && now < lockedUntil) {
    return {
      allowed: false,
      retryAfterSec: Math.ceil((lockedUntil - now) / 1000),
      key,
      ipKey,
    };
  }
  return { allowed: true, key, ipKey };
}

export async function recordLoginFailure(request, key, username, ipKey = null) {
  const sec = await getSecurityState();
  const now = Date.now();
  const prev = sec.failedAttempts[key];
  const inWindow = prev && now - prev.firstAt < LOCKOUT_WINDOW_MS;
  const count = inWindow ? prev.count + 1 : 1;
  const firstAt = inWindow ? prev.firstAt : now;
  const lockedUntil = count >= MAX_LOGIN_ATTEMPTS ? now + LOCKOUT_WINDOW_MS : null;

  sec.failedAttempts[key] = { count, firstAt, lockedUntil };

  if (ipKey) {
    const prevIp = sec.failedAttempts[ipKey];
    const ipInWindow = prevIp && now - prevIp.firstAt < LOCKOUT_WINDOW_MS;
    const ipCount = ipInWindow ? prevIp.count + 1 : 1;
    const ipFirstAt = ipInWindow ? prevIp.firstAt : now;
    const ipLockedUntil = ipCount >= MAX_IP_ATTEMPTS ? now + LOCKOUT_WINDOW_MS : null;
    sec.failedAttempts[ipKey] = { count: ipCount, firstAt: ipFirstAt, lockedUntil: ipLockedUntil };
  }

  // Prune stale entries
  for (const [k, v] of Object.entries(sec.failedAttempts)) {
    if (now - (v.firstAt || 0) > LOCKOUT_WINDOW_MS * 2 && (!v.lockedUntil || now > v.lockedUntil)) {
      delete sec.failedAttempts[k];
    }
  }
  await saveSecurityState(sec);

  if (lockedUntil) {
    await appendActivity({
      type: 'security_lockout',
      bookId: null,
      bookTitle: 'بوابة الأمان',
      message: `حظر مؤقت (15 دقيقة) بعد ${count} محاولات دخول فاشلة (${maskIp(getClientIp(request))}).`,
      actor: 'نظام الحماية',
    });
  } else {
    await appendActivity({
      type: 'security_login_failed',
      bookId: null,
      bookTitle: 'بوابة الأمان',
      message: `محاولة دخول مرفوضة للحساب «${String(username || '').slice(0, 32)}» (${maskIp(getClientIp(request))}).`,
      actor: 'نظام الحماية',
    });
  }
  return { count, lockedUntil };
}

export async function clearLoginFailures(key, ipKey = null) {
  const sec = await getSecurityState();
  let changed = false;
  if (sec.failedAttempts[key]) {
    delete sec.failedAttempts[key];
    changed = true;
  }
  if (ipKey && sec.failedAttempts[ipKey]) {
    delete sec.failedAttempts[ipKey];
    changed = true;
  }
  if (changed) await saveSecurityState(sec);
}

export function createInviteToken({ label = 'دعوة دخول مؤقتة', ttlMinutes = 120 } = {}) {
  const now = Date.now();
  const safeMinutes = Math.min(Math.max(Number(ttlMinutes) || 120, 5), 60 * 48);
  const jti = crypto.randomBytes(12).toString('hex');
  const token = signPayload({
    typ: 'invite',
    jti,
    label: String(label).slice(0, 60),
    iat: now,
    exp: now + safeMinutes * 60 * 1000,
  });
  return { token, jti, expiresAt: new Date(now + safeMinutes * 60 * 1000).toISOString() };
}

export async function consumeInviteToken(token) {
  const data = verifySignedPayload(token);
  if (!data || data.typ !== 'invite' || !data.jti) return { valid: false, reason: 'رمز الدعوة غير صالح أو منتهي الصلاحية.' };
  const sec = await getSecurityState();
  const now = Date.now();

  if (sec.usedInvites[data.jti]) {
    return { valid: false, reason: 'تم استخدام رابط الدعوة هذا مسبقًا ولا يمكن إعادة استخدامه.' };
  }

  sec.usedInvites[data.jti] = data.exp;
  // Prune expired burned nonces
  for (const [k, exp] of Object.entries(sec.usedInvites)) {
    if (now > exp) delete sec.usedInvites[k];
  }
  await saveSecurityState(sec);
  return { valid: true, label: data.label, jti: data.jti };
}

export function validateImageMagicBytes(buf, declaredExt) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return false;
  if (declaredExt === 'png') {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }
  if (declaredExt === 'jpg' || declaredExt === 'jpeg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (declaredExt === 'webp') {
    return buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP';
  }
  return false;
}

export function isSafeMediaOrPdfRef(value) {
  const raw = String(value || '').trim();
  if (!raw) return true;
  if (/^(javascript|data|vbscript|file):/i.test(raw)) return false;
  if (/^https?:\/\//i.test(raw) || raw.startsWith('/')) return true;
  return /^[a-zA-Z0-9._-]+$/.test(raw);
}
