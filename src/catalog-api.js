export const LOGO_URL = '/brand/logo.png';
export const PDF_BASE = 'https://alsaeeduni.edu.ye/images/pdf/';
export const OFFICIAL_URL = 'https://alsaeeduni.edu.ye';

export const FUTURE_CODERS = {
  name: 'Future Coders',
  website: 'https://futurecodehq.com',
  websiteLabel: 'futurecodehq.com',
  email: 'futurecodershq@gmail.com',
  phone: '+966 56 533 0259',
  whatsapp: 'https://wa.me/966565330259',
  logoWhite: '/brand/future-coders-white.svg',
  logoPrimary: '/brand/future-coders-primary.svg',
};

const COVER_DIMENSIONS = {
  '/covers/book1.png': { w: 460, h: 675, thumb: '/covers/thumbs/book1.webp' },
  '/covers/book2.png': { w: 460, h: 596, thumb: '/covers/thumbs/book2.webp' },
  '/covers/book3.png': { w: 460, h: 681, thumb: '/covers/thumbs/book3.webp' },
  '/covers/book4.png': { w: 460, h: 675, thumb: '/covers/thumbs/book4.webp' },
  '/covers/book5.jpg': { w: 460, h: 650, thumb: '/covers/thumbs/book5.webp' },
  '/covers/book6.png': { w: 460, h: 651, thumb: '/covers/thumbs/book6.webp' },
  '/covers/book7.png': { w: 460, h: 595, thumb: '/covers/thumbs/book7.webp' },
  '/covers/book8.png': { w: 460, h: 650, thumb: '/covers/thumbs/book8.webp' },
  '/covers/book9.png': { w: 460, h: 651, thumb: '/covers/thumbs/book9.webp' },
};

const CATALOG_CACHE_KEY = 'saeedbooks_public_catalog_v2';
const CATALOG_CACHE_TTL_MS = 90 * 1000;
let memoryCatalogCache = null;
let inFlightCatalogPromise = null;

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function coverThumbMeta(coverPath) {
  const clean = String(coverPath || '').trim();
  const mapped = COVER_DIMENSIONS[clean];
  if (mapped) {
    return {
      thumbSrc: mapped.thumb,
      fullSrc: clean,
      width: mapped.w,
      height: mapped.h,
    };
  }
  return {
    thumbSrc: clean || '/covers/thumbs/book1.webp',
    fullSrc: clean || '/covers/book1.png',
    width: 460,
    height: 650,
  };
}

const ALLOWED_PDF_HOSTS = new Set(['alsaeeduni.edu.ye', 'www.alsaeeduni.edu.ye', 'books.futurecodehq.com']);

export function isSafeClientCoverUrl(cover) {
  const raw = String(cover || '').trim();
  if (!raw || raw.includes('..') || raw.includes('\\') || /\s/.test(raw) || raw.startsWith('//')) return false;
  return (
    /^\/covers\/[a-zA-Z0-9._-]+$/.test(raw) ||
    /^\/api\/covers\/[a-zA-Z0-9._-]+$/.test(raw) ||
    /^[a-zA-Z0-9][a-zA-Z0-9._-]*\.(png|jpe?g|webp)$/i.test(raw)
  );
}

export function resolvePdfUrl(pdf) {
  const raw = String(pdf || '').trim();
  if (!raw || raw.includes('..') || raw.includes('\\') || /\s/.test(raw) || raw.startsWith('//')) return '';
  if (/^[a-zA-Z0-9][a-zA-Z0-9._-]*\.pdf$/i.test(raw)) return `${PDF_BASE}${raw}`;
  if (/^\/pdfs\/[a-zA-Z0-9._-]+\.pdf$/i.test(raw)) return raw;
  if (/^https:\/\//i.test(raw)) {
    try {
      const parsed = new URL(raw);
      if (parsed.username || parsed.password) return '';
      const host = parsed.hostname.toLowerCase();
      return ALLOWED_PDF_HOSTS.has(host) || host.endsWith('.alsaeeduni.edu.ye') ? raw : '';
    } catch {
      return '';
    }
  }
  return '';
}

function escapeBibtexVal(val) {
  return String(val ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\\/g, '\\textbackslash ')
    .replace(/([{}%$&#_~^])/g, '\\$1')
    .trim();
}

function cleanRisLine(val) {
  return String(val ?? '').replace(/[\r\n]+/g, ' ').trim();
}

export function splitKeywords(str) {
  return String(str || '')
    .split(/[،,]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function splitPeople(str) {
  return String(str || '')
    .split(/[،,&]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function parsePageCount(pagesStr) {
  const match = String(pagesStr || '').match(/\d+/);
  return match ? Number(match[0]) : 0;
}

export function isEnglishBook(book) {
  return /^english$/i.test(String(book?.language || '').trim());
}

export function hasLatinDominance(text) {
  const raw = String(text || '').trim();
  if (!raw) return false;
  const latin = (raw.match(/[A-Za-z]/g) || []).length;
  const arabic = (raw.match(/[\u0600-\u06FF]/g) || []).length;
  return latin > arabic;
}

export function isProvisionalIdentifier(val) {
  const str = String(val || '').trim();
  if (!str) return true;
  return str.startsWith('10.0000/') || /^2958-000\d$/i.test(str);
}

export function formatArabicCount(count, forms) {
  const n = Number(count || 0);
  if (n === 1) return forms.one;
  if (n === 2) return forms.two;
  if (n >= 3 && n <= 10) return `${n} ${forms.few}`;
  return `${n} ${forms.many}`;
}

function getDoiCitationSuffix(book) {
  if (!book?.doi || isProvisionalIdentifier(book.doi)) return '';
  return ` https://doi.org/${book.doi}`;
}

export function formatCitation(book) {
  const isEn = isEnglishBook(book);
  const doiSuffix = getDoiCitationSuffix(book);
  if (isEn) {
    const trans = book.translator ? ` (${book.translator}, Trans.).` : '';
    const ed = book.edition ? ` (${book.edition} ed.).` : '.';
    return `${book.authors}. (${book.year}). ${book.title}${ed}${trans} Al-Saeed University Publishing House.${doiSuffix}`;
  }
  const transPart = book.translator ? ` (ترجمة: ${book.translator})` : '';
  const edPart = book.edition ? ` (ط. ${book.edition})` : '';
  return `${book.authors}. (${book.year}). ${book.title}${edPart}${transPart}. تعز: دار جامعة السعيد للطباعة والنشر.${doiSuffix ? ` ${doiSuffix}` : ''}`;
}

export function formatCitationByStyle(book, style = 'apa') {
  const mode = String(style || 'apa').toLowerCase();
  const isEn = isEnglishBook(book);
  const doiSuffix = getDoiCitationSuffix(book);
  const key = String(book.recordCode || book.id || 'spph-book').replace(/[^a-zA-Z0-9_-]/g, '');

  if (mode === 'mla') {
    if (isEn) {
      const ed = book.edition ? `, ${book.edition} ed.` : '';
      const tr = book.translator ? `, translated by ${book.translator}` : '';
      return `${book.authors}. ${book.title}${tr}${ed}, Al-Saeed University Publishing House, ${book.year}.${doiSuffix ? ` ${doiSuffix}.` : ''}`;
    }
    const tr = book.translator ? `، ترجمة: ${book.translator}` : '';
    const ed = book.edition ? `، الطبعة ${book.edition}` : '';
    return `${book.authors}. ${book.title}${tr}${ed}، دار جامعة السعيد للطباعة والنشر، ${book.year}.${doiSuffix ? ` ${doiSuffix}.` : ''}`;
  }

  if (mode === 'chicago') {
    if (isEn) {
      const tr = book.translator ? ` Translated by ${book.translator}.` : '';
      return `${book.authors}. ${book.title}.${tr} Taiz: Al-Saeed University Publishing House, ${book.year}.${doiSuffix}`;
    }
    const tr = book.translator ? ` ترجمة ${book.translator}.` : '';
    const ed = book.edition ? ` الطبعة ${book.edition}.` : '';
    return `${book.authors}. ${book.title}.${ed}${tr} تعز: دار جامعة السعيد للطباعة والنشر، ${book.year}.${doiSuffix}`;
  }

  if (mode === 'bibtex') {
    const authorsBib = splitPeople(book.authors).map(escapeBibtexVal).join(' and ');
    const transBib = splitPeople(book.translator).map(escapeBibtexVal).join(' and ');
    return [
      `@book{${key},`,
      `  title      = {${escapeBibtexVal(book.title)}},`,
      `  author     = {${authorsBib || escapeBibtexVal(book.authors)}},`,
      transBib ? `  translator = {${transBib}},` : null,
      `  year       = {${escapeBibtexVal(book.year)}},`,
      `  publisher  = {${isEn ? 'Al-Saeed University Publishing House' : 'دار جامعة السعيد للطباعة والنشر'}},`,
      `  address    = {${isEn ? 'Taiz, Yemen' : 'تعز، الجمهورية اليمنية'}},`,
      book.edition ? `  edition    = {${escapeBibtexVal(book.edition)}},` : null,
      book.language ? `  language   = {${escapeBibtexVal(book.language)}},` : null,
      book.doi && !isProvisionalIdentifier(book.doi) ? `  doi        = {${escapeBibtexVal(book.doi)}},` : null,
      book.issn && !isProvisionalIdentifier(book.issn) ? `  isbn       = {${escapeBibtexVal(book.issn)}},` : null,
      `  url        = {${typeof location !== 'undefined' ? `${location.origin}/books/${encodeURIComponent(book.id)}` : ''}},`,
      `}`,
    ]
      .filter(Boolean)
      .join('\n');
  }

  if (mode === 'ris') {
    const authorsList = splitPeople(book.authors).map(cleanRisLine);
    const transList = splitPeople(book.translator).map(cleanRisLine);
    const recordUrl = typeof location !== 'undefined' ? `${location.origin}/books/${encodeURIComponent(book.id)}` : '';
    return [
      'TY  - BOOK',
      `TI  - ${cleanRisLine(book.title)}`,
      ...authorsList.map((a) => `AU  - ${a}`),
      ...transList.map((t) => `A2  - ${t}`),
      `PY  - ${cleanRisLine(book.year)}`,
      `PB  - ${isEn ? 'Al-Saeed University Publishing House' : 'دار جامعة السعيد للطباعة والنشر'}`,
      `CY  - ${isEn ? 'Taiz, Yemen' : 'تعز، الجمهورية اليمنية'}`,
      `LA  - ${isEn ? 'en' : 'ar'}`,
      book.edition ? `ET  - ${cleanRisLine(book.edition)}` : null,
      book.summary ? `AB  - ${cleanRisLine(book.summary)}` : null,
      book.doi && !isProvisionalIdentifier(book.doi) ? `DO  - ${cleanRisLine(book.doi)}` : null,
      book.issn && !isProvisionalIdentifier(book.issn) ? `SN  - ${cleanRisLine(book.issn)}` : null,
      book.keywords ? `KW  - ${cleanRisLine(book.keywords)}` : null,
      recordUrl ? `UR  - ${recordUrl}` : null,
      'ER  - ',
    ]
      .filter(Boolean)
      .join('\n');
  }

  return formatCitation(book);
}

export function downloadTextFile(filename, content, mimeType = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function renderFutureCodersDarkFooterSignature() {
  return `<div class="fc-footer-signature" data-testid="future-coders-signature">
    <div class="fc-sig-brand">
      <span class="fc-sig-label">تصميم وتطوير</span>
      <a href="${FUTURE_CODERS.website}" target="_blank" rel="noopener noreferrer" aria-label="Future Coders official website" class="fc-sig-logo-link">
        <img
          src="${FUTURE_CODERS.logoWhite}"
          alt="${FUTURE_CODERS.name}"
          width="136"
          height="21"
          loading="eager"
          class="fc-sig-logo"
        />
      </a>
    </div>
    <div class="fc-sig-contacts">
      <a href="mailto:${FUTURE_CODERS.email}" dir="ltr" translate="no" class="fc-sig-link">${FUTURE_CODERS.email}</a>
      <a
        href="${FUTURE_CODERS.whatsapp}"
        target="_blank"
        rel="noopener noreferrer"
        dir="ltr"
        translate="no"
        aria-label="التواصل مع Future Coders عبر واتساب: ${FUTURE_CODERS.phone}"
        class="fc-sig-link fc-sig-phone"
      >${FUTURE_CODERS.phone}</a>
    </div>
  </div>`;
}

function readCachedCatalog() {
  if (memoryCatalogCache && Date.now() - memoryCatalogCache.ts < CATALOG_CACHE_TTL_MS) {
    return memoryCatalogCache;
  }
  try {
    const raw = sessionStorage.getItem(CATALOG_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.books) && Date.now() - Number(parsed.ts || 0) < CATALOG_CACHE_TTL_MS) {
      memoryCatalogCache = parsed;
      return parsed;
    }
  } catch {
    // Ignore storage issues
  }
  return null;
}

function writeCachedCatalog(books, sourceMode) {
  const payload = { books, sourceMode, ts: Date.now() };
  memoryCatalogCache = payload;
  try {
    sessionStorage.setItem(CATALOG_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota issues
  }
}

async function fetchCatalogNetwork() {
  if (inFlightCatalogPromise) return inFlightCatalogPromise;
  inFlightCatalogPromise = (async () => {
    try {
      const res = await fetch('/api/books?status=published');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const books = data.books || [];
      writeCachedCatalog(books, 'api');
      return { books, sourceMode: 'api' };
    } catch {
      const seedRes = await fetch('/src/data/books-seed.json');
      const seed = await seedRes.json();
      const books = seed.filter((b) => (b.status || 'published') === 'published');
      writeCachedCatalog(books, 'static');
      return { books, sourceMode: 'static' };
    } finally {
      inFlightCatalogPromise = null;
    }
  })();
  return inFlightCatalogPromise;
}

export async function loadPublicCatalog({ onRevalidate } = {}) {
  const cached = readCachedCatalog();
  if (cached) {
    fetchCatalogNetwork().then((fresh) => {
      if (onRevalidate && JSON.stringify(fresh.books) !== JSON.stringify(cached.books)) {
        onRevalidate(fresh);
      }
    }).catch(() => {});
    return { books: cached.books, sourceMode: cached.sourceMode };
  }
  return fetchCatalogNetwork();
}

const prefetchedCovers = new Set();
export function prefetchBookAssets(book) {
  if (!book) return;
  const meta = coverThumbMeta(book.cover);
  for (const src of [meta.thumbSrc, meta.fullSrc]) {
    if (!src || prefetchedCovers.has(src)) continue;
    prefetchedCovers.add(src);
    const img = new Image();
    img.src = src;
  }
}

export function trackEvent(type, bookId) {
  if (!type || !bookId) return;
  const body = JSON.stringify({ type, bookId });
  try {
    if (navigator.sendBeacon) {
      const blob = new Blob([body], { type: 'application/json' });
      navigator.sendBeacon('/api/events', blob);
      return;
    }
  } catch {
    // Fall through to keepalive fetch
  }
  fetch('/api/events', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
    keepalive: true,
  }).catch(() => {});
}
