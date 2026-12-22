import {
  appendActivity,
  getBooksState,
  getSecurityState,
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
  clearSessionCookies,
  consumeInviteAndBindDevice,
  createSessionCookies,
  createSingleUseInvite,
  getClientIp,
  getOwnerConfig,
  inspectInviteToken,
  isAuthConfigured,
  isSafeMediaOrPdfRef,
  isTotpEnabled,
  issueAuthChallenge,
  maskIp,
  recordLoginFailure,
  revokeAllSessions,
  revokeDeviceById,
  revokePendingInviteByJti,
  safeEqualString,
  validateImageMagicBytes,
  verifyAuthorizedSession,
  verifyPasswordScrypt,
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

    if (method === 'GET' && pathname === '/api/health') {
      if (appMode === 'admin') {
        const check = await verifyAuthorizedSession(request, { requireDeviceProof: false });
        if (!check.ok) return jsonResponse({ ok: true, mode: 'admin' });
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

    if (method === 'POST' && pathname === '/api/events') {
      if (appMode === 'admin') return jsonResponse({ error: 'غير متاح في بوابة الإدارة.' }, 404);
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

    if (method === 'GET' && pathname === '/api/books') {
      let authCheck = { ok: false, session: null };
      if (appMode !== 'public') {
        authCheck = await verifyAuthorizedSession(request, { requireDeviceProof: appMode === 'admin', requestPath: '/api/books' });
        if (!authCheck.ok && appMode === 'admin') {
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
        return jsonResponse({
          updatedAt: db.updatedAt,
          books: filtered.map(({ isOfficial, ...pub }) => pub),
        });
      }

      const tel = await getTelemetryState();
      const visibleActivity = session.role === 'owner'
        ? tel.activity.slice(0, 60)
        : tel.activity.filter((a) => !String(a.type || '').startsWith('security_')).slice(0, 30);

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
        authCheck = await verifyAuthorizedSession(request, { requireDeviceProof: appMode === 'admin', requestPath: pathname });
        if (!authCheck.ok && appMode === 'admin') {
          return jsonResponse({ error: 'غير مصرح. يرجى تسجيل الدخول أولًا.' }, 401);
        }
      }
      const session = authCheck.ok ? authCheck.session : null;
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

    // Public catalog deployment blocks all auth and admin routes
    if (appMode === 'public') {
      return jsonResponse({ error: 'غير متاح في واجهة الفهرس العام.' }, 404);
    }

    // --- Authentication Endpoints ---
    if (method === 'GET' && pathname === '/api/auth/session') {
      const check = await verifyAuthorizedSession(request, { requireDeviceProof: false });
      const session = check.ok ? check.session : null;
      return jsonResponse({
        configured: isAuthConfigured(),
        authenticated: Boolean(session),
        user: session?.sub || null,
        role: session?.role || null,
        deviceId: session?.deviceId || null,
        csrfToken: session?.csrf || null,
        totpRequired: isTotpEnabled(),
        publicUrl: (process.env.PUBLIC_CATALOG_URL || '/').trim() || '/',
        storage: isBlobEnabled() ? 'vercel-blob' : 'local-fs',
      });
    }

    if (method === 'GET' && pathname === '/api/auth/challenge') {
      const inviteToken = urlObj.searchParams.get('invite') || '';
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
          { error: `تم تعليق محاولات الدخول مؤقتًا للحماية. أعد المحاولة بعد ${Math.ceil(rate.retryAfterSec / 60)} دقيقة.` },
          429,
          { 'Retry-After': String(rate.retryAfterSec) }
        );
      }

      const ownerCfg = getOwnerConfig();
      const userOk = safeEqualString(username, ownerCfg.username);
      const passOk = verifyPasswordScrypt(password, ownerCfg.passwordHash);
      const totpOk = verifyTotpCode(totpCode);

      if (!userOk || !passOk || !totpOk) {
        await new Promise((r) => setTimeout(r, 250));
        await recordLoginFailure(request, rate.key, username, rate.ipKey, rate.acctKey);
        return jsonResponse({ error: 'اسم المستخدم أو كلمة المرور أو رمز التحقق غير صحيح.' }, 401);
      }

      await clearLoginFailures(rate.key, rate.ipKey, rate.acctKey);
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
        return jsonResponse({ error: 'تم تجاوز الحد المسموح للمحاولات. انتظر قليلًا.' }, 429);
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
        await recordLoginFailure(request, rate.key, 'invite-token', rate.ipKey, null);
        return jsonResponse({ error: result.reason }, 401);
      }

      await clearLoginFailures(rate.key, rate.ipKey, null);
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

    if (method === 'POST' && pathname === '/api/auth/logout') {
      return jsonResponse({ ok: true }, 200, {}, clearSessionCookies(request));
    }

    // --- Protected Routes (Require Verified Session + Bound Device Proof for Operators + CSRF) ---
    const authCheck = await verifyAuthorizedSession(request, {
      requireDeviceProof: true,
      requestPath: pathname,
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
        protections: [
          'فصل الصلاحيات: حساب المالك الوحيد (Owner) يملك التوزيع وإدارة الأجهزة، بينما رابط المدعو محرر مقيد بجهازه فقط',
          'قفل الجهاز الفردي بمفتاح ECDSA P-256 غير قابل للتصدير (WebCrypto IndexedDB) + توقيع حي لكل طلب API (X-Device-Proof)',
          'حرق فوري لرمز الدعوة (Single-use jti) عبر قفل ETag Compare-And-Swap لمنع السباق المتزامن (Race Condition)',
          'رمز تفعيل إضافي PIN مشفّر بـ scrypt على الخادم (قناة ثانية مستقلة عن الرابط)',
          'كوكيز مشفرة (HttpOnly + SameSite=Strict + HMAC-SHA256) ومقيدة ببصمة المتصفح + ترويسات CSP و HSTS و noindex',
          'حظر تلقائي عند محاولات التخمين (5 محاولات للحساب / 15 محاولة للـ IP لمدة 15 دقيقة)',
          'عزل كامل في مشروع Vercel منفصل مع تخزين سحابي خاص (Vercel Private Blob)',
        ],
      });
    }

    if (method === 'POST' && pathname === '/api/auth/invite') {
      if (!isOwner) return jsonResponse({ error: 'فقط المالك يمكنه توليد روابط الدخول.' }, 403);
      const body = await readJsonBody(request, 16 * 1024);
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
      const adminBasePath = appMode === 'admin' ? '/' : (process.env.ADMIN_PATH || '/fc-portal');
      const inviteUrl = `${urlObj.origin}${adminBasePath}?invite=${encodeURIComponent(token)}`;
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
      const deviceId = decodeURIComponent(pathname.slice('/api/auth/devices/'.length, -'/revoke'.length));
      const resRev = await revokeDeviceById(deviceId, session.sub);
      if (!resRev.ok) return jsonResponse({ error: resRev.reason }, 404);
      return jsonResponse({ ok: true });
    }

    if (method === 'POST' && pathname.startsWith('/api/auth/invites/') && pathname.endsWith('/revoke')) {
      if (!isOwner) return jsonResponse({ error: 'فقط المالك يمكنه إلغاء الروابط.' }, 403);
      const jti = decodeURIComponent(pathname.slice('/api/auth/invites/'.length, -'/revoke'.length));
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
      await saveTelemetryState({
        counters: {},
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
      });
      return jsonResponse({ ok: true });
    }

    // --- Shared Editorial Operations (Owner + Bound Operator) ---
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
