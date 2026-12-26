import {
  LOGO_URL,
  OFFICIAL_URL,
  SPPH_LOGO_URL,
  coverThumbMeta,
  downloadTextFile,
  escapeHtml,
  formatArabicCount,
  formatCitationByStyle,
  hasLatinDominance,
  isEnglishBook,
  isProvisionalIdentifier,
  loadPublicCatalog,
  parsePageCount,
  prefetchBookAssets,
  renderFutureCodersDarkFooterSignature,
  resolvePdfUrl,
  splitKeywords,
  splitPeople,
  trackEvent,
} from './catalog-api.js';
import { setTrustedHtml } from './trusted-ui.js';

let cachedPublishedBooks = [];
let lastTrackedViewId = null;
let spotlightIndex = 0;

const ICON_SEARCH = `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>`;
const ICON_CLOSE = `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>`;
const ICON_MENU = `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>`;
const ICON_EXPAND = `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>`;
const ICON_DOC = `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h6"/></svg>`;

const BOOK_COUNT_FORMS = { one: 'كتاب واحد', two: 'كتابان', few: 'كتب', many: 'كتابًا' };
const TOPIC_COUNT_FORMS = { one: 'تخصص علمي واحد', two: 'تخصصان علميان', few: 'تخصصات علمية', many: 'تخصصًا علميًا' };

const uiState = {
  topic: 'all',
  year: 'all',
  lang: 'all',
  author: 'all',
  query: '',
  sort: 'code-asc',
  viewMode: 'grid',
};

function hydrateStateFromUrl() {
  const params = new URLSearchParams(location.search);
  uiState.topic = params.get('topic') || 'all';
  uiState.year = params.get('year') || 'all';
  uiState.lang = params.get('lang') || 'all';
  uiState.author = params.get('author') || 'all';
  uiState.query = params.get('q') || '';
  uiState.sort = params.get('sort') || 'code-asc';
  uiState.viewMode = params.get('view') === 'list' ? 'list' : 'grid';
}

function syncStateToUrl() {
  if (location.pathname !== '/') return;
  const params = new URLSearchParams();
  if (uiState.topic !== 'all') params.set('topic', uiState.topic);
  if (uiState.year !== 'all') params.set('year', uiState.year);
  if (uiState.lang !== 'all') params.set('lang', uiState.lang);
  if (uiState.author !== 'all') params.set('author', uiState.author);
  if (uiState.query) params.set('q', uiState.query);
  if (uiState.sort !== 'code-asc') params.set('sort', uiState.sort);
  if (uiState.viewMode !== 'grid') params.set('view', uiState.viewMode);
  const qs = params.toString();
  history.replaceState({}, '', qs ? `/?${qs}` : '/');
}

function header() {
  return `<a class="skip-link" href="#main-content">انتقال إلى المحتوى الرئيسي</a>
  <div class="utility-strip">
    <div class="container utility-inner">
      <span>جامعة السعيد · دار الطباعة والنشر</span>
      <div class="utility-links">
        <a href="${OFFICIAL_URL}/" target="_blank" rel="noopener noreferrer">موقع الجامعة</a>
        <a href="${OFFICIAL_URL}/en/" target="_blank" rel="noopener noreferrer">English</a>
        <a href="#footer-contact">تواصل مع الدار</a>
      </div>
    </div>
  </div>
  <header class="site-header">
    <div class="container header-main">
      <a class="brand spph-header-lockup" href="/" data-spa-link>
        <img src="${LOGO_URL}" alt="شعار جامعة السعيد" width="246" height="45">
        <img class="spph-header-logo" src="${SPPH_LOGO_URL}" alt="شعار دار جامعة السعيد للطباعة والنشر" width="42" height="40">
      </a>
      <nav class="mainnav" aria-label="التنقل الرئيسي للبحث والنشر">
        <a href="/" data-spa-link class="active">الكتب المنشورة</a>
        <a href="${OFFICIAL_URL}/research/published-research" target="_blank" rel="noopener noreferrer">الأبحاث المنشورة</a>
        <a href="https://journal.alsaeeduni.edu.ye/" target="_blank" rel="noopener noreferrer">مجلات الجامعة</a>
        <a href="${OFFICIAL_URL}/?Itemid=674" target="_blank" rel="noopener noreferrer">المكتبة الرقمية</a>
      </nav>
      <button class="menu-button" type="button" id="mobile-nav-toggle" aria-label="فتح قائمة التنقل" aria-expanded="false" aria-controls="mobile-drawer">
        ${ICON_MENU}
      </button>
    </div>
    <div class="mobile-drawer" id="mobile-drawer">
      <div class="mobile-drawer-inner">
        <nav class="container mobile-drawer-nav" aria-label="قائمة الجوال">
          <a href="/" data-spa-link class="active">الكتب المنشورة</a>
          <a href="${OFFICIAL_URL}/research/published-research" target="_blank" rel="noopener noreferrer">الأبحاث المنشورة</a>
          <a href="https://journal.alsaeeduni.edu.ye/" target="_blank" rel="noopener noreferrer">مجلات الجامعة</a>
          <a href="${OFFICIAL_URL}/?Itemid=674" target="_blank" rel="noopener noreferrer">المكتبة الرقمية</a>
          <a href="${OFFICIAL_URL}/" target="_blank" rel="noopener noreferrer">موقع جامعة السعيد</a>
        </nav>
      </div>
    </div>
  </header>`;
}

function footer() {
  return `<footer class="footer" id="footer-contact">
    <div class="container footer-grid">
      <div>
        <a class="footer-brand-plaque spph-header-lockup" href="${OFFICIAL_URL}/" target="_blank" rel="noopener noreferrer" aria-label="الموقع الرسمي لجامعة السعيد">
          <img src="${LOGO_URL}" alt="شعار جامعة السعيد" width="205" height="38" loading="lazy">
          <img class="spph-header-logo" src="${SPPH_LOGO_URL}" alt="شعار دار جامعة السعيد للطباعة والنشر" width="38" height="37" loading="lazy">
        </a>
        <p>دار جامعة السعيد للطباعة والنشر<br>تعز، الجمهورية اليمنية</p>
      </div>
      <div>
        <h3>البحث العلمي والنشر</h3>
        <a href="/" data-spa-link>الكتب المنشورة</a>
        <a href="${OFFICIAL_URL}/research/published-research" target="_blank" rel="noopener noreferrer">الأبحاث المنشورة</a>
        <a href="https://journal.alsaeeduni.edu.ye/" target="_blank" rel="noopener noreferrer">مجلات الجامعة</a>
        <a href="${OFFICIAL_URL}/?Itemid=674" target="_blank" rel="noopener noreferrer">المكتبة الرقمية</a>
      </div>
      <div>
        <h3>معلومات التواصل</h3>
        <div class="footer-contact-list">
          <span class="footer-contact-row">الهاتف: <a class="footer-inline-link" href="tel:+9674271558"><bdi dir="ltr">04-271558</bdi></a> / <a class="footer-inline-link" href="tel:+9674271560"><bdi dir="ltr">04-271560</bdi></a></span>
          <a href="mailto:info@alsaeeduni.edu.ye">البريد الإلكتروني: <bdi dir="ltr">info@alsaeeduni.edu.ye</bdi></a>
          <a href="${OFFICIAL_URL}/" target="_blank" rel="noopener noreferrer">الموقع الرسمي: <bdi dir="ltr">alsaeeduni.edu.ye</bdi></a>
          <a href="https://maps.google.com/?q=Al-Saeed+University+Taiz+Yemen" target="_blank" rel="noopener noreferrer">العنوان: ص.ب 4999، تعز، اليمن</a>
        </div>
      </div>
    </div>
    <div class="container footer-bottom">
      <span>© 2026 جامعة السعيد. جميع الحقوق محفوظة.</span>
      ${renderFutureCodersDarkFooterSignature()}
    </div>
  </footer>`;
}

function volumeImage(book, { highRes = false, priority = false } = {}) {
  const meta = coverThumbMeta(book.cover);
  const src = highRes ? meta.fullSrc : meta.thumbSrc;
  const fetchAttr = priority ? 'fetchpriority="high" loading="eager" decoding="sync"' : 'loading="lazy" decoding="async"';
  return `<span class="volume-plate"><img src="${escapeHtml(src)}" alt="غلاف كتاب ${escapeHtml(book.title)}" width="${meta.width}" height="${meta.height}" ${fetchAttr}></span>`;
}

function dirAttrFor(text) {
  return hasLatinDominance(text) ? ' dir="ltr" lang="en"' : '';
}

function matchesLanguageBucket(book, bucket) {
  const lang = String(book.language || '').trim();
  if (bucket === 'all') return true;
  if (bucket === 'ar') return lang.includes('العربية') && !lang.includes('مترجم') && !book.translator;
  if (bucket === 'translated') return lang.includes('مترجم') || Boolean(book.translator);
  if (bucket === 'en') return /^english$/i.test(lang);
  return true;
}

function matchesAuthor(book, selectedAuthor) {
  if (selectedAuthor === 'all') return true;
  const people = splitPeople(book.authors).concat(splitPeople(book.translator));
  return people.includes(selectedAuthor);
}

function getSpotlightBooks(books) {
  const preferredIds = ['electrochemistry-basics', 'chemical-engineering', 'electrochemistry-translated'];
  const picked = preferredIds.map((id) => books.find((b) => b.id === id)).filter(Boolean);
  if (picked.length) return picked;
  return books.slice(0, 3);
}

function renderSpotlightContent(book) {
  if (!book) return '';
  const titleDir = dirAttrFor(book.title);
  const authDir = dirAttrFor(book.authors);
  const pagesHtml = `<bdi>${escapeHtml(book.pages)}</bdi>`;
  return `<a href="/books/${encodeURIComponent(book.id)}" data-spa-link data-prefetch-id="${escapeHtml(book.id)}" aria-label="عرض سجل ${escapeHtml(book.title)}">${volumeImage(book, { priority: true })}</a>
    <div class="spotlight-meta">
      <span class="spotlight-label-row">
        <img class="spotlight-spph-logo" src="${SPPH_LOGO_URL}" alt="دار جامعة السعيد للطباعة والنشر" width="24" height="23">
        <span>${escapeHtml(book.field)} · ${escapeHtml(book.year)}</span>
      </span>
      <h2${titleDir}><a href="/books/${encodeURIComponent(book.id)}" data-spa-link data-prefetch-id="${escapeHtml(book.id)}">${escapeHtml(book.title)}</a></h2>
      <p class="spotlight-authors"${authDir}>${escapeHtml(book.authors)}</p>
      <p class="spotlight-specs">${escapeHtml(book.field)}، ${pagesHtml}</p>
      <a class="spotlight-cta" href="/books/${encodeURIComponent(book.id)}" data-spa-link data-prefetch-id="${escapeHtml(book.id)}">استعراض الكتاب</a>
    </div>`;
}

function bookEntryCard(book, i, staggerIdx = 0) {
  const pdfHref = resolvePdfUrl(book.pdf);
  const titleDir = dirAttrFor(book.title);
  const authDir = dirAttrFor(book.authors);
  const edText = isEnglishBook(book) ? `${book.edition} ed.` : `الطبعة ${book.edition}`;
  return `<article class="book-entry">
    <a class="entry-cover-link" href="/books/${encodeURIComponent(book.id)}" data-spa-link data-prefetch-id="${escapeHtml(book.id)}" aria-label="فتح سجل ${escapeHtml(book.title)}">${volumeImage(book)}</a>
    <div class="entry-body">
      <div class="entry-code">${escapeHtml(book.field)} · ${escapeHtml(book.year)}</div>
      <h3 class="entry-title"${titleDir}><a href="/books/${encodeURIComponent(book.id)}" data-spa-link data-prefetch-id="${escapeHtml(book.id)}">${escapeHtml(book.title)}</a></h3>
      ${book.arabic ? `<p class="entry-subtitle">${escapeHtml(book.arabic)}</p>` : ''}
      <p class="entry-authors"${authDir}>${escapeHtml(book.authors)}</p>
      <p class="entry-specs">${escapeHtml(book.field)} (<bdi>${escapeHtml(edText)}</bdi>، <bdi>${escapeHtml(book.pages)}</bdi>)</p>
      <div class="entry-actions">
        <a class="entry-link-primary" href="/books/${encodeURIComponent(book.id)}" data-spa-link data-prefetch-id="${escapeHtml(book.id)}">عرض السجل</a>
        <button type="button" class="entry-action-text" data-quick-view="${escapeHtml(book.id)}">نظرة سريعة</button>
        ${pdfHref ? `<a class="entry-action-text" href="${escapeHtml(pdfHref)}" target="_blank" rel="noopener noreferrer" data-card-pdf="${escapeHtml(book.id)}">${ICON_DOC} PDF</a>` : ''}
      </div>
    </div>
  </article>`;
}

function bookTableRow(book, i, staggerIdx = 0) {
  const meta = coverThumbMeta(book.cover);
  const pdfHref = resolvePdfUrl(book.pdf);
  const titleDir = dirAttrFor(book.title);
  const authDir = dirAttrFor(book.authors);
  const edText = isEnglishBook(book) ? `${book.edition} ed.` : `الطبعة ${book.edition}`;
  return `<tr>
    <td><span class="entry-code">${staggerIdx + 1}</span></td>
    <td>
      <a href="/books/${encodeURIComponent(book.id)}" data-spa-link data-prefetch-id="${escapeHtml(book.id)}">
        <img class="bib-mini-cover" src="${escapeHtml(meta.thumbSrc)}" alt="" width="44" height="${Math.round((44 * meta.height) / meta.width)}" loading="lazy">
      </a>
    </td>
    <td>
      <a class="bib-title-link" href="/books/${encodeURIComponent(book.id)}" data-spa-link data-prefetch-id="${escapeHtml(book.id)}"${titleDir}>${escapeHtml(book.title)}</a>
      <span class="bib-author-sub"${authDir}>${escapeHtml(book.authors)}</span>
    </td>
    <td>${escapeHtml(book.field)}</td>
    <td>${escapeHtml(edText)}</td>
    <td>${escapeHtml(book.pages)}</td>
    <td>${escapeHtml(book.year)}</td>
    <td>
      <div class="entry-actions">
        <a class="entry-link-primary" href="/books/${encodeURIComponent(book.id)}" data-spa-link data-prefetch-id="${escapeHtml(book.id)}">السجل</a>
        ${pdfHref ? `<a class="entry-action-text" href="${escapeHtml(pdfHref)}" target="_blank" rel="noopener noreferrer" data-card-pdf="${escapeHtml(book.id)}">PDF</a>` : ''}
      </div>
    </td>
  </tr>`;
}

function home(books) {
  const topics = [...new Set(books.map((b) => b.field).filter(Boolean))];
  const years = [...new Set(books.map((b) => String(b.year || '')).filter(Boolean))].sort((a, b) => b.localeCompare(a));
  const authors = [...new Set(books.flatMap((b) => splitPeople(b.authors).concat(splitPeople(b.translator))))].sort((a, b) =>
    a.localeCompare(b, 'ar')
  );
  const arCount = books.filter((b) => matchesLanguageBucket(b, 'ar')).length;
  const trCount = books.filter((b) => matchesLanguageBucket(b, 'translated')).length;
  const enCount = books.filter((b) => matchesLanguageBucket(b, 'en')).length;
  const spotlightBooks = getSpotlightBooks(books);
  const activeSpot = spotlightBooks[spotlightIndex % spotlightBooks.length] || books[0];

  return `${header()}<main id="main-content">
    <section class="exhibition-band">
      <div class="container">
        <nav class="breadcrumb" aria-label="مسار الصفحة">
          <a href="/" data-spa-link>الرئيسية</a>
          <span aria-hidden="true">/</span>
          <span>البحث العلمي</span>
          <span aria-hidden="true">/</span>
          <strong>الكتب المنشورة</strong>
        </nav>

        <div class="exhibition-grid">
          <div class="exhibition-copy">
            <p class="press-imprint">دار جامعة السعيد للطباعة والنشر</p>
            <h1>الكتب المنشورة</h1>
            <p class="exhibition-lead">إصدارات علمية ومراجع أكاديمية محكّمة في الكيمياء والهندسة وعلوم الأغذية والصيدلة، متاحة للبحث والاقتباس المعياري والتحميل الرقمي.</p>

            <form class="catalog-search-form" role="search" id="hero-search-form">
              <label for="search" class="sr-only">ابحث في الكتب والمؤلفين والموضوعات</label>
              <div class="search-box">
                <span class="search-box-icon">${ICON_SEARCH}</span>
                <input id="search" name="q" type="search" value="${escapeHtml(uiState.query)}" autocomplete="off" placeholder="ابحث بعنوان الكتاب أو اسم المؤلف أو التخصص العلمي…">
                <button type="button" class="search-clear-btn" id="search-clear" aria-label="مسح البحث" ${uiState.query ? '' : 'hidden'}>${ICON_CLOSE}</button>
              </div>
            </form>

            <p class="exhibition-metrics-line">${escapeHtml(formatArabicCount(books.length, BOOK_COUNT_FORMS))} في ${escapeHtml(formatArabicCount(topics.length, TOPIC_COUNT_FORMS))}</p>
          </div>

          <aside class="spotlight-stage" aria-label="إصدار مختار">
            <div class="spotlight-head">
              <span class="spotlight-label">مختارات دار النشر</span>
              <div class="spotlight-pager" role="tablist" aria-label="تبديل الكتاب المختار">
                ${spotlightBooks
                  .map(
                    (b, idx) =>
                      `<button type="button" class="spotlight-tab ${idx === spotlightIndex % spotlightBooks.length ? 'active' : ''}" data-spot-idx="${idx}" aria-label="عرض ${escapeHtml(b.title)}">${idx + 1}</button>`
                  )
                  .join('')}
              </div>
            </div>
            <div class="spotlight-book is-swapping" id="spotlight-book">${renderSpotlightContent(activeSpot)}</div>
          </aside>
        </div>
      </div>
    </section>

    <section class="container catalog-section">
      <div class="catalog-heading">
        <div>
          <h2>فهرس المؤلفات العلمية</h2>
          <p id="result-count" aria-live="polite">${escapeHtml(formatArabicCount(books.length, BOOK_COUNT_FORMS))} متاحة في الفهرس</p>
        </div>
        <div class="catalog-controls">
          <div class="view-switcher" role="group" aria-label="طريقة عرض الفهرس">
            <button type="button" class="view-btn ${uiState.viewMode === 'grid' ? 'active' : ''}" data-view-mode="grid">معرض الأغلفة</button>
            <button type="button" class="view-btn ${uiState.viewMode === 'list' ? 'active' : ''}" data-view-mode="list">جدول مفهرس</button>
          </div>
          <div class="catalog-sort">
            <label for="sort">الترتيب</label>
            <select id="sort" name="sort">
              <option value="code-asc" ${uiState.sort === 'code-asc' ? 'selected' : ''}>الترتيب الافتراضي (المعتمد)</option>
              <option value="newest" ${uiState.sort === 'newest' ? 'selected' : ''}>سنة النشر (الأحدث أولًا)</option>
              <option value="title-asc" ${uiState.sort === 'title-asc' ? 'selected' : ''}>العنوان (أ إلى ي)</option>
              <option value="author-asc" ${uiState.sort === 'author-asc' ? 'selected' : ''}>المؤلف (أ إلى ي)</option>
              <option value="pages-desc" ${uiState.sort === 'pages-desc' ? 'selected' : ''}>عدد الصفحات (الأكثر)</option>
            </select>
          </div>
        </div>
      </div>

      <div class="catalog-layout">
        <aside class="filters" aria-label="أدوات التصفية">
          <div class="filter-block">
            <div class="filter-block-head">
              <h3>تصفية النتائج</h3>
              <button class="filter-reset" id="reset-filter" type="button">إعادة ضبط</button>
            </div>
          </div>

          <div class="filter-block">
            <h4>التخصص العلمي</h4>
            <div class="filter-list">
              <button class="filter-opt topic ${uiState.topic === 'all' ? 'active' : ''}" type="button" data-topic="all">كل التخصصات <span>${books.length}</span></button>
              ${topics
                .map(
                  (t) =>
                    `<button class="filter-opt topic ${uiState.topic === t ? 'active' : ''}" type="button" data-topic="${escapeHtml(t)}">${escapeHtml(t)} <span>${books.filter((b) => b.field === t).length}</span></button>`
                )
                .join('')}
            </div>
          </div>

          <div class="filter-block">
            <h4>المؤلف أو المترجم</h4>
            <label for="author-filter" class="sr-only">تصفية حسب المؤلف أو المترجم</label>
            <select id="author-filter" class="author-select">
              <option value="all">جميع المؤلفين (${authors.length})</option>
              ${authors
                .map((a) => `<option value="${escapeHtml(a)}" ${uiState.author === a ? 'selected' : ''}>${escapeHtml(a)}</option>`)
                .join('')}
            </select>
          </div>

          <div class="filter-block">
            <h4>اللغة والإصدار</h4>
            <div class="filter-list">
              <button class="filter-opt lang-option ${uiState.lang === 'all' ? 'active' : ''}" type="button" data-lang="all">جميع اللغات <span>${books.length}</span></button>
              <button class="filter-opt lang-option ${uiState.lang === 'ar' ? 'active' : ''}" type="button" data-lang="ar">تأليف بالعربية <span>${arCount}</span></button>
              <button class="filter-opt lang-option ${uiState.lang === 'translated' ? 'active' : ''}" type="button" data-lang="translated">إصدارات مترجمة <span>${trCount}</span></button>
              <button class="filter-opt lang-option ${uiState.lang === 'en' ? 'active' : ''}" type="button" data-lang="en">English Editions <span>${enCount}</span></button>
            </div>
          </div>

          <div class="filter-block">
            <h4>سنة النشر</h4>
            <div class="filter-list">
              <button class="filter-opt year-option ${uiState.year === 'all' ? 'active' : ''}" type="button" data-year="all">كل السنوات <span>${books.length}</span></button>
              ${years
                .map(
                  (y) =>
                    `<button class="filter-opt year-option ${uiState.year === y ? 'active' : ''}" type="button" data-year="${escapeHtml(y)}">${escapeHtml(y)} <span>${books.filter((b) => b.year === y).length}</span></button>`
                )
                .join('')}
            </div>
          </div>
        </aside>

        <div class="results">
          <div class="results-bar">
            <strong id="result-label">جميع الكتب المنشورة</strong>
            <span>اضغط على أي كتاب لفتح سجله العلمي وتحميل النسخة الرقمية</span>
          </div>
          <div id="active-chips" class="active-chips" hidden></div>
          <div id="book-results-region"></div>
        </div>
      </div>
    </section>
  </main>${footer()}`;
}

function factsPanel(book) {
  return `<dl class="facts">
    <div><dt>المؤلفون</dt><dd${dirAttrFor(book.authors)}>${escapeHtml(book.authors)}</dd></div>
    ${book.translator ? `<div><dt>الترجمة</dt><dd>${escapeHtml(book.translator)}</dd></div>` : ''}
    <div><dt>الناشر</dt><dd>دار جامعة السعيد للطباعة والنشر، تعز</dd></div>
    <div><dt>التخصص العلمي</dt><dd><a class="fact-topic-link" href="/?topic=${encodeURIComponent(book.field)}" data-jump-topic="${escapeHtml(book.field)}">${escapeHtml(book.field)}</a></dd></div>
    <div><dt>الطبعة والسنة</dt><dd>${escapeHtml(book.edition)} (${escapeHtml(book.year)})</dd></div>
    <div><dt>عدد الصفحات واللغة</dt><dd>${escapeHtml(book.pages)} (${escapeHtml(book.language)})</dd></div>
    ${
      book.doi && !isProvisionalIdentifier(book.doi)
        ? `<div>
            <dt>المعرّف الرقمي (DOI)</dt>
            <dd class="fact-copy-row">
              <span class="identifier">${escapeHtml(book.doi)}</span>
              <button type="button" class="copy-mini-id" data-copy-val="${escapeHtml(book.doi)}">نسخ</button>
            </dd>
          </div>`
        : ''
    }
    ${
      book.issn && !isProvisionalIdentifier(book.issn)
        ? `<div>
            <dt>الترقيم التسلسلي / ISBN</dt>
            <dd class="fact-copy-row">
              <span class="identifier">${escapeHtml(book.issn)}</span>
              <button type="button" class="copy-mini-id" data-copy-val="${escapeHtml(book.issn)}">نسخ</button>
            </dd>
          </div>`
        : ''
    }
  </dl>`;
}

function findRelatedBooks(book, books) {
  const authorTokens = new Set(splitPeople(book.authors).concat(splitPeople(book.translator)));
  return books
    .filter((b) => b.id !== book.id)
    .map((b) => {
      let score = 0;
      if (b.field === book.field) score += 3;
      const otherAuthors = splitPeople(b.authors).concat(splitPeople(b.translator));
      for (const a of otherAuthors) {
        if (authorTokens.has(a)) score += 2;
      }
      return { b, score };
    })
    .filter((item) => item.score > 0)
    .sort((x, y) => y.score - x.score)
    .slice(0, 3)
    .map((item) => item.b);
}

function detail(book, books) {
  if (!book) {
    return `${header()}<main id="main-content" class="not-found container"><h1>السجل غير موجود</h1><p class="not-found-sub">يرجى التأكد من صحة الرابط أو العودة إلى فهرس الكتب المنشورة.</p><a class="btn btn-primary" href="/" data-spa-link>العودة إلى الكتب</a></main>${footer()}`;
  }
  const pdfHref = resolvePdfUrl(book.pdf);
  const keywordTags = splitKeywords(book.keywords);
  const initialCite = formatCitationByStyle(book, 'apa');
  const related = findRelatedBooks(book, books);
  const peopleLinks = splitPeople(book.authors);

  return `${header()}<main id="main-content" class="book-detail" data-book-id="${escapeHtml(book.id)}">
    <section class="detail-folio-head">
      <div class="container">
        <nav class="breadcrumb" aria-label="مسار الصفحة">
          <a href="/" data-spa-link>الرئيسية</a>
          <span aria-hidden="true">/</span>
          <a href="/" data-spa-link>الكتب المنشورة</a>
          <span aria-hidden="true">/</span>
          <strong>${escapeHtml(book.title)}</strong>
        </nav>
        <a class="back-link" href="/" data-spa-link>العودة إلى فهرس الكتب المنشورة</a>
        <div class="book-identity">
          <div>
            <button type="button" class="detail-cover-btn" id="open-cover-lightbox" aria-label="تكبير غلاف الكتاب">
              ${volumeImage(book, { highRes: true, priority: true })}
              <span class="cover-zoom-caption">${ICON_EXPAND} معاينة الغلاف بالحجم الكامل</span>
            </button>
          </div>
          <div class="identity-copy">
            <div class="identity-meta-tags">
              <span class="meta-publisher-plaque">
                <img class="meta-spph-logo" src="${SPPH_LOGO_URL}" alt="دار جامعة السعيد للطباعة والنشر" width="32" height="31">
                <span>دار جامعة السعيد للطباعة والنشر</span>
              </span>
              <span class="meta-type-tag">${escapeHtml(book.field)}</span>
              ${book.translator ? '<span class="meta-type-tag">إصدار علمي مترجم</span>' : ''}
            </div>
            <h1${dirAttrFor(book.title)}>${escapeHtml(book.title)}</h1>
            ${book.arabic ? `<p class="detail-arabic">${escapeHtml(book.arabic)}</p>` : ''}
            <p class="author-line"${dirAttrFor(book.authors)}>
              المؤلفون: ${peopleLinks
                .map((p) => `<button type="button" data-jump-author="${escapeHtml(p)}">${escapeHtml(p)}</button>`)
                .join('، ')}
            </p>
            ${book.translator ? `<p class="translator-line">الترجمة: ${escapeHtml(book.translator)}</p>` : ''}
            <div class="identity-actions">
              ${pdfHref ? `<a class="btn btn-gold" id="download-pdf-link" href="${escapeHtml(pdfHref)}" target="_blank" rel="noopener noreferrer">${ICON_DOC} تحميل / فتح الكتاب (PDF)</a>` : ''}
              <button class="btn btn-dark-outline" type="button" id="copy-citation">نسخ الاقتباس (APA)</button>
              <button class="btn btn-dark-outline" type="button" id="share-book-btn">نسخ رابط السجل</button>
              <button class="btn btn-dark-outline" type="button" id="print-record">طباعة</button>
            </div>
          </div>
        </div>
      </div>
    </section>

    <div class="container">
      <div class="book-detail-grid">
        <article class="book-description">
          <section>
            <h2>عن الكتاب</h2>
            <p class="scholarly-abstract"${dirAttrFor(book.summary)}>${escapeHtml(book.summary || 'لا يوجد ملخص مضاف لهذا السجل.')}</p>
          </section>
          <section>
            <h2>الكلمات المفتاحية</h2>
            <div class="keywords">
              ${
                keywordTags.length
                  ? keywordTags
                      .map((k) => `<button type="button" class="keyword-link" data-jump-query="${escapeHtml(k)}">${escapeHtml(k)}</button>`)
                      .join('')
                  : '<span class="keyword-link">غير مصنفة</span>'
              }
            </div>
          </section>
          <section class="citation-studio">
            <div class="citation-head">
              <h2>الاقتباس العلمي والتصدير</h2>
              <div class="citation-tabs" role="tablist" aria-label="صيغ التوثيق الأكاديمي">
                <button type="button" role="tab" aria-selected="true" tabindex="0" class="cite-tab" data-cite-style="apa">APA</button>
                <button type="button" role="tab" aria-selected="false" tabindex="-1" class="cite-tab" data-cite-style="mla">MLA</button>
                <button type="button" role="tab" aria-selected="false" tabindex="-1" class="cite-tab" data-cite-style="chicago">Chicago</button>
                <button type="button" role="tab" aria-selected="false" tabindex="-1" class="cite-tab" data-cite-style="bibtex">BibTeX</button>
                <button type="button" role="tab" aria-selected="false" tabindex="-1" class="cite-tab" data-cite-style="ris">RIS</button>
              </div>
            </div>
            <div id="citation-box" class="citation-box" role="tabpanel"${dirAttrFor(initialCite)}>${escapeHtml(initialCite)}</div>
            <div class="citation-actions">
              <button type="button" class="btn btn-primary" id="copy-citation-2">نسخ الاقتباس المعروض</button>
              <button type="button" class="btn btn-light" id="dl-bib-btn">تنزيل BibTeX (.bib)</button>
              <button type="button" class="btn btn-light" id="dl-ris-btn">تنزيل RIS (.ris)</button>
            </div>
          </section>
        </article>
        <aside class="publication-panel" aria-label="البيانات الببليوغرافية">
          <div class="panel-title">
            <h2>بيانات النشر</h2>
            <span class="panel-spph-emblem" title="دار جامعة السعيد للطباعة والنشر">
              <img class="panel-spph-logo" src="${SPPH_LOGO_URL}" alt="شعار دار جامعة السعيد للطباعة والنشر" width="36" height="35">
            </span>
          </div>
          ${factsPanel(book)}
        </aside>
      </div>

      ${
        related.length
          ? `<section class="related-section">
              <h2>مؤلفات ذات صلة</h2>
              <div class="related-grid">${related.map((b) => bookEntryCard(b, books.indexOf(b))).join('')}</div>
            </section>`
          : ''
      }
    </div>
  </main>${footer()}`;
}

function showNativeModal(id, title, bodyHtml, { onMount } = {}) {
  document.getElementById(id)?.remove();
  const triggerEl = document.activeElement;
  const dlg = document.createElement('dialog');
  dlg.id = id;
  dlg.className = 'editorial-dialog';
  dlg.setAttribute('aria-labelledby', `${id}-title`);
  setTrustedHtml(
    dlg,
    `<div class="dialog-bar">
      <strong id="${id}-title">${escapeHtml(title)}</strong>
      <button type="button" class="dialog-close" aria-label="إغلاق النافذة">${ICON_CLOSE}</button>
    </div>
    ${bodyHtml}`
  );
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg || e.target.closest('.dialog-close')) dlg.close();
  });
  dlg.addEventListener('close', () => {
    dlg.remove();
    if (triggerEl && typeof triggerEl.focus === 'function' && triggerEl.isConnected) {
      triggerEl.focus();
    }
  });
  document.body.appendChild(dlg);
  dlg.showModal();
  if (onMount) onMount(dlg);
}

function openCoverLightbox(book) {
  const meta = coverThumbMeta(book.cover);
  showNativeModal(
    'cover-lightbox-dialog',
    book.title,
    `<div class="lightbox-body">
      <img src="${escapeHtml(meta.fullSrc)}" alt="غلاف كتاب ${escapeHtml(book.title)}" width="${meta.width}" height="${meta.height}">
    </div>`
  );
}

function openQuickViewDialog(book) {
  const pdfHref = resolvePdfUrl(book.pdf);
  const apaCite = formatCitationByStyle(book, 'apa');
  showNativeModal(
    'quick-view-dialog',
    `${book.field} · ${book.year}`,
    `<div class="quickview-body">
      <div>${volumeImage(book)}</div>
      <div>
        <h3${dirAttrFor(book.title)}>${escapeHtml(book.title)}</h3>
        <p class="quickview-authors"${dirAttrFor(book.authors)}>${escapeHtml(book.authors)}</p>
        <p class="quickview-summary"${dirAttrFor(book.summary)}>${escapeHtml(book.summary || 'مرجع علمي معتمد من دار جامعة السعيد للطباعة والنشر.')}</p>
        <div class="citation-box quickview-cite-box"${dirAttrFor(apaCite)}>${escapeHtml(apaCite)}</div>
        <div class="identity-actions mt-0">
          <a class="btn btn-primary" href="/books/${encodeURIComponent(book.id)}" data-spa-link>فتح سجل الكتاب</a>
          ${pdfHref ? `<a class="btn btn-light" href="${escapeHtml(pdfHref)}" target="_blank" rel="noopener noreferrer" data-modal-pdf="${escapeHtml(book.id)}">فتح PDF</a>` : ''}
          <button type="button" class="btn btn-light" id="qv-copy-cite">نسخ APA</button>
        </div>
      </div>
    </div>`,
    {
      onMount: (dlg) => {
        dlg.querySelector('[data-spa-link]')?.addEventListener('click', () => dlg.close());
        dlg.querySelector('[data-modal-pdf]')?.addEventListener('click', () => trackEvent('download_pdf', book.id));
        dlg.querySelector('#qv-copy-cite')?.addEventListener('click', (e) => {
          navigator.clipboard?.writeText(apaCite);
          trackEvent('copy_citation', book.id);
          e.currentTarget.textContent = 'تم النسخ';
        });
      },
    }
  );
}

function bindPublicCatalogEvents(books) {
  const search = document.getElementById('search');
  const clearSearchBtn = document.getElementById('search-clear');
  const sort = document.getElementById('sort');
  const authorFilter = document.getElementById('author-filter');
  const region = document.getElementById('book-results-region');
  const count = document.getElementById('result-count');
  const label = document.getElementById('result-label');
  const chipsEl = document.getElementById('active-chips');
  const searchForm = document.getElementById('hero-search-form');
  const spotlightEl = document.getElementById('spotlight-book');
  const spotlightBooks = getSpotlightBooks(books);

  searchForm?.addEventListener('submit', (e) => e.preventDefault());

  document.querySelectorAll('[data-spot-idx]').forEach((tab) =>
    tab.addEventListener('click', () => {
      spotlightIndex = Number(tab.dataset.spotIdx || 0);
      const nextSpot = spotlightBooks[spotlightIndex];
      if (spotlightEl && nextSpot) {
        spotlightEl.classList.remove('is-swapping');
        void spotlightEl.offsetWidth;
        setTrustedHtml(spotlightEl, renderSpotlightContent(nextSpot));
        spotlightEl.classList.add('is-swapping');
        document.querySelectorAll('[data-spot-idx]').forEach((t, i) => t.classList.toggle('active', i === spotlightIndex));
      }
    })
  );

  const syncControls = () => {
    document.querySelectorAll('.topic').forEach((b) => b.classList.toggle('active', b.dataset.topic === uiState.topic));
    document.querySelectorAll('.year-option').forEach((b) => b.classList.toggle('active', b.dataset.year === uiState.year));
    document.querySelectorAll('.lang-option').forEach((b) => b.classList.toggle('active', b.dataset.lang === uiState.lang));
    document.querySelectorAll('[data-view-mode]').forEach((b) => b.classList.toggle('active', b.dataset.viewMode === uiState.viewMode));
    if (authorFilter) authorFilter.value = uiState.author;
    if (sort) sort.value = uiState.sort;
  };

  const renderActiveChips = () => {
    const chips = [];
    if (uiState.query) chips.push({ key: 'query', text: `بحث: ${uiState.query}` });
    if (uiState.topic !== 'all') chips.push({ key: 'topic', text: `التخصص: ${uiState.topic}` });
    if (uiState.author !== 'all') chips.push({ key: 'author', text: `المؤلف: ${uiState.author}` });
    if (uiState.lang !== 'all') {
      const names = { ar: 'تأليف بالعربية', translated: 'إصدارات مترجمة', en: 'English Editions' };
      chips.push({ key: 'lang', text: `اللغة: ${names[uiState.lang] || uiState.lang}` });
    }
    if (uiState.year !== 'all') chips.push({ key: 'year', text: `السنة: ${uiState.year}` });

    if (!chips.length) {
      chipsEl.hidden = true;
      chipsEl.replaceChildren();
      return;
    }
    chipsEl.hidden = false;
    setTrustedHtml(
      chipsEl,
      chips
        .map(
          (c) =>
            `<span class="active-chip">${escapeHtml(c.text)}<button type="button" data-clear-chip="${c.key}" aria-label="إزالة تصفية ${escapeHtml(c.text)}">${ICON_CLOSE}</button></span>`
        )
        .join('')
    );
    chipsEl.querySelectorAll('[data-clear-chip]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const key = btn.dataset.clearChip;
        if (key === 'query') {
          uiState.query = '';
          search.value = '';
        } else {
          uiState[key] = 'all';
        }
        update();
      })
    );
  };

  const update = () => {
    uiState.query = search.value.trim();
    clearSearchBtn.hidden = !uiState.query;
    const q = uiState.query.toLowerCase();

    const filtered = books.filter(
      (b) =>
        (uiState.topic === 'all' || b.field === uiState.topic) &&
        (uiState.year === 'all' || b.year === uiState.year) &&
        matchesLanguageBucket(b, uiState.lang) &&
        matchesAuthor(b, uiState.author) &&
        (!q ||
          `${b.title} ${b.arabic || ''} ${b.authors} ${b.translator || ''} ${b.field} ${b.keywords || ''}`
            .toLowerCase()
            .includes(q))
    );

    if (uiState.sort === 'title-asc') filtered.sort((a, b) => a.title.localeCompare(b.title, 'ar'));
    else if (uiState.sort === 'author-asc') filtered.sort((a, b) => a.authors.localeCompare(b.authors, 'ar'));
    else if (uiState.sort === 'pages-desc') filtered.sort((a, b) => parsePageCount(b.pages) - parsePageCount(a.pages));
    else if (uiState.sort === 'newest') {
      filtered.sort((a, b) => b.year.localeCompare(a.year, 'en') || books.indexOf(a) - books.indexOf(b));
    } else {
      filtered.sort((a, b) => books.indexOf(a) - books.indexOf(b));
    }

    if (!filtered.length) {
      setTrustedHtml(region, `<div class="empty-state">لا توجد مؤلفات مطابقة للبحث أو التصفية الحالية. يمكنك تعديل الخيارات أو إعادة ضبط الفهرس.</div>`);
    } else if (uiState.viewMode === 'list') {
      setTrustedHtml(
        region,
        `<div class="bib-table-wrap">
        <table class="bib-table">
          <thead>
            <tr>
              <th>#</th>
              <th>الغلاف</th>
              <th>العنوان والمؤلفون</th>
              <th>التخصص</th>
              <th>الطبعة</th>
              <th>الصفحات</th>
              <th>السنة</th>
              <th>روابط</th>
            </tr>
          </thead>
          <tbody>${filtered.map((b, idx) => bookTableRow(b, books.indexOf(b), idx)).join('')}</tbody>
        </table>
      </div>`
      );
    } else {
      setTrustedHtml(region, `<div class="book-shelf">${filtered.map((b, idx) => bookEntryCard(b, books.indexOf(b), idx)).join('')}</div>`);
    }

    count.textContent = `${formatArabicCount(filtered.length, BOOK_COUNT_FORMS)} متاحة في الفهرس`;
    label.textContent =
      uiState.topic === 'all' && uiState.year === 'all' && uiState.lang === 'all' && uiState.author === 'all' && !uiState.query
        ? 'جميع الكتب المنشورة'
        : `نتائج مخصّصة: ${formatArabicCount(filtered.length, BOOK_COUNT_FORMS)}`;

    syncControls();
    renderActiveChips();
    syncStateToUrl();

    region.querySelectorAll('[data-quick-view]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const target = books.find((b) => b.id === btn.dataset.quickView);
        if (target) openQuickViewDialog(target);
      })
    );
    region.querySelectorAll('[data-card-pdf]').forEach((a) =>
      a.addEventListener('click', () => trackEvent('download_pdf', a.dataset.cardPdf))
    );
  };

  search.addEventListener('input', update);
  clearSearchBtn.addEventListener('click', () => {
    search.value = '';
    uiState.query = '';
    update();
    search.focus();
  });
  sort.addEventListener('change', () => {
    uiState.sort = sort.value;
    update();
  });
  authorFilter?.addEventListener('change', () => {
    uiState.author = authorFilter.value;
    update();
  });
  document.querySelectorAll('.topic').forEach((button) =>
    button.addEventListener('click', () => {
      uiState.topic = button.dataset.topic || 'all';
      update();
    })
  );
  document.querySelectorAll('.year-option').forEach((button) =>
    button.addEventListener('click', () => {
      uiState.year = button.dataset.year || 'all';
      update();
    })
  );
  document.querySelectorAll('.lang-option').forEach((button) =>
    button.addEventListener('click', () => {
      uiState.lang = button.dataset.lang || 'all';
      update();
    })
  );
  document.querySelectorAll('[data-view-mode]').forEach((button) =>
    button.addEventListener('click', () => {
      uiState.viewMode = button.dataset.viewMode || 'grid';
      update();
    })
  );
  document.getElementById('reset-filter').addEventListener('click', () => {
    uiState.topic = 'all';
    uiState.year = 'all';
    uiState.lang = 'all';
    uiState.author = 'all';
    uiState.query = '';
    uiState.sort = 'code-asc';
    search.value = '';
    update();
  });

  update();
}

function bindDetailEvents(book) {
  if (!book) return;
  if (lastTrackedViewId !== book.id) {
    lastTrackedViewId = book.id;
    trackEvent('view', book.id);
  }

  let currentCiteStyle = 'apa';
  const citeBox = document.getElementById('citation-box');
  const tabs = Array.from(document.querySelectorAll('.cite-tab'));

  const activateTab = (tab) => {
    const style = tab.dataset.citeStyle || 'apa';
    currentCiteStyle = style;
    const text = formatCitationByStyle(book, style);
    citeBox.classList.remove('is-swapping');
    void citeBox.offsetWidth;
    citeBox.textContent = text;
    citeBox.classList.toggle('is-code', style === 'bibtex' || style === 'ris');
    citeBox.classList.add('is-swapping');
    if (style === 'bibtex' || style === 'ris' || isEnglishBook(book)) {
      citeBox.setAttribute('dir', 'ltr');
    } else {
      citeBox.removeAttribute('dir');
    }
    tabs.forEach((t) => {
      const selected = t === tab;
      t.setAttribute('aria-selected', selected ? 'true' : 'false');
      t.tabIndex = selected ? 0 : -1;
    });
  };

  tabs.forEach((tab, idx) => {
    tab.addEventListener('click', () => activateTab(tab));
    tab.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const dir = e.key === 'ArrowLeft' ? 1 : -1;
      const next = tabs[(idx + dir + tabs.length) % tabs.length];
      activateTab(next);
      next.focus();
    });
  });

  document.getElementById('copy-citation')?.addEventListener('click', (e) => {
    navigator.clipboard?.writeText(formatCitationByStyle(book, 'apa'));
    trackEvent('copy_citation', book.id);
    const btn = e.currentTarget;
    btn.textContent = 'تم نسخ الاقتباس';
    setTimeout(() => (btn.textContent = 'نسخ الاقتباس (APA)'), 1500);
  });

  document.getElementById('copy-citation-2')?.addEventListener('click', (e) => {
    navigator.clipboard?.writeText(formatCitationByStyle(book, currentCiteStyle));
    trackEvent('copy_citation', book.id);
    const btn = e.currentTarget;
    btn.textContent = 'تم النسخ';
    setTimeout(() => (btn.textContent = 'نسخ الاقتباس المعروض'), 1500);
  });

  document.getElementById('dl-bib-btn')?.addEventListener('click', () => {
    trackEvent('copy_citation', book.id);
    downloadTextFile(`${book.id}.bib`, formatCitationByStyle(book, 'bibtex'), 'application/x-bibtex;charset=utf-8');
  });

  document.getElementById('dl-ris-btn')?.addEventListener('click', () => {
    trackEvent('copy_citation', book.id);
    downloadTextFile(`${book.id}.ris`, formatCitationByStyle(book, 'ris'), 'application/x-research-info-systems;charset=utf-8');
  });

  document.getElementById('share-book-btn')?.addEventListener('click', (e) => {
    navigator.clipboard?.writeText(location.href);
    const btn = e.currentTarget;
    btn.textContent = 'تم نسخ الرابط';
    setTimeout(() => (btn.textContent = 'نسخ رابط السجل'), 1500);
  });

  document.getElementById('download-pdf-link')?.addEventListener('click', () => trackEvent('download_pdf', book.id));
  document.getElementById('print-record')?.addEventListener('click', () => {
    trackEvent('print', book.id);
    window.print();
  });

  document.getElementById('open-cover-lightbox')?.addEventListener('click', () => openCoverLightbox(book));

  document.querySelectorAll('.copy-mini-id').forEach((btn) =>
    btn.addEventListener('click', () => {
      navigator.clipboard?.writeText(btn.dataset.copyVal || '');
      const prev = btn.textContent;
      btn.textContent = 'تم';
      setTimeout(() => (btn.textContent = prev), 1200);
    })
  );

  document.querySelectorAll('[data-jump-topic]').forEach((el) =>
    el.addEventListener('click', (e) => {
      e.preventDefault();
      uiState.topic = el.dataset.jumpTopic || 'all';
      uiState.author = 'all';
      uiState.query = '';
      navigateTo(`/?topic=${encodeURIComponent(uiState.topic)}`);
    })
  );

  document.querySelectorAll('[data-jump-author]').forEach((el) =>
    el.addEventListener('click', () => {
      uiState.author = el.dataset.jumpAuthor || 'all';
      uiState.topic = 'all';
      uiState.query = '';
      navigateTo(`/?author=${encodeURIComponent(uiState.author)}`);
    })
  );

  document.querySelectorAll('[data-jump-query]').forEach((el) =>
    el.addEventListener('click', () => {
      uiState.query = el.dataset.jumpQuery || '';
      uiState.topic = 'all';
      uiState.author = 'all';
      navigateTo(`/?q=${encodeURIComponent(uiState.query)}`);
    })
  );

  document.querySelectorAll('[data-quick-view]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const target = cachedPublishedBooks.find((b) => b.id === btn.dataset.quickView);
      if (target) openQuickViewDialog(target);
    })
  );
  document.querySelectorAll('[data-card-pdf]').forEach((a) =>
    a.addEventListener('click', () => trackEvent('download_pdf', a.dataset.cardPdf))
  );
}

function bindMobileNav() {
  const toggle = document.getElementById('mobile-nav-toggle');
  const drawer = document.getElementById('mobile-drawer');
  if (!toggle || !drawer) return;
  toggle.addEventListener('click', () => {
    const open = drawer.classList.toggle('is-open');
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    setTrustedHtml(toggle, open ? ICON_CLOSE : ICON_MENU);
  });
}

async function renderRoute({ useViewTransition = false } = {}) {
  const pathname = location.pathname;
  const appEl = document.getElementById('app');

  if (pathname === '/') hydrateStateFromUrl();

  const renderFromBooks = (books, allowVt = false) => {
    cachedPublishedBooks = books || [];
    const match = pathname.match(/^\/books\/([^/]+)/);
    const slug = match ? decodeURIComponent(match[1]) : null;
    const book = slug ? cachedPublishedBooks.find((b) => b.id === slug) : null;

    if (!match) lastTrackedViewId = null;

    document.title = match
      ? book
        ? `${book.title} | جامعة السعيد`
        : 'السجل غير موجود | جامعة السعيد'
      : 'الكتب المنشورة | جامعة السعيد';

    const applyDom = () => {
      setTrustedHtml(appEl, match ? detail(book, cachedPublishedBooks) : home(cachedPublishedBooks));
      bindMobileNav();
      if (!match) {
        bindPublicCatalogEvents(cachedPublishedBooks);
      } else {
        bindDetailEvents(book);
      }
    };

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (allowVt && document.startViewTransition && !reduceMotion && appEl.childElementCount > 0) {
      try {
        document.startViewTransition(() => applyDom());
      } catch {
        applyDom();
      }
    } else {
      applyDom();
    }
  };

  const catalog = await loadPublicCatalog({
    onRevalidate: (fresh) => renderFromBooks(fresh.books, false),
  });
  renderFromBooks(catalog.books, useViewTransition);
}

function navigateTo(href) {
  const url = new URL(href, location.origin);
  if (url.pathname + url.search === location.pathname + location.search) {
    renderRoute({ useViewTransition: false });
    return;
  }
  history.pushState({}, '', url.pathname + url.search);
  renderRoute({ useViewTransition: true });
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

document.addEventListener('pointerenter', (e) => {
  if (!(e.target instanceof Element)) return;
  const a = e.target.closest('[data-prefetch-id]');
  if (!a) return;
  const target = cachedPublishedBooks.find((b) => b.id === a.dataset.prefetchId);
  if (target) prefetchBookAssets(target);
}, true);

window.addEventListener('popstate', () => renderRoute({ useViewTransition: true }));
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-spa-link], a[href^="/books/"]');
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.target === '_blank') return;
  const url = new URL(a.href, location.origin);
  if (url.origin !== location.origin) return;
  e.preventDefault();
  navigateTo(url.pathname + url.search);
});

renderRoute({ useViewTransition: false });
