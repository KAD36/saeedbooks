import {
  appendActivity,
  getBooksState,
  getTelemetryState,
  isBlobEnabled,
  loadSeedBooks,
  readUploadedCover,
  saveBooksState,
  saveTelemetryState,
  saveUploadedCover,
} from './storage.js';
import {
  checkRateLimit,
  clearLoginFailures,
  clearSessionCookieHeader,
  consumeInviteToken,
  createInviteToken,
  createSessionCookieHeader,
  getClientIp,
  isAuthConfigured,
  isSafeMediaOrPdfRef,
  isTotpEnabled,
  maskIp,
  recordLoginFailure,
  safeEqualString,
  validateImageMagicBytes,
  verifyPasswordScrypt,
  verifyRequestSession,
  verifySameOriginAndCsrf,
  verifyTotpCode,
} from './security.js';

const VALID_STATUSES = new Set(['published', 'draft', 'archived']);
const VALID_EVENTS = new Set(['view', 'download_pdf', 'copy_citation', 'print']);

function getAppMode() {
  return (process.env.APP_MODE || 'both').trim().toLowerCase();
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

function slugifyId(input, existingIds) {
  let base = String(input || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!base) base = `book-${Date.now().toString(36)}`;
  let candidate = base;
  let counter = 2;
  while (existingIds.has(candidate)) {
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

function sanitizeBookInput(body, existingBook = null, books = []) {
  const title = String(body.title ?? existingBook?.title ?? '').trim();
  const authors = String(body.authors ?? existingBook?.authors ?? '').trim();
  const field = String(body.field ?? existingBook?.field ?? '').trim();
  const year = String(body.year ?? existingBook?.year ?? '2026').trim();

  if (!title) return { error: 'عنوان الكتاب مطلوب.' };
  if (!authors) return { error: 'اسم المؤلف أو المؤلفين مطلوب.' };
  if (!field) return { error: 'المجال العلمي مطلوب.' };
  if (!/^\d{4}$/.test(year)) return { error: 'سنة النشر يجب أن تتكون من 4 أرقام (مثل 2026).' };

  const cover = String(body.cover ?? existingBook?.cover ?? '/covers/book1.png').trim() || '/covers/book1.png';
  const pdf = String(body.pdf ?? existingBook?.pdf ?? '').trim();
  if (!isSafeMediaOrPdfRef(cover)) return { error: 'رابط الغلاف غير صالح أو غير مسموح به.' };
  if (!isSafeMediaOrPdfRef(pdf)) return { error: 'رابط ملف PDF غير صالح أو غير مسموح به.' };

  const statusRaw = String(body.status ?? existingBook?.status ?? 'published').trim();
  const status = VALID_STATUSES.has(statusRaw) ? statusRaw : 'published';
  const existingIds = new Set(books.map((b) => b.id));
  const id = existingBook ? existingBook.id : slugifyId(body.id || title, existingIds);
  const recordCode = existingBook
    ? String(body.recordCode ?? existingBook.recordCode ?? '').trim() || existingBook.recordCode
    : String(body.recordCode || '').trim() || nextRecordCode(books);

  return {
    book: {
      id,
      recordCode,
      title,
      ...(String(body.arabic ?? existingBook?.arabic ?? '').trim()
        ? { arabic: String(body.arabic ?? existingBook?.arabic ?? '').trim() }
        : {}),
      cover,
      authors,
      ...(String(body.translator ?? existingBook?.translator ?? '').trim()
        ? { translator: String(body.translator ?? existingBook?.translator ?? '').trim() }
        : {}),
      year,
      edition: String(body.edition ?? existingBook?.edition ?? 'الأولى').trim() || 'الأولى',
      pages: String(body.pages ?? existingBook?.pages ?? '—').trim() || '—',
      language: String(body.language ?? existingBook?.language ?? 'العربية').trim() || 'العربية',
      field,
      pdf,
      doi: String(body.doi ?? existingBook?.doi ?? '').trim(),
      issn: String(body.issn ?? existingBook?.issn ?? '').trim(),
      summary: String(body.summary ?? existingBook?.summary ?? '').trim(),
      keywords: String(body.keywords ?? existingBook?.keywords ?? '').trim(),
      status,
      isOfficial: existingBook ? Boolean(existingBook.isOfficial) : false,
      createdAt: existingBook?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  };
}

function escapeCsvCell(val) {
  const str = String(val ?? '');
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

function buildBibtex(books) {
  return books
    .map((b) => {
      const key = String(b.id || 'book').replace(/[^a-zA-Z0-9_-]/g, '');
      return [
        `@book{${key},`,
        `  title = {${b.title}},`,
        `  author = {${b.authors}},`,
        `  year = {${b.year}},`,
        `  publisher = {دار جامعة السعيد للطباعة والنشر},`,
        b.edition ? `  edition = {${b.edition}},` : null,
        b.doi ? `  doi = {${b.doi}},` : null,
        b.issn ? `  issn = {${b.issn}},` : null,
        b.keywords ? `  keywords = {${b.keywords}},` : null,
        `}`,
      ].filter(Boolean).join('\n');
    })
    .join('\n\n');
}

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow, noarchive',
      ...extraHeaders,
    },
  });
}

async function readJsonBody(request, maxBytes = 5 * 1024 * 1024) {
  const lenHeader = Number(request.headers.get('content-length') || 0);
  if (lenHeader > maxBytes) throw new Error('حجم الطلب يتجاوز الحد المسموح.');
  const raw = await request.text();
  if (Buffer.byteLength(raw, 'utf8') > maxBytes) throw new Error('حجم الطلب يتجاوز الحد المسموح.');
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error('صيغة JSON غير صالحة.');
  }
}

export async function handleApiWebRequest(request, overridePathname = null) {
  const urlObj = new URL(request.url);
  const pathname = overridePathname || urlObj.pathname;
  const method = (request.method || 'GET').toUpperCase();
  const appMode = getAppMode();

  try {
    // Dynamic robots.txt per deployment mode
    if (method === 'GET' && pathname === '/api/robots') {
      const robots =
        appMode === 'admin'
          ? 'User-agent: *\nDisallow: /\n'
          : 'User-agent: *\nDisallow: /api/\nDisallow: /fc-portal\nDisallow: /portal-assets/\n';
      return new Response(robots, {
        status: 200,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }

    // Public Health (minimal disclosure in admin-only mode)
    if (method === 'GET' && pathname === '/api/health') {
      if (appMode === 'admin' && !verifyRequestSession(request)) {
        return jsonResponse({ ok: true, mode: 'admin' });
      }
      const db = await getBooksState();
      return jsonResponse({
        ok: true,
        mode: appMode,
        storage: isBlobEnabled() ? 'vercel-blob' : 'local-fs',
        booksCount: db.books.length,
        publishedCount: db.books.filter((b) => b.status === 'published').length,
        updatedAt: db.updatedAt,
      });
    }

    // Serve custom uploaded covers stored in Private Blob or local uploads
    if (method === 'GET' && pathname.startsWith('/api/covers/')) {
      const name = decodeURIComponent(pathname.slice('/api/covers/'.length));
      const coverData = await readUploadedCover(name);
      if (!coverData) return jsonResponse({ error: 'الغلاف غير موجود.' }, 404);
      return new Response(coverData.buffer, {
        status: 200,
        headers: {
          'Content-Type': coverData.contentType,
          'Cache-Control': 'public, max-age=86400',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }

    // Public Visitor Telemetry (disabled for unauthenticated traffic in admin-only mode)
    if (method === 'POST' && pathname === '/api/events') {
      if (appMode === 'admin') {
        return jsonResponse({ error: 'غير متاح في بوابة الإدارة.' }, 404);
      }
      if (!verifySameOriginAndCsrf(request, null)) {
        return jsonResponse({ error: 'مصدر الطلب غير مصرح به.' }, 403);
      }
      const body = await readJsonBody(request, 16 * 1024);
      const type = String(body.type || '').trim();
      const bookId = String(body.bookId || '').trim();
      if (!VALID_EVENTS.has(type) || !bookId) return jsonResponse({ error: 'بيانات الحدث غير مكتملة.' }, 400);

      const db = await getBooksState();
      const book = db.books.find((b) => b.id === bookId && b.status === 'published');
      if (!book) return jsonResponse({ error: 'الكتاب غير موجود.' }, 404);

      const tel = await getTelemetryState();
      const current = tel.counters[bookId] || { views: 0, download_pdf: 0, copy_citation: 0, print: 0 };
      const key = type === 'view' ? 'views' : type;
      current[key] = Number(current[key] || 0) + 1;
      tel.counters[bookId] = current;
      const labels = {
        view: 'معاينة صفحة سجل الكتاب',
        download_pdf: 'طلب تحميل النسخة الرقمية PDF',
        copy_citation: 'نسخ الاقتباس الببليوغرافي',
        print: 'طباعة سجل الكتاب',
      };
      tel.activity.unshift({
        id: `evt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type,
        bookId,
        bookTitle: book.title,
        message: `${labels[type]} (${book.recordCode || bookId}).`,
        actor: 'زائر الفهرس',
        timestamp: new Date().toISOString(),
      });
      tel.activity = tel.activity.slice(0, 150);
      await saveTelemetryState(tel);
      return jsonResponse({ ok: true });
    }

    // Public or Authenticated Catalog Read
    if (method === 'GET' && pathname === '/api/books') {
      const session = appMode !== 'public' ? verifyRequestSession(request) : null;
      const isAdmin = Boolean(session);
      if (appMode === 'admin' && !isAdmin) {
        return jsonResponse({ error: 'غير مصرح. يرجى تسجيل الدخول أولًا.' }, 401);
      }

      const db = await getBooksState();
      const statusParam = isAdmin ? urlObj.searchParams.get('status') || 'all' : 'published';
      const q = (urlObj.searchParams.get('q') || '').trim().toLowerCase();

      let filtered = db.books;
      if (statusParam !== 'all') {
        filtered = filtered.filter((b) => b.status === statusParam);
      }
      if (q) {
        filtered = filtered.filter((b) =>
          `${b.title} ${b.arabic || ''} ${b.authors} ${b.translator || ''} ${b.field} ${b.keywords || ''} ${b.recordCode || ''}`
            .toLowerCase()
            .includes(q)
        );
      }

      if (!isAdmin) {
        return jsonResponse({
          updatedAt: db.updatedAt,
          books: filtered.map(({ isOfficial, ...pub }) => pub),
        });
      }

      const tel = await getTelemetryState();
      const enriched = filtered.map((b) => ({
        ...b,
        completeness: computeCompleteness(b),
        metrics: tel.counters[b.id] || { views: 0, download_pdf: 0, copy_citation: 0, print: 0 },
      }));
      return jsonResponse({
        updatedAt: db.updatedAt,
        books: enriched,
        stats: computeStats(db.books, tel),
        activity: tel.activity.slice(0, 40),
      });
    }

    if (method === 'GET' && pathname.startsWith('/api/books/')) {
      const session = appMode !== 'public' ? verifyRequestSession(request) : null;
      if (appMode === 'admin' && !session) {
        return jsonResponse({ error: 'غير مصرح. يرجى تسجيل الدخول أولًا.' }, 401);
      }
      const id = decodeURIComponent(pathname.slice('/api/books/'.length));
      const db = await getBooksState();
      const book = db.books.find((b) => b.id === id);
      if (!book || (!session && book.status !== 'published')) {
        return jsonResponse({ error: 'السجل غير موجود.' }, 404);
      }
      if (!session) return jsonResponse({ book });
      const tel = await getTelemetryState();
      return jsonResponse({
        book: {
          ...book,
          completeness: computeCompleteness(book),
          metrics: tel.counters[book.id] || { views: 0, download_pdf: 0, copy_citation: 0, print: 0 },
        },
      });
    }

    // Block all Auth & Admin APIs completely on the Public Catalog project
    if (appMode === 'public') {
      return jsonResponse({ error: 'غير متاح في واجهة الفهرس العام.' }, 404);
    }

    // --- Authentication Endpoints ---
    if (method === 'GET' && pathname === '/api/auth/session') {
      const session = verifyRequestSession(request);
      return jsonResponse({
        configured: isAuthConfigured(),
        authenticated: Boolean(session),
        user: session?.sub || null,
        csrfToken: session?.csrf || null,
        totpRequired: isTotpEnabled(),
        publicUrl: (process.env.PUBLIC_CATALOG_URL || '/').trim() || '/',
        storage: isBlobEnabled() ? 'vercel-blob' : 'local-fs',
      });
    }

    if (method === 'POST' && pathname === '/api/auth/login') {
      if (!verifySameOriginAndCsrf(request, null)) {
        return jsonResponse({ error: 'مصدر الطلب غير مصرح به.' }, 403);
      }
      if (!isAuthConfigured()) {
        return jsonResponse({ error: 'إعدادات المصادقة غير مهيأة في متغيرات البيئة على الخادم.' }, 503);
      }

      const body = await readJsonBody(request, 16 * 1024);
      // Invisible honeypot field against automated form bots
      if (body.company || body.website) {
        return jsonResponse({ error: 'طلب مرفوض.' }, 403);
      }

      const username = String(body.username || '').trim();
      const password = String(body.password || '');
      const totpCode = String(body.totp || '').trim();

      const rate = await checkRateLimit(request, username);
      if (!rate.allowed) {
        return jsonResponse(
          { error: `تم تعليق محاولات الدخول مؤقتًا للحماية. أعد المحاولة بعد ${Math.ceil(rate.retryAfterSec / 60)} دقيقة.` },
          429,
          { 'Retry-After': String(rate.retryAfterSec) }
        );
      }

      const expectedUser = (process.env.ADMIN_USERNAME || '').trim();
      const expectedHash = (process.env.ADMIN_PASSWORD_HASH || '').trim();
      const userOk = safeEqualString(username, expectedUser);
      const passOk = verifyPasswordScrypt(password, expectedHash);
      const totpOk = verifyTotpCode(totpCode);

      if (!userOk || !passOk || !totpOk) {
        await new Promise((r) => setTimeout(r, 250));
        await recordLoginFailure(request, rate.key, username, rate.ipKey);
        return jsonResponse({ error: 'اسم المستخدم أو كلمة المرور أو رمز التحقق غير صحيح.' }, 401);
      }

      await clearLoginFailures(rate.key, rate.ipKey);
      const { csrf, cookieHeader } = createSessionCookieHeader(request, expectedUser);
      await appendActivity({
        type: 'security_login',
        bookId: null,
        bookTitle: 'بوابة الأمان',
        message: `تسجيل دخول ناجح للمسؤول (${maskIp(getClientIp(request))}).`,
        actor: expectedUser,
      });

      return jsonResponse(
        { ok: true, user: expectedUser, csrfToken: csrf },
        200,
        { 'Set-Cookie': cookieHeader }
      );
    }

    if (method === 'POST' && pathname === '/api/auth/token-login') {
      if (!verifySameOriginAndCsrf(request, null)) {
        return jsonResponse({ error: 'مصدر الطلب غير مصرح به.' }, 403);
      }
      const body = await readJsonBody(request, 16 * 1024);
      const token = String(body.token || '').trim();
      if (!token) return jsonResponse({ error: 'رمز الدعوة مفقود.' }, 400);

      const rate = await checkRateLimit(request, 'invite-token');
      if (!rate.allowed) {
        return jsonResponse({ error: 'تم تجاوز الحد المسموح للمحاولات. انتظر قليلًا.' }, 429);
      }

      const result = await consumeInviteToken(token);
      if (!result.valid) {
        await new Promise((r) => setTimeout(r, 250));
        await recordLoginFailure(request, rate.key, 'invite-token', rate.ipKey);
        return jsonResponse({ error: result.reason }, 401);
      }

      await clearLoginFailures(rate.key, rate.ipKey);
      const adminName = (process.env.ADMIN_USERNAME || 'alsaeed-editor').trim();
      const { csrf, cookieHeader } = createSessionCookieHeader(request, adminName);
      await appendActivity({
        type: 'security_invite_used',
        bookId: null,
        bookTitle: 'بوابة الأمان',
        message: `دخول آمن عبر رابط دعوة لمرة واحدة «${result.label}» (${maskIp(getClientIp(request))}).`,
        actor: adminName,
      });

      return jsonResponse(
        { ok: true, user: adminName, csrfToken: csrf },
        200,
        { 'Set-Cookie': cookieHeader }
      );
    }

    if (method === 'POST' && pathname === '/api/auth/logout') {
      return jsonResponse({ ok: true }, 200, { 'Set-Cookie': clearSessionCookieHeader(request) });
    }

    // --- Protected Admin Endpoints ---
    const session = verifyRequestSession(request);
    if (!session) {
      return jsonResponse({ error: 'غير مصرح. يرجى تسجيل الدخول أولًا.' }, 401);
    }
    if (!verifySameOriginAndCsrf(request, session)) {
      return jsonResponse({ error: 'تحقق الأمان (CSRF / Origin) مرفوض.' }, 403);
    }

    if (method === 'GET' && pathname === '/api/auth/security-summary') {
      return jsonResponse({
        user: session.sub,
        appMode,
        storage: isBlobEnabled() ? 'vercel-blob-private' : 'local-fs',
        totpEnabled: isTotpEnabled(),
        protections: [
          'تشفير كلمات المرور بخوارزمية scrypt + مقارنة زمنية ثابتة timingSafeEqual',
          'ملفات تعريف ارتباط مشفّرة (HttpOnly + SameSite=Strict + HMAC-SHA256) مربوطة ببصمة المتصفح',
          'حماية CSRF عبر رمز جلسة مزدوج + فحص Origin / Sec-Fetch-Site',
          'حظر تلقائي بعد 5 محاولات دخول فاشلة لمدة 15 دقيقة',
          'روابط دعوة مؤقتة تُستهلك لمرة واحدة فقط (Single-use jti)',
          'حفظ البيانات والأغلفة في Vercel Private Blob غير قابل للوصول المباشر',
          'ترويسات CSP و HSTS و X-Frame-Options: DENY و noindex لمحركات البحث',
        ],
      });
    }

    if (method === 'POST' && pathname === '/api/auth/invite') {
      const body = await readJsonBody(request, 16 * 1024);
      const label = String(body.label || 'دعوة مسؤول النشر').trim();
      const ttlMinutes = Number(body.ttlMinutes || 120);
      const { token, expiresAt } = createInviteToken({ label, ttlMinutes });
      const adminBasePath = appMode === 'admin' ? '/' : (process.env.ADMIN_PATH || '/fc-portal');
      const origin = urlObj.origin;
      const inviteUrl = `${origin}${adminBasePath}?invite=${encodeURIComponent(token)}`;
      await appendActivity({
        type: 'security_invite_created',
        bookId: null,
        bookTitle: 'بوابة الأمان',
        message: `إنشاء رابط دخول مؤقت لمرة واحدة «${label}» صالح حتى ${new Date(expiresAt).toLocaleString('ar-YE')}.`,
        actor: session.sub,
      });
      return jsonResponse({ ok: true, inviteUrl, expiresAt });
    }

    if (method === 'POST' && pathname === '/api/books') {
      const body = await readJsonBody(request);
      const db = await getBooksState();
      const { book, error } = sanitizeBookInput(body, null, db.books);
      if (error) return jsonResponse({ error }, 400);
      const nextBooks = [...db.books, book];
      const saved = await saveBooksState(nextBooks);
      await appendActivity({
        type: 'book_created',
        bookId: book.id,
        bookTitle: book.title,
        message: `إضافة سجل كتاب جديد (${book.recordCode}) بالحالة: ${book.status === 'published' ? 'منشور' : 'مسودة'}.`,
        actor: session.sub,
      });
      return jsonResponse({ book, updatedAt: saved.updatedAt }, 201);
    }

    if (method === 'POST' && pathname === '/api/books/reset') {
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

    if (method === 'PUT' && pathname.startsWith('/api/books/')) {
      const id = decodeURIComponent(pathname.slice('/api/books/'.length));
      const body = await readJsonBody(request);
      const db = await getBooksState();
      const idx = db.books.findIndex((b) => b.id === id);
      if (idx === -1) return jsonResponse({ error: 'السجل غير موجود.' }, 404);
      const { book, error } = sanitizeBookInput(body, db.books[idx], db.books);
      if (error) return jsonResponse({ error }, 400);
      const nextBooks = db.books.slice();
      nextBooks[idx] = book;
      const saved = await saveBooksState(nextBooks);
      await appendActivity({
        type: 'book_updated',
        bookId: book.id,
        bookTitle: book.title,
        message: `تحديث بيانات السجل (${book.recordCode}).`,
        actor: session.sub,
      });
      return jsonResponse({ book, updatedAt: saved.updatedAt });
    }

    if (method === 'PATCH' && pathname.endsWith('/status') && pathname.startsWith('/api/books/')) {
      const id = decodeURIComponent(pathname.slice('/api/books/'.length, -'/status'.length));
      const body = await readJsonBody(request);
      const nextStatus = String(body.status || '').trim();
      if (!VALID_STATUSES.has(nextStatus)) return jsonResponse({ error: 'حالة النشر غير صالحة.' }, 400);
      const db = await getBooksState();
      const idx = db.books.findIndex((b) => b.id === id);
      if (idx === -1) return jsonResponse({ error: 'السجل غير موجود.' }, 404);
      const nextBooks = db.books.slice();
      nextBooks[idx] = { ...nextBooks[idx], status: nextStatus, updatedAt: new Date().toISOString() };
      const saved = await saveBooksState(nextBooks);
      const labels = { published: 'منشور', draft: 'مسودة', archived: 'مؤرشف' };
      await appendActivity({
        type: 'status_changed',
        bookId: nextBooks[idx].id,
        bookTitle: nextBooks[idx].title,
        message: `تغيير حالة النشر للسجل (${nextBooks[idx].recordCode}) إلى «${labels[nextStatus]}».`,
        actor: session.sub,
      });
      return jsonResponse({ book: nextBooks[idx], updatedAt: saved.updatedAt });
    }

    if (method === 'DELETE' && pathname.startsWith('/api/books/')) {
      const id = decodeURIComponent(pathname.slice('/api/books/'.length));
      const db = await getBooksState();
      const target = db.books.find((b) => b.id === id);
      if (!target) return jsonResponse({ error: 'السجل غير موجود.' }, 404);
      const nextBooks = db.books.filter((b) => b.id !== id);
      const saved = await saveBooksState(nextBooks);
      await appendActivity({
        type: 'book_deleted',
        bookId: target.id,
        bookTitle: target.title,
        message: `حذف السجل (${target.recordCode}) من الفهرس.`,
        actor: session.sub,
      });
      return jsonResponse({ ok: true, updatedAt: saved.updatedAt });
    }

    if (method === 'POST' && pathname === '/api/upload-cover') {
      const body = await readJsonBody(request, 4 * 1024 * 1024);
      const dataUrl = String(body.dataUrl || '');
      const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/);
      if (!match) return jsonResponse({ error: 'يرجى اختيار صورة بصيغة PNG أو JPG أو WebP.' }, 400);
      const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
      const buf = Buffer.from(match[2], 'base64');
      if (buf.length > 3 * 1024 * 1024) return jsonResponse({ error: 'حجم صورة الغلاف يتجاوز 3 ميجابايت.' }, 400);
      if (!validateImageMagicBytes(buf, ext)) {
        return jsonResponse({ error: 'محتوى ملف الصورة لا يطابق صيغة صورة صالحة.' }, 400);
      }
      const contentType = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
      const safeName = `cover-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.${ext}`;
      const url = await saveUploadedCover(safeName, buf, contentType);
      return jsonResponse({ url }, 201);
    }

    if (method === 'POST' && pathname === '/api/activity/clear') {
      await saveTelemetryState({
        counters: {},
        activity: [
          {
            id: `evt-${Date.now()}`,
            type: 'telemetry_cleared',
            bookId: null,
            bookTitle: 'سجل النشاط',
            message: 'تم تصفير عدادات التفاعل وسجل النشاط السابق.',
            actor: session.sub,
            timestamp: new Date().toISOString(),
          },
        ],
      });
      return jsonResponse({ ok: true });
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

    return jsonResponse({ error: 'المسار البرمجي غير موجود.' }, 404);
  } catch (err) {
    console.error('API Error:', err);
    return jsonResponse({ error: err?.message || 'حدث خطأ في الخادم.' }, 500);
  }
}
