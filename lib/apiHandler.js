import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  appendActivity,
  getAuditTrailState,
  getBooksState,
  getPdfPresignedDownloadUrl,
  getSecurityState,
  getTelemetryState,
  isBlobEnabled,
  loadSeedBooks,
  presignPdfUpload,
  readLocalUploadedPdf,
  readUploadedCover,
  saveAuditTrailState,
  saveBooksState,
  saveTelemetryState,
  saveUploadedCover,
  saveUploadedPdf,
  updateBooksState,
  updateTelemetryState,
  verifyAndFinalizeUploadedPdf,
} from './storage.js';
import {
  canonicalRequestTarget,
  checkRateLimit,
  checkTelemetryRateLimit,
  clearLoginFailures,
  clearSessionCookies,
  consumeInviteAndBindDevice,
  createSessionCookies,
  createSingleUseInvite,
  getClientIp,
  getGateEntrySlug,
  getOwnerConfig,
  inspectInviteToken,
  isAuthConfigured,
  isEdgeShieldAuthorized,
  isGateRequired,
  isSafeCoverRef,
  isSafePdfRef,
  isTotpEnabled,
  issueAuthChallenge,
  maskIp,
  recordLoginFailure,
  revokeAllSessions,
  revokeDeviceById,
  revokePendingInviteByJti,
  revokeSessionToken,
  safeEqualString,
  signPayload,
  stealthNotFoundResponse,
  validateImageMagicBytes,
  validatePdfMagicBytes,
  verifyAndConsumeOwnerTotp,
  verifyAuthorizedSession,
  verifyGateCookie,
  verifyPasswordScryptAsync,
  verifyRequestSessionStateless,
  verifySameOriginAndCsrf,
  verifySignedPayload,
  verifyTotpStep,
} from './security.js';

const __filename = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(__filename), '..');

class ClientInputError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
    this.safePublicMessage = message;
  }
}

const VALID_STATUSES = new Set(['published', 'draft', 'archived']);
const VALID_EVENTS = new Set(['view', 'download_pdf', 'copy_citation', 'print']);
const SEED_LEGACY_PDF_URLS = Object.freeze({
  'Book1.pdf': 'https://alsaeeduni.edu.ye/images/pdf/Book1.pdf',
  'Book2.pdf': 'https://alsaeeduni.edu.ye/images/pdf/Book2.pdf',
  'Book3.pdf': 'https://alsaeeduni.edu.ye/images/pdf/Book3.pdf',
  'Book4.pdf': 'https://alsaeeduni.edu.ye/images/pdf/Book4.pdf',
  'Book5.pdf': 'https://alsaeeduni.edu.ye/images/pdf/Book5.pdf',
  'Book6.pdf': 'https://alsaeeduni.edu.ye/images/pdf/Book6.pdf',
  'Book7.pdf': 'https://alsaeeduni.edu.ye/images/pdf/Book7.pdf',
  'Book8.pdf': 'https://alsaeeduni.edu.ye/images/pdf/Book8.pdf',
  'Book9.pdf': 'https://alsaeeduni.edu.ye/images/pdf/Book9.pdf',
});
const inflightSeedMigrations = new Map();

async function fetchSeedChunk(sourceUrl, start, end, attempt = 1) {
  try {
    const res = await fetch(sourceUrl, {
      headers: {
        Range: `bytes=${start}-${end}`,
        'User-Agent': 'Mozilla/5.0 (compatible; AlSaeedCatalogMigrator/1.0)',
        Accept: 'application/pdf,*/*',
      },
      signal: AbortSignal.timeout(9000),
    });
    if (res.status !== 206 && res.status !== 200) {
      throw new Error(`HTTP_${res.status}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    const expected = end - start + 1;
    if (res.status === 200 && start === 0 && buf.length >= expected) {
      return buf.subarray(0, expected);
    }
    if (buf.length !== expected) {
      throw new Error('SHORT_RANGE');
    }
    return buf;
  } catch (err) {
    if (attempt >= 5) throw err;
    await new Promise((r) => setTimeout(r, 150 * attempt));
    return fetchSeedChunk(sourceUrl, start, end, attempt + 1);
  }
}

async function migrateLegacySeedPdfIfMissing(safeName) {
  if (!Object.hasOwn(SEED_LEGACY_PDF_URLS, safeName)) return null;
  if (inflightSeedMigrations.has(safeName)) {
    return inflightSeedMigrations.get(safeName);
  }
  const sourceUrl = SEED_LEGACY_PDF_URLS[safeName];
  const task = (async () => {
    const headRes = await fetch(sourceUrl, {
      method: 'HEAD',
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(10000),
    });
    if (!headRes.ok) return null;
    const totalSize = Number(headRes.headers.get('content-length') || 0);
    if (!Number.isFinite(totalSize) || totalSize <= 0 || totalSize > 40 * 1024 * 1024) {
      return null;
    }

    const chunkSize = 28672;
    const ranges = [];
    for (let s = 0; s < totalSize; s += chunkSize) {
      ranges.push([s, Math.min(totalSize - 1, s + chunkSize - 1)]);
    }
    const parts = new Array(ranges.length);
    let cursor = 0;
    const concurrency = 18;

    async function worker() {
      while (cursor < ranges.length) {
        const idx = cursor++;
        const [start, end] = ranges[idx];
        parts[idx] = await fetchSeedChunk(sourceUrl, start, end);
      }
    }

    await Promise.all(Array.from({ length: Math.min(concurrency, ranges.length) }, () => worker()));
    const full = Buffer.concat(parts);
    if (full.length !== totalSize || !validatePdfMagicBytes(full)) {
      return null;
    }
    await saveUploadedPdf(safeName, full);
    return getPdfPresignedDownloadUrl(safeName);
  })()
    .catch(() => null)
    .finally(() => {
      inflightSeedMigrations.delete(safeName);
    });

  inflightSeedMigrations.set(safeName, task);
  return task;
}

function getAppMode() {
  return (process.env.APP_MODE || 'both').trim().toLowerCase();
}

function escapeHtmlAttr(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isProvisionalIdentifier(val) {
  const str = String(val || '').trim();
  if (!str) return true;
  return str.startsWith('10.0000/') || /^2958-000\d$/i.test(str);
}

function normalizePdfRefForStorage(val) {
  const raw = String(val || '').trim();
  if (!raw) return '';
  if (/^\/api\/pdfs\/[a-zA-Z0-9._-]+\.pdf$/i.test(raw)) return raw;
  if (/^\/pdfs\/[a-zA-Z0-9._-]+\.pdf$/i.test(raw)) return `/api${raw}`;
  if (/^[a-zA-Z0-9][a-zA-Z0-9._-]*\.pdf$/i.test(raw)) return `/api/pdfs/${raw}`;
  return '';
}

function stripPublicMetadata(book) {
  const { isOfficial, createdAt, updatedAt, status, recordCode, privateNotes, pdfOriginalName, pdfSize, doi, issn, pdf, ...rest } = book;
  return {
    ...rest,
    ...(doi && !isProvisionalIdentifier(doi) ? { doi } : {}),
    ...(issn && !isProvisionalIdentifier(issn) ? { issn } : {}),
    pdf: normalizePdfRefForStorage(pdf),
  };
}

function resolveUniversityPublicUrl() {
  return (process.env.UNIVERSITY_PUBLIC_URL || 'https://alsaeeduni.edu.ye').trim().replace(/\/+$/, '');
}

function resolvePublicBaseOrigin(request, urlObj) {
  const reqHost = urlObj.hostname.toLowerCase();
  if (reqHost === 'alsaeeduni.edu.ye' || reqHost === 'www.alsaeeduni.edu.ye' || reqHost.endsWith('.alsaeeduni.edu.ye')) {
    return urlObj.origin;
  }
  const envPublic = (process.env.PUBLIC_CATALOG_URL || '').trim().replace(/\/+$/, '');
  if (envPublic && /^https?:\/\//i.test(envPublic)) return envPublic;
  const eh = (request.headers.get('x-edge-host') || '').trim();
  if (eh && isEdgeShieldAuthorized(request) && /^[a-z0-9.-]+(:\d{1,5})?$/i.test(eh)) {
    return `https://${eh}`;
  }
  return urlObj.origin;
}

function resolveAdminPublicOrigin(request, urlObj) {
  const allowed = String(process.env.ALLOWED_ADMIN_ORIGIN || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)[0];
  if (allowed && /^https?:\/\//i.test(allowed)) return allowed.replace(/\/+$/, '');
  const eh = (request.headers.get('x-edge-host') || '').trim();
  if (eh && isEdgeShieldAuthorized(request) && /^[a-z0-9.-]+(:\d{1,5})?$/i.test(eh)) {
    return `https://${eh}`;
  }
  return urlObj.origin;
}

function buildBookSsrHtml(request, urlObj, book) {
  const distHtml = path.join(root, 'dist', 'index.html');
  const srcHtml = path.join(root, 'index.html');
  const htmlPath = fs.existsSync(distHtml) ? distHtml : srcHtml;
  if (!fs.existsSync(htmlPath)) return null;

  let html = fs.readFileSync(htmlPath, 'utf8');
  if (!book) return html;

  const origin = resolvePublicBaseOrigin(request, urlObj);
  const canonicalUrl = `${origin}/books/${encodeURIComponent(book.id)}`;
  const rawCover = isSafeCoverRef(book.cover) ? String(book.cover || '/covers/book1.png').trim() : '/covers/book1.png';
  const coverUrl = /^https?:\/\//i.test(rawCover) ? rawCover : `${origin}${rawCover.startsWith('/') ? '' : '/'}${rawCover}`;
  const normPdf = normalizePdfRefForStorage(book.pdf);
  const pdfUrl = normPdf ? `${origin}${normPdf}` : '';
  const summary = String(book.summary || `${book.title} — ${book.authors}`).slice(0, 220);
  const doiClean = String(book.doi || '').trim();
  const hasRealDoi = doiClean && !doiClean.startsWith('10.0000/');
  const isEn = /^english$/i.test(String(book.language || '').trim());
  const authors = splitAuthors(book.authors);

  const metaTags = [
    `<title>${escapeHtmlAttr(book.title)} | دار جامعة السعيد للطباعة والنشر</title>`,
    `<link rel="canonical" href="${escapeHtmlAttr(canonicalUrl)}" />`,
    `<meta name="description" content="${escapeHtmlAttr(summary)}" />`,
    `<meta property="og:type" content="book" />`,
    `<meta property="og:site_name" content="دار جامعة السعيد للطباعة والنشر" />`,
    `<meta property="og:title" content="${escapeHtmlAttr(book.title)}" />`,
    `<meta property="og:description" content="${escapeHtmlAttr(summary)}" />`,
    `<meta property="og:url" content="${escapeHtmlAttr(canonicalUrl)}" />`,
    `<meta property="og:image" content="${escapeHtmlAttr(coverUrl)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${escapeHtmlAttr(book.title)}" />`,
    `<meta name="twitter:description" content="${escapeHtmlAttr(summary)}" />`,
    `<meta name="twitter:image" content="${escapeHtmlAttr(coverUrl)}" />`,
    `<meta name="citation_title" content="${escapeHtmlAttr(book.title)}" />`,
    ...authors.map((a) => `<meta name="citation_author" content="${escapeHtmlAttr(a)}" />`),
    `<meta name="citation_publication_date" content="${escapeHtmlAttr(book.year || '2026')}" />`,
    `<meta name="citation_publisher" content="${escapeHtmlAttr(isEn ? 'Al-Saeed University Publishing House' : 'دار جامعة السعيد للطباعة والنشر')}" />`,
    `<meta name="citation_language" content="${isEn ? 'en' : 'ar'}" />`,
    pdfUrl ? `<meta name="citation_pdf_url" content="${escapeHtmlAttr(pdfUrl)}" />` : '',
    hasRealDoi ? `<meta name="citation_doi" content="${escapeHtmlAttr(doiClean)}" />` : '',
    `<script type="application/ld+json">${JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'Book',
      name: book.title,
      author: authors.map((name) => ({ '@type': 'Person', name })),
      datePublished: book.year,
      inLanguage: isEn ? 'en' : 'ar',
      publisher: {
        '@type': 'Organization',
        name: 'دار جامعة السعيد للطباعة والنشر',
      },
      url: canonicalUrl,
      image: coverUrl,
      description: book.summary || undefined,
      ...(hasRealDoi ? { identifier: `https://doi.org/${doiClean}` } : {}),
    }).replace(/</g, '\\u003c')}</script>`,
  ]
    .filter(Boolean)
    .join('\n    ');

  const coInsParts = [
    'url_ver=Z39.88-2004',
    'ctx_ver=Z39.88-2004',
    'rft_val_fmt=info:ofi/fmt:kev:mtx:book',
    `rft.btitle=${encodeURIComponent(book.title || '')}`,
    ...authors.map((a) => `rft.au=${encodeURIComponent(a)}`),
    `rft.date=${encodeURIComponent(book.year || '')}`,
    `rft.pub=${encodeURIComponent(isEn ? 'Al-Saeed University Publishing House' : 'دار جامعة السعيد للطباعة والنشر')}`,
  ];
  const coinsSpan = `<span class="Z3988" title="${escapeHtmlAttr(coInsParts.join('&'))}" hidden></span>`;

  html = html.replace(/<meta\s+(?:name="description"|property="og:[^"]*"|name="twitter:[^"]*")[^>]*>\s*/gi, '');
  html = html.replace(/<link\s+rel="canonical"[^>]*>\s*/gi, '');
  html = html.replace(/<title>[\s\S]*?<\/title>/i, () => metaTags);
  html = html.replace(/<\/body>/i, () => `    ${coinsSpan}\n  </body>`);
  return html;
}

function parsePageCount(pagesStr) {
  const match = String(pagesStr || '').match(/\d+/);
  return match ? Number(match[0]) : 0;
}

function splitAuthors(str) {
  return String(str || '')
    .split(/[،,&]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function computeCompleteness(book) {
  const checks = {
    cover: Boolean(String(book.cover || '').trim()),
    pdf: Boolean(String(book.pdf || '').trim()),
    doi: Boolean(String(book.doi || '').trim()),
    issn: Boolean(String(book.issn || '').trim()),
    summary: Boolean(String(book.summary || '').trim()),
    keywords: Boolean(String(book.keywords || '').trim()),
    authors: Boolean(String(book.authors || '').trim()),
  };
  const passed = Object.values(checks).filter(Boolean).length;
  const total = Object.keys(checks).length;
  return { checks, passed, total, percent: Math.round((passed / total) * 100) };
}

function computeStats(books, telemetry) {
  const published = books.filter((b) => b.status === 'published');
  const draft = books.filter((b) => b.status === 'draft');
  const archived = books.filter((b) => b.status === 'archived');
  const totalPages = published.reduce((acc, b) => acc + parsePageCount(b.pages), 0);
  const fieldsMap = new Map();
  const authorsSet = new Set();

  for (const book of books) {
    const f = String(book.field || 'غير مصنف').trim();
    const cur = fieldsMap.get(f) || { field: f, total: 0, published: 0, pages: 0 };
    cur.total += 1;
    if (book.status === 'published') {
      cur.published += 1;
      cur.pages += parsePageCount(book.pages);
    }
    fieldsMap.set(f, cur);
    for (const a of splitAuthors(book.authors)) authorsSet.add(a);
    if (book.translator) {
      for (const t of splitAuthors(book.translator)) authorsSet.add(t);
    }
  }

  const scores = books.map((b) => computeCompleteness(b).percent);
  const avgCompleteness = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : 0;

  let views = 0;
  let download_pdf = 0;
  let copy_citation = 0;
  let print = 0;
  for (const c of Object.values(telemetry.counters || {})) {
    views += Number(c.views || 0);
    download_pdf += Number(c.download_pdf || 0);
    copy_citation += Number(c.copy_citation || 0);
    print += Number(c.print || 0);
  }

  return {
    totalBooks: books.length,
    publishedBooks: published.length,
    draftBooks: draft.length,
    archivedBooks: archived.length,
    totalPages,
    topicsCount: fieldsMap.size,
    authorsCount: authorsSet.size,
    avgCompleteness,
    byField: Array.from(fieldsMap.values()).sort((a, b) => b.total - a.total),
    interactions: {
      views,
      download_pdf,
      copy_citation,
      print,
      total: views + download_pdf + copy_citation + print,
    },
  };
}

const RESERVED_BOOK_SLUGS = new Set(['reset', 'new', 'all', 'export', 'search']);

function slugifyId(input, existingIds) {
  let base = String(input || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  if (!base || RESERVED_BOOK_SLUGS.has(base)) base = `book-${Date.now().toString(36)}`;
  let candidate = base;
  let counter = 2;
  while (existingIds.has(candidate) || RESERVED_BOOK_SLUGS.has(candidate)) {
    candidate = `${base}-${counter}`;
    counter += 1;
  }
  return candidate;
}

function nextRecordCode(books) {
  let maxNum = 0;
  for (const b of books) {
    const m = String(b.recordCode || '').match(/(\d+)$/);
    if (m) maxNum = Math.max(maxNum, Number(m[1]));
  }
  return `SPPH-${String(maxNum + 1).padStart(3, '0')}`;
}

function cleanText(val, maxLen = 400, { allowNewlines = false } = {}) {
  let str = String(val ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  if (!allowNewlines) {
    str = str.replace(/[\r\n\t]+/g, ' ');
  } else {
    str = str.replace(/\r\n?/g, '\n');
  }
  return str.trim().slice(0, maxLen);
}

function safeDecodeSegment(raw) {
  try {
    const decoded = decodeURIComponent(String(raw || ''));
    if (!decoded || decoded.includes('..') || decoded.includes('/') || decoded.includes('\\') || /[\u0000-\u001f\u007f]/.test(decoded)) {
      throw new ClientInputError('معرّف المسار غير صالح.', 400);
    }
    return decoded;
  } catch (err) {
    if (err instanceof ClientInputError) throw err;
    throw new ClientInputError('صيغة عنوان URI غير صالحة.', 400);
  }
}

function sanitizeBookInput(body, existingBook = null, books = []) {
  const title = cleanText(body.title ?? existingBook?.title ?? '', 300);
  const authors = cleanText(body.authors ?? existingBook?.authors ?? '', 400);
  const field = cleanText(body.field ?? existingBook?.field ?? '', 180);
  const year = cleanText(body.year ?? existingBook?.year ?? '2026', 8);

  if (!title) return { error: 'عنوان الكتاب مطلوب.' };
  if (!authors) return { error: 'اسم المؤلف أو المؤلفين مطلوب.' };
  if (!field) return { error: 'المجال العلمي مطلوب.' };
  if (!/^\d{4}$/.test(year)) return { error: 'سنة النشر يجب أن تتكون من 4 أرقام (مثل 2026).' };

  const cover = cleanText(body.cover ?? existingBook?.cover ?? '/covers/book1.png', 500) || '/covers/book1.png';
  const rawPdf = cleanText(body.pdf ?? existingBook?.pdf ?? '', 500);
  if (!isSafeCoverRef(cover)) return { error: 'رابط الغلاف غير صالح أو غير مسموح به.' };
  if (!isSafePdfRef(rawPdf)) return { error: 'يرجى إرفاق ملف الكتاب بصيغة PDF فقط (الروابط الخارجية غير مسموح بها).' };
  const pdf = normalizePdfRefForStorage(rawPdf);

  const statusRaw = cleanText(body.status ?? existingBook?.status ?? 'published', 30);
  const status = VALID_STATUSES.has(statusRaw) ? statusRaw : 'published';
  const existingIds = new Set(books.map((b) => b.id));
  const id = existingBook ? existingBook.id : slugifyId(body.id || title, existingIds);
  const recordCode = existingBook
    ? cleanText(body.recordCode ?? existingBook.recordCode ?? '', 40) || existingBook.recordCode
    : cleanText(body.recordCode || '', 40) || nextRecordCode(books);

  const arabicVal = cleanText(body.arabic ?? existingBook?.arabic ?? '', 300);
  const translatorVal = cleanText(body.translator ?? existingBook?.translator ?? '', 250);

  return {
    book: {
      id,
      recordCode,
      title,
      ...(arabicVal ? { arabic: arabicVal } : {}),
      cover,
      authors,
      ...(translatorVal ? { translator: translatorVal } : {}),
      year,
      edition: cleanText(body.edition ?? existingBook?.edition ?? 'الأولى', 60) || 'الأولى',
      pages: cleanText(body.pages ?? existingBook?.pages ?? '—', 40) || '—',
      language: cleanText(body.language ?? existingBook?.language ?? 'العربية', 60) || 'العربية',
      field,
      pdf,
      doi: cleanText(body.doi ?? existingBook?.doi ?? '', 200),
      issn: cleanText(body.issn ?? existingBook?.issn ?? '', 80),
      summary: cleanText(body.summary ?? existingBook?.summary ?? '', 4000, { allowNewlines: true }),
      keywords: cleanText(body.keywords ?? existingBook?.keywords ?? '', 500),
      status,
      isOfficial: existingBook ? Boolean(existingBook.isOfficial) : false,
      createdAt: existingBook?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  };
}

function escapeCsvCell(val) {
  let str = String(val ?? '').replace(/\u0000/g, '');
  if (/^\s*[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
  return str;
}

function buildCsv(books) {
  const headers = [
    'رمز السجل', 'المعرف', 'الحالة', 'العنوان', 'العنوان بالعربية', 'المؤلفون',
    'الترجمة', 'سنة النشر', 'الطبعة', 'الصفحات', 'اللغة', 'المجال', 'DOI', 'ISSN', 'ملف PDF', 'الكلمات المفتاحية',
  ];
  const rows = books.map((b) =>
    [
      b.recordCode || '', b.id, b.status, b.title, b.arabic || '', b.authors,
      b.translator || '', b.year, b.edition, b.pages, b.language, b.field,
      b.doi || '', b.issn || '', b.pdf || '', b.keywords || '',
    ].map(escapeCsvCell).join(',')
  );
  return `\uFEFF${headers.map(escapeCsvCell).join(',')}\r\n${rows.join('\r\n')}`;
}

function escapeBibtexVal(val) {
  return String(val ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\\/g, '\\textbackslash ')
    .replace(/([{}%$&#_~^])/g, '\\$1')
    .trim();
}

function buildBibtex(books) {
  return books
    .map((b) => {
      const key = String(b.id || 'book').replace(/[^a-zA-Z0-9_-]/g, '') || 'book';
      return [
        `@book{${key},`,
        `  title = {${escapeBibtexVal(b.title)}},`,
        `  author = {${escapeBibtexVal(b.authors)}},`,
        `  year = {${escapeBibtexVal(b.year)}},`,
        `  publisher = {دار جامعة السعيد للطباعة والنشر},`,
        b.edition ? `  edition = {${escapeBibtexVal(b.edition)}},` : null,
        b.doi ? `  doi = {${escapeBibtexVal(b.doi)}},` : null,
        b.issn ? `  issn = {${escapeBibtexVal(b.issn)}},` : null,
        b.keywords ? `  keywords = {${escapeBibtexVal(b.keywords)}},` : null,
        `}`,
      ].filter(Boolean).join('\n');
    })
    .join('\n\n');
}

function jsonResponse(data, status = 200, extraHeaders = {}, cookies = []) {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex, nofollow, noarchive',
    ...extraHeaders,
  });
  for (const c of cookies) headers.append('Set-Cookie', c);
  return new Response(JSON.stringify(data), { status, headers });
}

async function readRawBodyLimited(request, maxBytes = 5 * 1024 * 1024) {
  const lenHeader = Number(request.headers.get('content-length') || 0);
  if (lenHeader > maxBytes) throw new ClientInputError('حجم الطلب يتجاوز الحد المسموح.', 413);
  if (!request.body || typeof request.body.getReader !== 'function') {
    const raw = await request.text();
    if (Buffer.byteLength(raw, 'utf8') > maxBytes) throw new ClientInputError('حجم الطلب يتجاوز الحد المسموح.', 413);
    return raw;
  }
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new ClientInputError('حجم الطلب يتجاوز الحد المسموح.', 413);
        }
        chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
      }
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString('utf8');
}

function parseSafeJsonText(raw, maxBytes = 5 * 1024 * 1024) {
  if (Buffer.byteLength(String(raw || ''), 'utf8') > maxBytes) {
    throw new ClientInputError('حجم الطلب يتجاوز الحد المسموح.', 413);
  }
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw, (key, value) => {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') return undefined;
      return value;
    });
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('INVALID_SHAPE');
    }
    return parsed;
  } catch {
    throw new ClientInputError('صيغة JSON غير صالحة.', 400);
  }
}

async function readJsonBody(request, maxBytes = 5 * 1024 * 1024) {
  const raw = await readRawBodyLimited(request, maxBytes);
  return parseSafeJsonText(raw, maxBytes);
}

export async function handleApiWebRequest(request, overridePathname = null) {
  const urlObj = new URL(request.url);
  const pathname = overridePathname || urlObj.pathname;
  const method = (request.method || 'GET').toUpperCase();
  const appMode = getAppMode();

  try {
    if (appMode === 'admin' && !isEdgeShieldAuthorized(request)) {
      return stealthNotFoundResponse();
    }

    if (method === 'GET' && pathname === '/api/robots') {
      const robots =
        appMode === 'admin'
          ? 'User-agent: *\nDisallow: /\n'
          : 'User-agent: *\nDisallow: /api/\n';
      return new Response(robots, {
        status: 200,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }

    if (method === 'GET' && pathname === '/api/sitemap') {
      if (appMode === 'admin') return stealthNotFoundResponse();
      const db = await getBooksState();
      const origin = resolvePublicBaseOrigin(request, urlObj);
      const published = db.books.filter((b) => b.status === 'published');
      const urls = [
        `<url><loc>${escapeHtmlAttr(`${origin}/`)}</loc><changefreq>weekly</changefreq><priority>1.0</priority></url>`,
        ...published.map(
          (b) =>
            `<url><loc>${escapeHtmlAttr(`${origin}/books/${encodeURIComponent(b.id)}`)}</loc><lastmod>${escapeHtmlAttr(
              String(b.updatedAt || db.updatedAt || new Date().toISOString()).slice(0, 10)
            )}</lastmod><changefreq>monthly</changefreq><priority>0.8</priority></url>`
        ),
      ].join('');
      return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`, {
        status: 200,
        headers: {
          'Content-Type': 'application/xml; charset=utf-8',
          'Cache-Control': 'public, max-age=300, s-maxage=900, stale-while-revalidate=3600',
        },
      });
    }

    if (method === 'GET' && pathname === '/api/book-page') {
      if (appMode === 'admin') return stealthNotFoundResponse();
      const slug = (urlObj.searchParams.get('slug') || '').trim();
      const db = await getBooksState();
      const book = db.books.find((b) => b.id === slug && b.status === 'published') || null;
      const html = buildBookSsrHtml(request, urlObj, book);
      if (!html) return stealthNotFoundResponse();
      return new Response(html, {
        status: book ? 200 : 404,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': book ? 'public, max-age=60, s-maxage=300, stale-while-revalidate=3600' : 'no-store',
        },
      });
    }

    if (method === 'GET' && pathname === '/api/health') {
      if (appMode !== 'admin') {
        return jsonResponse({ ok: true });
      }
      const check = await verifyAuthorizedSession(request, { requireDeviceProof: false });
      if (!check.ok) return stealthNotFoundResponse();
      const db = await getBooksState();
      return jsonResponse({
        ok: true,
        mode: appMode,
        storage: isBlobEnabled() ? 'vercel-blob-private' : 'local-fs',
        booksCount: db.books.length,
        publishedCount: db.books.filter((b) => b.status === 'published').length,
        updatedAt: db.updatedAt,
      });
    }

    if (method === 'GET' && pathname.startsWith('/api/covers/')) {
      if (appMode === 'admin' && isGateRequired()) {
        const gated = verifyGateCookie(request) || (await verifyAuthorizedSession(request, { requireDeviceProof: false })).ok;
        if (!gated) return stealthNotFoundResponse();
      }
      const name = safeDecodeSegment(pathname.slice('/api/covers/'.length));
      const coverData = await readUploadedCover(name);
      if (!coverData) return jsonResponse({ error: 'الغلاف غير موجود.' }, 404);
      return new Response(coverData.buffer, {
        status: 200,
        headers: {
          'Content-Type': coverData.contentType,
          'Cache-Control': appMode === 'admin' ? 'private, max-age=3600' : 'public, max-age=86400',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; sandbox",
        },
      });
    }

    if ((method === 'GET' || method === 'HEAD') && pathname.startsWith('/api/pdfs/')) {
      let authorizedAdmin = false;
      if (appMode !== 'public') {
        const sessOk = (await verifyAuthorizedSession(request, { requireDeviceProof: false })).ok;
        authorizedAdmin = sessOk;
        if (appMode === 'admin' && isGateRequired() && !verifyGateCookie(request) && !sessOk) {
          return stealthNotFoundResponse();
        }
      }
      const safeName = safeDecodeSegment(pathname.slice('/api/pdfs/'.length));
      if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*\.pdf$/i.test(safeName)) {
        return jsonResponse({ error: 'ملف PDF غير صالح.' }, 400);
      }

      if (appMode === 'public' || !authorizedAdmin) {
        const db = await getBooksState();
        const expectedRef = `/api/pdfs/${safeName}`;
        const matchesPublished = db.books.some(
          (b) => b.status === 'published' && normalizePdfRefForStorage(b.pdf).toLowerCase() === expectedRef.toLowerCase()
        );
        if (!matchesPublished) {
          return jsonResponse({ error: 'ملف الكتاب غير متاح.' }, 404);
        }
      }

      if (isBlobEnabled()) {
        let dl = await getPdfPresignedDownloadUrl(safeName);
        if (!dl?.url && Object.hasOwn(SEED_LEGACY_PDF_URLS, safeName)) {
          dl = await migrateLegacySeedPdfIfMissing(safeName);
        }
        if (dl?.url) {
          return new Response(null, {
            status: 302,
            headers: {
              Location: dl.url,
              'Cache-Control': 'no-store',
              'X-Robots-Tag': 'noindex, nofollow, noarchive',
              'X-Content-Type-Options': 'nosniff',
            },
          });
        }
      }

      const localPdf = readLocalUploadedPdf(safeName);
      if (!localPdf) {
        return jsonResponse({ error: 'ملف الكتاب PDF غير موجود حاليًا في الخادم.' }, 404);
      }
      return new Response(localPdf.buffer, {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="${localPdf.safeName}"`,
          'Cache-Control': appMode === 'admin' ? 'no-store' : 'public, max-age=3600',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; sandbox",
        },
      });
    }

    if (method === 'POST' && pathname === '/api/events') {
      if (appMode === 'admin') return stealthNotFoundResponse();
      if (!verifySameOriginAndCsrf(request, null)) {
        return jsonResponse({ error: 'مصدر الطلب غير مصرح به.' }, 403);
      }
      if (!checkTelemetryRateLimit(request)) {
        return jsonResponse({ error: 'تم تجاوز حد تسجيل الأحداث مؤقتًا.' }, 429);
      }
      const body = await readJsonBody(request, 16 * 1024);
      const type = String(body.type || '').trim();
      const bookId = String(body.bookId || '').trim();
      if (!VALID_EVENTS.has(type) || !bookId) return jsonResponse({ error: 'بيانات الحدث غير مكتملة.' }, 400);

      const db = await getBooksState();
      const book = db.books.find((b) => b.id === bookId && b.status === 'published');
      if (!book) return jsonResponse({ error: 'الكتاب غير موجود.' }, 404);

      await updateTelemetryState(async (tel) => {
        const current = tel.counters[bookId] || { views: 0, download_pdf: 0, copy_citation: 0, print: 0 };
        const key = type === 'view' ? 'views' : type;
        current[key] = Number(current[key] || 0) + 1;
        tel.counters[bookId] = current;
        return { result: true };
      });
      return jsonResponse({ ok: true });
    }

    if (method === 'GET' && pathname === '/api/books') {
      let authCheck = { ok: false, session: null };
      if (appMode !== 'public') {
        authCheck = await verifyAuthorizedSession(request, {
          requireDeviceProof: appMode === 'admin',
          requestPath: canonicalRequestTarget(request, '/api/books'),
        });
        if (!authCheck.ok && appMode === 'admin') {
          if (!verifyGateCookie(request)) return stealthNotFoundResponse();
          return jsonResponse({ error: 'غير مصرح. يرجى تسجيل الدخول أولًا.' }, 401);
        }
      }

      const session = authCheck.ok ? authCheck.session : null;
      const isAdmin = Boolean(session);
      const db = await getBooksState();
      const statusParam = isAdmin ? urlObj.searchParams.get('status') || 'all' : 'published';
      const q = (urlObj.searchParams.get('q') || '').trim().toLowerCase();

      let filtered = db.books;
      if (statusParam !== 'all') filtered = filtered.filter((b) => b.status === statusParam);
      if (q) {
        filtered = filtered.filter((b) =>
          `${b.title} ${b.arabic || ''} ${b.authors} ${b.translator || ''} ${b.field} ${b.keywords || ''} ${b.recordCode || ''}`
            .toLowerCase()
            .includes(q)
        );
      }

      if (!isAdmin) {
        return jsonResponse(
          {
            updatedAt: db.updatedAt,
            books: filtered.map(stripPublicMetadata),
          },
          200,
          { 'Cache-Control': 'public, max-age=60, s-maxage=300, stale-while-revalidate=3600' }
        );
      }

      const [tel, audit] = await Promise.all([getTelemetryState(), getAuditTrailState()]);
      const visibleActivity = session.role === 'owner'
        ? audit.activity.slice(0, 60)
        : audit.activity.filter((a) => !String(a.type || '').startsWith('security_')).slice(0, 30);

      const enriched = filtered.map((b) => ({
        ...b,
        completeness: computeCompleteness(b),
        metrics: tel.counters[b.id] || { views: 0, download_pdf: 0, copy_citation: 0, print: 0 },
      }));
      return jsonResponse({
        updatedAt: db.updatedAt,
        books: enriched,
        stats: computeStats(db.books, tel),
        activity: visibleActivity,
      });
    }

    if (method === 'GET' && pathname.startsWith('/api/books/')) {
      let authCheck = { ok: false, session: null };
      if (appMode !== 'public') {
        authCheck = await verifyAuthorizedSession(request, {
          requireDeviceProof: appMode === 'admin',
          requestPath: canonicalRequestTarget(request, pathname),
        });
        if (!authCheck.ok && appMode === 'admin') {
          if (!verifyGateCookie(request)) return stealthNotFoundResponse();
          return jsonResponse({ error: 'غير مصرح. يرجى تسجيل الدخول أولًا.' }, 401);
        }
      }
      const session = authCheck.ok ? authCheck.session : null;
      const id = safeDecodeSegment(pathname.slice('/api/books/'.length));
      const db = await getBooksState();
      const book = db.books.find((b) => b.id === id);
      if (!book || (!session && book.status !== 'published')) {
        return jsonResponse({ error: 'السجل غير موجود.' }, 404);
      }
      if (!session) {
        return jsonResponse(
          { book: stripPublicMetadata(book) },
          200,
          { 'Cache-Control': 'public, max-age=60, s-maxage=300, stale-while-revalidate=3600' }
        );
      }
      const tel = await getTelemetryState();
      return jsonResponse({
        book: {
          ...book,
          completeness: computeCompleteness(book),
          metrics: tel.counters[book.id] || { views: 0, download_pdf: 0, copy_citation: 0, print: 0 },
        },
      });
    }

    // Public catalog deployment blocks all auth and admin routes
    if (appMode === 'public') {
      return stealthNotFoundResponse();
    }

    // On admin-only mode, auth endpoints are invisible unless caller holds verified gate or session
    if (appMode === 'admin' && isGateRequired()) {
      const hasGateOrSession = verifyGateCookie(request) || Boolean(verifyRequestSessionStateless(request));
      if (!hasGateOrSession) return stealthNotFoundResponse();
    }

    // --- Authentication Endpoints ---
    if (method === 'GET' && pathname === '/api/auth/session') {
      const check = await verifyAuthorizedSession(request, { requireDeviceProof: false });
      const session = check.ok ? check.session : null;
      if (!session) {
        return jsonResponse({
          authenticated: false,
        });
      }
      return jsonResponse({
        authenticated: true,
        user: session.sub,
        role: session.role,
        deviceId: session.deviceId || null,
        csrfToken: session.csrf,
        totpRequired: isTotpEnabled(),
        publicUrl: (process.env.PUBLIC_CATALOG_URL || '/').trim() || '/',
        universityUrl: resolveUniversityPublicUrl(),
        storage: isBlobEnabled() ? 'vercel-blob-private' : 'local-fs',
      });
    }

    if (pathname === '/api/auth/challenge') {
      if (method !== 'POST') {
        return jsonResponse({ error: 'Method Not Allowed' }, 405, { Allow: 'POST' });
      }
      if (!verifySameOriginAndCsrf(request, null)) {
        return jsonResponse({ error: 'مصدر الطلب غير مصرح به.' }, 403);
      }
      const rate = await checkRateLimit(request, 'invite-token');
      if (!rate.allowed) {
        return jsonResponse(
          { error: 'تم تعليق المحاولات مؤقتًا للحماية.' },
          429,
          { 'Retry-After': String(rate.retryAfterSec) }
        );
      }
      const body = await readJsonBody(request, 16 * 1024);
      const inviteToken = String(body.invite || urlObj.searchParams.get('invite') || '').trim();
      const inviteMeta = inviteToken ? inspectInviteToken(inviteToken) : null;
      return jsonResponse({
        challenge: issueAuthChallenge(request),
        inviteMeta,
      });
    }

    if (method === 'POST' && pathname === '/api/auth/login') {
      if (!verifySameOriginAndCsrf(request, null)) {
        return jsonResponse({ error: 'مصدر الطلب غير مصرح به.' }, 403);
      }
      if (!isAuthConfigured()) {
        return jsonResponse({ error: 'إعدادات المصادقة غير مهيأة على الخادم.' }, 503);
      }

      const body = await readJsonBody(request, 16 * 1024);
      if (body.company || body.website) return jsonResponse({ error: 'طلب مرفوض.' }, 403);

      const username = String(body.username || '').trim();
      const password = String(body.password || '');
      const totpCode = String(body.totp || '').trim();

      const rate = await checkRateLimit(request, username);
      if (!rate.allowed) {
        return jsonResponse(
          { error: 'تم تعليق المحاولات مؤقتًا للحماية.' },
          429,
          { 'Retry-After': String(rate.retryAfterSec) }
        );
      }

      const ownerCfg = getOwnerConfig();
      const userOk = safeEqualString(username, ownerCfg.username);
      const passOk = await verifyPasswordScryptAsync(password, ownerCfg.passwordHash);
      const totpShape = verifyTotpStep(totpCode);

      if (!userOk || !passOk || !totpShape.ok) {
        await new Promise((r) => setTimeout(r, 250));
        await recordLoginFailure(request, rate.key, username, rate.ipKey);
        return jsonResponse({ error: 'اسم المستخدم أو كلمة المرور أو رمز التحقق غير صحيح.' }, 401);
      }

      const totpConsume = await verifyAndConsumeOwnerTotp(totpCode);
      if (!totpConsume.ok) {
        await new Promise((r) => setTimeout(r, 250));
        await recordLoginFailure(request, rate.key, username, rate.ipKey);
        return jsonResponse({ error: 'اسم المستخدم أو كلمة المرور أو رمز التحقق غير صحيح.' }, 401);
      }

      await clearLoginFailures(rate.key, rate.ipKey);
      const { csrf, cookies } = createSessionCookies(request, { username: ownerCfg.username, role: 'owner' });
      await appendActivity({
        type: 'security_owner_login',
        bookId: null,
        bookTitle: 'بوابة الأمان',
        message: `تسجيل دخول المالك (${maskIp(getClientIp(request))}).`,
        actor: ownerCfg.username,
      });

      return jsonResponse({ ok: true, user: ownerCfg.username, role: 'owner', csrfToken: csrf }, 200, {}, cookies);
    }

    if (method === 'POST' && pathname === '/api/auth/token-login') {
      if (!verifySameOriginAndCsrf(request, null)) {
        return jsonResponse({ error: 'مصدر الطلب غير مصرح به.' }, 403);
      }
      const body = await readJsonBody(request, 32 * 1024);
      const token = String(body.token || '').trim();
      const pin = String(body.pin || '').trim();
      const challenge = String(body.challenge || '').trim();
      const publicKeyJwk = body.publicKeyJwk;
      const signature = String(body.signature || '').trim();

      if (!token || !challenge || !publicKeyJwk || !signature) {
        return jsonResponse({ error: 'بيانات التحقق المشفرة للجهاز غير مكتملة.' }, 400);
      }

      const rate = await checkRateLimit(request, 'invite-token');
      if (!rate.allowed) {
        return jsonResponse(
          { error: 'تم تعليق المحاولات مؤقتًا للحماية.' },
          429,
          { 'Retry-After': String(rate.retryAfterSec) }
        );
      }

      const result = await consumeInviteAndBindDevice({
        token,
        pin,
        challenge,
        publicKeyJwk,
        signature,
        request,
      });

      if (!result.valid) {
        await new Promise((r) => setTimeout(r, 250));
        await recordLoginFailure(request, rate.key, 'invite-token', rate.ipKey);
        if (result.pinLocked) {
          await appendActivity({
            type: 'security_pin_locked',
            bookId: null,
            bookTitle: 'بوابة الأمان',
            message: `إتلاف تلقائي لرابط دعوة «${result.label || 'مدعو'}» بعد 5 محاولات PIN خاطئة (${maskIp(getClientIp(request))}).`,
            actor: 'نظام الحماية',
          });
        }
        return jsonResponse({ error: result.reason }, 401);
      }

      await clearLoginFailures(rate.key, rate.ipKey);
      const { csrf, cookies } = createSessionCookies(request, {
        username: result.label || 'محرر معتمد',
        role: 'operator',
        deviceId: result.deviceId,
        pubKeyThumbprint: result.pubKeyThumbprint,
      });

      await appendActivity({
        type: 'security_device_bound',
        bookId: null,
        bookTitle: 'بوابة الأمان',
        message: `ربط جهاز وحيد وتفعيل دخول لمرة واحدة «${result.label}» (${result.deviceId} · ${maskIp(getClientIp(request))}).`,
        actor: result.label,
      });

      return jsonResponse(
        { ok: true, user: result.label, role: 'operator', deviceId: result.deviceId, csrfToken: csrf },
        200,
        {},
        cookies
      );
    }

    // --- Protected Routes (Require Verified Session + Bound Device Proof + Body Hash + CSRF) ---
    const maxReqBytes = !isBlobEnabled() && pathname === '/api/upload-pdf' ? 50 * 1024 * 1024 : 5 * 1024 * 1024;
    const rawBody = method === 'GET' || method === 'HEAD' || method === 'OPTIONS' ? '' : await readRawBodyLimited(request, maxReqBytes);
    const authCheck = await verifyAuthorizedSession(request, {
      requireDeviceProof: true,
      requestPath: canonicalRequestTarget(request, pathname),
      bodyText: rawBody,
    });

    if (!authCheck.ok) {
      if (authCheck.reason === 'invalid_device_signature') {
        await appendActivity({
          type: 'security_tamper_alert',
          bookId: null,
          bookTitle: 'بوابة الأمان',
          message: `تنبيه: محاولة استخدام جلسة مقيدة بدون مفتاح الجهاز المعتمد (${authCheck.deviceId} · ${maskIp(getClientIp(request))}).`,
          actor: 'نظام الحماية',
        });
      }
      return jsonResponse(
        { error: 'جلسة غير مصرح بها أو تم إلغاء صلاحية هذا الجهاز.' },
        401,
        {},
        clearSessionCookies(request)
      );
    }

    const session = authCheck.session;
    if (!verifySameOriginAndCsrf(request, session)) {
      return jsonResponse({ error: 'تحقق الأمان (CSRF / Origin) مرفوض.' }, 403);
    }

    if (method === 'POST' && pathname === '/api/auth/logout') {
      await revokeSessionToken(session);
      await appendActivity({
        type: 'security_logout',
        bookId: null,
        bookTitle: 'بوابة الأمان',
        message: `تسجيل خروج آمن وإبطال رمز الجلسة على الخادم (${maskIp(getClientIp(request))}).`,
        actor: session.sub,
      });
      return jsonResponse({ ok: true }, 200, {}, clearSessionCookies(request));
    }

    // --- OWNER-ONLY ENDPOINTS (Operators strictly forbidden: 403) ---
    const isOwner = session.role === 'owner';

    if (method === 'GET' && pathname === '/api/auth/security-summary') {
      if (!isOwner) return jsonResponse({ error: 'هذا القسم مخصص للمالك فقط.' }, 403);
      const sec = await getSecurityState();
      const devices = Object.values(sec.boundDevices).sort((a, b) => (b.boundAt || '').localeCompare(a.boundAt || ''));
      const invites = Object.values(sec.issuedInvites).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      return jsonResponse({
        user: session.sub,
        role: session.role,
        appMode,
        storage: isBlobEnabled() ? 'vercel-blob-private' : 'local-fs',
        totpEnabled: isTotpEnabled(),
        devices,
        invites: invites.map(({ pinHash, ...safe }) => safe),
      });
    }

    if (method === 'POST' && pathname === '/api/auth/invite') {
      if (!isOwner) return jsonResponse({ error: 'فقط المالك يمكنه توليد روابط الدخول.' }, 403);
      const body = parseSafeJsonText(rawBody, 16 * 1024);
      const label = String(body.label || 'مسؤول جامعة السعيد').trim();
      const ttlMinutes = Number(body.ttlMinutes || 120);
      const pin = String(body.pin || '').trim();
      if (pin && (pin.length < 4 || pin.length > 24)) {
        return jsonResponse({ error: 'رمز التفعيل الإضافي (PIN) يجب أن يكون بين 4 و24 خانة.' }, 400);
      }
      const { token, expiresAt, requiresPin, jti } = await createSingleUseInvite({
        label,
        ttlMinutes,
        pin,
        actor: session.sub,
        persist: true,
      });
      const publicOrigin = resolveAdminPublicOrigin(request, urlObj);
      const gateSlug = getGateEntrySlug();
      const adminBasePath =
        appMode === 'admin'
          ? gateSlug
            ? `/e/${gateSlug}`
            : ''
          : (process.env.ADMIN_PATH || '/fc-portal').replace(/\/+$/, '');
      const inviteUrl = `${publicOrigin}${adminBasePath}#invite=${encodeURIComponent(token)}`;
      await appendActivity({
        type: 'security_invite_created',
        bookId: null,
        bookTitle: 'بوابة الأمان',
        message: `إصدار رابط دعوة مقيد بجهاز واحد «${label}» (${requiresPin ? 'محمي بـ PIN' : 'بدون PIN'}) ينتهي ${new Date(expiresAt).toLocaleString('ar-YE')}.`,
        actor: session.sub,
      });
      return jsonResponse({ ok: true, inviteUrl, expiresAt, requiresPin, jti });
    }

    if (method === 'POST' && pathname.startsWith('/api/auth/devices/') && pathname.endsWith('/revoke')) {
      if (!isOwner) return jsonResponse({ error: 'فقط المالك يمكنه إلغاء صلاحية الأجهزة.' }, 403);
      const deviceId = safeDecodeSegment(pathname.slice('/api/auth/devices/'.length, -'/revoke'.length));
      const resRev = await revokeDeviceById(deviceId, session.sub);
      if (!resRev.ok) return jsonResponse({ error: resRev.reason }, 404);
      return jsonResponse({ ok: true });
    }

    if (method === 'POST' && pathname.startsWith('/api/auth/invites/') && pathname.endsWith('/revoke')) {
      if (!isOwner) return jsonResponse({ error: 'فقط المالك يمكنه إلغاء الروابط.' }, 403);
      const jti = safeDecodeSegment(pathname.slice('/api/auth/invites/'.length, -'/revoke'.length));
      const resRev = await revokePendingInviteByJti(jti, session.sub);
      if (!resRev.ok) return jsonResponse({ error: resRev.reason }, 404);
      return jsonResponse({ ok: true });
    }

    if (method === 'POST' && pathname === '/api/auth/revoke-all') {
      if (!isOwner) return jsonResponse({ error: 'فقط المالك يمكنه إنهاء جميع الجلسات.' }, 403);
      await revokeAllSessions(session.sub);
      return jsonResponse({ ok: true });
    }

    if (method === 'POST' && pathname === '/api/books/reset') {
      if (!isOwner) return jsonResponse({ error: 'استعادة الفهرس الكامل متاحة للمالك فقط.' }, 403);
      const freshBooks = loadSeedBooks();
      const saved = await saveBooksState(freshBooks);
      await appendActivity({
        type: 'catalog_reset',
        bookId: null,
        bookTitle: 'فهرس الكتب المنشورة',
        message: 'استعادة السجلات الرسمية المعتمدة لجامعة السعيد (9 كتب).',
        actor: session.sub,
      });
      return jsonResponse({ ok: true, booksCount: freshBooks.length, updatedAt: saved.updatedAt });
    }

    if (method === 'POST' && pathname === '/api/activity/clear') {
      if (!isOwner) return jsonResponse({ error: 'تصفير سجل التدقيق متاح للمالك فقط.' }, 403);
      await Promise.all([
        saveTelemetryState({ counters: {} }),
        saveAuditTrailState({
          activity: [
            {
              id: `evt-${Date.now()}`,
              type: 'telemetry_cleared',
              bookId: null,
              bookTitle: 'سجل النشاط',
              message: 'تم تصفير عدادات التفاعل وسجل النشاط السابق بواسطة المالك.',
              actor: session.sub,
              timestamp: new Date().toISOString(),
            },
          ],
        }),
      ]);
      return jsonResponse({ ok: true });
    }

    // --- Shared Editorial Operations (Owner + Bound Operator) with Atomic ETag CAS ---
    if (method === 'POST' && pathname === '/api/books') {
      const body = parseSafeJsonText(rawBody, 1024 * 1024);
      const cas = await updateBooksState(async (store) => {
        const { book, error } = sanitizeBookInput(body, null, store.books);
        if (error) return { abort: true, status: 400, error };
        store.books.push(book);
        store.updatedAt = new Date().toISOString();
        return { result: book };
      });
      if (cas.abort) return jsonResponse({ error: cas.error }, cas.status || 400);
      const book = cas.result;
      await appendActivity({
        type: 'book_created',
        bookId: book.id,
        bookTitle: book.title,
        message: `إضافة سجل كتاب جديد (${book.recordCode}) بالحالة: ${book.status === 'published' ? 'منشور' : 'مسودة'}.`,
        actor: session.sub,
      });
      return jsonResponse({ book, updatedAt: cas.state.updatedAt }, 201);
    }

    if (method === 'PUT' && pathname.startsWith('/api/books/')) {
      const id = safeDecodeSegment(pathname.slice('/api/books/'.length));
      const body = parseSafeJsonText(rawBody, 1024 * 1024);
      const cas = await updateBooksState(async (store) => {
        const idx = store.books.findIndex((b) => b.id === id);
        if (idx === -1) return { abort: true, status: 404, error: 'السجل غير موجود.' };
        const { book, error } = sanitizeBookInput(body, store.books[idx], store.books);
        if (error) return { abort: true, status: 400, error };
        store.books[idx] = book;
        store.updatedAt = new Date().toISOString();
        return { result: book };
      });
      if (cas.abort) return jsonResponse({ error: cas.error }, cas.status || 400);
      const book = cas.result;
      await appendActivity({
        type: 'book_updated',
        bookId: book.id,
        bookTitle: book.title,
        message: `تحديث بيانات السجل (${book.recordCode}).`,
        actor: session.sub,
      });
      return jsonResponse({ book, updatedAt: cas.state.updatedAt });
    }

    if (method === 'PATCH' && pathname.endsWith('/status') && pathname.startsWith('/api/books/')) {
      const id = safeDecodeSegment(pathname.slice('/api/books/'.length, -'/status'.length));
      const body = parseSafeJsonText(rawBody, 16 * 1024);
      const nextStatus = String(body.status || '').trim();
      if (!VALID_STATUSES.has(nextStatus)) return jsonResponse({ error: 'حالة النشر غير صالحة.' }, 400);
      const cas = await updateBooksState(async (store) => {
        const idx = store.books.findIndex((b) => b.id === id);
        if (idx === -1) return { abort: true, status: 404, error: 'السجل غير موجود.' };
        store.books[idx] = { ...store.books[idx], status: nextStatus, updatedAt: new Date().toISOString() };
        store.updatedAt = new Date().toISOString();
        return { result: store.books[idx] };
      });
      if (cas.abort) return jsonResponse({ error: cas.error }, cas.status || 404);
      const updated = cas.result;
      const labels = { published: 'منشور', draft: 'مسودة', archived: 'مؤرشف' };
      await appendActivity({
        type: 'status_changed',
        bookId: updated.id,
        bookTitle: updated.title,
        message: `تغيير حالة النشر للسجل (${updated.recordCode}) إلى «${labels[nextStatus]}».`,
        actor: session.sub,
      });
      return jsonResponse({ book: updated, updatedAt: cas.state.updatedAt });
    }

    if (method === 'DELETE' && pathname.startsWith('/api/books/')) {
      const id = safeDecodeSegment(pathname.slice('/api/books/'.length));
      const cas = await updateBooksState(async (store) => {
        const target = store.books.find((b) => b.id === id);
        if (!target) return { abort: true, status: 404, error: 'السجل غير موجود.' };
        store.books = store.books.filter((b) => b.id !== id);
        store.updatedAt = new Date().toISOString();
        return { result: target };
      });
      if (cas.abort) return jsonResponse({ error: cas.error }, cas.status || 404);
      const target = cas.result;
      await appendActivity({
        type: 'book_deleted',
        bookId: target.id,
        bookTitle: target.title,
        message: `حذف السجل (${target.recordCode}) من الفهرس.`,
        actor: session.sub,
      });
      return jsonResponse({ ok: true, updatedAt: cas.state.updatedAt });
    }

    if (method === 'POST' && pathname === '/api/upload-cover') {
      const body = parseSafeJsonText(rawBody, 4 * 1024 * 1024);
      const dataUrl = String(body.dataUrl || '');
      const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/);
      if (!match) return jsonResponse({ error: 'يرجى اختيار صورة بصيغة PNG أو JPG أو WebP.' }, 400);
      const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
      const buf = Buffer.from(match[2], 'base64');
      if (buf.length > 3 * 1024 * 1024) return jsonResponse({ error: 'حجم صورة الغلاف يتجاوز 3 ميجابايت.' }, 400);
      if (!validateImageMagicBytes(buf, ext)) {
        return jsonResponse({ error: 'محتوى ملف الصورة لا يطابق صيغة صورة صالحة أو أبعادها تتجاوز الحد المسموح.' }, 400);
      }
      const contentType = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
      const safeName = `cover-${Date.now()}-${crypto.randomBytes(12).toString('hex')}.${ext}`;
      const url = await saveUploadedCover(safeName, buf, contentType);
      return jsonResponse({ url }, 201);
    }

    if (method === 'POST' && pathname === '/api/upload-pdf/presign') {
      const body = parseSafeJsonText(rawBody, 16 * 1024);
      const size = Number(body.size || 0);
      const headerHex = String(body.headerHex || '').trim().toLowerCase();
      const maxPdfBytes = 100 * 1024 * 1024;
      if (!Number.isFinite(size) || size <= 0 || size > maxPdfBytes) {
        return jsonResponse({ error: 'حجم ملف PDF يجب أن يكون بين 1 بايت و100 ميجابايت.' }, 400);
      }
      if (!headerHex.startsWith('255044462d')) {
        return jsonResponse({ error: 'الملف المختار ليس مستند PDF حقيقيًا (%PDF-).' }, 400);
      }
      const slugHint = cleanText(body.bookHint || '', 48)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'book';
      const safeName = `book-${slugHint}-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.pdf`;
      const confirmToken = signPayload(
        {
          typ: 'pdfup',
          key: safeName,
          size,
          iat: Date.now(),
          exp: Date.now() + 10 * 60 * 1000,
        },
        'pdfup'
      );

      if (isBlobEnabled()) {
        const signed = await presignPdfUpload(safeName, Math.min(maxPdfBytes, size + 1024));
        return jsonResponse({
          mode: 'presigned',
          uploadUrl: signed.uploadUrl,
          pdfUrl: `/api/pdfs/${encodeURIComponent(safeName)}`,
          key: safeName,
          confirmToken,
        });
      }

      return jsonResponse({
        mode: 'local',
        uploadUrl: '/api/upload-pdf',
        pdfUrl: `/api/pdfs/${encodeURIComponent(safeName)}`,
        key: safeName,
        confirmToken,
      });
    }

    if (method === 'POST' && pathname === '/api/upload-pdf/confirm') {
      const body = parseSafeJsonText(rawBody, 16 * 1024);
      const tokenData = verifySignedPayload(String(body.confirmToken || ''), 'pdfup');
      if (!tokenData?.key) {
        return jsonResponse({ error: 'رمز تأكيد رفع ملف الكتاب غير صالح أو منتهي الصلاحية.' }, 400);
      }
      const verified = await verifyAndFinalizeUploadedPdf(tokenData.key, 100 * 1024 * 1024);
      if (!verified.ok) {
        return jsonResponse({ error: verified.reason }, 400);
      }
      await appendActivity({
        type: 'pdf_uploaded',
        bookId: null,
        bookTitle: tokenData.key,
        message: `رفع وإرفاق ملف كتاب PDF جديد (${tokenData.key} · ${(verified.size / (1024 * 1024)).toFixed(2)} MB).`,
        actor: session.sub,
      });
      return jsonResponse({ ok: true, url: verified.url, size: verified.size }, 201);
    }

    if (method === 'POST' && pathname === '/api/upload-pdf') {
      const body = parseSafeJsonText(rawBody, isBlobEnabled() ? 4 * 1024 * 1024 : 50 * 1024 * 1024);
      const tokenData = verifySignedPayload(String(body.confirmToken || ''), 'pdfup');
      if (!tokenData?.key) {
        return jsonResponse({ error: 'تصريح رفع الملف غير صالح أو منتهي الصلاحية.' }, 400);
      }
      const b64 = String(body.dataBase64 || '');
      if (!b64 || !/^[A-Za-z0-9+/=]+$/.test(b64)) {
        return jsonResponse({ error: 'بيانات ملف PDF غير صالحة.' }, 400);
      }
      const buf = Buffer.from(b64, 'base64');
      if (buf.length === 0 || buf.length > (isBlobEnabled() ? 3 * 1024 * 1024 : 35 * 1024 * 1024)) {
        return jsonResponse({ error: 'حجم الملف يتجاوز حد الرفع المباشر.' }, 400);
      }
      if (!validatePdfMagicBytes(buf)) {
        return jsonResponse({ error: 'محتوى الملف لا يطابق صيغة PDF صالحة (%PDF-).' }, 400);
      }
      const url = await saveUploadedPdf(tokenData.key, buf);
      await appendActivity({
        type: 'pdf_uploaded',
        bookId: null,
        bookTitle: tokenData.key,
        message: `رفع وإرفاق ملف كتاب PDF (${tokenData.key} · ${(buf.length / (1024 * 1024)).toFixed(2)} MB).`,
        actor: session.sub,
      });
      return jsonResponse({ ok: true, url, size: buf.length }, 201);
    }

    if (method === 'GET' && pathname === '/api/export') {
      const db = await getBooksState();
      const format = (urlObj.searchParams.get('format') || 'json').toLowerCase();
      const scope = urlObj.searchParams.get('status') || 'all';
      const books = scope === 'published' ? db.books.filter((b) => b.status === 'published') : db.books;

      if (format === 'csv') {
        return new Response(buildCsv(books), {
          status: 200,
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': 'attachment; filename="saeed-books-catalog.csv"',
            'Cache-Control': 'no-store',
          },
        });
      }
      if (format === 'bibtex') {
        return new Response(buildBibtex(books), {
          status: 200,
          headers: {
            'Content-Type': 'application/x-bibtex; charset=utf-8',
            'Content-Disposition': 'attachment; filename="saeed-books.bib"',
            'Cache-Control': 'no-store',
          },
        });
      }
      return new Response(JSON.stringify({ exportedAt: new Date().toISOString(), books }, null, 2), {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': 'attachment; filename="saeed-books-backup.json"',
          'Cache-Control': 'no-store',
        },
      });
    }

    return appMode === 'admin' ? stealthNotFoundResponse() : jsonResponse({ error: 'المسار البرمجي غير موجود.' }, 404);
  } catch (err) {
    console.error('API Error:', err);
    if (err?.safePublicMessage) {
      return jsonResponse({ error: err.safePublicMessage }, err.status || 400);
    }
    return jsonResponse({ error: 'حدث خطأ داخلي في الخادم.' }, 500);
  }
}
