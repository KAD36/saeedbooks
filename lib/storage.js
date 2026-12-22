import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BlobPreconditionFailedError, get, put } from '@vercel/blob';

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

// In-process async lock queues for local filesystem atomicity
let localSecurityQueue = Promise.resolve();
let localTelemetryQueue = Promise.resolve();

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

function normalizeSecurity(sec) {
  return {
    failedAttempts: sec?.failedAttempts && typeof sec.failedAttempts === 'object' ? sec.failedAttempts : {},
    issuedInvites: sec?.issuedInvites && typeof sec.issuedInvites === 'object' ? sec.issuedInvites : {},
    usedInvites: sec?.usedInvites && typeof sec.usedInvites === 'object' ? sec.usedInvites : {},
    boundDevices: sec?.boundDevices && typeof sec.boundDevices === 'object' ? sec.boundDevices : {},
    revokedBefore: typeof sec?.revokedBefore === 'number' ? sec.revokedBefore : 0,
  };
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
  return normalizeSecurity({});
}

async function readStoreWithMeta(kind) {
  if (isBlobEnabled()) {
    let result = null;
    try {
      result = await get(BLOB_KEYS[kind], { access: 'private', useCache: false });
    } catch (err) {
      console.error(`Blob read error (${kind}):`, err?.message || err);
      // Fail closed for security state: NEVER wipe security registry on transient read errors
      if (kind === 'security') {
        throw new Error('تعذر التحقق من قاعدة بيانات الأمان السحابية.');
      }
    }

    if (result && result.statusCode === 200 && result.stream) {
      const text = await new Response(result.stream).text();
      return { data: JSON.parse(text), etag: result.blob?.etag || null };
    }

    const fresh = defaultStateFor(kind);
    try {
      const written = await put(BLOB_KEYS[kind], JSON.stringify(fresh, null, 2), {
        access: 'private',
        allowOverwrite: false,
        addRandomSuffix: false,
        contentType: 'application/json; charset=utf-8',
      });
      return { data: fresh, etag: written?.etag || null };
    } catch (initErr) {
      // Another instance initialized the blob simultaneously: re-read instead of overwriting
      const retry = await get(BLOB_KEYS[kind], { access: 'private', useCache: false });
      if (retry && retry.statusCode === 200 && retry.stream) {
        const text = await new Response(retry.stream).text();
        return { data: JSON.parse(text), etag: retry.blob?.etag || null };
      }
      throw initErr;
    }
  }

  ensureLocalDirs();
  const filePath = LOCAL_PATHS[kind];
  if (!fs.existsSync(filePath)) {
    const fresh = defaultStateFor(kind);
    await writeStoreWithEtag(kind, fresh, null);
    return { data: fresh, etag: null };
  }
  try {
    return { data: JSON.parse(fs.readFileSync(filePath, 'utf8')), etag: null };
  } catch (err) {
    console.error(`Local JSON read error (${kind}):`, err.message);
    if (kind === 'security') {
      throw new Error('ملف سجل الأمان المحلي تالف ولا يمكن تجاوزه تلقائيًا.');
    }
    const fresh = defaultStateFor(kind);
    await writeStoreWithEtag(kind, fresh, null);
    return { data: fresh, etag: null };
  }
}

async function writeStoreWithEtag(kind, payload, expectedEtag = null) {
  if (isBlobEnabled()) {
    const options = {
      access: 'private',
      allowOverwrite: true,
      addRandomSuffix: false,
      contentType: 'application/json; charset=utf-8',
    };
    if (expectedEtag) options.ifMatch = expectedEtag;
    return await put(BLOB_KEYS[kind], JSON.stringify(payload, null, 2), options);
  }

  ensureLocalDirs();
  const filePath = LOCAL_PATHS[kind];
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
  return { etag: null };
}

export async function getBooksState() {
  const { data } = await readStoreWithMeta('books');
  if (!data || !Array.isArray(data.books)) {
    const fresh = defaultStateFor('books');
    await writeStoreWithEtag('books', fresh);
    return fresh;
  }
  return data;
}

export async function saveBooksState(books) {
  const next = { updatedAt: new Date().toISOString(), books };
  await writeStoreWithEtag('books', next);
  return next;
}

function normalizeTelemetry(tel) {
  return {
    counters: tel?.counters && typeof tel.counters === 'object' ? tel.counters : {},
    activity: Array.isArray(tel?.activity) ? tel.activity : [],
  };
}

export async function getTelemetryState() {
  const { data } = await readStoreWithMeta('telemetry');
  return normalizeTelemetry(data);
}

export async function saveTelemetryState(tel) {
  await writeStoreWithEtag('telemetry', tel);
  return tel;
}

// Atomic Compare-And-Swap update for telemetry/activity (ETag ifMatch on Blob, serialized queue locally)
export async function updateTelemetryState(mutator) {
  const runUpdate = async () => {
    const maxAttempts = 5;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const { data, etag } = await readStoreWithMeta('telemetry');
      const state = normalizeTelemetry(data);
      const outcome = await mutator(state);
      if (outcome && outcome.abort) {
        return outcome;
      }
      try {
        await writeStoreWithEtag('telemetry', state, etag);
        return { state, result: outcome?.result };
      } catch (err) {
        const isConflict =
          err instanceof BlobPreconditionFailedError ||
          err?.name === 'BlobPreconditionFailedError' ||
          err?.statusCode === 412;
        if (isConflict && attempt < maxAttempts - 1) {
          continue;
        }
        throw err;
      }
    }
    throw new Error('تعارض متزامن أثناء تحديث سجل النشاط.');
  };

  if (isBlobEnabled()) {
    return runUpdate();
  }

  const nextTask = localTelemetryQueue.then(runUpdate, runUpdate);
  localTelemetryQueue = nextTask.catch(() => {});
  return nextTask;
}

export async function appendActivity(entry) {
  const { state } = await updateTelemetryState(async (tel) => {
    tel.activity.unshift({
      id: `evt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      ...entry,
    });
    tel.activity = tel.activity.slice(0, 150);
    return { result: true };
  });
  return state;
}

export async function getSecurityState() {
  const { data } = await readStoreWithMeta('security');
  return normalizeSecurity(data);
}

// Atomic Compare-And-Swap update (ETag ifMatch on Vercel Blob, serialized queue locally)
export async function updateSecurityState(mutator) {
  const runUpdate = async () => {
    const maxAttempts = 5;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const { data, etag } = await readStoreWithMeta('security');
      const state = normalizeSecurity(data);
      const outcome = await mutator(state);
      if (outcome && outcome.abort) {
        return outcome;
      }
      try {
        await writeStoreWithEtag('security', state, etag);
        return { state, result: outcome?.result };
      } catch (err) {
        const isConflict =
          err instanceof BlobPreconditionFailedError ||
          err?.name === 'BlobPreconditionFailedError' ||
          err?.statusCode === 412;
        if (isConflict && attempt < maxAttempts - 1) {
          continue;
        }
        throw err;
      }
    }
    throw new Error('تعارض متزامن أثناء تحديث سجل الأمان. أعد المحاولة.');
  };

  if (isBlobEnabled()) {
    return runUpdate();
  }

  const nextTask = localSecurityQueue.then(runUpdate, runUpdate);
  localSecurityQueue = nextTask.catch(() => {});
  return nextTask;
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
