import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BlobPreconditionFailedError, del, get, head, issueSignedToken, presignUrl, put } from '@vercel/blob';

const __filename = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(__filename), '..');
const dataDir = path.join(root, 'data');
const uploadsDir = path.join(root, 'public', 'covers', 'uploads');
const pdfsUploadsDir = path.join(root, 'public', 'pdfs', 'uploads');
const pdfsStaticDir = path.join(root, 'public', 'pdfs');
const seedPath = path.join(root, 'src', 'data', 'books-seed.json');

const BLOB_KEYS = {
  books: 'saeedbooks/books.json',
  telemetry: 'saeedbooks/public-telemetry.json',
  audit: 'saeedbooks/security-audit.json',
  security: 'saeedbooks/security.json',
};

const LEGACY_TELEMETRY_BLOB_KEY = 'saeedbooks/telemetry.json';

const LOCAL_PATHS = {
  books: path.join(dataDir, 'books.json'),
  telemetry: path.join(dataDir, 'public-telemetry.json'),
  audit: path.join(dataDir, 'security-audit.json'),
  security: path.join(dataDir, 'security.json'),
};

// In-process async lock queues per store for local filesystem atomicity
const localQueues = new Map();

function runWithStoreLock(kind, taskFn) {
  const prev = localQueues.get(kind) || Promise.resolve();
  const nextTask = prev.then(taskFn, taskFn);
  localQueues.set(kind, nextTask.catch(() => {}));
  return nextTask;
}

export function isBlobEnabled() {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
}

function ensureLocalDirs() {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(uploadsDir, { recursive: true });
  fs.mkdirSync(pdfsUploadsDir, { recursive: true });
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

function pruneExpiredNumericMap(rawMap, now = Date.now(), maxEntries = 2000) {
  if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) return {};
  const entries = [];
  for (const [k, v] of Object.entries(rawMap)) {
    const exp = typeof v === 'number' ? v : Number(v?.exp);
    if (Number.isFinite(exp) && exp > now) {
      entries.push([k, exp]);
    }
  }
  if (entries.length > maxEntries) {
    entries.sort((a, b) => b[1] - a[1]);
    entries.length = maxEntries;
  }
  return Object.fromEntries(entries);
}

function normalizeSecurity(sec) {
  const now = Date.now();
  return {
    failedAttempts: sec?.failedAttempts && typeof sec.failedAttempts === 'object' ? sec.failedAttempts : {},
    issuedInvites: sec?.issuedInvites && typeof sec.issuedInvites === 'object' ? sec.issuedInvites : {},
    usedInvites: sec?.usedInvites && typeof sec.usedInvites === 'object' ? sec.usedInvites : {},
    boundDevices: sec?.boundDevices && typeof sec.boundDevices === 'object' ? sec.boundDevices : {},
    revokedSessions: pruneExpiredNumericMap(sec?.revokedSessions, now, 3000),
    usedChallenges: pruneExpiredNumericMap(sec?.usedChallenges, now, 3000),
    usedProofNonces: pruneExpiredNumericMap(sec?.usedProofNonces, now, 4000),
    lastOwnerTotpStep:
      typeof sec?.lastOwnerTotpStep === 'number' && Number.isFinite(sec.lastOwnerTotpStep) && sec.lastOwnerTotpStep >= 0
        ? Math.floor(sec.lastOwnerTotpStep)
        : 0,
    revokedBefore: typeof sec?.revokedBefore === 'number' ? sec.revokedBefore : 0,
  };
}

function normalizeBooks(data) {
  if (!data || !Array.isArray(data.books)) {
    return { updatedAt: new Date().toISOString(), books: loadSeedBooks() };
  }
  return {
    updatedAt: typeof data.updatedAt === 'string' && data.updatedAt ? data.updatedAt : new Date().toISOString(),
    books: data.books,
  };
}

function defaultAuditSeed() {
  return {
    activity: [
      {
        id: `evt-${Date.now()}`,
        type: 'system_init',
        bookId: null,
        bookTitle: 'فهرس الكتب المنشورة',
        message: 'تمت تهيئة سجل التدقيق والأمان الرسمي بـ 9 كتب معتمدة من جامعة السعيد.',
        actor: 'النظام',
        timestamp: new Date().toISOString(),
      },
    ],
  };
}

function defaultStateFor(kind) {
  if (kind === 'books') {
    return { updatedAt: new Date().toISOString(), books: loadSeedBooks() };
  }
  if (kind === 'telemetry') {
    return { counters: {} };
  }
  if (kind === 'audit') {
    return defaultAuditSeed();
  }
  return normalizeSecurity({});
}

function normalizeEtag(etag) {
  return etag ? String(etag).trim().replace(/^W\//i, '') : null;
}

function isEtagConflictError(err) {
  return (
    err instanceof BlobPreconditionFailedError ||
    err?.name === 'BlobPreconditionFailedError' ||
    err?.statusCode === 412 ||
    /precondition failed|etag mismatch/i.test(err?.message || '')
  );
}

function isBlobNotFoundError(err) {
  return (
    err?.name === 'BlobNotFoundError' ||
    err?.statusCode === 404 ||
    /not found/i.test(err?.message || '')
  );
}

async function readLegacyBlobTelemetrySafe() {
  try {
    const legacy = await get(LEGACY_TELEMETRY_BLOB_KEY, { access: 'private', useCache: false });
    if (legacy && legacy.statusCode === 200 && legacy.stream) {
      return JSON.parse(await new Response(legacy.stream).text());
    }
  } catch {
    // Ignore missing/unreadable legacy blob during initial migration
  }
  return null;
}

async function readStoreWithMeta(kind, { preferHeadEtag = false } = {}) {
  const failClosedKinds = kind === 'security' || kind === 'books' || kind === 'audit';
  if (isBlobEnabled()) {
    let result = null;
    try {
      result = await get(BLOB_KEYS[kind], { access: 'private', useCache: false });
    } catch (err) {
      if (!isBlobNotFoundError(err)) {
        console.error(`Blob read error (${kind}):`, err?.message || err);
        if (failClosedKinds) {
          throw new Error(`تعذر التحقق من مخزن (${kind}) السحابي.`);
        }
      }
    }

    if (result && result.statusCode === 200 && result.stream) {
      const text = await new Response(result.stream).text();
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch (parseErr) {
        console.error(`Blob JSON parse error (${kind}):`, parseErr?.message || parseErr);
        if (failClosedKinds) {
          throw new Error(`بيانات (${kind}) السحابية تالفة ولا يمكن تجاوزها تلقائيًا.`);
        }
        parsed = defaultStateFor(kind);
      }
      let etag = normalizeEtag(result.blob?.etag);
      if (preferHeadEtag || !etag) {
        const meta = await head(result.blob?.url || BLOB_KEYS[kind]).catch(() => null);
        if (meta?.etag) etag = normalizeEtag(meta.etag);
      }
      return { data: parsed, etag };
    }

    let fresh = defaultStateFor(kind);
    if (kind === 'telemetry' || kind === 'audit') {
      const legacy = await readLegacyBlobTelemetrySafe();
      if (legacy) {
        fresh =
          kind === 'telemetry'
            ? { counters: legacy?.counters && typeof legacy.counters === 'object' ? legacy.counters : {} }
            : {
                activity:
                  Array.isArray(legacy?.activity) && legacy.activity.length
                    ? legacy.activity.slice(0, 150)
                    : defaultAuditSeed().activity,
              };
      }
    }
    try {
      const written = await put(BLOB_KEYS[kind], JSON.stringify(fresh, null, 2), {
        access: 'private',
        allowOverwrite: false,
        addRandomSuffix: false,
        contentType: 'application/json; charset=utf-8',
      });
      return { data: fresh, etag: normalizeEtag(written?.etag) };
    } catch (initErr) {
      // Another instance initialized the blob simultaneously: re-read instead of overwriting
      const retry = await get(BLOB_KEYS[kind], { access: 'private', useCache: false });
      if (retry && retry.statusCode === 200 && retry.stream) {
        const text = await new Response(retry.stream).text();
        return { data: JSON.parse(text), etag: normalizeEtag(retry.blob?.etag) };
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
  const raw = fs.readFileSync(filePath, 'utf8');
  try {
    return { data: JSON.parse(raw), etag: null };
  } catch (err) {
    console.error(`Local JSON read error (${kind}):`, err.message);
    if (failClosedKinds && raw.trim().length > 0) {
      throw new Error(`ملف (${kind}) المحلي تالف ولا يمكن تجاوزه تلقائيًا.`);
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
    const strongEtag = normalizeEtag(expectedEtag);
    if (strongEtag) options.ifMatch = strongEtag;
    return await put(BLOB_KEYS[kind], JSON.stringify(payload, null, 2), options);
  }

  ensureLocalDirs();
  const filePath = LOCAL_PATHS[kind];
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
  return { etag: null };
}

export async function getBooksState() {
  const { data } = await readStoreWithMeta('books');
  if (!data || !Array.isArray(data.books)) {
    throw new Error('بنية بيانات الكتب غير صالحة ولا يمكن تجاوزها تلقائيًا.');
  }
  return normalizeBooks(data);
}

export async function updateBooksState(mutator) {
  const runUpdate = () =>
    updateAtomicStore('books', normalizeBooks, mutator, 'تعارض متزامن أثناء تحديث سجل الكتب. أعد المحاولة.');
  return isBlobEnabled() ? runUpdate() : runWithStoreLock('books', runUpdate);
}

export async function saveBooksState(books) {
  const nextUpdatedAt = new Date().toISOString();
  const { state } = await updateBooksState(async (store) => {
    store.updatedAt = nextUpdatedAt;
    store.books = Array.isArray(books) ? books : [];
    return { result: true };
  });
  return state;
}

function normalizeTelemetry(tel) {
  const rawCounters = tel?.counters && typeof tel.counters === 'object' ? tel.counters : {};
  const counters = {};
  for (const [k, v] of Object.entries(rawCounters)) {
    if (v && typeof v === 'object') {
      counters[k] = {
        views: Number.isFinite(Number(v.views)) ? Math.max(0, Number(v.views)) : 0,
        download_pdf: Number.isFinite(Number(v.download_pdf)) ? Math.max(0, Number(v.download_pdf)) : 0,
        copy_citation: Number.isFinite(Number(v.copy_citation)) ? Math.max(0, Number(v.copy_citation)) : 0,
        print: Number.isFinite(Number(v.print)) ? Math.max(0, Number(v.print)) : 0,
      };
    }
  }
  return { counters };
}

function normalizeAudit(audit) {
  return {
    activity: Array.isArray(audit?.activity) ? audit.activity.slice(0, 200) : [],
  };
}

export async function getTelemetryState() {
  const { data } = await readStoreWithMeta('telemetry');
  return normalizeTelemetry(data);
}

export async function getAuditTrailState() {
  const { data } = await readStoreWithMeta('audit');
  return normalizeAudit(data);
}

export async function saveAuditTrailState(audit) {
  const next = normalizeAudit(audit);
  const runSave = () =>
    updateAtomicStore(
      'audit',
      normalizeAudit,
      async (state) => {
        state.activity = next.activity;
        return { result: true };
      },
      'تعارض متزامن أثناء تحديث سجل التدقيق.'
    );
  await (isBlobEnabled() ? runSave() : runWithStoreLock('audit', runSave));
  return next;
}

export async function saveTelemetryState(tel) {
  const next = normalizeTelemetry(tel);
  const runSave = () =>
    updateAtomicStore(
      'telemetry',
      normalizeTelemetry,
      async (state) => {
        state.counters = next.counters;
        return { result: true };
      },
      'تعارض متزامن أثناء تحديث إحصاءات القراءة.'
    );
  await (isBlobEnabled() ? runSave() : runWithStoreLock('telemetry', runSave));
  return next;
}

async function updateAtomicStore(kind, normalizer, mutator, conflictMessage) {
  const maxAttempts = 5;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const { data, etag } = await readStoreWithMeta(kind, { preferHeadEtag: attempt > 0 });
    const state = normalizer(data);
    const outcome = await mutator(state);
    if (outcome && outcome.abort) {
      return outcome;
    }
    try {
      await writeStoreWithEtag(kind, state, etag);
      return { state, result: outcome?.result };
    } catch (err) {
      if (isEtagConflictError(err) && attempt < maxAttempts - 1) {
        await new Promise((r) => setTimeout(r, 25 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }
  throw new Error(conflictMessage);
}

// Atomic Compare-And-Swap update for telemetry counters (ETag ifMatch on Blob, serialized queue locally)
export async function updateTelemetryState(mutator) {
  const runUpdate = () =>
    updateAtomicStore('telemetry', normalizeTelemetry, mutator, 'تعارض متزامن أثناء تحديث إحصاءات القراءة.');
  return isBlobEnabled() ? runUpdate() : runWithStoreLock('telemetry', runUpdate);
}

// Atomic Compare-And-Swap update for separated security/admin audit trail (unreachable from public counter endpoint)
export async function updateAuditState(mutator) {
  if (String(process.env.APP_MODE || '').toLowerCase() === 'public') {
    throw new Error('وضع الواجهة العامة غير مخوّل للكتابة في سجل التدقيق.');
  }
  const runUpdate = () =>
    updateAtomicStore('audit', normalizeAudit, mutator, 'تعارض متزامن أثناء تحديث سجل التدقيق.');
  return isBlobEnabled() ? runUpdate() : runWithStoreLock('audit', runUpdate);
}

export async function appendActivity(entry) {
  const { state } = await updateAuditState(async (audit) => {
    audit.activity.unshift({
      id: `evt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      ...entry,
    });
    audit.activity = audit.activity.slice(0, 200);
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
  const runUpdate = () =>
    updateAtomicStore('security', normalizeSecurity, mutator, 'تعارض متزامن أثناء تحديث سجل الأمان. أعد المحاولة.');
  return isBlobEnabled() ? runUpdate() : runWithStoreLock('security', runUpdate);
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

export function isValidPdfFilename(filename) {
  const safeName = path.basename(String(filename || ''));
  return /^[a-zA-Z0-9][a-zA-Z0-9._-]*\.pdf$/i.test(safeName) ? safeName : null;
}

export async function saveUploadedPdf(filename, buffer) {
  const safeName = isValidPdfFilename(filename);
  if (!safeName) throw new Error('اسم ملف PDF غير صالح.');
  if (isBlobEnabled()) {
    await put(`saeedbooks/pdfs/${safeName}`, buffer, {
      access: 'private',
      allowOverwrite: true,
      addRandomSuffix: false,
      contentType: 'application/pdf',
      multipart: buffer.length > 4 * 1024 * 1024,
    });
    return `/api/pdfs/${encodeURIComponent(safeName)}`;
  }

  ensureLocalDirs();
  fs.writeFileSync(path.join(pdfsUploadsDir, safeName), buffer, { mode: 0o600 });
  return `/api/pdfs/${encodeURIComponent(safeName)}`;
}

export async function presignPdfUpload(filename, maxSizeBytes = 100 * 1024 * 1024) {
  const safeName = isValidPdfFilename(filename);
  if (!safeName) throw new Error('اسم ملف PDF غير صالح.');
  const blobKey = `saeedbooks/pdfs/${safeName}`;
  const validUntil = Date.now() + 10 * 60 * 1000;
  const token = await issueSignedToken({
    pathname: blobKey,
    operations: ['put'],
    allowedContentTypes: ['application/pdf'],
    maximumSizeInBytes: maxSizeBytes,
    validUntil,
  });
  const { presignedUrl } = await presignUrl(token, {
    operation: 'put',
    pathname: blobKey,
    access: 'private',
    allowedContentTypes: ['application/pdf'],
    maximumSizeInBytes: maxSizeBytes,
    addRandomSuffix: false,
    allowOverwrite: true,
    validUntil,
  });
  return { uploadUrl: presignedUrl, blobKey, safeName };
}

export async function verifyAndFinalizeUploadedPdf(filename, expectedMaxSize = 100 * 1024 * 1024) {
  const safeName = isValidPdfFilename(filename);
  if (!safeName) return { ok: false, reason: 'اسم ملف PDF غير صالح.' };
  const blobKey = `saeedbooks/pdfs/${safeName}`;
  const meta = await head(blobKey).catch(() => null);
  if (!meta || !meta.size || meta.size > expectedMaxSize) {
    return { ok: false, reason: 'لم يتم العثور على ملف PDF المرفوع أو حجمه يتجاوز الحد المسموح.' };
  }
  const token = await issueSignedToken({
    pathname: blobKey,
    operations: ['get'],
    validUntil: Date.now() + 2 * 60 * 1000,
  });
  const { presignedUrl } = await presignUrl(token, {
    operation: 'get',
    pathname: blobKey,
    access: 'private',
    validUntil: Date.now() + 2 * 60 * 1000,
  });
  const headSlice = await fetch(presignedUrl, { headers: { Range: 'bytes=0-7' } }).catch(() => null);
  let bytes = Buffer.alloc(0);
  if (headSlice?.ok && headSlice.body) {
    const reader = headSlice.body.getReader();
    try {
      while (bytes.length < 8) {
        const { done, value } = await reader.read();
        if (done || !value) break;
        bytes = Buffer.concat([bytes, Buffer.from(value)]);
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
  }
  if (bytes.length < 5 || bytes.subarray(0, 5).toString('ascii') !== '%PDF-') {
    await del(blobKey).catch(() => {});
    return { ok: false, reason: 'الملف المرفوع ليس مستند PDF حقيقيًا (%PDF-)؛ تم رفضه وحذفه تلقائيًا.' };
  }
  return { ok: true, size: meta.size, url: `/api/pdfs/${encodeURIComponent(safeName)}` };
}

export async function getPdfPresignedDownloadUrl(filename) {
  const safeName = isValidPdfFilename(filename);
  if (!safeName || !isBlobEnabled()) return null;
  const blobKey = `saeedbooks/pdfs/${safeName}`;
  const meta = await head(blobKey).catch(() => null);
  if (!meta) return null;
  const validUntil = Date.now() + 5 * 60 * 1000;
  const token = await issueSignedToken({
    pathname: blobKey,
    operations: ['get'],
    validUntil,
  });
  const { presignedUrl } = await presignUrl(token, {
    operation: 'get',
    pathname: blobKey,
    access: 'private',
    validUntil,
  });
  return { url: presignedUrl, size: meta.size, safeName };
}

export function readLocalUploadedPdf(filename) {
  const safeName = isValidPdfFilename(filename);
  if (!safeName) return null;
  for (const dir of [pdfsUploadsDir, pdfsStaticDir]) {
    const target = path.join(dir, safeName);
    if (fs.existsSync(target) && fs.statSync(target).isFile()) {
      return { buffer: fs.readFileSync(target), safeName };
    }
  }
  return null;
}
