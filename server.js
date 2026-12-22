import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleApiWebRequest } from './lib/apiHandler.js';
import { handlePortalWebRequest } from './api/portal.js';

const __filename = fileURLToPath(import.meta.url);
const root = path.dirname(__filename);
const publicDir = path.join(root, 'public');
const port = Number(process.env.PORT || 3001);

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

function readNodeBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function toWebRequest(req) {
  const url = `http://${req.headers.host || 'localhost'}${req.url || '/'}`;
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
  }
  const method = (req.method || 'GET').toUpperCase();
  const body = method === 'GET' || method === 'HEAD' ? undefined : await readNodeBody(req);
  return new Request(url, { method, headers, body });
}

async function sendWebResponse(res, webRes) {
  const headersObj = {};
  webRes.headers.forEach((v, k) => {
    headersObj[k] = v;
  });
  // Preserve Set-Cookie array properly if set
  const setCookies = typeof webRes.headers.getSetCookie === 'function' ? webRes.headers.getSetCookie() : [];
  if (setCookies.length) headersObj['set-cookie'] = setCookies;
  res.writeHead(webRes.status, headersObj);
  const buf = Buffer.from(await webRes.arrayBuffer());
  res.end(buf);
}

const server = http.createServer(async (req, res) => {
  try {
    const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const clean = decodeURIComponent(urlObj.pathname);
    const appMode = (process.env.APP_MODE || 'both').trim().toLowerCase();
    const adminPath = (process.env.ADMIN_PATH || '/fc-portal').trim().replace(/\/+$/, '') || '/fc-portal';

    // Security headers for local preview parity
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

    if (clean === '/robots.txt') {
      const webReq = await toWebRequest(req);
      const webRes = await handleApiWebRequest(webReq, '/api/robots');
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
      const webReq = new Request(`http://${req.headers.host || 'localhost'}/api/portal?asset=${encodeURIComponent(assetName)}`, {
        headers: req.headers,
      });
      const webRes = await handlePortalWebRequest(webReq);
      return await sendWebResponse(res, webRes);
    }

    const isAdminRoute =
      (appMode === 'admin' && (clean === '/' || clean === adminPath)) ||
      (appMode !== 'public' && (clean === adminPath || clean.startsWith(`${adminPath}/`)));

    if (isAdminRoute) {
      const webReq = await toWebRequest(req);
      const webRes = await handlePortalWebRequest(webReq);
      return await sendWebResponse(res, webRes);
    }

    // Explicitly hide /dashboard and /admin so old guessed paths return 404
    if (clean === '/dashboard' || clean === '/admin' || clean.startsWith('/admin-assets/')) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not Found');
    }

    if (appMode === 'admin') {
      // Only static /brand and /covers allowed on admin-only mode
      if (!clean.startsWith('/brand/') && !clean.startsWith('/covers/')) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Not Found');
      }
    }

    const relative = clean === '/' ? 'index.html' : clean.replace(/^\/+/, '');
    let target = path.resolve(root, relative);
    let allowedBase = root;

    if (relative === 'manus-routes.json' || relative.startsWith('covers/') || relative.startsWith('brand/')) {
      target = path.resolve(publicDir, relative);
      allowedBase = publicDir;
    }

    if (!isInsideDir(allowedBase, target) || !fs.existsSync(target) || fs.statSync(target).isDirectory()) {
      target = path.resolve(root, 'index.html');
    }

    const ext = path.extname(target).toLowerCase();
    res.writeHead(200, {
      'Content-Type': mime[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    fs.createReadStream(target).pipe(res);
  } catch (err) {
    console.error('Server error:', err);
    if (!res.headersSent) res.writeHead(500);
    res.end('Internal Server Error');
  }
});

server.listen(port, '0.0.0.0', () => {
  console.log(`Saeed Books listening on http://localhost:${port} (APP_MODE=${process.env.APP_MODE || 'both'})`);
});
