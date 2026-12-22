import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyAuthorizedSession } from '../lib/security.js';

const __filename = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(__filename), '..');
const adminDir = path.join(root, 'admin-assets');

const ASSET_MAP = {
  'portal.js': { file: 'portal.js', mime: 'text/javascript; charset=utf-8', protected: false },
  'portal.css': { file: 'portal.css', mime: 'text/css; charset=utf-8', protected: false },
  'device-crypto.js': { file: 'device-crypto.js', mime: 'text/javascript; charset=utf-8', protected: false },
  'admin-api.js': { file: 'admin-api.js', mime: 'text/javascript; charset=utf-8', protected: false },
  'catalog-api.js': { file: 'catalog-api.js', mime: 'text/javascript; charset=utf-8', protected: false, fromSrc: true },
  'dashboard.js': { file: 'dashboard.js', mime: 'text/javascript; charset=utf-8', protected: true },
  'dashboard.css': { file: 'dashboard.css', mime: 'text/css; charset=utf-8', protected: true },
  'style.css': { file: 'style.css', mime: 'text/css; charset=utf-8', protected: false, fromSrc: true },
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
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
};

export async function handlePortalWebRequest(request) {
  const mode = (process.env.APP_MODE || 'both').trim().toLowerCase();
  if (mode === 'public') {
    return new Response('Not Found', { status: 404, headers: SECURITY_HEADERS });
  }

  const url = new URL(request.url);
  const asset = url.searchParams.get('asset');

  if (asset) {
    const cleanAsset = path.basename(asset);
    const meta = ASSET_MAP[cleanAsset];
    if (!meta) {
      return new Response('Not Found', { status: 404, headers: SECURITY_HEADERS });
    }
    if (meta.protected) {
      const check = await verifyAuthorizedSession(request, { requireDeviceProof: false });
      if (!check.ok) {
        return new Response('Unauthorized', { status: 401, headers: SECURITY_HEADERS });
      }
    }
    const baseDir = meta.fromSrc ? path.join(root, 'src') : adminDir;
    const filePath = path.join(baseDir, meta.file);
    if (!fs.existsSync(filePath)) {
      return new Response('Not Found', { status: 404, headers: SECURITY_HEADERS });
    }
    return new Response(fs.readFileSync(filePath), {
      status: 200,
      headers: { ...SECURITY_HEADERS, 'Content-Type': meta.mime },
    });
  }

  const htmlPath = path.join(adminDir, 'portal.html');
  if (!fs.existsSync(htmlPath)) {
    return new Response('Portal not built', { status: 500, headers: SECURITY_HEADERS });
  }
  return new Response(fs.readFileSync(htmlPath), {
    status: 200,
    headers: { ...SECURITY_HEADERS, 'Content-Type': 'text/html; charset=utf-8' },
  });
}

export async function GET(request) {
  return handlePortalWebRequest(request);
}
