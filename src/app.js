import {
  LOGO_URL,
  OFFICIAL_URL,
  escapeHtml,
  formatCitation,
  loadPublicCatalog,
  renderFutureCodersDarkFooterSignature,
  resolvePdfUrl,
  splitKeywords,
  trackEvent,
} from './catalog-api.js';

let cachedPublishedBooks = [];
let lastTrackedViewId = null;

function header() {
  return `<div class="topline"></div>
  <div class="utility">
    <div class="container utility-inner">
      <span>جامعة السعيد · البحث العلمي والنشر</span>
      <div class="utility-links">
        <a href="${OFFICIAL_URL}/" target="_blank" rel="noreferrer">الرئيسية</a>
        <a href="${OFFICIAL_URL}/en/" target="_blank" rel="noreferrer">English</a>
        <a href="#footer-contact">تواصل معنا</a>
      </div>
    </div>
  </div>
  <header class="site-header">
    <div class="container header-main">
      <a class="brand" href="/" data-spa-link>
        <img src="${LOGO_URL}" alt="شعار جامعة السعيد">
      </a>
      <nav class="mainnav">
        <a href="/" data-spa-link class="active">البحث العلمي</a>
        <a href="${OFFICIAL_URL}/" target="_blank" rel="noreferrer">عن الجامعة</a>
        <a href="${OFFICIAL_URL}/" target="_blank" rel="noreferrer">الكليات والمراكز</a>
        <a href="${OFFICIAL_URL}/" target="_blank" rel="noreferrer">الدراسات العليا</a>
      </nav>
      <button class="menu-button" type="button" id="mobile-nav-toggle" aria-label="فتح القائمة" aria-expanded="false">☰</button>
    </div>
    <div class="research-nav" id="research-nav">
      <div class="container research-nav-inner">
        <span class="section-name">البحث العلمي</span>
        <a class="active" href="/" data-spa-link>الكتب المنشورة</a>
        <a href="${OFFICIAL_URL}/research/published-research" target="_blank" rel="noreferrer">الأبحاث المنشورة</a>
        <a href="https://journal.alsaeeduni.edu.ye/" target="_blank" rel="noreferrer">مجلات الجامعة</a>
        <a href="${OFFICIAL_URL}/?Itemid=674" target="_blank" rel="noreferrer">المكتبة</a>
      </div>
    </div>
  </header>`;
}

function footer() {
  return `<footer class="footer" id="footer-contact">
    <div class="container footer-grid">
      <div>
        <div class="footer-brand"><img src="${LOGO_URL}" alt="شعار جامعة السعيد"></div>
        <p>دار جامعة السعيد للطباعة والنشر<br>تعز، الجمهورية اليمنية</p>
      </div>
      <div>
        <h3>البحث العلمي</h3>
        <a href="/" data-spa-link>الكتب المنشورة</a>
        <a href="${OFFICIAL_URL}/research/published-research" target="_blank" rel="noreferrer">الأبحاث المنشورة</a>
        <a href="https://journal.alsaeeduni.edu.ye/" target="_blank" rel="noreferrer">مجلات الجامعة</a>
        <a href="${OFFICIAL_URL}/?Itemid=674" target="_blank" rel="noreferrer">المكتبة الرقمية</a>
      </div>
      <div>
        <h3>معلومات التواصل</h3>
        <p>04271558/60<br>info@alsaeeduni.edu.ye<br>ص.ب: 4999 · تعز</p>
      </div>
    </div>
    <div class="container footer-bottom">
      <span>© 2026 جامعة السعيد · جميع الحقوق محفوظة</span>
      ${renderFutureCodersDarkFooterSignature()}
    </div>
  </footer>`;
}

function cover(book) {
  return `<div class="cover"><img src="${escapeHtml(book.cover)}" alt="غلاف ${escapeHtml(book.title)}"></div>`;
}

function searchBar() {
  return `<label class="global-search"><span>⌕</span><input id="search" placeholder="ابحث في الكتب والمؤلفين والموضوعات" aria-label="ابحث في الكتب والمؤلفين والموضوعات"></label>`;
}

function bookCard(book, i) {
  const code = escapeHtml(book.recordCode || `SPPH-${String(i + 1).padStart(3, '0')}`);
  return `<article class="book-card">
    <a class="book-card-cover" href="/books/${encodeURIComponent(book.id)}" data-spa-link>${cover(book)}</a>
    <div class="book-card-content">
      <div class="record-line"><span>${code}</span><span>${escapeHtml(book.year)}</span></div>
      <h3><a href="/books/${encodeURIComponent(book.id)}" data-spa-link>${escapeHtml(book.title)}</a></h3>
      ${book.arabic ? `<p class="book-arabic">${escapeHtml(book.arabic)}</p>` : ''}
      <p class="book-author">${escapeHtml(book.authors)}</p>
      <div class="book-card-meta"><span>${escapeHtml(book.field)}</span><span>${escapeHtml(book.pages)}</span></div>
      <a class="record-link" href="/books/${encodeURIComponent(book.id)}" data-spa-link>عرض تفاصيل الكتاب <b>←</b></a>
    </div>
  </article>`;
}

function home(books) {
  const topics = [...new Set(books.map((b) => b.field).filter(Boolean))];
  const dynamicYears = [...new Set([...books.map((b) => String(b.year || '')), '2026', '2025', '2024'])]
    .filter(Boolean)
    .sort((a, b) => b.localeCompare(a));

  return `${header()}<main>
    <section class="catalog-hero">
      <div class="container">
        <div class="breadcrumb"><a href="/" data-spa-link>الرئيسية</a><span>›</span><span>البحث العلمي</span><span>›</span><strong>الكتب المنشورة</strong></div>
        <div class="hero-content">
          <div>
            <p class="overline">دار جامعة السعيد للطباعة والنشر</p>
            <h1>الكتب المنشورة</h1>
            <p class="hero-description">تصفح إصدارات جامعة السعيد العلمية، وابحث في بيانات الكتب والمؤلفين والموضوعات.</p>
          </div>
          <div class="hero-search">${searchBar()}<p>ابحث بالعنوان أو اسم المؤلف أو المجال العلمي</p></div>
        </div>
      </div>
    </section>
    <section class="container catalog-section">
      <div class="catalog-heading">
        <div>
          <p class="overline">فهرس الإصدارات</p>
          <h2>كتب ومؤلفات علمية</h2>
          <p id="result-count">${books.length} إصدارات متاحة</p>
        </div>
        <div class="catalog-sort">
          <label for="sort">ترتيب حسب</label>
          <select id="sort">
            <option value="newest">سنة النشر (الأحدث أولًا)</option>
            <option value="oldest">سنة النشر (الأقدم أولًا)</option>
            <option value="title-asc">العنوان (أ - ي)</option>
            <option value="title-desc">العنوان (ي - أ)</option>
            <option value="author-asc">المؤلف (أ - ي)</option>
          </select>
        </div>
      </div>
      <div class="catalog-layout">
        <aside class="filters">
          <div class="filter-block">
            <h3>تصفية النتائج</h3>
            <button class="filter-reset" id="reset-filter" type="button">إظهار الكل</button>
          </div>
          <div class="filter-block">
            <h4>الموضوع</h4>
            <div class="topic-list">
              <button class="topic active" type="button" data-topic="all">كل الموضوعات <span>${books.length}</span></button>
              ${topics
                .map(
                  (t) =>
                    `<button class="topic" type="button" data-topic="${escapeHtml(t)}">${escapeHtml(t)} <span>${books.filter((b) => b.field === t).length}</span></button>`
                )
                .join('')}
            </div>
          </div>
          <div class="filter-block">
            <h4>سنة النشر</h4>
            <div class="year-list">
              <button class="year-option active" type="button" data-year="all">كل السنوات <span>${books.length}</span></button>
              ${dynamicYears
                .map(
                  (y) =>
                    `<button class="year-option" type="button" data-year="${escapeHtml(y)}">${escapeHtml(y)} <span>${books.filter((b) => b.year === y).length}</span></button>`
                )
                .join('')}
            </div>
          </div>
        </aside>
        <div class="results">
          <div class="results-bar"><span id="result-label">عرض جميع الكتب</span><span>اضغط على الغلاف أو العنوان لفتح السجل</span></div>
          <div id="book-list" class="book-list">${books.map(bookCard).join('')}</div>
        </div>
      </div>
    </section>
  </main>${footer()}`;
}

function facts(book) {
  return `<dl class="facts">
    <div><dt>المؤلفون</dt><dd>${escapeHtml(book.authors)}</dd></div>
    ${book.translator ? `<div><dt>الترجمة</dt><dd>${escapeHtml(book.translator)}</dd></div>` : ''}
    <div><dt>الناشر</dt><dd>دار جامعة السعيد للطباعة والنشر</dd></div>
    <div><dt>سنة النشر</dt><dd>${escapeHtml(book.year)}</dd></div>
    <div><dt>الطبعة</dt><dd>${escapeHtml(book.edition)}</dd></div>
    <div><dt>الصفحات</dt><dd>${escapeHtml(book.pages)}</dd></div>
    <div><dt>اللغة</dt><dd>${escapeHtml(book.language)}</dd></div>
    <div><dt>المعرّف الرقمي DOI</dt><dd class="identifier">${escapeHtml(book.doi || 'قيد الاعتماد')}</dd></div>
    <div><dt>ISSN</dt><dd class="identifier">${escapeHtml(book.issn || 'قيد الاعتماد')}</dd></div>
  </dl>`;
}

function detail(book, books) {
  if (!book) {
    return `${header()}<main class="not-found container"><h1>السجل غير موجود</h1><p class="not-found-sub">يرجى التأكد من صحة الرابط أو العودة إلى فهرس الكتب المنشورة.</p><div class="not-found-actions"><a class="btn btn-primary" href="/" data-spa-link>العودة إلى الكتب</a></div></main>${footer()}`;
  }
  const citation = formatCitation(book);
  const code = escapeHtml(book.recordCode || `SPPH-${String(books.indexOf(book) + 1).padStart(3, '0')}`);
  const pdfHref = resolvePdfUrl(book.pdf);
  const keywordTags = splitKeywords(book.keywords);

  return `${header()}<main class="book-detail" data-book-id="${escapeHtml(book.id)}">
    <div class="container">
      <div class="breadcrumb"><a href="/" data-spa-link>الرئيسية</a><span>›</span><a href="/" data-spa-link>الكتب المنشورة</a><span>›</span><strong>${escapeHtml(book.title)}</strong></div>
      <a class="back-link" href="/" data-spa-link>← العودة إلى فهرس الكتب</a>
      <div class="book-identity">
        <div class="detail-cover">${cover(book)}<span>غلاف الكتاب</span></div>
        <div class="identity-copy">
          <p class="overline">سجل الكتاب · ${code}</p>
          <h1>${escapeHtml(book.title)}</h1>
          ${book.arabic ? `<p class="detail-arabic">${escapeHtml(book.arabic)}</p>` : ''}
          <p class="author-line">${escapeHtml(book.authors)}</p>
          <div class="identity-actions">
            ${pdfHref ? `<a class="btn btn-primary" id="download-pdf-link" href="${escapeHtml(pdfHref)}" target="_blank" rel="noreferrer">تحميل PDF <b>↗</b></a>` : ''}
            <button class="btn btn-light" type="button" id="copy-citation" data-citation="${escapeHtml(citation)}">نسخ الاقتباس</button>
            <button class="btn btn-light" type="button" id="print-record">طباعة</button>
          </div>
        </div>
      </div>
      <div class="book-detail-grid">
        <article class="book-description">
          <section><h2>عن الكتاب</h2><p>${escapeHtml(book.summary || 'لا يوجد ملخص مضاف لهذا السجل.')}</p></section>
          <section><h2>الكلمات المفتاحية</h2><div class="keywords">${keywordTags.length ? keywordTags.map((k) => `<span>${escapeHtml(k)}</span>`).join('') : '<span>غير مصنفة</span>'}</div></section>
          <section class="citation"><div><h2>الاقتباس المقترح</h2><p>${escapeHtml(citation)}</p></div><button type="button" id="copy-citation-2">نسخ</button></section>
        </article>
        <aside class="publication-panel"><div class="panel-title"><span>SPPH</span><h2>بيانات الكتاب</h2></div>${facts(book)}</aside>
      </div>
    </div>
  </main>${footer()}`;
}

function bindPublicCatalogEvents(books) {
  let selectedTopic = 'all';
  let selectedYear = 'all';
  const search = document.getElementById('search');
  const sort = document.getElementById('sort');
  const list = document.getElementById('book-list');
  const count = document.getElementById('result-count');
  const label = document.getElementById('result-label');

  const update = () => {
    const q = search.value.trim().toLowerCase();
    const filtered = books.filter(
      (b) =>
        (selectedTopic === 'all' || b.field === selectedTopic) &&
        (selectedYear === 'all' || b.year === selectedYear) &&
        (!q || `${b.title} ${b.arabic || ''} ${b.authors} ${b.translator || ''} ${b.field} ${b.keywords || ''}`.toLowerCase().includes(q))
    );

    if (sort.value === 'title-asc') filtered.sort((a, b) => a.title.localeCompare(b.title, 'ar'));
    else if (sort.value === 'title-desc') filtered.sort((a, b) => b.title.localeCompare(a.title, 'ar'));
    else if (sort.value === 'oldest') filtered.sort((a, b) => a.year.localeCompare(b.year, 'ar'));
    else if (sort.value === 'author-asc') filtered.sort((a, b) => a.authors.localeCompare(b.authors, 'ar'));
    else if (sort.value === 'newest') filtered.sort((a, b) => b.year.localeCompare(a.year, 'ar'));

    list.innerHTML = filtered.length
      ? filtered.map((b) => bookCard(b, books.indexOf(b))).join('')
      : `<div class="empty">لا توجد نتائج مطابقة. جرّب كلمة أخرى.</div>`;
    count.textContent = `${filtered.length} إصدارات متاحة`;
    label.textContent =
      selectedTopic === 'all' && selectedYear === 'all'
        ? 'عرض جميع الكتب'
        : `${selectedTopic === 'all' ? 'كل الموضوعات' : selectedTopic}${selectedYear === 'all' ? '' : ` · ${selectedYear}`}`;
  };

  search.addEventListener('input', update);
  sort.addEventListener('change', update);
  document.querySelectorAll('.topic').forEach((button) =>
    button.addEventListener('click', () => {
      document.querySelectorAll('.topic').forEach((b) => b.classList.remove('active'));
      button.classList.add('active');
      selectedTopic = button.dataset.topic || 'all';
      update();
    })
  );
  document.querySelectorAll('.year-option').forEach((button) =>
    button.addEventListener('click', () => {
      document.querySelectorAll('.year-option').forEach((b) => b.classList.remove('active'));
      button.classList.add('active');
      selectedYear = button.dataset.year || 'all';
      update();
    })
  );
  document.getElementById('reset-filter').addEventListener('click', () => {
    selectedTopic = 'all';
    selectedYear = 'all';
    search.value = '';
    sort.value = 'newest';
    document.querySelectorAll('.topic').forEach((b) => b.classList.toggle('active', b.dataset.topic === 'all'));
    document.querySelectorAll('.year-option').forEach((b) => b.classList.toggle('active', b.dataset.year === 'all'));
    update();
  });
}

function bindDetailEvents(book) {
  if (!book) return;
  if (lastTrackedViewId !== book.id) {
    lastTrackedViewId = book.id;
    trackEvent('view', book.id);
  }
  const copy = () => {
    const text = document.getElementById('copy-citation')?.dataset.citation || document.querySelector('.citation p')?.textContent || '';
    navigator.clipboard?.writeText(text);
    trackEvent('copy_citation', book.id);
    document.querySelectorAll('#copy-citation, #copy-citation-2').forEach((b) => {
      b.textContent = 'تم النسخ ✓';
      setTimeout(() => {
        b.textContent = b.id === 'copy-citation' ? 'نسخ الاقتباس' : 'نسخ';
      }, 1400);
    });
  };
  document.getElementById('copy-citation')?.addEventListener('click', copy);
  document.getElementById('copy-citation-2')?.addEventListener('click', copy);
  document.getElementById('download-pdf-link')?.addEventListener('click', () => trackEvent('download_pdf', book.id));
  document.getElementById('print-record')?.addEventListener('click', () => {
    trackEvent('print', book.id);
    window.print();
  });
}

function bindMobileNav() {
  const toggle = document.getElementById('mobile-nav-toggle');
  const nav = document.getElementById('research-nav');
  if (!toggle || !nav) return;
  toggle.addEventListener('click', () => {
    const open = nav.classList.toggle('mobile-open');
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
}

async function renderRoute() {
  const pathname = location.pathname;
  const appEl = document.getElementById('app');

  const catalog = await loadPublicCatalog();
  cachedPublishedBooks = catalog.books || [];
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
    appEl.innerHTML = match ? detail(book, cachedPublishedBooks) : home(cachedPublishedBooks);
    bindMobileNav();
    if (!match) {
      bindPublicCatalogEvents(cachedPublishedBooks);
    } else {
      bindDetailEvents(book);
    }
  };

  if (document.startViewTransition && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    document.startViewTransition(applyDom);
  } else {
    applyDom();
  }
}

function navigateTo(href) {
  const url = new URL(href, location.origin);
  if (url.pathname + url.search === location.pathname + location.search) {
    renderRoute();
    return;
  }
  history.pushState({}, '', url.pathname + url.search);
  renderRoute();
  window.scrollTo(0, 0);
}

window.addEventListener('popstate', renderRoute);
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-spa-link], a[href^="/books/"]');
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.target === '_blank') return;
  const url = new URL(a.href, location.origin);
  if (url.origin !== location.origin) return;
  e.preventDefault();
  navigateTo(url.pathname + url.search);
});

renderRoute();
