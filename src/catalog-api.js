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

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function resolvePdfUrl(pdf) {
  const raw = String(pdf || '').trim();
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw) || raw.startsWith('/')) return raw;
  return `${PDF_BASE}${raw}`;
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

export function formatCitation(book) {
  return `${book.authors}. (${book.year}). ${book.title}${book.edition ? ` (ط. ${book.edition})` : ''}. تعز: دار جامعة السعيد للطباعة والنشر.${book.doi ? ` https://doi.org/${book.doi}` : ''}`;
}

export function formatCitationByStyle(book, style = 'apa') {
  const mode = String(style || 'apa').toLowerCase();
  const translatorPart = book.translator ? `، ترجمة: ${book.translator}` : '';
  const doiUrl = book.doi ? `https://doi.org/${book.doi}` : '';
  const key = String(book.recordCode || book.id || 'spph-book').replace(/[^a-zA-Z0-9_-]/g, '');

  if (mode === 'mla') {
    return `${book.authors}. ${book.title}${translatorPart ? `. ${translatorPart}` : ''}. ${book.edition || 'الأولى'}، دار جامعة السعيد للطباعة والنشر، ${book.year}.${doiUrl ? ` ${doiUrl}.` : ''}`;
  }
  if (mode === 'chicago') {
    return `${book.authors}. ${book.title}. ${book.edition ? `الطبعة ${book.edition}. ` : ''}${translatorPart ? `${book.translator} (مترجم). ` : ''}تعز: دار جامعة السعيد للطباعة والنشر، ${book.year}.${doiUrl ? ` ${doiUrl}.` : ''}`;
  }
  if (mode === 'bibtex') {
    return [
      `@book{${key},`,
      `  title     = {${book.title}},`,
      `  author    = {${book.authors}},`,
      book.translator ? `  translator = {${book.translator}},` : null,
      `  year      = {${book.year}},`,
      `  publisher = {دار جامعة السعيد للطباعة والنشر},`,
      `  address   = {تعز، الجمهورية اليمنية},`,
      book.edition ? `  edition   = {${book.edition}},` : null,
      book.language ? `  language  = {${book.language}},` : null,
      book.doi ? `  doi       = {${book.doi}},` : null,
      book.issn ? `  issn      = {${book.issn}},` : null,
      `}`,
    ]
      .filter(Boolean)
      .join('\n');
  }
  if (mode === 'ris') {
    const authorsList = splitPeople(book.authors);
    return [
      'TY  - BOOK',
      `TI  - ${book.title}`,
      ...authorsList.map((a) => `AU  - ${a}`),
      `PY  - ${book.year}`,
      'PB  - دار جامعة السعيد للطباعة والنشر',
      'CY  - Taiz, Yemen',
      book.edition ? `ET  - ${book.edition}` : null,
      book.doi ? `DO  - ${book.doi}` : null,
      book.issn ? `SN  - ${book.issn}` : null,
      book.keywords ? `KW  - ${book.keywords}` : null,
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
          width="1922"
          height="290"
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

export async function loadPublicCatalog() {
  try {
    const res = await fetch('/api/books?status=published', { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return { books: data.books || [], sourceMode: 'api' };
  } catch (err) {
    console.warn('API unavailable, falling back to bundled seed:', err.message);
    const seedRes = await fetch('/src/data/books-seed.json');
    const seed = await seedRes.json();
    return {
      books: seed.filter((b) => (b.status || 'published') === 'published'),
      sourceMode: 'static',
    };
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
