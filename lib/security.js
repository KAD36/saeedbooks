import crypto from 'node:crypto';
import { appendActivity, getSecurityState, updateSecurityState } from './storage.js';

const OWNER_SESSION_TTL_SEC = 12 * 60 * 60; // 12h
const OPERATOR_SESSION_TTL_SEC = 8 * 60 * 60; // 8h
const CHALLENGE_TTL_MS = 90 * 1000; // 90s
const DEVICE_PROOF_MAX_DRIFT_MS = 45 * 1000; // 45s
const MAX_LOGIN_ATTEMPTS = 5;
const MAX_PIN_ATTEMPTS = 5;
const MAX_IP_ATTEMPTS = 15;
const LOCKOUT_WINDOW_MS = 15 * 60 * 1000; // 15m

const SEEN_PROOF_NONCES = new Map();
const PUBLIC_EVENT_WINDOWS = new Map();
const DEV_EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

export function getEdgeOriginSecret() {
  return (process.env.EDGE_ORIGIN_SECRET || '').trim();
}

export function isEdgeShieldAuthorized(request) {
  const secret = getEdgeOriginSecret();
  if (!secret) return true;
  const headerVal = request.headers.get('x-edge-auth') || '';
  return safeEqualString(headerVal, secret);
}

export function getGateEntrySlug() {
  return (process.env.GATE_ENTRY_SLUG || '').trim();
}

export function isGateRequired() {
  const appMode = (process.env.APP_MODE || 'both').trim().toLowerCase();
  return appMode === 'admin' && Boolean(getGateEntrySlug());
}

export function stealthNotFoundResponse() {
  return new Response('Not Found', {
    status: 404,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow, noarchive',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export function getSessionSecret() {
  const configured = (process.env.AUTH_SESSION_SECRET || '').trim();
  if (configured.length >= 32) return configured;
  if (process.env.VERCEL === '1' || process.env.NODE_ENV === 'production') {
    throw new Error('AUTH_SESSION_SECRET is missing or shorter than 32 characters in production.');
  }
  return DEV_EPHEMERAL_SECRET;
}

export function getOwnerConfig() {
  const username = (process.env.OWNER_USERNAME || process.env.ADMIN_USERNAME || '').trim();
  const passwordHash = (process.env.OWNER_PASSWORD_HASH || process.env.ADMIN_PASSWORD_HASH || '').trim();
  const totpSecret = (process.env.OWNER_TOTP_SECRET || process.env.ADMIN_TOTP_SECRET || '').trim();
  return { username, passwordHash, totpSecret };
}

export function isAuthConfigured() {
  const { username, passwordHash } = getOwnerConfig();
  return Boolean(username && passwordHash.startsWith('scrypt$'));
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

// RFC 6238 TOTP (6-digit, 30s period)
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
  return Boolean(getOwnerConfig().totpSecret);
}

export function verifyTotpCode(code) {
  const { totpSecret } = getOwnerConfig();
  if (!totpSecret) return true;
  const cleanCode = String(code || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(cleanCode)) return false;
  const secretBytes = decodeBase32(totpSecret);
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

export function signPayload(payloadObj) {
  const body = base64UrlEncode(JSON.stringify(payloadObj));
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifySignedPayload(token) {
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
  const edgeShieldConfigured = Boolean(getEdgeOriginSecret());
  const raw =
    edgeShieldConfigured && isEdgeShieldAuthorized(request)
      ? request.headers.get('cf-connecting-ip') ||
        request.headers.get('x-vercel-forwarded-for') ||
        request.headers.get('x-real-ip') ||
        request.headers.get('x-forwarded-for') ||
        '127.0.0.1'
      : request.headers.get('x-vercel-forwarded-for') ||
        request.headers.get('x-real-ip') ||
        request.headers.get('x-forwarded-for') ||
        '127.0.0.1';
  return raw.split(',')[0].trim();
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
    try {
      map[key] = decodeURIComponent(val);
    } catch {
      map[key] = val;
    }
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

function cookieNamesFor(request) {
  const https = isHttpsRequest(request);
  return {
    session: https ? '__Host-saeed_session' : 'saeed_session',
    device: https ? '__Host-fc_dev' : 'fc_dev',
    gate: https ? '__Host-fc_gate' : 'fc_gate',
    secureFlag: https ? '; Secure' : '',
  };
}

export function isValidGateSlugCandidate(candidate) {
  const configured = getGateEntrySlug();
  if (!configured) return false;
  return safeEqualString(String(candidate || '').trim(), configured);
}

export function createGateCookie(request) {
  const now = Date.now();
  const { gate, secureFlag } = cookieNamesFor(request);
  const token = signPayload({
    typ: 'gate',
    uaHash: uaFingerprint(request),
    iat: now,
    exp: now + 2 * 60 * 60 * 1000,
  });
  return `${gate}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=7200${secureFlag}`;
}

export function verifyGateCookie(request) {
  if (!isGateRequired()) return true;
  const cookies = parseCookies(request);
  const raw = cookies['__Host-fc_gate'] || cookies['fc_gate'];
  if (!raw) return false;
  const data = verifySignedPayload(raw);
  if (!data || data.typ !== 'gate') return false;
  return data.uaHash === uaFingerprint(request);
}

export function checkTelemetryRateLimit(request) {
  const ip = getClientIp(request);
  const now = Date.now();
  const windowMs = 5 * 60 * 1000;
  const maxEvents = 60;
  const cur = PUBLIC_EVENT_WINDOWS.get(ip);
  if (!cur || now > cur.resetAt) {
    PUBLIC_EVENT_WINDOWS.set(ip, { count: 1, resetAt: now + windowMs });
    if (PUBLIC_EVENT_WINDOWS.size > 1000) {
      for (const [k, v] of PUBLIC_EVENT_WINDOWS.entries()) {
        if (now > v.resetAt) PUBLIC_EVENT_WINDOWS.delete(k);
      }
    }
    return true;
  }
  cur.count += 1;
  return cur.count <= maxEvents;
}

export function createSessionCookies(request, { username, role, deviceId = null, pubKeyThumbprint = null }) {
  const now = Date.now();
  const csrf = crypto.randomBytes(24).toString('base64url');
  const ttlSec = role === 'owner' ? OWNER_SESSION_TTL_SEC : OPERATOR_SESSION_TTL_SEC;
  const uaHash = uaFingerprint(request);
  const { session: sessionName, device: deviceName, secureFlag } = cookieNamesFor(request);

  const sessionToken = signPayload({
    typ: 'session',
    sub: username,
    role,
    deviceId,
    pubKeyThumbprint,
    csrf,
    uaHash,
    iat: now,
    exp: now + ttlSec * 1000,
  });

  const cookies = [
    `${sessionName}=${encodeURIComponent(sessionToken)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${ttlSec}${secureFlag}`,
  ];

  if (role === 'operator' && deviceId && pubKeyThumbprint) {
    const devToken = signPayload({
      typ: 'devbind',
      deviceId,
      pubKeyThumbprint,
      uaHash,
      iat: now,
      exp: now + ttlSec * 1000,
    });
    cookies.push(
      `${deviceName}=${encodeURIComponent(devToken)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${ttlSec}${secureFlag}`
    );
  }

  return { csrf, cookies };
}

export function clearSessionCookies(request) {
  const { session: sessionName, device: deviceName, secureFlag } = cookieNamesFor(request);
  return [
    `${sessionName}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secureFlag}`,
    `${deviceName}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secureFlag}`,
  ];
}

export function computeJwkThumbprint(jwk) {
  if (!jwk || jwk.kty !== 'EC' || jwk.crv !== 'P-256' || typeof jwk.x !== 'string' || typeof jwk.y !== 'string') {
    return null;
  }
  const canonical = JSON.stringify({ crv: 'P-256', kty: 'EC', x: jwk.x, y: jwk.y });
  return crypto.createHash('sha256').update(canonical).digest('base64url');
}

export function verifyEcdsaDeviceSignature(publicKeyJwk, message, sigBase64Url) {
  try {
    if (!publicKeyJwk || publicKeyJwk.kty !== 'EC' || publicKeyJwk.crv !== 'P-256') return false;
    const keyObj = crypto.createPublicKey({
      key: { kty: 'EC', crv: 'P-256', x: publicKeyJwk.x, y: publicKeyJwk.y },
      format: 'jwk',
    });
    return crypto.verify(
      'sha256',
      Buffer.from(String(message), 'utf8'),
      { key: keyObj, dsaEncoding: 'ieee-p1363' },
      Buffer.from(String(sigBase64Url || ''), 'base64url')
    );
  } catch {
    return false;
  }
}

export function issueAuthChallenge(request) {
  const now = Date.now();
  return signPayload({
    typ: 'challenge',
    nonce: crypto.randomBytes(16).toString('hex'),
    uaHash: uaFingerprint(request),
    iat: now,
    exp: now + CHALLENGE_TTL_MS,
  });
}

// Fast stateless verification (used for portal static assets); full state check adds device revocation check
export function verifyRequestSessionStateless(request) {
  if (!isAuthConfigured()) return null;
  const cookies = parseCookies(request);
  const rawToken = cookies['__Host-saeed_session'] || cookies['saeed_session'];
  if (!rawToken) return null;
  const session = verifySignedPayload(rawToken);
  if (!session || session.typ !== 'session' || !['owner', 'operator'].includes(session.role)) return null;
  const uaHash = uaFingerprint(request);
  if (session.uaHash !== uaHash) return null;

  if (session.role === 'operator') {
    const rawDev = cookies['__Host-fc_dev'] || cookies['fc_dev'];
    const dev = verifySignedPayload(rawDev);
    if (
      !dev ||
      dev.typ !== 'devbind' ||
      dev.deviceId !== session.deviceId ||
      dev.pubKeyThumbprint !== session.pubKeyThumbprint ||
      dev.uaHash !== uaHash
    ) {
      return null;
    }
  }
  return session;
}

// Full authoritative verification against persisted security.json + ECDSA device proof for operators
export async function verifyAuthorizedSession(
  request,
  { requireDeviceProof = false, requestPath = null, bodyText = '' } = {}
) {
  const session = verifyRequestSessionStateless(request);
  if (!session) return { ok: false, reason: 'no_session' };

  const sec = await getSecurityState();
  if (sec.revokedBefore && session.iat < sec.revokedBefore) {
    return { ok: false, reason: 'global_revoked' };
  }

  if (session.role === 'operator') {
    const device = sec.boundDevices[session.deviceId];
    if (!device || device.revoked || device.pubKeyThumbprint !== session.pubKeyThumbprint) {
      return { ok: false, reason: 'device_revoked' };
    }

    if (requireDeviceProof) {
      const proofHeader = request.headers.get('x-device-proof') || '';
      const parts = proofHeader.split('.');
      if (parts.length !== 3) {
        return { ok: false, reason: 'missing_device_proof' };
      }
      const [tsStr, nonce, sig] = parts;
      const ts = Number(tsStr);
      const now = Date.now();
      if (!Number.isFinite(ts) || Math.abs(now - ts) > DEVICE_PROOF_MAX_DRIFT_MS || !/^[a-zA-Z0-9_-]{8,64}$/.test(nonce)) {
        return { ok: false, reason: 'stale_device_proof' };
      }
      const replayKey = `${session.deviceId}:${nonce}`;
      const seenExp = SEEN_PROOF_NONCES.get(replayKey);
      if (seenExp && seenExp > now) {
        return { ok: false, reason: 'replayed_device_proof', deviceId: session.deviceId };
      }
      const method = (request.method || 'GET').toUpperCase();
      const targetPath = requestPath || new URL(request.url).pathname;
      const bodyHash = crypto.createHash('sha256').update(String(bodyText || ''), 'utf8').digest('hex');
      const msg = `${method}:${targetPath}:${tsStr}:${nonce}:${bodyHash}`;
      if (!verifyEcdsaDeviceSignature(device.pubKeyJwk, msg, sig)) {
        return { ok: false, reason: 'invalid_device_signature', deviceId: session.deviceId };
      }
      SEEN_PROOF_NONCES.set(replayKey, now + DEVICE_PROOF_MAX_DRIFT_MS);
      if (SEEN_PROOF_NONCES.size > 500) {
        for (const [k, exp] of SEEN_PROOF_NONCES.entries()) {
          if (now > exp) SEEN_PROOF_NONCES.delete(k);
        }
      }
    }
  }

  return { ok: true, session };
}

export function verifySameOriginAndCsrf(request, session) {
  const method = (request.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;

  const fetchSite = request.headers.get('sec-fetch-site');
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') return false;

  const reqHost = request.headers.get('x-forwarded-host') || request.headers.get('host');
  const origin = request.headers.get('origin');
  if (origin && reqHost) {
    const allowedHosts = new Set([reqHost]);
    if (getEdgeOriginSecret() && isEdgeShieldAuthorized(request)) {
      const edgeHost = (request.headers.get('x-edge-host') || '').trim();
      if (edgeHost) allowedHosts.add(edgeHost);
    }
    const configuredOrigins = String(process.env.ALLOWED_ADMIN_ORIGIN || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const origUrl of configuredOrigins) {
      try {
        allowedHosts.add(new URL(origUrl).host);
      } catch {
        // ignore invalid env value
      }
    }
    try {
      if (!allowedHosts.has(new URL(origin).host)) return false;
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
  const cleanUser = String(username || '').trim().toLowerCase();
  const key = crypto.createHash('sha256').update(`${ip}:${cleanUser}`).digest('hex').slice(0, 20);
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
      acctKey: null,
    };
  }
  return { allowed: true, key, ipKey, acctKey: null };
}

export async function recordLoginFailure(request, key, username, ipKey = null) {
  const now = Date.now();
  let wasLocked = false;
  let failureCount = 1;

  await updateSecurityState(async (sec) => {
    const prev = sec.failedAttempts[key];
    const inWindow = prev && now - prev.firstAt < LOCKOUT_WINDOW_MS;
    const count = inWindow ? prev.count + 1 : 1;
    const firstAt = inWindow ? prev.firstAt : now;
    const lockedUntil = count >= MAX_LOGIN_ATTEMPTS ? now + LOCKOUT_WINDOW_MS : null;
    failureCount = count;
    wasLocked = Boolean(lockedUntil);

    sec.failedAttempts[key] = { count, firstAt, lockedUntil };

    if (ipKey) {
      const prevIp = sec.failedAttempts[ipKey];
      const ipInWindow = prevIp && now - prevIp.firstAt < LOCKOUT_WINDOW_MS;
      const ipCount = ipInWindow ? prevIp.count + 1 : 1;
      const ipFirstAt = ipInWindow ? prevIp.firstAt : now;
      const ipLockedUntil = ipCount >= MAX_IP_ATTEMPTS ? now + LOCKOUT_WINDOW_MS : null;
      sec.failedAttempts[ipKey] = { count: ipCount, firstAt: ipFirstAt, lockedUntil: ipLockedUntil };
    }

    for (const [k, v] of Object.entries(sec.failedAttempts)) {
      if (now - (v.firstAt || 0) > LOCKOUT_WINDOW_MS * 2 && (!v.lockedUntil || now > v.lockedUntil)) {
        delete sec.failedAttempts[k];
      }
    }
    return { result: true };
  });

  await appendActivity({
    type: wasLocked ? 'security_lockout' : 'security_login_failed',
    bookId: null,
    bookTitle: 'بوابة الأمان',
    message: wasLocked
      ? `حظر مؤقت (15 دقيقة) بعد ${failureCount} محاولات دخول فاشلة (${maskIp(getClientIp(request))}).`
      : `محاولة دخول مرفوضة للحساب «${String(username || '').slice(0, 32)}» (${maskIp(getClientIp(request))}).`,
    actor: 'نظام الحماية',
  });
}

export async function clearLoginFailures(key, ipKey = null) {
  await updateSecurityState(async (sec) => {
    let changed = false;
    if (sec.failedAttempts[key]) {
      delete sec.failedAttempts[key];
      changed = true;
    }
    if (ipKey && sec.failedAttempts[ipKey]) {
      delete sec.failedAttempts[ipKey];
      changed = true;
    }
    return changed ? { result: true } : { abort: true };
  });
}

export async function createSingleUseInvite({ label = 'دعوة مسؤول النشر', ttlMinutes = 120, pin = '', actor = 'owner', persist = true } = {}) {
  const now = Date.now();
  const safeMinutes = Math.min(Math.max(Number(ttlMinutes) || 120, 5), 60 * 48);
  const jti = crypto.randomBytes(16).toString('hex');
  const cleanLabel = String(label || 'دعوة مسؤول النشر').trim().slice(0, 64);
  const cleanPin = String(pin || '').trim();
  const pinHash = cleanPin ? hashPasswordScrypt(cleanPin) : null;
  const expiresAt = new Date(now + safeMinutes * 60 * 1000).toISOString();

  const token = signPayload({
    typ: 'invite',
    jti,
    label: cleanLabel,
    requiresPin: Boolean(pinHash),
    iat: now,
    exp: now + safeMinutes * 60 * 1000,
  });

  if (persist) {
    await updateSecurityState(async (sec) => {
      sec.issuedInvites[jti] = {
        jti,
        label: cleanLabel,
        requiresPin: Boolean(pinHash),
        pinHash,
        createdBy: actor,
        createdAt: new Date(now).toISOString(),
        expiresAt,
        exp: now + safeMinutes * 60 * 1000,
        status: 'pending',
        boundDeviceId: null,
      };
      // Prune old expired invites
      for (const [k, inv] of Object.entries(sec.issuedInvites)) {
        if (now > (inv.exp || 0) + 24 * 60 * 60 * 1000) delete sec.issuedInvites[k];
      }
      return { result: true };
    });
  }

  return { token, jti, expiresAt, requiresPin: Boolean(pinHash), label: cleanLabel };
}

export function inspectInviteToken(token) {
  const data = verifySignedPayload(token);
  if (!data || data.typ !== 'invite' || !data.jti) return null;
  return { jti: data.jti, label: data.label, requiresPin: Boolean(data.requiresPin), expiresAt: new Date(data.exp).toISOString() };
}

// Atomically consumes a single-use invite token and locks it to ONE WebCrypto ECDSA device keypair
export async function consumeInviteAndBindDevice({ token, pin = '', challenge, publicKeyJwk, signature, request }) {
  const inviteData = verifySignedPayload(token);
  if (!inviteData || inviteData.typ !== 'invite' || !inviteData.jti) {
    return { valid: false, reason: 'رابط الدعوة غير صالح أو منتهي الصلاحية.' };
  }

  const challengeData = verifySignedPayload(challenge);
  const uaHash = uaFingerprint(request);
  if (!challengeData || challengeData.typ !== 'challenge' || challengeData.uaHash !== uaHash) {
    return { valid: false, reason: 'انتهت صلاحية جلسة التحقق الأمني. أعد تحديث الصفحة.' };
  }

  const thumbprint = computeJwkThumbprint(publicKeyJwk);
  if (!thumbprint) {
    return { valid: false, reason: 'تعذر التحقق من بصمة الجهاز المشفرة (WebCrypto ECDSA).' };
  }

  const proofMessage = `${challenge}:${token}`;
  if (!verifyEcdsaDeviceSignature(publicKeyJwk, proofMessage, signature)) {
    return { valid: false, reason: 'فشل التوقيع التشفيري الخاص بالجهاز.' };
  }

  const ipMasked = maskIp(getClientIp(request));
  const now = Date.now();
  const deviceId = `dev_${crypto.randomBytes(10).toString('hex')}`;

  const outcome = await updateSecurityState(async (sec) => {
    if (sec.usedInvites[inviteData.jti]) {
      return { abort: true, reason: 'تم استخدام رابط الدعوة هذا مسبقًا ولا يمكن إعادة فتحه على أي جهاز آخر.' };
    }

    const issued = sec.issuedInvites[inviteData.jti];
    if (issued) {
      if (issued.status === 'revoked') {
        return { abort: true, reason: 'تم إلغاء صلاحية رابط الدعوة هذا من قبل مالك النظام.' };
      }
      if (issued.status !== 'pending') {
        return { abort: true, reason: 'رابط الدعوة مستهلك بالفعل.' };
      }
      if (issued.requiresPin) {
        if (!pin || !verifyPasswordScrypt(pin, issued.pinHash)) {
          issued.failedPinAttempts = Number(issued.failedPinAttempts || 0) + 1;
          const remaining = Math.max(0, MAX_PIN_ATTEMPTS - issued.failedPinAttempts);
          const burnedNow = remaining === 0;
          if (burnedNow) {
            issued.status = 'revoked';
            issued.revokedReason = 'too_many_bad_pins';
            sec.usedInvites[inviteData.jti] = {
              usedAt: now,
              exp: inviteData.exp,
              deviceId: 'pin_locked',
              label: inviteData.label,
            };
          }
          return { result: { failedPin: true, burnedNow, remaining, label: inviteData.label } };
        }
      }
      issued.status = 'burned';
      issued.usedAt = new Date(now).toISOString();
      issued.boundDeviceId = deviceId;
    } else if (inviteData.requiresPin) {
      return { abort: true, reason: 'بيانات الدعوة المقيدة غير مكتملة على الخادم.' };
    }

    sec.usedInvites[inviteData.jti] = {
      usedAt: now,
      exp: inviteData.exp,
      deviceId,
      label: inviteData.label,
    };

    sec.boundDevices[deviceId] = {
      id: deviceId,
      label: inviteData.label || 'مسؤول معتمد',
      inviteJti: inviteData.jti,
      role: 'operator',
      pubKeyJwk: { kty: 'EC', crv: 'P-256', x: publicKeyJwk.x, y: publicKeyJwk.y },
      pubKeyThumbprint: thumbprint,
      uaHash,
      ipMasked,
      boundAt: new Date(now).toISOString(),
      lastSeenAt: new Date(now).toISOString(),
      revoked: false,
    };

    for (const [k, v] of Object.entries(sec.usedInvites)) {
      const expTs = typeof v === 'number' ? v : v?.exp || 0;
      if (now > expTs + 24 * 60 * 60 * 1000) delete sec.usedInvites[k];
    }

    return { result: true };
  });

  if (outcome.abort) {
    return { valid: false, reason: outcome.reason };
  }
  if (outcome.result?.failedPin) {
    const reason = outcome.result.burnedNow
      ? 'تم إتلاف رابط الدعوة نهائيًا بعد تكرار إدخال رمز PIN الخاطئ.'
      : `رمز التفعيل الإضافي (PIN) غير صحيح (المتبقي ${outcome.result.remaining} محاولات).`;
    return { valid: false, reason, pinLocked: outcome.result.burnedNow, label: outcome.result.label };
  }

  return {
    valid: true,
    deviceId,
    pubKeyThumbprint: thumbprint,
    label: inviteData.label,
    jti: inviteData.jti,
  };
}

export async function revokeDeviceById(deviceId, actor) {
  let targetLabel = '';
  const out = await updateSecurityState(async (sec) => {
    const dev = sec.boundDevices[deviceId];
    if (!dev) return { abort: true, reason: 'الجهاز غير موجود.' };
    dev.revoked = true;
    dev.revokedAt = new Date().toISOString();
    dev.revokedBy = actor;
    targetLabel = dev.label;
    return { result: true };
  });
  if (out.abort) return { ok: false, reason: out.reason };
  await appendActivity({
    type: 'security_device_revoked',
    bookId: null,
    bookTitle: 'بوابة الأمان',
    message: `إلغاء صلاحية الجهاز (${deviceId} · ${targetLabel}) وطرده فورًا.`,
    actor,
  });
  return { ok: true };
}

export async function revokePendingInviteByJti(jti, actor) {
  let targetLabel = '';
  const out = await updateSecurityState(async (sec) => {
    const inv = sec.issuedInvites[jti];
    if (!inv || inv.status !== 'pending') return { abort: true, reason: 'الدعوة غير موجودة أو مستخدمة.' };
    inv.status = 'revoked';
    targetLabel = inv.label;
    return { result: true };
  });
  if (out.abort) return { ok: false, reason: out.reason };
  await appendActivity({
    type: 'security_invite_revoked',
    bookId: null,
    bookTitle: 'بوابة الأمان',
    message: `إلغاء رابط الدعوة المعلق «${targetLabel}» قبل استخدامه.`,
    actor,
  });
  return { ok: true };
}

export async function revokeAllSessions(actor) {
  await updateSecurityState(async (sec) => {
    sec.revokedBefore = Date.now();
    for (const dev of Object.values(sec.boundDevices)) {
      dev.revoked = true;
      dev.revokedAt = new Date().toISOString();
    }
    return { result: true };
  });
  await appendActivity({
    type: 'security_revoke_all',
    bookId: null,
    bookTitle: 'بوابة الأمان',
    message: 'إلغاء جميع الجلسات والأجهزة المعتمدة فورًا بقرار المالك.',
    actor,
  });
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
