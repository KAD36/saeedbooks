import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleApiWebRequest } from './lib/apiHandler.js';
import { handlePortalWebRequest } from './api/portal.js';
import { isEdgeShieldAuthorized, stealthNotFoundResponse } from './lib/security.js';

const __filename = fileURLToPath(import.meta.url);
const root = path.dirname(__filename);
const publicDir = path.join(root, 'public');
const srcDir = path.join(root, 'src');
const port = Number(process.env.PORT || 3001);
const MAX_BODY_BYTES = 5 * 1024 * 1024;

// Load .env.local in local dev if present without extra dependencies
function loadLocalEnv() {
  const envPath = path.join(root, '.env.local');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    if (!(key in process.env)) process.env[key] = val;
  }
}
loadLocalEnv();

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
};

function isInsideDir(baseDir, candidate) {
  const rel = path.relative(baseDir, candidate);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function readNodeBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > maxBytes) {
        req.destroy();
        reject(Object.assign(new Error('Payload Too Large'), { statusCode: 413 }));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function toWebRequest(req, overrideUrl = null) {
  const rawHost = String(req.headers.host || 'localhost').trim();
  const safeHost = /^[a-zA-Z0-9.-]+(:\d{1,5})?$/.test(rawHost) ? rawHost : 'localhost';
  const url = overrideUrl || `http://${safeHost}${req.url || '/'}`;
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
  }
  const method = (req.method || 'GET').toUpperCase();
  const isLocalPdfUpload = !process.env.BLOB_READ_WRITE_TOKEN && (req.url || '').startsWith('/api/upload-pdf');
  const body = method === 'GET' || method === 'HEAD' ? undefined : await readNodeBody(req, isLocalPdfUpload ? 50 * 1024 * 1024 : MAX_BODY_BYTES);
  return new Request(url, { method, headers, body });
}

async function sendWebResponse(res, webRes) {
  const headersObj = {};
  webRes.headers.forEach((v, k) => {
    headersObj[k] = v;
  });
  const setCookies = typeof webRes.headers.getSetCookie === 'function' ? webRes.headers.getSetCookie() : [];
  if (setCookies.length) headersObj['set-cookie'] = setCookies;
  res.writeHead(webRes.status, headersObj);
  const buf = Buffer.from(await webRes.arrayBuffer());
  res.end(buf);
}

const server = http.createServer(async (req, res) => {
  try {
    const rawHost = String(req.headers.host || 'localhost').trim();
    if (!/^[a-zA-Z0-9.-]+(:\d{1,5})?$/.test(rawHost)) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Host Header');
      return;
    }
    const originHost = rawHost;
    let urlObj;
    let clean;
    try {
      urlObj = new URL(req.url || '/', `http://${originHost}`);
      clean = decodeURIComponent(urlObj.pathname);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Malformed URI');
      return;
    }
    if (clean.includes('\0') || clean.includes('..')) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Invalid Path');
      return;
    }
    const appMode = (process.env.APP_MODE || 'both').trim().toLowerCase();
    const adminPath = (process.env.ADMIN_PATH || '/fc-portal').trim().replace(/\/+$/, '') || '/fc-portal';

    // Security headers for local preview parity
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self' https://vercel.com https://*.blob.vercel-storage.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'; require-trusted-types-for 'script'; trusted-types fc-ui"
    );

    if (appMode === 'admin') {
      const checkReq = new Request(urlObj.toString(), { headers: req.headers });
      if (!isEdgeShieldAuthorized(checkReq)) {
        return await sendWebResponse(res, stealthNotFoundResponse());
      }
    }

    if (clean === '/robots.txt') {
      const webReq = await toWebRequest(req);
      const webRes = await handleApiWebRequest(webReq, '/api/robots');
      return await sendWebResponse(res, webRes);
    }

    if (clean === '/sitemap.xml') {
      const webReq = await toWebRequest(req);
      const webRes = await handleApiWebRequest(webReq, '/api/sitemap');
      return await sendWebResponse(res, webRes);
    }

    if (clean === '/api/portal' || clean.startsWith('/api/portal/')) {
      const webReq = await toWebRequest(req);
      const webRes = await handlePortalWebRequest(webReq);
      return await sendWebResponse(res, webRes);
    }

    if (clean.startsWith('/api/')) {
      const webReq = await toWebRequest(req);
      const webRes = await handleApiWebRequest(webReq, clean);
      return await sendWebResponse(res, webRes);
    }

    if (clean.startsWith('/portal-assets/')) {
      const assetName = clean.slice('/portal-assets/'.length);
      const webReq = await toWebRequest(req, `http://${originHost}/api/portal?asset=${encodeURIComponent(assetName)}`);
      const webRes = await handlePortalWebRequest(webReq);
      return await sendWebResponse(res, webRes);
    }

    if (appMode === 'admin' && (clean.startsWith('/brand/') || clean.startsWith('/covers/'))) {
      const prefixed = clean.startsWith('/brand/')
        ? `brand-${clean.slice('/brand/'.length)}`
        : `covers-${clean.slice('/covers/'.length)}`;
      const webReq = await toWebRequest(req, `http://${originHost}/api/portal?asset=${encodeURIComponent(prefixed)}`);
      const webRes = await handlePortalWebRequest(webReq);
      return await sendWebResponse(res, webRes);
    }

    if (clean.startsWith('/e/') && appMode !== 'public') {
      const parts = clean.slice('/e/'.length).split('/').filter(Boolean);
      const slug = parts[0] || '';
      const webReq = await toWebRequest(req, `http://${originHost}/api/portal?gate=${encodeURIComponent(slug)}`);
      const webRes = await handlePortalWebRequest(webReq);
      return await sendWebResponse(res, webRes);
    }

    const isLegacyPortal = appMode !== 'admin' && (clean === adminPath || clean.startsWith(`${adminPath}/`));
    const isAdminRoot = appMode === 'admin' && clean === '/';
    if (isLegacyPortal || isAdminRoot) {
      const webReq = await toWebRequest(req);
      const webRes = await handlePortalWebRequest(webReq);
      return await sendWebResponse(res, webRes);
    }

    if (clean === '/dashboard' || clean === '/admin' || clean.startsWith('/admin-assets/') || clean.startsWith('/fc-portal')) {
      return await sendWebResponse(res, stealthNotFoundResponse());
    }

    if (appMode === 'admin') {
      return await sendWebResponse(res, stealthNotFoundResponse());
    }

    if (clean.startsWith('/books/')) {
      const slug = clean.slice('/books/'.length).replace(/\/+$/, '');
      const webReq = await toWebRequest(req, `http://${originHost}/api/book-page?slug=${encodeURIComponent(slug)}`);
      const webRes = await handleApiWebRequest(webReq, '/api/book-page');
      return await sendWebResponse(res, webRes);
    }

    const relative = clean.replace(/^\/+/, '');
    if (relative.startsWith('.') || relative.split('/').some((seg) => seg.startsWith('.'))) {
      return await sendWebResponse(res, stealthNotFoundResponse());
    }

    let target = null;
    if (clean === '/' || clean === '/index.html') {
      target = path.resolve(root, 'index.html');
    } else if (relative.startsWith('src/')) {
      const candidate = path.resolve(root, relative);
      if (isInsideDir(srcDir, candidate) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        target = candidate;
      }
    } else {
      const candidate = path.resolve(publicDir, relative);
      if (isInsideDir(publicDir, candidate) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        target = candidate;
      }
    }

    if (!target) {
      return await sendWebResponse(res, stealthNotFoundResponse());
    }

    const ext = path.extname(target).toLowerCase();
    res.writeHead(200, {
      'Content-Type': mime[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    fs.createReadStream(target).pipe(res);
  } catch (err) {
    if (err?.statusCode === 413) {
      if (!res.headersSent) res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'حجم الطلب يتجاوز الحد المسموح.' }));
      return;
    }
    console.error('Server error:', err);
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Internal Server Error');
  }
});

server.listen(port, '0.0.0.0', () => {
  console.log(`Saeed Books listening on http://localhost:${port} (APP_MODE=${process.env.APP_MODE || 'both'})`);
});
