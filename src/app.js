import {
  LOGO_URL,
  OFFICIAL_URL,
  downloadTextFile,
  escapeHtml,
  formatCitationByStyle,
  loadPublicCatalog,
  parsePageCount,
  renderFutureCodersDarkFooterSignature,
  resolvePdfUrl,
  splitKeywords,
  splitPeople,
  trackEvent,
} from './catalog-api.js';

let cachedPublishedBooks = [];
let lastTrackedViewId = null;

const catalogUiState = {
  topic: 'all',
  year: 'all',
  lang: 'all',
  query: '',
  sort: 'code-asc',
  viewMode: 'grid',
};

function header() {
  return `<div class="topline"></div>
  <div class="utility">
    <div class="container utility-inner">
      <span>جامعة السعيد · البحث العلمي والنشر الأكاديمي</span>
      <div class="utility-links">
        <a href="${OFFICIAL_URL}/" target="_blank" rel="noreferrer">موقع الجامعة</a>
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
        <a href="${OFFICIAL_URL}/?Itemid=674" target="_blank" rel="noreferrer">المكتبة الرقمية</a>
      </div>
    </div>
  </header>`;
}

function footer() {
  return `<footer class="footer" id="footer-contact">
    <div class="container footer-grid">
      <div>
        <div class="footer-brand-plaque"><img src="${LOGO_URL}" alt="شعار جامعة السعيد"></div>
        <p>دار جامعة السعيد للطباعة والنشر<br>تعز، الجمهورية اليمنية</p>
      </div>
      <div>
        <h3>البحث العلمي والنشر</h3>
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
      <span>© 2026 جامعة السعيد · دار جامعة السعيد للطباعة والنشر · جميع الحقوق محفوظة</span>
      ${renderFutureCodersDarkFooterSignature()}
    </div>
  </footer>`;
}

function coverPlate(book, loading = 'lazy') {
  return `<div class="cover"><img src="${escapeHtml(book.cover)}" alt="غلاف ${escapeHtml(book.title)}" loading="${loading}"></div>`;
}

function matchesLanguageBucket(book, bucket) {
  const lang = String(book.language || '').trim();
  if (bucket === 'all') return true;
  if (bucket === 'ar') return lang.includes('العربية') && !lang.includes('مترجم') && !book.translator;
  if (bucket === 'translated') return lang.includes('مترجم') || Boolean(book.translator);
  if (bucket === 'en') return /english/i.test(lang);
  return true;
}

function bookCard(book, i) {
  const code = escapeHtml(book.recordCode || `SPPH-${String(i + 1).padStart(3, '0')}`);
  const pdfHref = resolvePdfUrl(book.pdf);
  return `<article class="book-card">
    <a class="book-card-cover" href="/books/${encodeURIComponent(book.id)}" data-spa-link aria-label="فتح سجل ${escapeHtml(book.title)}">${coverPlate(book)}</a>
    <div class="book-card-content">
      <div class="record-line">
        <span class="record-code-badge">${code}</span>
        <span class="record-year-lang">${escapeHtml(book.year)} · ${escapeHtml(book.language)}</span>
      </div>
      <h3><a href="/books/${encodeURIComponent(book.id)}" data-spa-link>${escapeHtml(book.title)}</a></h3>
      ${book.arabic ? `<p class="book-arabic">${escapeHtml(book.arabic)}</p>` : ''}
      <p class="book-author">${escapeHtml(book.authors)}</p>
      <div class="book-card-meta">
        <button type="button" class="meta-field-btn" data-pick-topic="${escapeHtml(book.field)}">${escapeHtml(book.field)}</button>
        <span>${escapeHtml(book.edition)}</span>
        <span>${escapeHtml(book.pages)}</span>
      </div>
      <div class="book-card-actions">
        <a class="record-link" href="/books/${encodeURIComponent(book.id)}" data-spa-link>عرض السجل <b>←</b></a>
        <div class="card-mini-tools">
          <button type="button" class="mini-action-btn" data-quick-view="${escapeHtml(book.id)}">معاينة سريعة</button>
          ${pdfHref ? `<a class="mini-action-btn mini-action-pdf" href="${escapeHtml(pdfHref)}" target="_blank" rel="noopener noreferrer" data-card-pdf="${escapeHtml(book.id)}">PDF ↗</a>` : ''}
        </div>
      </div>
    </div>
  </article>`;
}

function bookCompactRow(book, i) {
  const code = escapeHtml(book.recordCode || `SPPH-${String(i + 1).padStart(3, '0')}`);
  const pdfHref = resolvePdfUrl(book.pdf);
  return `<article class="book-row">
    <a href="/books/${encodeURIComponent(book.id)}" data-spa-link>${coverPlate(book)}</a>
    <div class="book-row-body">
      <div class="record-line" style="justify-content:flex-start">
        <span class="record-code-badge">${code}</span>
        <span class="record-year-lang">${escapeHtml(book.year)} · ${escapeHtml(book.language)} · ${escapeHtml(book.field)}</span>
      </div>
      <a class="book-row-title" href="/books/${encodeURIComponent(book.id)}" data-spa-link>${escapeHtml(book.title)}</a>
      <p class="book-row-sub">${escapeHtml(book.authors)}${book.translator ? ` · ترجمة: ${escapeHtml(book.translator)}` : ''}</p>
      <div class="book-row-facts">
        <span>الطبعة: ${escapeHtml(book.edition)}</span>
        <span>${escapeHtml(book.pages)}</span>
        ${book.doi ? `<span>DOI: <b dir="ltr">${escapeHtml(book.doi)}</b></span>` : ''}
      </div>
    </div>
    <div class="book-row-actions">
      <a class="btn btn-light" style="height:34px;padding:0 12px;font-size:12px" href="/books/${encodeURIComponent(book.id)}" data-spa-link>عرض السجل ←</a>
      ${pdfHref ? `<a class="mini-action-btn mini-action-pdf" href="${escapeHtml(pdfHref)}" target="_blank" rel="noopener noreferrer" data-card-pdf="${escapeHtml(book.id)}">تحميل PDF ↗</a>` : ''}
    </div>
  </article>`;
}

function home(books) {
  const topics = [...new Set(books.map((b) => b.field).filter(Boolean))];
  const dynamicYears = [...new Set(books.map((b) => String(b.year || '')).filter(Boolean))].sort((a, b) =>
    b.localeCompare(a)
  );
  const authorSet = new Set();
  for (const b of books) {
    for (const p of splitPeople(b.authors)) authorSet.add(p);
    for (const p of splitPeople(b.translator)) authorSet.add(p);
  }
  const pdfCount = books.filter((b) => resolvePdfUrl(b.pdf)).length;
  const arCount = books.filter((b) => matchesLanguageBucket(b, 'ar')).length;
  const trCount = books.filter((b) => matchesLanguageBucket(b, 'translated')).length;
  const enCount = books.filter((b) => matchesLanguageBucket(b, 'en')).length;
  const topHints = topics.slice(0, 3);

  return `${header()}<main>
    <section class="catalog-hero">
      <div class="container">
        <div class="breadcrumb"><a href="/" data-spa-link>الرئيسية</a><span>›</span><span>البحث العلمي</span><span>›</span><strong>الكتب المنشورة</strong></div>
        <div class="hero-content">
          <div>
            <p class="overline">دار جامعة السعيد للطباعة والنشر · SPPH</p>
            <h1>فهرس الكتب العلمية المنشورة</h1>
            <p class="hero-description">منصة الإصدارات الأكاديمية المحكّمة بجامعة السعيد: تصفح السجلات الكاملة، معرّفات DOI وISSN، صيغ الاقتباس المعيارية، والنسخ الرقمية.</p>
          </div>
          <div class="hero-search">
            <label class="global-search">
              <span class="global-search-icon">⌕</span>
              <input id="search" value="${escapeHtml(catalogUiState.query)}" placeholder="ابحث بالعنوان، المؤلف، الكلمات المفتاحية، DOI أو SPPH..." aria-label="ابحث في الكتب والمؤلفين والموضوعات">
              <button type="button" class="search-clear-btn" id="search-clear" aria-label="مسح البحث" ${catalogUiState.query ? '' : 'hidden'}>×</button>
              <span class="search-kbd-hint" title="اضغط / للتركيز على البحث">/</span>
            </label>
            <div class="hero-quick-hints">
              <span>تصفية سريعة:</span>
              ${topHints.map((t) => `<button type="button" class="hint-chip" data-pick-topic="${escapeHtml(t)}">${escapeHtml(t)}</button>`).join('')}
              <button type="button" class="hint-chip" data-pick-lang="en">English</button>
            </div>
          </div>
        </div>
        <div class="press-ledger" aria-label="إحصائيات الفهرس">
          <div class="ledger-cell">
            <span class="ledger-label">الكتب المنشورة</span>
            <strong class="ledger-value">${books.length}</strong>
            <span class="ledger-note">إصدارات علمية معتمدة</span>
          </div>
          <div class="ledger-cell">
            <span class="ledger-label">التخصصات المغطاة</span>
            <strong class="ledger-value">${topics.length}</strong>
            <span class="ledger-note">مجالات علمية وتطبيقية</span>
          </div>
          <div class="ledger-cell">
            <span class="ledger-label">المؤلفون والمترجمون</span>
            <strong class="ledger-value">${authorSet.size}</strong>
            <span class="ledger-note">باحثًا وأكاديميًا</span>
          </div>
          <div class="ledger-cell">
            <span class="ledger-label">الإتاحة والتوثيق</span>
            <strong class="ledger-value">${pdfCount}/${books.length} PDF</strong>
            <span class="ledger-note ledger-value-mono">APA · MLA · BibTeX · RIS</span>
          </div>
        </div>
      </div>
    </section>

    <section class="container catalog-section">
      <div class="catalog-heading">
        <div>
          <p class="overline">الفهرس المرجعي الحي</p>
          <h2>كتب ومؤلفات دار جامعة السعيد</h2>
          <p id="result-count">${books.length} إصدارات متاحة في الفهرس</p>
        </div>
        <div class="catalog-controls">
          <div class="view-switcher" role="group" aria-label="نمط العرض">
            <button type="button" class="view-btn ${catalogUiState.viewMode === 'grid' ? 'active' : ''}" data-view-mode="grid">بطاقات مفصّلة</button>
            <button type="button" class="view-btn ${catalogUiState.viewMode === 'list' ? 'active' : ''}" data-view-mode="list">فهرس مكتبي</button>
          </div>
          <div class="catalog-sort">
            <label for="sort">ترتيب:</label>
            <select id="sort">
              <option value="code-asc" ${catalogUiState.sort === 'code-asc' ? 'selected' : ''}>الترتيب الرسمي (SPPH)</option>
              <option value="newest" ${catalogUiState.sort === 'newest' ? 'selected' : ''}>سنة النشر (الأحدث أولًا)</option>
              <option value="title-asc" ${catalogUiState.sort === 'title-asc' ? 'selected' : ''}>العنوان (أ - ي)</option>
              <option value="author-asc" ${catalogUiState.sort === 'author-asc' ? 'selected' : ''}>المؤلف (أ - ي)</option>
              <option value="pages-desc" ${catalogUiState.sort === 'pages-desc' ? 'selected' : ''}>عدد الصفحات (الأكثر أولًا)</option>
            </select>
          </div>
        </div>
      </div>

      <div class="catalog-layout">
        <aside class="filters">
          <div class="filter-block">
            <div class="filter-block-head">
              <h3>تصفية الفهرس</h3>
              <button class="filter-reset" id="reset-filter" type="button">إظهار الكل</button>
            </div>
          </div>

          <div class="filter-block">
            <h4>الموضوع العلمي</h4>
            <div class="topic-list">
              <button class="filter-opt topic ${catalogUiState.topic === 'all' ? 'active' : ''}" type="button" data-topic="all">كل الموضوعات <span>${books.length}</span></button>
              ${topics
                .map(
                  (t) =>
                    `<button class="filter-opt topic ${catalogUiState.topic === t ? 'active' : ''}" type="button" data-topic="${escapeHtml(t)}">${escapeHtml(t)} <span>${books.filter((b) => b.field === t).length}</span></button>`
                )
                .join('')}
            </div>
          </div>

          <div class="filter-block">
            <h4>لغة الإصدار ونوعه</h4>
            <div class="lang-list">
              <button class="filter-opt lang-option ${catalogUiState.lang === 'all' ? 'active' : ''}" type="button" data-lang="all">جميع الإصدارات <span>${books.length}</span></button>
              <button class="filter-opt lang-option ${catalogUiState.lang === 'ar' ? 'active' : ''}" type="button" data-lang="ar">تأليف بالعربية <span>${arCount}</span></button>
              <button class="filter-opt lang-option ${catalogUiState.lang === 'translated' ? 'active' : ''}" type="button" data-lang="translated">إصدارات مترجمة <span>${trCount}</span></button>
              <button class="filter-opt lang-option ${catalogUiState.lang === 'en' ? 'active' : ''}" type="button" data-lang="en">English Editions <span>${enCount}</span></button>
            </div>
          </div>

          <div class="filter-block">
            <h4>سنة النشر</h4>
            <div class="year-list">
              <button class="filter-opt year-option ${catalogUiState.year === 'all' ? 'active' : ''}" type="button" data-year="all">كل السنوات <span>${books.length}</span></button>
              ${dynamicYears
                .map(
                  (y) =>
                    `<button class="filter-opt year-option ${catalogUiState.year === y ? 'active' : ''}" type="button" data-year="${escapeHtml(y)}">${escapeHtml(y)} <span>${books.filter((b) => b.year === y).length}</span></button>`
                )
                .join('')}
            </div>
          </div>
        </aside>

        <div class="results">
          <div class="results-bar">
            <strong id="result-label">عرض جميع الكتب</strong>
            <span>اضغط على أي غلاف أو عنوان لفتح السجل الأكاديمي الكامل</span>
          </div>
          <div id="active-chips" class="active-chips" hidden></div>
          <div id="book-list" class="book-list"></div>
        </div>
      </div>
    </section>
  </main>${footer()}`;
}

function facts(book, code) {
  return `<dl class="facts">
    <div>
      <dt>رمز السجل المؤسسي</dt>
      <dd class="fact-copy-row">
        <span class="identifier">${escapeHtml(code)}</span>
        <button type="button" class="copy-mini-id" data-copy-val="${escapeHtml(code)}">نسخ</button>
      </dd>
    </div>
    <div><dt>المؤلفون</dt><dd>${escapeHtml(book.authors)}</dd></div>
    ${book.translator ? `<div><dt>الترجمة والإعداد</dt><dd>${escapeHtml(book.translator)}</dd></div>` : ''}
    <div><dt>الناشر</dt><dd>دار جامعة السعيد للطباعة والنشر · تعز</dd></div>
    <div><dt>التخصص العلمي</dt><dd><a href="/" data-jump-topic="${escapeHtml(book.field)}" style="color:var(--navy);text-decoration:underline">${escapeHtml(book.field)}</a></dd></div>
    <div><dt>سنة النشر والطبعة</dt><dd>${escapeHtml(book.year)} · الطبعة ${escapeHtml(book.edition)}</dd></div>
    <div><dt>عدد الصفحات واللغة</dt><dd>${escapeHtml(book.pages)} · ${escapeHtml(book.language)}</dd></div>
    <div>
      <dt>المعرّف الرقمي (DOI)</dt>
      <dd class="fact-copy-row">
        <span class="identifier">${escapeHtml(book.doi || 'قيد الاعتماد')}</span>
        ${book.doi ? `<button type="button" class="copy-mini-id" data-copy-val="${escapeHtml(book.doi)}">نسخ</button>` : ''}
      </dd>
    </div>
    <div>
      <dt>الترقيم التسلسلي (ISSN)</dt>
      <dd class="fact-copy-row">
        <span class="identifier">${escapeHtml(book.issn || 'قيد الاعتماد')}</span>
        ${book.issn ? `<button type="button" class="copy-mini-id" data-copy-val="${escapeHtml(book.issn)}">نسخ</button>` : ''}
      </dd>
    </div>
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
    return `${header()}<main class="not-found container"><h1>السجل غير موجود</h1><p class="not-found-sub">يرجى التأكد من صحة الرابط أو العودة إلى فهرس الكتب المنشورة.</p><div class="not-found-actions"><a class="btn btn-primary" href="/" data-spa-link>العودة إلى الكتب</a></div></main>${footer()}`;
  }
  const code = book.recordCode || `SPPH-${String(books.indexOf(book) + 1).padStart(3, '0')}`;
  const pdfHref = resolvePdfUrl(book.pdf);
  const keywordTags = splitKeywords(book.keywords);
  const initialCite = formatCitationByStyle(book, 'apa');
  const related = findRelatedBooks(book, books);

  return `${header()}<main class="book-detail" data-book-id="${escapeHtml(book.id)}">
    <div class="container">
      <div class="breadcrumb"><a href="/" data-spa-link>الرئيسية</a><span>›</span><a href="/" data-spa-link>الكتب المنشورة</a><span>›</span><strong>${escapeHtml(book.title)}</strong></div>
      <a class="back-link" href="/" data-spa-link>← العودة إلى فهرس الكتب المنشورة</a>
      <div class="book-identity">
        <div class="detail-cover">
          <button type="button" class="detail-cover-btn" id="open-cover-lightbox" aria-label="تكبير غلاف الكتاب">
            ${coverPlate(book, 'eager')}
            <span class="cover-zoom-pill">معاينة الغلاف بالحجم الكامل ⤢</span>
          </button>
        </div>
        <div class="identity-copy">
          <div class="identity-badges">
            <span class="id-pill">${escapeHtml(code)}</span>
            ${pdfHref ? '<span class="oa-pill">وصول رقمي متاح PDF</span>' : ''}
            ${book.translator ? '<span class="id-pill">إصدار علمي مترجم</span>' : ''}
          </div>
          <h1>${escapeHtml(book.title)}</h1>
          ${book.arabic ? `<p class="detail-arabic">${escapeHtml(book.arabic)}</p>` : ''}
          <p class="author-line">المؤلفون: ${escapeHtml(book.authors)}</p>
          ${book.translator ? `<p class="translator-line">الترجمة والإعداد: ${escapeHtml(book.translator)}</p>` : '<div style="height:12px"></div>'}
          <div class="identity-actions">
            ${pdfHref ? `<a class="btn btn-primary" id="download-pdf-link" href="${escapeHtml(pdfHref)}" target="_blank" rel="noopener noreferrer">تحميل النسخة الرقمية PDF ↗</a>` : ''}
            <button class="btn btn-light" type="button" id="copy-citation">نسخ الاقتباس (APA)</button>
            <button class="btn btn-light" type="button" id="share-book-btn">نسخ رابط السجل</button>
            <button class="btn btn-light" type="button" id="print-record">طباعة السجل</button>
          </div>
        </div>
      </div>

      <div class="book-detail-grid">
        <article class="book-description">
          <section>
            <h2>عن الكتاب والملخص العلمي</h2>
            <p>${escapeHtml(book.summary || 'لا يوجد ملخص مضاف لهذا السجل.')}</p>
          </section>
          <section>
            <h2>الكلمات المفتاحية والموضوعات</h2>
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
              <h2>توليد وتصدير الاقتباس الأكاديمي</h2>
              <div class="citation-tabs" role="tablist" aria-label="صيغ التوثيق">
                <button type="button" class="cite-tab active" data-cite-style="apa">APA</button>
                <button type="button" class="cite-tab" data-cite-style="mla">MLA</button>
                <button type="button" class="cite-tab" data-cite-style="chicago">Chicago</button>
                <button type="button" class="cite-tab" data-cite-style="bibtex">BibTeX</button>
                <button type="button" class="cite-tab" data-cite-style="ris">RIS</button>
              </div>
            </div>
            <div id="citation-box" class="citation-box">${escapeHtml(initialCite)}</div>
            <div class="citation-actions">
              <button type="button" class="btn btn-primary" style="height:36px;padding:0 14px;font-size:12px" id="copy-citation-2">نسخ الاقتباس المعروض</button>
              <button type="button" class="btn btn-light" style="height:36px;padding:0 14px;font-size:12px" id="dl-bib-btn">تنزيل BibTeX (.bib)</button>
              <button type="button" class="btn btn-light" style="height:36px;padding:0 14px;font-size:12px" id="dl-ris-btn">تنزيل RIS (.ris)</button>
            </div>
          </section>
        </article>
        <aside class="publication-panel">
          <div class="panel-title"><span>SPPH</span><h2>البطاقة الببليوغرافية</h2></div>
          ${facts(book, code)}
        </aside>
      </div>

      ${
        related.length
          ? `<section class="related-section">
              <h2>إصدارات علمية ذات صلة من دار النشر</h2>
              <div class="related-grid">${related.map((b) => bookCard(b, books.indexOf(b))).join('')}</div>
            </section>`
          : ''
      }
    </div>
  </main>${footer()}`;
}

function openCoverLightbox(book) {
  closeModals();
  const overlay = document.createElement('div');
  overlay.className = 'modal-backdrop';
  overlay.id = 'active-public-modal';
  overlay.innerHTML = `<div class="lightbox-box" role="dialog" aria-modal="true" aria-label="معاينة الغلاف">
    <div class="modal-bar">
      <strong>${escapeHtml(book.title)} · ${escapeHtml(book.recordCode || '')}</strong>
      <button type="button" class="modal-close" aria-label="إغلاق">×</button>
    </div>
    <div class="lightbox-body">
      <img src="${escapeHtml(book.cover)}" alt="غلاف ${escapeHtml(book.title)}">
    </div>
  </div>`;
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay || e.target.closest('.modal-close')) closeModals();
  });
  document.body.appendChild(overlay);
}

function openQuickViewModal(book) {
  closeModals();
  const pdfHref = resolvePdfUrl(book.pdf);
  const apaCite = formatCitationByStyle(book, 'apa');
  const overlay = document.createElement('div');
  overlay.className = 'modal-backdrop';
  overlay.id = 'active-public-modal';
  overlay.innerHTML = `<div class="lightbox-box" style="max-width:740px" role="dialog" aria-modal="true" aria-label="معاينة سريعة للكتاب">
    <div class="modal-bar">
      <strong>معاينة سريعة · ${escapeHtml(book.recordCode || '')}</strong>
      <button type="button" class="modal-close" aria-label="إغلاق">×</button>
    </div>
    <div class="quickview-body">
      ${coverPlate(book, 'eager')}
      <div>
        <div class="identity-badges">
          <span class="id-pill">${escapeHtml(book.field)}</span>
          <span class="id-pill">${escapeHtml(book.year)} · ${escapeHtml(book.pages)}</span>
        </div>
        <h3>${escapeHtml(book.title)}</h3>
        <p class="author-line" style="font-size:13px">${escapeHtml(book.authors)}</p>
        <p class="quickview-summary">${escapeHtml(book.summary || 'مرجع علمي معتمد من دار جامعة السعيد للطباعة والنشر.')}</p>
        <div class="citation-box" style="font-size:12px;margin-bottom:12px">${escapeHtml(apaCite)}</div>
        <div class="identity-actions">
          <a class="btn btn-primary" href="/books/${encodeURIComponent(book.id)}" data-spa-link>فتح صفحة السجل الكامل ←</a>
          ${pdfHref ? `<a class="btn btn-light" href="${escapeHtml(pdfHref)}" target="_blank" rel="noopener noreferrer" data-modal-pdf="${escapeHtml(book.id)}">تحميل PDF ↗</a>` : ''}
          <button type="button" class="btn btn-light" id="qv-copy-cite">نسخ APA</button>
        </div>
      </div>
    </div>
  </div>`;
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay || e.target.closest('.modal-close')) closeModals();
  });
  overlay.querySelector('[data-spa-link]')?.addEventListener('click', () => closeModals());
  overlay.querySelector('[data-modal-pdf]')?.addEventListener('click', () => trackEvent('download_pdf', book.id));
  overlay.querySelector('#qv-copy-cite')?.addEventListener('click', (e) => {
    navigator.clipboard?.writeText(apaCite);
    trackEvent('copy_citation', book.id);
    e.currentTarget.textContent = 'تم النسخ ✓';
  });
  document.body.appendChild(overlay);
}

function closeModals() {
  document.getElementById('active-public-modal')?.remove();
}

function bindPublicCatalogEvents(books) {
  const search = document.getElementById('search');
  const clearSearchBtn = document.getElementById('search-clear');
  const sort = document.getElementById('sort');
  const list = document.getElementById('book-list');
  const count = document.getElementById('result-count');
  const label = document.getElementById('result-label');
  const chipsEl = document.getElementById('active-chips');

  const syncSidebarHighlight = () => {
    document.querySelectorAll('.topic').forEach((b) => b.classList.toggle('active', b.dataset.topic === catalogUiState.topic));
    document.querySelectorAll('.year-option').forEach((b) => b.classList.toggle('active', b.dataset.year === catalogUiState.year));
    document.querySelectorAll('.lang-option').forEach((b) => b.classList.toggle('active', b.dataset.lang === catalogUiState.lang));
    document.querySelectorAll('[data-view-mode]').forEach((b) => b.classList.toggle('active', b.dataset.viewMode === catalogUiState.viewMode));
  };

  const renderActiveChips = () => {
    const chips = [];
    if (catalogUiState.query) chips.push({ key: 'query', text: `بحث: «${catalogUiState.query}»` });
    if (catalogUiState.topic !== 'all') chips.push({ key: 'topic', text: `الموضوع: ${catalogUiState.topic}` });
    if (catalogUiState.lang !== 'all') {
      const names = { ar: 'تأليف بالعربية', translated: 'إصدارات مترجمة', en: 'English Editions' };
      chips.push({ key: 'lang', text: `اللغة: ${names[catalogUiState.lang] || catalogUiState.lang}` });
    }
    if (catalogUiState.year !== 'all') chips.push({ key: 'year', text: `السنة: ${catalogUiState.year}` });

    if (!chips.length) {
      chipsEl.hidden = true;
      chipsEl.innerHTML = '';
      return;
    }
    chipsEl.hidden = false;
    chipsEl.innerHTML = chips
      .map((c) => `<span class="active-chip">${escapeHtml(c.text)}<button type="button" data-clear-chip="${c.key}" aria-label="إزالة الفلتر">×</button></span>`)
      .join('');
    chipsEl.querySelectorAll('[data-clear-chip]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const key = btn.dataset.clearChip;
        if (key === 'query') {
          catalogUiState.query = '';
          search.value = '';
        } else {
          catalogUiState[key] = 'all';
        }
        update();
      })
    );
  };

  const update = () => {
    catalogUiState.query = search.value.trim();
    clearSearchBtn.hidden = !catalogUiState.query;
    const q = catalogUiState.query.toLowerCase();

    const filtered = books.filter(
      (b) =>
        (catalogUiState.topic === 'all' || b.field === catalogUiState.topic) &&
        (catalogUiState.year === 'all' || b.year === catalogUiState.year) &&
        matchesLanguageBucket(b, catalogUiState.lang) &&
        (!q ||
          `${b.title} ${b.arabic || ''} ${b.authors} ${b.translator || ''} ${b.field} ${b.keywords || ''} ${b.recordCode || ''} ${b.doi || ''} ${b.issn || ''}`
            .toLowerCase()
            .includes(q))
    );

    if (catalogUiState.sort === 'title-asc') filtered.sort((a, b) => a.title.localeCompare(b.title, 'ar'));
    else if (catalogUiState.sort === 'author-asc') filtered.sort((a, b) => a.authors.localeCompare(b.authors, 'ar'));
    else if (catalogUiState.sort === 'pages-desc') filtered.sort((a, b) => parsePageCount(b.pages) - parsePageCount(a.pages));
    else if (catalogUiState.sort === 'newest') filtered.sort((a, b) => b.year.localeCompare(a.year, 'en') || (a.recordCode || '').localeCompare(b.recordCode || ''));
    else filtered.sort((a, b) => (a.recordCode || '').localeCompare(b.recordCode || ''));

    list.classList.toggle('is-list', catalogUiState.viewMode === 'list');
    if (filtered.length) {
      list.innerHTML = filtered
        .map((b) => (catalogUiState.viewMode === 'list' ? bookCompactRow(b, books.indexOf(b)) : bookCard(b, books.indexOf(b))))
        .join('');
    } else {
      list.innerHTML = `<div class="empty">لا توجد إصدارات مطابقة لمعايير التصفية الحالية. جرّب إزالة أحد الفلاتر.</div>`;
    }

    count.textContent = `${filtered.length} إصدارات متاحة في الفهرس`;
    label.textContent =
      catalogUiState.topic === 'all' && catalogUiState.year === 'all' && catalogUiState.lang === 'all' && !catalogUiState.query
        ? 'عرض جميع الإصدارات'
        : `نتائج مخصّصة (${filtered.length} كتاب)`;

    syncSidebarHighlight();
    renderActiveChips();

    list.querySelectorAll('[data-pick-topic]').forEach((btn) =>
      btn.addEventListener('click', () => {
        catalogUiState.topic = btn.dataset.pickTopic || 'all';
        update();
      })
    );
    list.querySelectorAll('[data-quick-view]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const target = books.find((b) => b.id === btn.dataset.quickView);
        if (target) openQuickViewModal(target);
      })
    );
    list.querySelectorAll('[data-card-pdf]').forEach((a) =>
      a.addEventListener('click', () => trackEvent('download_pdf', a.dataset.cardPdf))
    );
  };

  search.addEventListener('input', update);
  clearSearchBtn.addEventListener('click', () => {
    search.value = '';
    catalogUiState.query = '';
    update();
    search.focus();
  });
  sort.addEventListener('change', () => {
    catalogUiState.sort = sort.value;
    update();
  });
  document.querySelectorAll('.topic').forEach((button) =>
    button.addEventListener('click', () => {
      catalogUiState.topic = button.dataset.topic || 'all';
      update();
    })
  );
  document.querySelectorAll('.year-option').forEach((button) =>
    button.addEventListener('click', () => {
      catalogUiState.year = button.dataset.year || 'all';
      update();
    })
  );
  document.querySelectorAll('.lang-option').forEach((button) =>
    button.addEventListener('click', () => {
      catalogUiState.lang = button.dataset.lang || 'all';
      update();
    })
  );
  document.querySelectorAll('[data-view-mode]').forEach((button) =>
    button.addEventListener('click', () => {
      catalogUiState.viewMode = button.dataset.viewMode || 'grid';
      update();
    })
  );
  document.querySelectorAll('.hero-quick-hints [data-pick-topic]').forEach((button) =>
    button.addEventListener('click', () => {
      catalogUiState.topic = button.dataset.pickTopic || 'all';
      update();
    })
  );
  document.querySelectorAll('.hero-quick-hints [data-pick-lang]').forEach((button) =>
    button.addEventListener('click', () => {
      catalogUiState.lang = button.dataset.pickLang || 'all';
      update();
    })
  );
  document.getElementById('reset-filter').addEventListener('click', () => {
    catalogUiState.topic = 'all';
    catalogUiState.year = 'all';
    catalogUiState.lang = 'all';
    catalogUiState.query = '';
    catalogUiState.sort = 'code-asc';
    search.value = '';
    sort.value = 'code-asc';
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

  const updateCitationBox = (style) => {
    currentCiteStyle = style;
    const text = formatCitationByStyle(book, style);
    citeBox.textContent = text;
    citeBox.classList.toggle('is-code', style === 'bibtex' || style === 'ris');
    document.querySelectorAll('.cite-tab').forEach((t) => t.classList.toggle('active', t.dataset.citeStyle === style));
  };

  document.querySelectorAll('.cite-tab').forEach((tab) =>
    tab.addEventListener('click', () => updateCitationBox(tab.dataset.citeStyle))
  );

  document.getElementById('copy-citation')?.addEventListener('click', (e) => {
    navigator.clipboard?.writeText(formatCitationByStyle(book, 'apa'));
    trackEvent('copy_citation', book.id);
    const btn = e.currentTarget;
    btn.textContent = 'تم نسخ الاقتباس ✓';
    setTimeout(() => (btn.textContent = 'نسخ الاقتباس (APA)'), 1500);
  });

  document.getElementById('copy-citation-2')?.addEventListener('click', (e) => {
    navigator.clipboard?.writeText(formatCitationByStyle(book, currentCiteStyle));
    trackEvent('copy_citation', book.id);
    const btn = e.currentTarget;
    btn.textContent = 'تم النسخ ✓';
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
    btn.textContent = 'تم نسخ رابط السجل ✓';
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
      btn.textContent = 'تم ✓';
      setTimeout(() => (btn.textContent = prev), 1200);
    })
  );

  document.querySelectorAll('[data-jump-topic]').forEach((el) =>
    el.addEventListener('click', (e) => {
      e.preventDefault();
      catalogUiState.topic = el.dataset.jumpTopic || 'all';
      catalogUiState.query = '';
      navigateTo('/');
    })
  );

  document.querySelectorAll('[data-jump-query]').forEach((el) =>
    el.addEventListener('click', () => {
      catalogUiState.query = el.dataset.jumpQuery || '';
      catalogUiState.topic = 'all';
      navigateTo('/');
    })
  );

  document.querySelectorAll('[data-quick-view]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const target = cachedPublishedBooks.find((b) => b.id === btn.dataset.quickView);
      if (target) openQuickViewModal(target);
    })
  );
  document.querySelectorAll('[data-card-pdf]').forEach((a) =>
    a.addEventListener('click', () => trackEvent('download_pdf', a.dataset.cardPdf))
  );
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
  closeModals();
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

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeModals();
  if (e.key === '/' && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') {
    const searchEl = document.getElementById('search');
    if (searchEl) {
      e.preventDefault();
      searchEl.focus();
    }
  }
});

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
