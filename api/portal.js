import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createGateCookie,
  isEdgeShieldAuthorized,
  isGateRequired,
  isValidGateSlugCandidate,
  stealthNotFoundResponse,
  verifyAuthorizedSession,
  verifyGateCookie,
} from '../lib/security.js';

const __filename = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(__filename), '..');
const adminDir = path.join(root, 'admin-assets');
const publicDir = path.join(root, 'public');

const ASSET_MAP = {
  'portal.js': { file: 'portal.js', mime: 'text/javascript; charset=utf-8', protected: false },
  'portal.css': { file: 'portal.css', mime: 'text/css; charset=utf-8', protected: false },
  'device-crypto.js': { file: 'device-crypto.js', mime: 'text/javascript; charset=utf-8', protected: false },
  'admin-api.js': { file: 'admin-api.js', mime: 'text/javascript; charset=utf-8', protected: false },
  'trusted-ui.js': { file: 'trusted-ui.js', mime: 'text/javascript; charset=utf-8', protected: false, fromSrc: true },
  'catalog-api.js': { file: 'catalog-api.js', mime: 'text/javascript; charset=utf-8', protected: false, fromSrc: true },
  'dashboard.js': { file: 'dashboard.js', mime: 'text/javascript; charset=utf-8', protected: true },
  'dashboard.css': { file: 'dashboard.css', mime: 'text/css; charset=utf-8', protected: true },
  'style.css': { file: 'style.css', mime: 'text/css; charset=utf-8', protected: false, fromSrc: true },
};

const STATIC_MIMES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.woff': 'font/woff',
};

const SECURITY_HEADERS = {
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'Cache-Control': 'no-store',
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'X-Permitted-Cross-Domain-Policies': 'none',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), bluetooth=(), browsing-topics=()',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data: blob:; connect-src 'self' https://vercel.com https://*.blob.vercel-storage.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'; require-trusted-types-for 'script'; trusted-types fc-ui; upgrade-insecure-requests",
};

function isInsideDir(baseDir, candidate) {
  const rel = path.relative(baseDir, candidate);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function resolvePublicSubAsset(assetParam) {
  if (assetParam.startsWith('brand-')) {
    const safeName = path.basename(assetParam.slice('brand-'.length));
    if (!/^[a-zA-Z0-9._-]+$/.test(safeName)) return null;
    const ext = path.extname(safeName).toLowerCase();
    if (!['.png', '.svg', '.woff'].includes(ext)) return null;
    const target = path.resolve(publicDir, 'brand', safeName);
    if (!isInsideDir(path.join(publicDir, 'brand'), target) || !fs.existsSync(target)) return null;
    return { filePath: target, mime: STATIC_MIMES[ext] };
  }

  if (assetParam.startsWith('covers-')) {
    const rel = assetParam.slice('covers-'.length).replace(/\\/g, '/').replace(/^\/+/, '');
    if (!rel || rel.includes('..') || !/^(thumbs\/)?[a-zA-Z0-9._-]+$/.test(rel)) return null;
    const ext = path.extname(rel).toLowerCase();
    if (!['.png', '.jpg', '.jpeg', '.webp'].includes(ext)) return null;
    const coversBase = path.join(publicDir, 'covers');
    const target = path.resolve(coversBase, rel);
    if (!isInsideDir(coversBase, target) || !fs.existsSync(target)) return null;
    return { filePath: target, mime: STATIC_MIMES[ext] };
  }

  return null;
}

export async function handlePortalWebRequest(request) {
  const reqMethod = (request.method || 'GET').toUpperCase();
  if (reqMethod !== 'GET' && reqMethod !== 'HEAD') {
    return stealthNotFoundResponse();
  }
  const mode = (process.env.APP_MODE || 'both').trim().toLowerCase();
  if (mode === 'public') {
    return stealthNotFoundResponse();
  }
  if (mode === 'admin' && !isEdgeShieldAuthorized(request)) {
    return stealthNotFoundResponse();
  }

  const url = new URL(request.url);
  if (mode === 'admin' && (url.pathname === '/fc-portal' || url.pathname.startsWith('/fc-portal/'))) {
    return stealthNotFoundResponse();
  }

  const gateSlug = url.searchParams.get('gate');
  let grantedGateCookie = '';
  if (gateSlug !== null) {
    if (!isValidGateSlugCandidate(gateSlug)) {
      return stealthNotFoundResponse();
    }
    grantedGateCookie = createGateCookie(request);
  }

  const asset = url.searchParams.get('asset');
  const gateNeeded = isGateRequired();
  let gateOrSessionOk = !gateNeeded || Boolean(grantedGateCookie) || verifyGateCookie(request);
  let verifiedSession = null;

  if (!gateOrSessionOk) {
    verifiedSession = await verifyAuthorizedSession(request, { requireDeviceProof: false });
    gateOrSessionOk = verifiedSession.ok;
  }

  if (!gateOrSessionOk) {
    return stealthNotFoundResponse();
  }

  if (asset) {
    const publicSub = resolvePublicSubAsset(asset);
    if (publicSub) {
      return new Response(fs.readFileSync(publicSub.filePath), {
        status: 200,
        headers: {
          ...SECURITY_HEADERS,
          'Content-Type': publicSub.mime,
          'Cache-Control': 'private, max-age=3600',
        },
      });
    }

    if (!/^[a-zA-Z0-9._-]+$/.test(asset) || !Object.prototype.hasOwnProperty.call(ASSET_MAP, asset)) {
      return stealthNotFoundResponse();
    }
    const meta = ASSET_MAP[asset];
    if (meta.protected) {
      const check = verifiedSession || (await verifyAuthorizedSession(request, { requireDeviceProof: false }));
      if (!check.ok) {
        return new Response('Unauthorized', { status: 401, headers: SECURITY_HEADERS });
      }
    }
    const baseDir = meta.fromSrc ? path.join(root, 'src') : adminDir;
    const filePath = path.join(baseDir, meta.file);
    if (!fs.existsSync(filePath)) {
      return stealthNotFoundResponse();
    }
    return new Response(fs.readFileSync(filePath), {
      status: 200,
      headers: { ...SECURITY_HEADERS, 'Content-Type': meta.mime },
    });
  }

  const htmlPath = path.join(adminDir, 'portal.html');
  if (!fs.existsSync(htmlPath)) {
    return new Response('Not Found', { status: 500, headers: SECURITY_HEADERS });
  }
  const headers = new Headers({
    ...SECURITY_HEADERS,
    'Content-Type': 'text/html; charset=utf-8',
  });
  if (grantedGateCookie) {
    headers.append('Set-Cookie', grantedGateCookie);
  }
  return new Response(fs.readFileSync(htmlPath), {
    status: 200,
    headers,
  });
}

export async function GET(request) {
  return handlePortalWebRequest(request);
}
