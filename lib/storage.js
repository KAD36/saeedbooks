import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { get, put } from '@vercel/blob';

const __filename = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(__filename), '..');
const dataDir = path.join(root, 'data');
const uploadsDir = path.join(root, 'public', 'covers', 'uploads');
const seedPath = path.join(root, 'src', 'data', 'books-seed.json');

const BLOB_KEYS = {
  books: 'saeedbooks/books.json',
  telemetry: 'saeedbooks/telemetry.json',
  security: 'saeedbooks/security.json',
};

const LOCAL_PATHS = {
  books: path.join(dataDir, 'books.json'),
  telemetry: path.join(dataDir, 'telemetry.json'),
  security: path.join(dataDir, 'security.json'),
};

export function isBlobEnabled() {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
}

function ensureLocalDirs() {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(uploadsDir, { recursive: true });
}

export function loadSeedBooks() {
  const seed = JSON.parse(fs.readFileSync(seedPath, 'utf8'));
  const now = new Date().toISOString();
  return seed.map((book, idx) => ({
    ...book,
    recordCode: book.recordCode || `SPPH-${String(idx + 1).padStart(3, '0')}`,
    status: ['published', 'draft', 'archived'].includes(book.status) ? book.status : 'published',
    isOfficial: book.isOfficial !== false,
    createdAt: book.createdAt || now,
    updatedAt: book.updatedAt || now,
  }));
}

function defaultStateFor(kind) {
  if (kind === 'books') {
    return { updatedAt: new Date().toISOString(), books: loadSeedBooks() };
  }
  if (kind === 'telemetry') {
    return {
      counters: {},
      activity: [
        {
          id: `evt-${Date.now()}`,
          type: 'system_init',
          bookId: null,
          bookTitle: 'فهرس الكتب المنشورة',
          message: 'تمت تهيئة سجل النشر الرسمي بـ 9 كتب معتمدة من جامعة السعيد.',
          actor: 'النظام',
          timestamp: new Date().toISOString(),
        },
      ],
    };
  }
  return { failedAttempts: {}, usedInvites: {} };
}

async function readStore(kind) {
  if (isBlobEnabled()) {
    try {
      const result = await get(BLOB_KEYS[kind], { access: 'private', useCache: false });
      if (result && result.statusCode === 200 && result.stream) {
        const text = await new Response(result.stream).text();
        return JSON.parse(text);
      }
    } catch (err) {
      console.error(`Blob read error (${kind}):`, err?.message || err);
    }
    const fresh = defaultStateFor(kind);
    await writeStore(kind, fresh);
    return fresh;
  }

  ensureLocalDirs();
  const filePath = LOCAL_PATHS[kind];
  if (!fs.existsSync(filePath)) {
    const fresh = defaultStateFor(kind);
    await writeStore(kind, fresh);
    return fresh;
  }
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    console.error(`Local JSON read error (${kind}):`, err.message);
    const fresh = defaultStateFor(kind);
    await writeStore(kind, fresh);
    return fresh;
  }
}

async function writeStore(kind, payload) {
  if (isBlobEnabled()) {
    await put(BLOB_KEYS[kind], JSON.stringify(payload, null, 2), {
      access: 'private',
      allowOverwrite: true,
      addRandomSuffix: false,
      contentType: 'application/json; charset=utf-8',
    });
    return payload;
  }

  ensureLocalDirs();
  const filePath = LOCAL_PATHS[kind];
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
  return payload;
}

export async function getBooksState() {
  const db = await readStore('books');
  if (!db || !Array.isArray(db.books)) {
    const fresh = defaultStateFor('books');
    await writeStore('books', fresh);
    return fresh;
  }
  return db;
}

export async function saveBooksState(books) {
  const next = { updatedAt: new Date().toISOString(), books };
  await writeStore('books', next);
  return next;
}

export async function getTelemetryState() {
  const tel = await readStore('telemetry');
  return {
    counters: tel?.counters && typeof tel.counters === 'object' ? tel.counters : {},
    activity: Array.isArray(tel?.activity) ? tel.activity : [],
  };
}

export async function saveTelemetryState(tel) {
  await writeStore('telemetry', tel);
  return tel;
}

export async function appendActivity(entry) {
  const tel = await getTelemetryState();
  tel.activity.unshift({
    id: `evt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    ...entry,
  });
  tel.activity = tel.activity.slice(0, 150);
  await saveTelemetryState(tel);
  return tel;
}

export async function getSecurityState() {
  const sec = await readStore('security');
  return {
    failedAttempts: sec?.failedAttempts && typeof sec.failedAttempts === 'object' ? sec.failedAttempts : {},
    usedInvites: sec?.usedInvites && typeof sec.usedInvites === 'object' ? sec.usedInvites : {},
  };
}

export async function saveSecurityState(sec) {
  await writeStore('security', sec);
  return sec;
}

export async function saveUploadedCover(filename, buffer, contentType) {
  if (isBlobEnabled()) {
    await put(`saeedbooks/covers/${filename}`, buffer, {
      access: 'private',
      allowOverwrite: true,
      addRandomSuffix: false,
      contentType,
    });
    return `/api/covers/${encodeURIComponent(filename)}`;
  }

  ensureLocalDirs();
  fs.writeFileSync(path.join(uploadsDir, filename), buffer);
  return `/api/covers/${encodeURIComponent(filename)}`;
}

export async function readUploadedCover(filename) {
  const safeName = path.basename(filename);
  if (!/^[a-zA-Z0-9._-]+$/.test(safeName)) return null;
  const ext = path.extname(safeName).toLowerCase();
  const contentType = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';

  if (isBlobEnabled()) {
    const result = await get(`saeedbooks/covers/${safeName}`, { access: 'private' });
    if (!result || result.statusCode !== 200 || !result.stream) return null;
    const arrBuf = await new Response(result.stream).arrayBuffer();
    return { buffer: Buffer.from(arrBuf), contentType };
  }

  const target = path.join(uploadsDir, safeName);
  if (!fs.existsSync(target)) return null;
  return { buffer: fs.readFileSync(target), contentType };
}
