import {
  FUTURE_CODERS,
  LOGO_URL,
  OFFICIAL_URL,
  SPPH_LOGO_URL,
  STATUS_LABELS,
  clearActivity,
  createBook,
  createInviteLink,
  deleteBook,
  downloadSecureExport,
  escapeHtml,
  formatCitation,
  formatDateTime,
  formatNumber,
  getSecuritySummary,
  getUniversityBookUrl,
  isSafeClientCoverUrl,
  loadAdminCatalog,
  parsePageCount,
  resetCatalog,
  resolvePdfUrl,
  revokeAllSessionsApi,
  revokeDevice,
  revokePendingInvite,
  splitPeople,
  updateBook,
  updateBookStatus,
  uploadCoverFile,
  uploadPdfFile,
} from '/portal-assets/admin-api.js';
import { setTrustedHtml } from '/portal-assets/trusted-ui.js';

const PRESET_COVERS = [
  { value: '/covers/book1.png', label: 'غلاف 1 — الكيمياء الكهربائية' },
  { value: '/covers/book2.png', label: 'غلاف 2 — كيمياء المواد' },
  { value: '/covers/book3.png', label: 'غلاف 3 — الكيمياء العامة' },
  { value: '/covers/book4.png', label: 'غلاف 4 — الكيمياء التحليلية' },
  { value: '/covers/book5.jpg', label: 'غلاف 5 — الهندسة الكيميائية' },
  { value: '/covers/book6.png', label: 'غلاف 6 — ميكروبيولوجيا الأغذية' },
  { value: '/covers/book7.png', label: 'غلاف 7 — تغذية الإنسان' },
  { value: '/covers/book8.png', label: 'غلاف 8 — الكيمياء الدوائية' },
  { value: '/covers/book9.png', label: 'غلاف 9 — الكيمياء الكهربائية (مترجم)' },
];

const VIEW_META = {
  overview: {
    overline: 'دار جامعة السعيد للطباعة والنشر',
    title: 'لوحة متابعة النشر العلمي',
    subtitle: 'مؤشرات الفهرس، التوزيع الموضوعي، تدقيق البيانات الوصفية، وحركة القراء المباشرة.',
  },
  catalog: {
    overline: 'تحرير السجلات الأكاديمية',
    title: 'إدارة الكتب والنسخ المنشورة',
    subtitle: 'تحديث بيانات الإصدارات وحالة النشر بمزامنة فورية مع الفهرس العام.',
  },
  taxonomy: {
    overline: 'دليل الباحثين والموضوعات',
    title: 'المؤلفون والتخصصات العلمية',
    subtitle: 'تجميع آلي للباحثين والمترجمين والمجالات المغطاة داخل دار جامعة السعيد.',
  },
  identifiers: {
    overline: 'التوثيق الببليوغرافي',
    title: 'سجل المعرّفات والاقتباسات (DOI · ISSN · PDF)',
    subtitle: 'مراجعة معرّفات الكتب الرقمية وروابط التحميل وتصدير البيانات الببليوغرافية.',
  },
  activity: {
    overline: 'الصلاحيات وسجل العمليات',
    title: 'إدارة الصلاحيات وسجل النشاط',
    subtitle: 'متابعة عمليات النشر، إدارة روابط التحرير المؤقتة، ومراجعة الأجهزة المتصلة.',
  },
};

const state = {
  tab: 'overview',
  books: [],
  stats: null,
  activity: [],
  security: null,
  generatedInvite: null,
  updatedAt: null,
  sourceMode: 'api',
  search: '',
  fieldFilter: 'all',
  statusFilter: 'all',
  sort: 'code-asc',
  activityFilter: 'all',
  mobileRailOpen: false,
  editingBookId: null,
  formDirty: false,
  pendingConfirm: null,
};

let hostEl = null;
let portalOptions = { user: '', role: 'owner', deviceId: null, publicUrl: '/', storage: 'local-fs', onLogout: null };
let toastTimer = null;

function isOwner() {
  return portalOptions.role === 'owner';
}

function getNavItems() {
  return [
    { id: 'overview', label: 'لوحة المتابعة العامة', icon: 'M3 4h8v7H3V4zm10 0h8v4h-8V4zM3 13h8v7H3v-7zm10-3h8v10h-8V10z' },
    { id: 'catalog', label: 'إدارة الكتب والنسخ', icon: 'M4 4h14a2 2 0 0 1 2 2v13a1 1 0 0 1-1 1H6a2 2 0 0 0-2 2V4zm3 4h9M7 12h9' },
    { id: 'taxonomy', label: 'المؤلفون والتخصصات', icon: 'M16 11a4 4 0 1 0-8 0 4 4 0 0 0 8 0zm-11 9a7 7 0 0 1 14 0' },
    { id: 'identifiers', label: 'المعرّفات والاقتباسات', icon: 'M7 7h10M7 12h6M7 17h10M4 4h16v16H4z' },
    {
      id: 'activity',
      label: isOwner() ? 'الصلاحيات وسجل النشاط' : 'سجل النشاط والحساب',
      icon: 'M12 6v6l4 2m6-2a10 10 0 1 1-20 0 10 10 0 0 1 20 0z',
    },
  ];
}

function iconSvg(pathD) {
  return `<svg class="dash-nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${pathD}"/></svg>`;
}

function showToast(message) {
  let toast = document.getElementById('dash-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'dash-toast';
    toast.className = 'dash-toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    document.body.appendChild(toast);
  }
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, 3200);
}

async function refreshData() {
  const data = await loadAdminCatalog({ status: 'all' });
  state.books = data.books || [];
  state.stats = data.stats;
  state.activity = data.activity || [];
  state.updatedAt = data.updatedAt;
  state.sourceMode = data.sourceMode;
  if (isOwner()) {
    state.security = await getSecuritySummary().catch(() => null);
  } else {
    state.security = null;
  }
}

function getFilteredBooks() {
  const q = state.search.trim().toLowerCase();
  const list = state.books.filter((b) => {
    const matchesStatus = state.statusFilter === 'all' || b.status === state.statusFilter;
    const matchesField = state.fieldFilter === 'all' || b.field === state.fieldFilter;
    const matchesQ =
      !q ||
      `${b.title} ${b.arabic || ''} ${b.authors} ${b.translator || ''} ${b.field} ${b.keywords || ''} ${b.recordCode || ''} ${b.doi || ''} ${b.issn || ''}`
        .toLowerCase()
        .includes(q);
    return matchesStatus && matchesField && matchesQ;
  });

  if (state.sort === 'code-asc') {
    list.sort((a, b) => (a.recordCode || '').localeCompare(b.recordCode || '', 'en'));
  } else if (state.sort === 'pages-desc') {
    list.sort((a, b) => parsePageCount(b.pages) - parsePageCount(a.pages));
  } else if (state.sort === 'title-asc') {
    list.sort((a, b) => a.title.localeCompare(b.title, 'ar'));
  } else if (state.sort === 'newest') {
    list.sort((a, b) => (b.year || '').localeCompare(a.year || ''));
  }
  return list;
}

function getPublicBookUrl(bookId) {
  const base = (portalOptions.publicUrl || '/').replace(/\/+$/, '');
  if (!base || base === '/') return `/books/${encodeURIComponent(bookId)}`;
  return `${base}/books/${encodeURIComponent(bookId)}`;
}

function renderTopbar() {
  const publicHome = portalOptions.publicUrl || '/';
  const roleTag = isOwner()
    ? `إدارة النظام: ${escapeHtml(portalOptions.user)}`
    : `محرر الكتب: ${escapeHtml(portalOptions.user)}`;
  return `<div class="topline"></div>
  <div class="utility">
    <div class="container utility-inner dash-utility-inner">
      <span>جامعة السعيد · ${roleTag}</span>
      <div class="utility-links">
        <a href="${OFFICIAL_URL}/" target="_blank" rel="noreferrer">موقع الجامعة</a>
        <a href="${escapeHtml(publicHome)}" target="_blank" rel="noreferrer">الفهرس العام ↗</a>
        <button type="button" class="dash-utility-logout" id="dash-logout-top">تسجيل الخروج</button>
      </div>
    </div>
  </div>
  <header class="dash-topbar">
    <div class="dash-topbar-inner">
      <div class="dash-brand-area">
        <button class="dash-menu-toggle" type="button" id="dash-menu-toggle" aria-label="فتح قائمة لوحة التحكم">☰</button>
        <div class="dash-logos-pair">
          <a class="dash-logo-link" href="${escapeHtml(publicHome)}" target="_blank" rel="noreferrer">
            <img src="${LOGO_URL}" alt="شعار جامعة السعيد">
          </a>
          <span class="dash-title-divider"></span>
          <a class="dash-spph-badge" href="${escapeHtml(publicHome)}" target="_blank" rel="noreferrer" title="دار جامعة السعيد للطباعة والنشر">
            <img src="${SPPH_LOGO_URL}" alt="شعار دار جامعة السعيد للطباعة والنشر">
          </a>
        </div>
        <div class="dash-title-divider"></div>
        <div class="dash-context-title">
          <strong>إدارة الكتب المنشورة</strong>
          <span>دار جامعة السعيد للطباعة والنشر</span>
        </div>
      </div>
      <div class="dash-topbar-actions">
        <label class="dash-quick-search" aria-label="بحث سريع في السجلات">
          <span>⌕</span>
          <input id="dash-global-search" type="search" value="${escapeHtml(state.search)}" placeholder="ابحث في الكتب أو المؤلفين...">
        </label>
        <button class="dash-btn dash-btn-primary" type="button" id="dash-open-create">+ إضافة كتاب</button>
        <a class="dash-btn dash-btn-secondary" href="${escapeHtml(publicHome)}" target="_blank" rel="noreferrer">الفهرس العام ↗</a>
      </div>
    </div>
  </header>`;
}

function renderRail() {
  const stats = state.stats || { totalBooks: state.books.length, authorsCount: 0 };
  const counts = {
    overview: null,
    catalog: stats.totalBooks,
    taxonomy: stats.authorsCount,
    identifiers: stats.totalBooks,
    activity: state.activity.length,
  };

  return `<div class="dash-rail-backdrop ${state.mobileRailOpen ? 'is-open' : ''}" id="dash-rail-backdrop"></div>
  <aside class="dash-rail ${state.mobileRailOpen ? 'is-open' : ''}" id="dash-rail">
    <div>
      <div class="dash-rail-mobile-head">
        <strong>قائمة إدارة النشر</strong>
        <button class="dash-dialog-close" type="button" id="dash-rail-close" aria-label="إغلاق القائمة">×</button>
      </div>
      <div class="dash-nav-group-label">أقسام الإدارة</div>
      <nav class="dash-nav" aria-label="أقسام لوحة التحكم">
        ${getNavItems()
          .map(
            (item) => `<button type="button" class="dash-nav-btn ${state.tab === item.id ? 'active' : ''}" data-dash-tab="${item.id}">
              <span class="dash-nav-main">${iconSvg(item.icon)}<span>${item.label}</span></span>
              ${counts[item.id] !== null ? `<span class="dash-nav-count">${formatNumber(counts[item.id])}</span>` : ''}
            </button>`
          )
          .join('')}
      </nav>

      <div class="dash-rail-section">
        <div class="dash-nav-group-label">تصدير الفهرس</div>
        <div class="dash-export-links">
          <button type="button" class="dash-export-link dash-export-btn" data-export-fmt="csv" data-export-file="saeed-books-catalog.csv">
            <span>جدول Excel عربي</span><span>CSV</span>
          </button>
          <button type="button" class="dash-export-link dash-export-btn" data-export-fmt="bibtex" data-export-file="saeed-books.bib">
            <span>مراجع علمية</span><span>BibTeX</span>
          </button>
          <button type="button" class="dash-export-link dash-export-btn" data-export-fmt="json" data-export-file="saeed-books-backup.json">
            <span>نسخة السجلات الكاملة</span><span>JSON</span>
          </button>
        </div>
      </div>

      <div class="dash-rail-section">
        <button type="button" class="dash-nav-btn" id="dash-logout-rail">
          <span class="dash-nav-main">${iconSvg('M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4m7 14 5-5-5-5m5 5H9')}<span>تسجيل الخروج</span></span>
        </button>
      </div>
    </div>

    <div class="dash-fc-dark-card" data-testid="future-coders-signature">
      <span class="dash-fc-label">تصميم وتطوير</span>
      <a href="${FUTURE_CODERS.website}" target="_blank" rel="noopener noreferrer" aria-label="Future Coders official website">
        <img
          src="${FUTURE_CODERS.logoWhite}"
          alt="${FUTURE_CODERS.name}"
          width="1922"
          height="290"
          loading="eager"
          class="dash-fc-logo-white"
        />
      </a>
      <div class="dash-fc-contacts">
        <a class="dash-fc-link" href="${FUTURE_CODERS.website}" target="_blank" rel="noopener noreferrer" dir="ltr" translate="no">${FUTURE_CODERS.websiteLabel}</a>
        <a class="dash-fc-link" href="mailto:${FUTURE_CODERS.email}" dir="ltr" translate="no">${FUTURE_CODERS.email}</a>
        <a class="dash-fc-link dash-tabular" href="${FUTURE_CODERS.whatsapp}" target="_blank" rel="noopener noreferrer" dir="ltr" translate="no">${FUTURE_CODERS.phone}</a>
      </div>
    </div>
  </aside>`;
}

function renderSkyBand() {
  const meta = VIEW_META[state.tab] || VIEW_META.overview;
  const activeStorage = portalOptions.storage || state.security?.storage;
  const storageLabel = activeStorage === 'vercel-blob-private' ? 'Vercel Private Blob' : 'سجل محلي محمي';
  const title = state.tab === 'activity' && !isOwner() ? 'سجل النشاط وحالة الجهاز المعتمد' : meta.title;
  return `<section class="dash-sky-band">
    <div class="dash-breadcrumb">
      <a href="${escapeHtml(portalOptions.publicUrl || '/')}" target="_blank" rel="noreferrer">الفهرس العام</a><span>›</span>
      <span>إدارة النشر</span><span>›</span>
      <strong>${title}</strong>
    </div>
    <div class="dash-page-head">
      <div>
        <p class="overline">${meta.overline}</p>
        <h1>${title}</h1>
        <p class="dash-page-subtitle">${meta.subtitle}</p>
      </div>
      <div class="dash-head-meta">
        <span class="dash-timestamp">${storageLabel} · آخر تحديث: ${formatDateTime(state.updatedAt)}</span>
        <button class="dash-btn dash-btn-secondary dash-btn-sm" type="button" id="dash-refresh-btn">تحديث السجل</button>
      </div>
    </div>
  </section>`;
}

function renderOverviewView() {
  const stats = state.stats || {
    totalBooks: 0,
    publishedBooks: 0,
    draftBooks: 0,
    archivedBooks: 0,
    totalPages: 0,
    topicsCount: 0,
    authorsCount: 0,
    avgCompleteness: 0,
    byField: [],
    interactions: { views: 0, download_pdf: 0, copy_citation: 0, print: 0, total: 0 },
  };
  const avgPages = stats.publishedBooks ? Math.round(stats.totalPages / stats.publishedBooks) : 0;
  const maxFieldBooks = Math.max(1, ...stats.byField.map((f) => f.total));

  const arabicCount = state.books.filter((b) => String(b.language || '').includes('العربية') && !String(b.language || '').includes('مترجم')).length;
  const translatedCount = state.books.filter((b) => String(b.language || '').includes('مترجم')).length;
  const englishCount = state.books.filter((b) => String(b.language || '').toLowerCase().includes('english')).length;

  const engageList = state.books
    .map((b) => {
      const m = b.metrics || { views: 0, download_pdf: 0, copy_citation: 0, print: 0 };
      const score = Number(m.views || 0) + Number(m.download_pdf || 0) + Number(m.copy_citation || 0) + Number(m.print || 0);
      return { book: b, metrics: m, score };
    })
    .sort((a, b) => b.score - a.score || parsePageCount(b.book.pages) - parsePageCount(a.book.pages));

  return `<div class="dash-summary-strip">
      <div class="dash-summary-cell">
        <div class="dash-summary-label">الإصدارات المنشورة</div>
        <div class="dash-summary-value">${formatNumber(stats.publishedBooks)}</div>
        <div class="dash-summary-sub">من أصل ${formatNumber(stats.totalBooks)} سجلًا · ${formatNumber(stats.draftBooks)} مسودة</div>
      </div>
      <div class="dash-summary-cell">
        <div class="dash-summary-label">إجمالي الصفحات العلمية</div>
        <div class="dash-summary-value">${formatNumber(stats.totalPages)}</div>
        <div class="dash-summary-sub">متوسط ${formatNumber(avgPages)} صفحة للكتاب</div>
      </div>
      <div class="dash-summary-cell">
        <div class="dash-summary-label">اكتمال الحقول الببليوغرافية</div>
        <div class="dash-summary-value">${formatNumber(stats.avgCompleteness)}%</div>
        <div class="dash-summary-sub">${formatNumber(stats.topicsCount)} تخصصات · ${formatNumber(stats.authorsCount)} مؤلفًا</div>
      </div>
      <div class="dash-summary-cell">
        <div class="dash-summary-label">حركة القراء المسجلة</div>
        <div class="dash-summary-value">${formatNumber(stats.interactions.total)}</div>
        <div class="dash-summary-sub">${formatNumber(stats.interactions.views)} معاينة · ${formatNumber(stats.interactions.download_pdf)} PDF · ${formatNumber(stats.interactions.copy_citation)} اقتباس</div>
      </div>
    </div>

    <div class="dash-grid-analytics">
      <section class="dash-panel">
        <div class="dash-panel-head">
          <h2>التوزيع حسب التخصص العلمي</h2>
          <span>اضغط على أي تخصص لفتحه</span>
        </div>
        <div class="dash-panel-body">
          <div class="dash-topic-bars">
            ${stats.byField
              .map((item) => {
                const pct = Math.round((item.total / maxFieldBooks) * 100);
                return `<button type="button" class="dash-topic-row" data-jump-field="${escapeHtml(item.field)}">
                  <div class="dash-topic-meta">
                    <span class="dash-topic-name">${escapeHtml(item.field)}</span>
                    <span class="dash-topic-nums">${formatNumber(item.total)} كتاب · ${formatNumber(item.pages)} صفحة</span>
                  </div>
                  <progress class="dash-progress" value="${pct}" max="100" aria-label="${escapeHtml(item.field)}"></progress>
                </button>`;
              })
              .join('')}
          </div>
          <div class="dash-lang-summary">
            <span>العربية: <strong>${formatNumber(arabicCount)}</strong></span>
            <span>مترجم للعربية: <strong>${formatNumber(translatedCount)}</strong></span>
            <span>الإنجليزية: <strong>${formatNumber(englishCount)}</strong></span>
          </div>
        </div>
      </section>

      <section class="dash-panel">
        <div class="dash-panel-head">
          <h2>جدول جاهزية السجلات الببليوغرافية</h2>
          <span>فحص الغلاف وPDF والمعرّفات</span>
        </div>
        <div class="dash-panel-body dash-matrix-wrap">
          <table class="dash-matrix">
            <thead>
              <tr>
                <th>السجل</th>
                <th>الكتاب</th>
                <th class="is-center">غلاف</th>
                <th class="is-center">PDF</th>
                <th class="is-center">DOI</th>
                <th class="is-center">ISSN</th>
                <th class="is-center">ملخص</th>
              </tr>
            </thead>
            <tbody>
              ${state.books
                .map((book) => {
                  const c = book.completeness?.checks || {};
                  const cell = (ok) => (ok ? `<span class="dash-mark-ok" title="مكتمل">✓</span>` : `<span class="dash-mark-miss" title="ناقص">—</span>`);
                  return `<tr>
                    <td class="dash-code-mono">${escapeHtml(book.recordCode || 'SPPH')}</td>
                    <td><button type="button" class="dash-audit-title" data-edit-book="${escapeHtml(book.id)}">${escapeHtml(book.title)}</button></td>
                    <td class="is-center">${cell(c.cover)}</td>
                    <td class="is-center">${cell(c.pdf)}</td>
                    <td class="is-center">${cell(c.doi)}</td>
                    <td class="is-center">${cell(c.issn)}</td>
                    <td class="is-center">${cell(c.summary)}</td>
                  </tr>`;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      </section>
    </div>

    <div class="dash-grid-2">
      <section class="dash-panel">
        <div class="dash-panel-head">
          <h2>حركة القراء حسب الإصدار</h2>
          <span>تتحدّث من زيارات الفهرس العام</span>
        </div>
        <div class="dash-panel-body">
          ${engageList
            .slice(0, 5)
            .map(
              ({ book, metrics }) => `<div class="dash-engage-row">
                <div class="dash-engage-book">
                  <img class="dash-mini-cover" src="${escapeHtml(book.cover)}" alt="">
                  <div class="dash-min-w-0">
                    <a class="dash-audit-title" href="${escapeHtml(getPublicBookUrl(book.id))}" target="_blank" rel="noreferrer">${escapeHtml(book.title)}</a>
                    <div class="dash-book-cell-sub">${escapeHtml(book.recordCode)} · ${escapeHtml(book.pages)}</div>
                  </div>
                </div>
                <div class="dash-engage-stats">
                  ${formatNumber(metrics.views)} معاينة · ${formatNumber(metrics.download_pdf)} PDF · ${formatNumber(metrics.copy_citation)} اقتباس
                </div>
              </div>`
            )
            .join('')}
        </div>
      </section>

      <section class="dash-panel">
        <div class="dash-panel-head">
          <h2>سجل التدقيق الأخير</h2>
          <button class="dash-text-link" type="button" data-dash-tab="activity">السجل الكامل ←</button>
        </div>
        <div class="dash-panel-body">
          <div class="dash-activity-list">
            ${
              state.activity.length
                ? state.activity
                    .slice(0, 5)
                    .map(
                      (evt) => `<div class="dash-activity-item">
                        <div>
                          <div class="dash-activity-msg">${escapeHtml(evt.message)}</div>
                          <div class="dash-activity-meta">${escapeHtml(evt.actor || 'النظام')} · ${escapeHtml(evt.bookTitle || '')}</div>
                        </div>
                        <span class="dash-activity-time">${formatDateTime(evt.timestamp)}</span>
                      </div>`
                    )
                    .join('')
                : `<div class="dash-empty-box">لا توجد أحداث مسجلة بعد.</div>`
            }
          </div>
        </div>
      </section>
    </div>`;
}

function renderCatalogRows(filtered) {
  if (!filtered.length) {
    return `<tr><td colspan="6"><div class="dash-empty-box">لا توجد كتب مطابقة لمعايير البحث الحالية.</div></td></tr>`;
  }
  return filtered
    .map((b) => {
      const comp = b.completeness || { passed: 7, total: 7, percent: 100 };
      return `<tr>
        <td>
          <div class="dash-book-cell">
            <img class="dash-thumb" src="${escapeHtml(b.cover)}" alt="">
            <div class="dash-book-cell-meta">
              <div class="dash-code-mono">${escapeHtml(b.recordCode || 'SPPH')} · ${escapeHtml(b.year)}</div>
              <div class="dash-book-cell-title">${escapeHtml(b.title)}</div>
              <div class="dash-book-cell-sub">${escapeHtml(b.authors)}</div>
            </div>
          </div>
        </td>
        <td>
          <div><strong>${escapeHtml(b.field)}</strong></div>
          <div class="dash-book-cell-sub">${escapeHtml(b.language)}</div>
        </td>
        <td>
          <div>الطبعة: ${escapeHtml(b.edition)}</div>
          <div class="dash-book-cell-sub">${escapeHtml(b.pages)}</div>
          <div class="dash-book-cell-sub">
            ${
              resolvePdfUrl(b.pdf)
                ? `<a class="dash-pdf-pill is-ready" href="${escapeHtml(resolvePdfUrl(b.pdf))}" target="_blank" rel="noopener noreferrer">PDF مرفق ↗</a>`
                : `<span class="dash-pdf-pill is-miss">بدون PDF</span>`
            }
          </div>
        </td>
        <td>
          <div class="mono">${comp.passed}/${comp.total} (${comp.percent}%)</div>
          <progress class="dash-progress dash-progress-sm" value="${comp.percent}" max="100" aria-label="اكتمال البيانات"></progress>
        </td>
        <td>
          <select class="dash-status-select ${escapeHtml(b.status)}" data-status-book="${escapeHtml(b.id)}" aria-label="حالة نشر ${escapeHtml(b.title)}">
            <option value="published" ${b.status === 'published' ? 'selected' : ''}>منشور</option>
            <option value="draft" ${b.status === 'draft' ? 'selected' : ''}>مسودة</option>
            <option value="archived" ${b.status === 'archived' ? 'selected' : ''}>مؤرشف</option>
          </select>
        </td>
        <td>
          <div class="dash-row-links">
            <button class="dash-text-link" type="button" data-edit-book="${escapeHtml(b.id)}">تعديل</button>
            ${
              b.status === 'published'
                ? `<span class="dash-sep">·</span><a class="dash-text-link" href="${escapeHtml(getPublicBookUrl(b.id))}" target="_blank" rel="noreferrer">معاينة ↗</a>
                   <span class="dash-sep">·</span><button class="dash-text-link" type="button" data-copy-uni-url="${escapeHtml(getUniversityBookUrl(b.id))}" title="${escapeHtml(getUniversityBookUrl(b.id))}">نسخ رابط الجامعة</button>`
                : ''
            }
            <span class="dash-sep">·</span>
            <button class="dash-text-link is-danger" type="button" data-delete-book="${escapeHtml(b.id)}">حذف</button>
          </div>
        </td>
      </tr>`;
    })
    .join('');
}

function renderCatalogView() {
  const fields = [...new Set(state.books.map((b) => b.field).filter(Boolean))];
  const filtered = getFilteredBooks();

  return `<div class="dash-toolbar">
      <div class="dash-toolbar-group">
        <div class="dash-seg-tabs" role="tablist" aria-label="تصفية حسب الحالة">
          ${[
            ['all', 'الكل'],
            ['published', 'منشور'],
            ['draft', 'مسودة'],
            ['archived', 'مؤرشف'],
          ]
            .map(
              ([val, lbl]) =>
                `<button type="button" class="dash-seg-tab ${state.statusFilter === val ? 'active' : ''}" data-status-filter="${val}">${lbl}</button>`
            )
            .join('')}
        </div>

        <select class="dash-select" id="dash-field-filter" aria-label="تصفية حسب التخصص">
          <option value="all">كل التخصصات (${state.books.length})</option>
          ${fields
            .map(
              (f) =>
                `<option value="${escapeHtml(f)}" ${state.fieldFilter === f ? 'selected' : ''}>${escapeHtml(f)}</option>`
            )
            .join('')}
        </select>

        <select class="dash-select" id="dash-sort-select" aria-label="ترتيب السجلات">
          <option value="code-asc" ${state.sort === 'code-asc' ? 'selected' : ''}>رمز السجل (SPPH)</option>
          <option value="pages-desc" ${state.sort === 'pages-desc' ? 'selected' : ''}>الأكثر صفحات</option>
          <option value="title-asc" ${state.sort === 'title-asc' ? 'selected' : ''}>العنوان (أ - ي)</option>
          <option value="newest" ${state.sort === 'newest' ? 'selected' : ''}>سنة النشر</option>
        </select>
      </div>

      <div class="dash-toolbar-group">
        <input class="dash-input" id="dash-table-search" type="search" value="${escapeHtml(state.search)}" placeholder="تصفية بالاسم أو المؤلف أو DOI...">
        ${
          state.search || state.fieldFilter !== 'all' || state.statusFilter !== 'all'
            ? `<button class="dash-btn dash-btn-secondary dash-btn-sm" type="button" id="dash-clear-filters">إعادة ضبط</button>`
            : ''
        }
        <button class="dash-btn dash-btn-primary dash-btn-sm" type="button" id="dash-catalog-add">+ إضافة كتاب جديد</button>
      </div>
    </div>

    <div class="dash-table-wrap">
      <table class="dash-table">
        <thead>
          <tr>
            <th>الكتاب ورمز السجل</th>
            <th>التخصص واللغة</th>
            <th>الطبعة والصفحات</th>
            <th>الاكتمال</th>
            <th>حالة النشر</th>
            <th>إجراءات</th>
          </tr>
        </thead>
        <tbody id="dash-table-body">
          ${renderCatalogRows(filtered)}
        </tbody>
      </table>
    </div>`;
}

function renderTaxonomyView() {
  const peopleMap = new Map();
  for (const book of state.books) {
    for (const author of splitPeople(book.authors)) {
      const entry = peopleMap.get(author) || { name: author, roles: new Set(), books: [], pages: 0 };
      entry.roles.add('مؤلف');
      entry.books.push(book);
      entry.pages += parsePageCount(book.pages);
      peopleMap.set(author, entry);
    }
    if (book.translator) {
      for (const translator of splitPeople(book.translator)) {
        const entry = peopleMap.get(translator) || { name: translator, roles: new Set(), books: [], pages: 0 };
        entry.roles.add('مترجم');
        if (!entry.books.some((b) => b.id === book.id)) {
          entry.books.push(book);
          entry.pages += parsePageCount(book.pages);
        }
        peopleMap.set(translator, entry);
      }
    }
  }

  const people = Array.from(peopleMap.values()).sort((a, b) => b.books.length - a.books.length || a.name.localeCompare(b.name, 'ar'));
  const fields = state.stats?.byField || [];

  return `<div class="dash-panel dash-panel-mb">
      <div class="dash-panel-head">
        <h2>التخصصات العلمية المعتمدة</h2>
        <span>${formatNumber(fields.length)} موضوعات</span>
      </div>
      <div class="dash-table-wrap dash-table-wrap-flush">
        <table class="dash-table">
          <thead>
            <tr>
              <th>التخصص</th>
              <th>عدد الكتب</th>
              <th>المنشور</th>
              <th>إجمالي الصفحات</th>
              <th>إجراء</th>
            </tr>
          </thead>
          <tbody>
            ${fields
              .map(
                (f) => `<tr>
                  <td><strong>${escapeHtml(f.field)}</strong></td>
                  <td class="mono">${formatNumber(f.total)}</td>
                  <td class="mono">${formatNumber(f.published)}</td>
                  <td class="mono">${formatNumber(f.pages)}</td>
                  <td><button type="button" class="dash-text-link" data-jump-field="${escapeHtml(f.field)}">عرض كتب التخصص ←</button></td>
                </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </div>

    <div class="dash-panel">
      <div class="dash-panel-head">
        <h2>دليل المؤلفين والمترجمين</h2>
        <span>${formatNumber(people.length)} باحثًا ومترجمًا</span>
      </div>
      <div class="dash-table-wrap dash-table-wrap-flush">
        <table class="dash-table">
          <thead>
            <tr>
              <th>الاسم</th>
              <th>الصفة</th>
              <th>الإصدارات المرتبطة</th>
              <th>إجمالي الصفحات</th>
            </tr>
          </thead>
          <tbody>
            ${people
              .map(
                (p) => `<tr>
                  <td><strong>${escapeHtml(p.name)}</strong></td>
                  <td>${Array.from(p.roles).join(' و')}</td>
                  <td>
                    ${p.books
                      .map(
                        (b) =>
                          `<div class="dash-author-book"><a class="dash-text-link" href="${escapeHtml(getPublicBookUrl(b.id))}" target="_blank" rel="noreferrer">${escapeHtml(b.title)}</a> <span class="dash-code-mono">(${escapeHtml(b.recordCode)})</span></div>`
                      )
                      .join('')}
                  </td>
                  <td class="mono">${formatNumber(p.pages)}</td>
                </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </div>`;
}

function renderIdentifiersView() {
  return `<div class="dash-notice">
      <strong>ملاحظة اعتماد المعرّفات:</strong> أرقام <code>DOI</code> و<code>ISSN</code> المعروضة حاليًا أرقام نموذجية لهيكلة السجل العلمي وفق مواصفات Crossref، ويجب استبدالها بالمعرّفات الرسمية المعتمدة عند التسجيل النهائي.
    </div>

    <div class="dash-toolbar">
      <div class="dash-toolbar-group">
        <strong>قائمة المعرّفات والاقتباسات المعتمدة (${formatNumber(state.books.length)})</strong>
      </div>
      <div class="dash-toolbar-group">
        <button class="dash-btn dash-btn-secondary dash-btn-sm dash-export-btn" type="button" data-export-fmt="csv" data-export-file="saeed-books-catalog.csv">تصدير CSV</button>
        <button class="dash-btn dash-btn-primary dash-btn-sm dash-export-btn" type="button" data-export-fmt="bibtex" data-export-file="saeed-books.bib">تصدير BibTeX</button>
      </div>
    </div>

    <div class="dash-table-wrap">
      <table class="dash-table">
        <thead>
          <tr>
            <th>السجل</th>
            <th>الكتاب والاقتباس المقترح</th>
            <th>DOI</th>
            <th>ISSN</th>
            <th>النسخة الرقمية</th>
            <th>إجراءات</th>
          </tr>
        </thead>
        <tbody>
          ${state.books
            .map((b) => {
              const pdfHref = resolvePdfUrl(b.pdf);
              const citation = formatCitation(b);
              return `<tr>
                <td class="dash-code-mono">${escapeHtml(b.recordCode)}</td>
                <td>
                  <strong>${escapeHtml(b.title)}</strong>
                  <div class="dash-book-cell-sub">${escapeHtml(citation)}</div>
                  <div class="dash-uni-url-inline">
                    <span class="mono ltr-cell">${escapeHtml(getUniversityBookUrl(b.id))}</span>
                    <button class="dash-text-link" type="button" data-copy-uni-url="${escapeHtml(getUniversityBookUrl(b.id))}">نسخ</button>
                  </div>
                </td>
                <td class="mono ltr-cell">${escapeHtml(b.doi || '—')}</td>
                <td class="mono ltr-cell">${escapeHtml(b.issn || '—')}</td>
                <td>
                  ${
                    pdfHref
                      ? `<a class="dash-text-link" href="${escapeHtml(pdfHref)}" target="_blank" rel="noreferrer">فتح PDF ↗</a>`
                      : `<span class="dash-mark-miss">غير مرفق</span>`
                  }
                </td>
                <td>
                  <div class="dash-row-links">
                    <button class="dash-text-link" type="button" data-copy-cit="${escapeHtml(citation)}">نسخ الاقتباس</button>
                    <span class="dash-sep">·</span>
                    <button class="dash-text-link" type="button" data-edit-book="${escapeHtml(b.id)}">تعديل</button>
                  </div>
                </td>
              </tr>`;
            })
            .join('')}
        </tbody>
      </table>
    </div>`;
}

function renderActivityView() {
  const ownerMode = isOwner();
  const filteredActivity = state.activity.filter((evt) => {
    if (state.activityFilter === 'visitor') return evt.actor === 'زائر الفهرس';
    if (state.activityFilter === 'admin') return evt.actor !== 'زائر الفهرس';
    return true;
  });

  const protections = state.security?.protections || [];
  const devices = state.security?.devices || [];
  const invites = state.security?.invites || [];

  return `${
    ownerMode
      ? `<div class="dash-toolbar">
          <div class="dash-toolbar-group">
            <div class="dash-seg-tabs">
              ${[
                ['all', 'كل الأحداث'],
                ['admin', 'عمليات التحرير والصلاحيات'],
                ['visitor', 'تفاعلات الزوار'],
              ]
                .map(
                  ([val, lbl]) =>
                    `<button type="button" class="dash-seg-tab ${state.activityFilter === val ? 'active' : ''}" data-activity-filter="${val}">${lbl}</button>`
                )
                .join('')}
            </div>
          </div>
          <div class="dash-toolbar-group">
            <button class="dash-btn dash-btn-secondary dash-btn-sm" type="button" id="dash-clear-activity">تصفير سجل التفاعلات</button>
            <button class="dash-btn dash-btn-danger dash-btn-sm" type="button" id="dash-revoke-all">إنهاء جميع الجلسات والأجهزة</button>
            <button class="dash-btn dash-btn-danger dash-btn-sm" type="button" id="dash-reset-official">استعادة الكتب التسعة الرسمية</button>
          </div>
        </div>`
      : ''
  }

    <div class="dash-grid-2">
      <section class="dash-panel">
        <div class="dash-panel-head">
          <h2>سجل الأحداث</h2>
          <span>${formatNumber(filteredActivity.length)} حدث</span>
        </div>
        <div class="dash-panel-body">
          <div class="dash-activity-list">
            ${
              filteredActivity.length
                ? filteredActivity
                    .map(
                      (evt) => `<div class="dash-activity-item">
                        <div>
                          <div class="dash-activity-msg">${escapeHtml(evt.message)}</div>
                          <div class="dash-activity-meta">${escapeHtml(evt.actor || 'النظام')} · ${escapeHtml(evt.bookTitle || 'النظام')}</div>
                        </div>
                        <span class="dash-activity-time">${formatDateTime(evt.timestamp)}</span>
                      </div>`
                    )
                    .join('')
                : `<div class="dash-empty-box">لا توجد أحداث ضمن هذا الفلتر.</div>`
            }
          </div>
        </div>
      </section>

      <div class="dash-col-stack">
        ${
          ownerMode
            ? `<section class="dash-panel">
                <div class="dash-panel-head">
                  <h2>إصدار رابط وصول مؤقت</h2>
                  <span>صلاحية تحرير</span>
                </div>
                <div class="dash-panel-body">
                  <p class="dash-book-cell-sub dash-lead-note">
                    أنشئ رابطًا مخصصًا لمحرر الكتب. يرتبط الرابط بأول متصفح يُفتح منه ويُغلق تلقائيًا بعد أول تفعيل أو عند الإلغاء.
                  </p>
                  <form id="dash-invite-form" class="dash-invite-form">
                    <input class="dash-input" id="invite-label" type="text" required value="مسؤول جامعة السعيد" placeholder="اسم المستلم أو الجهة">
                    <input class="dash-input mono ltr-cell" id="invite-pin" type="text" minlength="4" maxlength="24" placeholder="رمز PIN إضافي (اختياري، 4-8 خانات)">
                    <select class="dash-select" id="invite-ttl">
                      <option value="30">صالح 30 دقيقة</option>
                      <option value="120" selected>صالح ساعتين</option>
                      <option value="1440">صالح 24 ساعة</option>
                    </select>
                    <button class="dash-btn dash-btn-primary dash-btn-sm" type="submit" id="invite-gen-btn">إنشاء رابط الوصول</button>
                  </form>
                  ${
                    state.generatedInvite
                      ? `<div class="dash-invite-box">
                          <div class="dash-book-cell-sub">
                            صالح للاستخدام <strong>مرة واحدة</strong> حتى ${formatDateTime(state.generatedInvite.expiresAt)}${state.generatedInvite.requiresPin ? ' (يتطلب رمز PIN المحدد)' : ''}:
                          </div>
                          <input class="dash-input mono ltr-cell dash-w-full" id="generated-invite-input" readonly value="${escapeHtml(state.generatedInvite.inviteUrl)}">
                          <button type="button" class="dash-btn dash-btn-secondary dash-btn-sm" id="copy-generated-invite">نسخ الرابط</button>
                        </div>`
                      : ''
                  }
                </div>
              </section>

              <section class="dash-panel">
                <div class="dash-panel-head">
                  <h2>الأجهزة والجلسات المصرح لها</h2>
                  <span>${formatNumber(devices.filter((d) => !d.revoked).length)} نشط</span>
                </div>
                <div class="dash-panel-body">
                  ${
                    devices.length
                      ? `<div class="dash-device-list">
                          ${devices
                            .map(
                              (d) => `<div class="dash-device-row">
                                <div>
                                  <div><strong>${escapeHtml(d.label)}</strong> <span class="dash-code-mono">(${escapeHtml(d.id)})</span></div>
                                  <div class="dash-book-cell-sub">تفعيل: ${formatDateTime(d.boundAt)} · ${escapeHtml(d.ipMasked)}</div>
                                </div>
                                <div>
                                  ${
                                    d.revoked
                                      ? `<span class="dash-mark-miss">متوقف</span>`
                                      : `<button type="button" class="dash-btn dash-btn-danger dash-btn-sm" data-revoke-device="${escapeHtml(d.id)}">إيقاف الصلاحية</button>`
                                  }
                                </div>
                              </div>`
                            )
                            .join('')}
                        </div>`
                      : `<div class="dash-book-cell-sub">لا توجد أجهزة مرتبطة حاليًا.</div>`
                  }
                  ${
                    invites.some((i) => i.status === 'pending')
                      ? `<div class="dash-pending-section">
                          <div class="dash-book-cell-sub dash-pending-title"><strong>روابط معلقة:</strong></div>
                          ${invites
                            .filter((i) => i.status === 'pending')
                            .map(
                              (i) => `<div class="dash-device-row">
                                <div class="dash-book-cell-sub"><strong>${escapeHtml(i.label)}</strong> · ينتهي ${formatDateTime(i.expiresAt)}</div>
                                <button type="button" class="dash-text-link is-danger" data-revoke-invite="${escapeHtml(i.jti)}">إلغاء الرابط</button>
                              </div>`
                            )
                            .join('')}
                        </div>`
                      : ''
                  }
                </div>
              </section>`
            : `<section class="dash-panel">
                <div class="dash-panel-head">
                  <h2>بيانات الحساب الحالي</h2>
                  <span>محرر الكتب</span>
                </div>
                <div class="dash-panel-body">
                  <dl class="facts dash-facts-flush">
                    <div><dt>الاسم المعتمد</dt><dd>${escapeHtml(portalOptions.user)}</dd></div>
                    <div><dt>معرّف الجلسة</dt><dd class="mono ltr-cell">${escapeHtml(portalOptions.deviceId || '—')}</dd></div>
                    <div><dt>الصلاحيات</dt><dd>تحرير ونشر الكتب المنشورة</dd></div>
                  </dl>
                </div>
              </section>`
        }

        <section class="dash-panel">
          <div class="dash-panel-head">
            <h2>الدعم والتطوير الفني</h2>
            <span>${FUTURE_CODERS.name}</span>
          </div>
          <div class="dash-panel-body">
            <dl class="facts dash-facts-flush-mb">
              <div><dt>قاعدة البيانات</dt><dd>${state.sourceMode === 'api' && state.security?.storage === 'vercel-blob-private' ? 'تخزين سحابي خاص متصل بالفهرس' : 'سجل الخادم المباشر'}</dd></div>
              <div><dt>المزامنة مع الفهرس</dt><dd>مفعّلة وفورية</dd></div>
            </dl>

            <div class="dash-fc-light-card">
              <div class="dash-book-cell-sub">تصميم وتطوير النظام</div>
              <a href="${FUTURE_CODERS.website}" target="_blank" rel="noopener noreferrer" aria-label="Future Coders official website">
                <img
                  src="${FUTURE_CODERS.logoPrimary}"
                  alt="${FUTURE_CODERS.name}"
                  width="1922"
                  height="290"
                  loading="eager"
                  class="dash-fc-light-logo"
                />
              </a>
              <div class="dash-fc-light-links">
                <a href="${FUTURE_CODERS.website}" target="_blank" rel="noopener noreferrer" dir="ltr" translate="no">${FUTURE_CODERS.websiteLabel}</a>
                <a href="mailto:${FUTURE_CODERS.email}" dir="ltr" translate="no">${FUTURE_CODERS.email}</a>
                <a href="${FUTURE_CODERS.whatsapp}" target="_blank" rel="noopener noreferrer" dir="ltr" translate="no" class="dash-tabular">${FUTURE_CODERS.phone}</a>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>`;
}

function renderDialogs() {
  const editingBook = state.editingBookId ? state.books.find((b) => b.id === state.editingBookId) : null;
  const isNew = state.editingBookId === '__new__';
  const draft = editingBook || {
    recordCode: `SPPH-${String(state.books.length + 1).padStart(3, '0')}`,
    title: '',
    arabic: '',
    authors: '',
    translator: '',
    year: '2026',
    edition: 'الأولى',
    pages: '',
    language: 'العربية',
    field: '',
    cover: '/covers/book1.png',
    pdf: '',
    doi: `10.0000/spph.2026.${String(state.books.length + 1).padStart(3, '0')}`,
    issn: `2958-${String(state.books.length + 1).padStart(4, '0')}`,
    summary: '',
    keywords: '',
    status: 'published',
  };
  const fields = [...new Set(state.books.map((b) => b.field).filter(Boolean))];

  return `<dialog class="dash-dialog" id="dash-book-dialog" closedby="any" aria-labelledby="dash-dialog-title">
      <div class="dash-dialog-head">
        <h2 id="dash-dialog-title">${isNew ? 'إضافة سجل كتاب جديد' : `تعديل سجل: ${escapeHtml(draft.title)}`}</h2>
        <button class="dash-dialog-close" type="button" id="dash-dialog-cancel-x" aria-label="إغلاق">×</button>
      </div>
      <form id="dash-book-form" novalidate>
        <div class="dash-dialog-body">
          <div class="dash-form-grid">
            <div class="dash-field is-full">
              <label for="f-title">عنوان الكتاب *</label>
              <input class="dash-input" id="f-title" name="title" required value="${escapeHtml(draft.title)}" placeholder="مثال: مبادئ الكيمياء العضوية">
            </div>

            <div class="dash-field">
              <label for="f-authors">المؤلفون *</label>
              <input class="dash-input" id="f-authors" name="authors" required value="${escapeHtml(draft.authors)}" placeholder="اسم المؤلف الأول، المؤلف الثاني">
            </div>

            <div class="dash-field">
              <label for="f-translator">المترجم (إن وجد)</label>
              <input class="dash-input" id="f-translator" name="translator" value="${escapeHtml(draft.translator || '')}" placeholder="يُترك فارغًا إذا كان مؤلفًا أصليًا">
            </div>

            <div class="dash-field">
              <label for="f-arabic">العنوان الموازي بالعربية (اختياري)</label>
              <input class="dash-input" id="f-arabic" name="arabic" value="${escapeHtml(draft.arabic || '')}">
            </div>

            <div class="dash-field">
              <label for="f-field">المجال العلمي *</label>
              <input class="dash-input" id="f-field" name="field" list="dash-fields-datalist" required value="${escapeHtml(draft.field)}" placeholder="مثال: الكيمياء">
              <datalist id="dash-fields-datalist">
                ${fields.map((f) => `<option value="${escapeHtml(f)}"></option>`).join('')}
              </datalist>
            </div>

            <div class="dash-field">
              <label for="f-year">سنة النشر *</label>
              <input class="dash-input mono" id="f-year" name="year" required pattern="\\d{4}" value="${escapeHtml(draft.year)}" placeholder="2026">
            </div>

            <div class="dash-field">
              <label for="f-edition">الطبعة</label>
              <input class="dash-input" id="f-edition" name="edition" value="${escapeHtml(draft.edition)}" placeholder="الأولى">
            </div>

            <div class="dash-field">
              <label for="f-pages">عدد الصفحات</label>
              <input class="dash-input" id="f-pages" name="pages" value="${escapeHtml(draft.pages)}" placeholder="مثال: 240 صفحة">
            </div>

            <div class="dash-field">
              <label for="f-language">اللغة</label>
              <input class="dash-input" id="f-language" name="language" value="${escapeHtml(draft.language)}" placeholder="العربية">
            </div>

            <div class="dash-field">
              <label for="f-status">حالة النشر</label>
              <select class="dash-select" id="f-status" name="status">
                <option value="published" ${draft.status === 'published' ? 'selected' : ''}>منشور في الفهرس العام</option>
                <option value="draft" ${draft.status === 'draft' ? 'selected' : ''}>مسودة (مخفي من الفهرس العام)</option>
                <option value="archived" ${draft.status === 'archived' ? 'selected' : ''}>مؤرشف</option>
              </select>
            </div>

            <div class="dash-field">
              <label for="f-code">رمز السجل (SPPH)</label>
              <input class="dash-input mono ltr-cell" id="f-code" name="recordCode" value="${escapeHtml(draft.recordCode || '')}">
            </div>

            <div class="dash-field">
              <label for="f-doi">المعرّف الرقمي DOI</label>
              <input class="dash-input mono ltr-cell" id="f-doi" name="doi" value="${escapeHtml(draft.doi || '')}">
            </div>

            <div class="dash-field">
              <label for="f-issn">ISSN</label>
              <input class="dash-input mono ltr-cell" id="f-issn" name="issn" value="${escapeHtml(draft.issn || '')}">
            </div>

            <div class="dash-field is-full">
              <label>ملف الكتاب الكامل (PDF مرفق وقابل للتنزيل) *</label>
              <input type="hidden" id="f-pdf" name="pdf" value="${escapeHtml(resolvePdfUrl(draft.pdf) || '')}">
              <div class="dash-pdf-uploader" id="f-pdf-dropzone">
                <div class="dash-pdf-uploader-row">
                  <div class="dash-pdf-info">
                    <strong id="f-pdf-name">${
                      resolvePdfUrl(draft.pdf)
                        ? `الملف المرفق: ${escapeHtml(resolvePdfUrl(draft.pdf).split('/').pop())}`
                        : 'لم يتم إرفاق ملف PDF بعد'
                    }</strong>
                    <small id="f-pdf-status">${
                      resolvePdfUrl(draft.pdf)
                        ? 'ملف PDF محفوظ في المخزن الخاص وجاهز للتنزيل المباشر.'
                        : 'ارفع ملف PDF من جهازك (حتى 100 ميجابايت) ليتم حفظه وإتاحته للزوار بدون روابط خارجية.'
                    }</small>
                  </div>
                  <div class="dash-upload-row">
                    <label class="dash-btn dash-btn-primary dash-btn-sm dash-m-0" for="f-pdf-upload">${
                      resolvePdfUrl(draft.pdf) ? 'استبدال ملف PDF' : 'اختيار ورفع ملف PDF'
                    }</label>
                    <input type="file" id="f-pdf-upload" accept="application/pdf,.pdf" hidden>
                    ${
                      resolvePdfUrl(draft.pdf)
                        ? `<a class="dash-btn dash-btn-secondary dash-btn-sm" id="f-pdf-download-test" href="${escapeHtml(resolvePdfUrl(draft.pdf))}" target="_blank" rel="noopener noreferrer">معاينة / تنزيل ↗</a>`
                        : `<a class="dash-btn dash-btn-secondary dash-btn-sm" id="f-pdf-download-test" href="#" target="_blank" rel="noopener noreferrer" hidden>معاينة / تنزيل ↗</a>`
                    }
                    <button class="dash-btn dash-btn-danger dash-btn-sm" type="button" id="f-pdf-clear" ${resolvePdfUrl(draft.pdf) ? '' : 'hidden'}>إزالة</button>
                  </div>
                </div>
                <progress class="dash-progress dash-pdf-progress" id="f-pdf-progress" value="0" max="100" hidden></progress>
              </div>
              ${
                !isNew && draft.id
                  ? `<div class="dash-uni-url-preview">
                       <span>رابط الصفحة المعتمد للجامعة:</span>
                       <code class="mono ltr-cell">${escapeHtml(getUniversityBookUrl(draft.id))}</code>
                       <button class="dash-text-link" type="button" data-copy-uni-url="${escapeHtml(getUniversityBookUrl(draft.id))}">نسخ</button>
                     </div>`
                  : ''
              }
            </div>

            <div class="dash-field is-full">
              <label>غلاف الكتاب</label>
              <div class="dash-cover-picker">
                <img class="dash-cover-preview" id="f-cover-preview" src="${escapeHtml(draft.cover || '/covers/book1.png')}" alt="معاينة الغلاف">
                <div class="dash-cover-controls">
                  <select class="dash-select" id="f-cover-select">
                    ${PRESET_COVERS.map(
                      (c) => `<option value="${c.value}" ${draft.cover === c.value ? 'selected' : ''}>${c.label}</option>`
                    ).join('')}
                    ${
                      !PRESET_COVERS.some((c) => c.value === draft.cover)
                        ? `<option value="${escapeHtml(draft.cover)}" selected>غلاف مخصص (${escapeHtml(draft.cover)})</option>`
                        : ''
                    }
                  </select>
                  <input class="dash-input mono ltr-cell" id="f-cover" name="cover" value="${escapeHtml(draft.cover || '/covers/book1.png')}" placeholder="/covers/book1.png">
                  <div class="dash-upload-row">
                    <label class="dash-btn dash-btn-secondary dash-btn-sm dash-m-0" for="f-cover-upload">رفع غلاف من جهازك</label>
                    <input type="file" id="f-cover-upload" accept="image/png,image/jpeg,image/webp" hidden>
                    <small id="f-upload-status">PNG أو JPG أو WebP بحد أقصى 3MB</small>
                  </div>
                </div>
              </div>
            </div>

            <div class="dash-field is-full">
              <label for="f-summary">الملخص العلمي</label>
              <textarea class="dash-textarea" id="f-summary" name="summary" rows="3">${escapeHtml(draft.summary || '')}</textarea>
            </div>

            <div class="dash-field is-full">
              <label for="f-keywords">الكلمات المفتاحية (مفصولة بفاصلة ،)</label>
              <input class="dash-input" id="f-keywords" name="keywords" value="${escapeHtml(draft.keywords || '')}">
            </div>

            <div class="dash-field is-full">
              <label>معاينة الاقتباس المقترح</label>
              <div class="dash-citation-preview" id="f-citation-preview">${escapeHtml(formatCitation(draft))}</div>
            </div>
          </div>
          <div class="dash-form-error" id="dash-form-error" hidden></div>
        </div>
        <div class="dash-dialog-foot">
          <button class="dash-btn dash-btn-secondary" type="button" id="dash-dialog-cancel">إلغاء</button>
          <button class="dash-btn dash-btn-primary" type="submit" id="dash-dialog-save">حفظ التعديلات</button>
        </div>
      </form>
    </dialog>

    <dialog class="dash-dialog dash-dialog-sm" id="dash-confirm-dialog" closedby="any" aria-labelledby="dash-confirm-title">
      <div class="dash-dialog-head">
        <h2 id="dash-confirm-title">تأكيد الإجراء</h2>
        <button class="dash-dialog-close" type="button" id="dash-confirm-x" aria-label="إغلاق">×</button>
      </div>
      <div class="dash-dialog-body">
        <p id="dash-confirm-message" class="dash-confirm-copy"></p>
      </div>
      <div class="dash-dialog-foot">
        <button class="dash-btn dash-btn-secondary" type="button" id="dash-confirm-cancel">تراجع</button>
        <button class="dash-btn dash-btn-danger" type="button" id="dash-confirm-ok">تأكيد التنفيذ</button>
      </div>
    </dialog>`;
}

function renderActiveView() {
  if (state.tab === 'catalog') return renderCatalogView();
  if (state.tab === 'taxonomy') return renderTaxonomyView();
  if (state.tab === 'identifiers') return renderIdentifiersView();
  if (state.tab === 'activity') return renderActivityView();
  return renderOverviewView();
}

function render() {
  if (!hostEl) return;
  setTrustedHtml(
    hostEl,
    `<div class="dash-shell">
    ${renderTopbar()}
    <div class="dash-body">
      ${renderRail()}
      <div class="dash-content-col">
        ${renderSkyBand()}
        <main class="dash-main" id="dash-main">
          ${renderActiveView()}
        </main>
      </div>
    </div>
    ${renderDialogs()}
  </div>`
  );
  bindDashboardEvents();
}

function openBookEditor(bookId) {
  state.editingBookId = bookId;
  state.formDirty = false;
  render();
  const dialog = document.getElementById('dash-book-dialog');
  if (dialog && typeof dialog.showModal === 'function') {
    dialog.showModal();
  }
}

function openConfirmDialog({ title, message, okLabel, onConfirm }) {
  state.pendingConfirm = onConfirm;
  const dialog = document.getElementById('dash-confirm-dialog');
  if (!dialog) return;
  document.getElementById('dash-confirm-title').textContent = title;
  document.getElementById('dash-confirm-message').textContent = message;
  document.getElementById('dash-confirm-ok').textContent = okLabel || 'تأكيد';
  dialog.showModal();
}

function bindCatalogRowEvents() {
  document.querySelectorAll('#dash-table-body [data-edit-book]').forEach((btn) => {
    btn.addEventListener('click', () => openBookEditor(btn.dataset.editBook));
  });

  document.querySelectorAll('#dash-table-body [data-status-book]').forEach((sel) => {
    sel.addEventListener('change', async (e) => {
      const id = sel.dataset.statusBook;
      const nextStatus = e.target.value;
      try {
        await updateBookStatus(id, nextStatus);
        await refreshData();
        render();
        showToast(`تم تغيير حالة النشر إلى «${STATUS_LABELS[nextStatus]}».`);
      } catch (err) {
        showToast(err.message);
        render();
      }
    });
  });

  document.querySelectorAll('#dash-table-body [data-delete-book]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const book = state.books.find((b) => b.id === btn.dataset.deleteBook);
      if (!book) return;
      openConfirmDialog({
        title: 'حذف سجل الكتاب',
        message: `هل تريد حذف «${book.title}»؟ يمكنك الاكتفاء بتغيير الحالة إلى «مسودة» بدل الحذف النهائي.`,
        okLabel: 'حذف السجل',
        onConfirm: async () => {
          await deleteBook(book.id);
          await refreshData();
          render();
          showToast('تم حذف السجل من الفهرس.');
        },
      });
    });
  });
}

function updateCatalogRowsInPlace() {
  const tbody = document.getElementById('dash-table-body');
  if (!tbody) return false;
  setTrustedHtml(tbody, renderCatalogRows(getFilteredBooks()));
  bindCatalogRowEvents();
  return true;
}

function bindDashboardEvents() {
  const rail = document.getElementById('dash-rail');
  const backdrop = document.getElementById('dash-rail-backdrop');
  const toggleBtn = document.getElementById('dash-menu-toggle');
  const setRailOpen = (open) => {
    state.mobileRailOpen = open;
    rail?.classList.toggle('is-open', open);
    backdrop?.classList.toggle('is-open', open);
  };
  toggleBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    setRailOpen(!state.mobileRailOpen);
  });
  document.getElementById('dash-rail-close')?.addEventListener('click', () => setRailOpen(false));
  backdrop?.addEventListener('click', () => setRailOpen(false));
  document.getElementById('dash-main')?.addEventListener('click', () => {
    if (state.mobileRailOpen) setRailOpen(false);
  });

  const handleLogout = () => portalOptions.onLogout?.();
  document.getElementById('dash-logout-top')?.addEventListener('click', handleLogout);
  document.getElementById('dash-logout-rail')?.addEventListener('click', handleLogout);

  document.querySelectorAll('.dash-export-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await downloadSecureExport(btn.dataset.exportFmt, btn.dataset.exportFile);
        showToast('تم تجهيز ملف التصدير وتنزيله.');
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  document.querySelectorAll('[data-dash-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.tab = btn.dataset.dashTab;
      state.mobileRailOpen = false;
      render();
      window.scrollTo(0, 0);
    });
  });

  document.querySelectorAll('[data-jump-field]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.fieldFilter = btn.dataset.jumpField || 'all';
      state.tab = 'catalog';
      render();
      window.scrollTo(0, 0);
    });
  });

  const handleSearchInput = (val) => {
    state.search = val;
    if (state.tab !== 'catalog') {
      state.tab = 'catalog';
      const mainEl = document.getElementById('dash-main');
      if (mainEl) {
        setTrustedHtml(mainEl, renderActiveView());
        bindMainContentEvents();
      }
      document.querySelectorAll('[data-dash-tab]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.dashTab === 'catalog');
      });
    } else {
      updateCatalogRowsInPlace();
    }
    const tableSearch = document.getElementById('dash-table-search');
    if (tableSearch && tableSearch.value !== val) tableSearch.value = val;
  };

  document.getElementById('dash-global-search')?.addEventListener('input', (e) => handleSearchInput(e.target.value));
  document.getElementById('dash-open-create')?.addEventListener('click', () => openBookEditor('__new__'));

  bindMainContentEvents();
  bindDialogEvents();
}

function bindMainContentEvents() {
  document.getElementById('dash-refresh-btn')?.addEventListener('click', async () => {
    await refreshData();
    render();
    showToast('تم تحديث بيانات السجل.');
  });

  document.getElementById('dash-catalog-add')?.addEventListener('click', () => openBookEditor('__new__'));

  document.querySelectorAll('[data-status-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.statusFilter = btn.dataset.statusFilter || 'all';
      render();
    });
  });

  document.getElementById('dash-field-filter')?.addEventListener('change', (e) => {
    state.fieldFilter = e.target.value;
    render();
  });

  document.getElementById('dash-sort-select')?.addEventListener('change', (e) => {
    state.sort = e.target.value;
    render();
  });

  document.getElementById('dash-table-search')?.addEventListener('input', (e) => {
    state.search = e.target.value;
    const globalInput = document.getElementById('dash-global-search');
    if (globalInput && globalInput.value !== state.search) globalInput.value = state.search;
    updateCatalogRowsInPlace();
  });

  document.getElementById('dash-clear-filters')?.addEventListener('click', () => {
    state.search = '';
    state.fieldFilter = 'all';
    state.statusFilter = 'all';
    render();
  });

  document.querySelectorAll('[data-edit-book]').forEach((btn) => {
    if (!btn.closest('#dash-table-body')) {
      btn.addEventListener('click', () => openBookEditor(btn.dataset.editBook));
    }
  });

  bindCatalogRowEvents();

  document.querySelectorAll('[data-copy-cit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      navigator.clipboard?.writeText(btn.dataset.copyCit || '');
      showToast('تم نسخ الاقتباس الأكاديمي.');
    });
  });

  document.querySelectorAll('[data-copy-uni-url]').forEach((btn) => {
    btn.addEventListener('click', () => {
      navigator.clipboard?.writeText(btn.dataset.copyUniUrl || '');
      showToast('تم نسخ رابط الكتاب بصيغة موقع الجامعة.');
    });
  });

  document.querySelectorAll('[data-activity-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activityFilter = btn.dataset.activityFilter || 'all';
      render();
    });
  });

  document.getElementById('dash-invite-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const label = document.getElementById('invite-label')?.value.trim() || 'مسؤول جامعة السعيد';
    const pin = document.getElementById('invite-pin')?.value.trim() || '';
    const ttlMinutes = Number(document.getElementById('invite-ttl')?.value || 120);
    const btn = document.getElementById('invite-gen-btn');
    btn.disabled = true;
    try {
      state.generatedInvite = await createInviteLink({ label, ttlMinutes, pin });
      await refreshData();
      render();
      showToast('تم إنشاء رابط الوصول.');
    } catch (err) {
      showToast(err.message);
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('copy-generated-invite')?.addEventListener('click', () => {
    const val = document.getElementById('generated-invite-input')?.value || '';
    navigator.clipboard?.writeText(val);
    showToast('تم نسخ الرابط.');
  });

  document.querySelectorAll('[data-revoke-device]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const devId = btn.dataset.revokeDevice;
      openConfirmDialog({
        title: 'إيقاف صلاحية الجهاز',
        message: `سيتم إنهاء جلسة الجهاز (${devId}) ومنعه من الدخول مجددًا. هل تود المتابعة؟`,
        okLabel: 'إيقاف الصلاحية',
        onConfirm: async () => {
          await revokeDevice(devId);
          await refreshData();
          render();
          showToast('تم إيقاف صلاحية الجهاز.');
        },
      });
    });
  });

  document.querySelectorAll('[data-revoke-invite]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await revokePendingInvite(btn.dataset.revokeInvite);
        await refreshData();
        render();
        showToast('تم إلغاء رابط الدعوة المعلق.');
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  document.getElementById('dash-revoke-all')?.addEventListener('click', () => {
    openConfirmDialog({
      title: 'إنهاء جميع الجلسات والأجهزة',
      message: 'سيتم إنهاء جميع الجلسات وإلغاء جميع الأجهزة المربوطة فورًا. هل تريد المتابعة؟',
      okLabel: 'إنهاء الجميع',
      onConfirm: async () => {
        await revokeAllSessionsApi();
        portalOptions.onLogout?.();
      },
    });
  });

  document.getElementById('dash-clear-activity')?.addEventListener('click', () => {
    openConfirmDialog({
      title: 'تصفير عدادات التفاعل',
      message: 'سيتم تصفير عدادات المشاهدة والتحميل ونسخ الاقتباسات في السجل دون التأثير على الكتب. هل تود المتابعة؟',
      okLabel: 'تصفير العدادات',
      onConfirm: async () => {
        await clearActivity();
        await refreshData();
        render();
        showToast('تم تصفير سجل التفاعلات.');
      },
    });
  });

  document.getElementById('dash-reset-official')?.addEventListener('click', () => {
    openConfirmDialog({
      title: 'استعادة الكتب التسعة الرسمية',
      message: 'سيعيد هذا الإجراء الفهرس إلى النسخة الرسمية المعتمدة بجامعة السعيد (9 كتب منشورة). هل تريد المتابعة؟',
      okLabel: 'استعادة الرسمية',
      onConfirm: async () => {
        await resetCatalog();
        await refreshData();
        render();
        showToast('تمت استعادة الكتب التسعة الرسمية بنجاح.');
      },
    });
  });
}

function bindDialogEvents() {
  const bookDialog = document.getElementById('dash-book-dialog');
  const form = document.getElementById('dash-book-form');
  const forceCloseBookDialog = () => {
    state.editingBookId = null;
    state.formDirty = false;
    bookDialog?.close();
  };
  const attemptCloseBookDialog = () => {
    if (!state.formDirty) {
      forceCloseBookDialog();
      return;
    }
    openConfirmDialog({
      title: 'تجاهل التعديلات غير المحفوظة',
      message: 'يوجد تعديلات لم يتم حفظها في نموذج الكتاب. هل تريد الإغلاق وتجاهل التغييرات؟',
      okLabel: 'تجاهل وإغلاق',
      onConfirm: () => {
        forceCloseBookDialog();
      },
    });
  };

  form?.addEventListener('input', () => {
    state.formDirty = true;
  });
  form?.addEventListener('change', () => {
    state.formDirty = true;
  });

  document.getElementById('dash-dialog-cancel')?.addEventListener('click', attemptCloseBookDialog);
  document.getElementById('dash-dialog-cancel-x')?.addEventListener('click', attemptCloseBookDialog);
  bookDialog?.addEventListener('cancel', (e) => {
    if (state.formDirty) {
      e.preventDefault();
      attemptCloseBookDialog();
    }
  });
  bookDialog?.addEventListener('close', () => {
    state.editingBookId = null;
    state.formDirty = false;
  });

  const coverInput = document.getElementById('f-cover');
  const coverSelect = document.getElementById('f-cover-select');
  const coverPreview = document.getElementById('f-cover-preview');
  const coverUpload = document.getElementById('f-cover-upload');
  const uploadStatus = document.getElementById('f-upload-status');

  coverSelect?.addEventListener('change', () => {
    const chosen = coverSelect.value;
    if (coverInput) coverInput.value = chosen;
    if (coverPreview && isSafeClientCoverUrl(chosen)) coverPreview.src = chosen;
  });

  coverInput?.addEventListener('input', () => {
    const rawCover = coverInput.value.trim();
    if (coverPreview && isSafeClientCoverUrl(rawCover)) coverPreview.src = rawCover;
  });

  coverUpload?.addEventListener('change', async () => {
    const file = coverUpload.files?.[0];
    if (!file) return;
    if (uploadStatus) uploadStatus.textContent = 'جارٍ رفع الغلاف...';
    try {
      const res = await uploadCoverFile(file);
      if (coverInput) coverInput.value = res.url;
      if (coverPreview) coverPreview.src = res.url;
      state.formDirty = true;
      if (uploadStatus) uploadStatus.textContent = 'تم رفع الغلاف بنجاح ✓';
    } catch (err) {
      if (uploadStatus) uploadStatus.textContent = err.message;
    }
  });

  const pdfInput = document.getElementById('f-pdf');
  const pdfUpload = document.getElementById('f-pdf-upload');
  const pdfDropzone = document.getElementById('f-pdf-dropzone');
  const pdfNameEl = document.getElementById('f-pdf-name');
  const pdfStatusEl = document.getElementById('f-pdf-status');
  const pdfProgressEl = document.getElementById('f-pdf-progress');
  const pdfTestLink = document.getElementById('f-pdf-download-test');
  const pdfClearBtn = document.getElementById('f-pdf-clear');

  const handlePdfFile = async (file) => {
    if (!file) return;
    const saveBtn = document.getElementById('dash-dialog-save');
    const errBox = document.getElementById('dash-form-error');
    if (errBox) errBox.hidden = true;
    if (saveBtn) saveBtn.disabled = true;
    if (pdfProgressEl) {
      pdfProgressEl.hidden = false;
      pdfProgressEl.value = 5;
    }
    if (pdfStatusEl) pdfStatusEl.textContent = `جارٍ فحص ورفع «${file.name}» إلى المخزن الخاص...`;
    try {
      const hint = form?.title?.value || state.editingBookId || 'book';
      const res = await uploadPdfFile(file, hint, (pct) => {
        if (pdfProgressEl) pdfProgressEl.value = pct;
      });
      if (pdfInput) pdfInput.value = res.url;
      if (pdfNameEl) pdfNameEl.textContent = `الملف المرفق: ${res.originalName || res.url.split('/').pop()}`;
      if (pdfStatusEl) {
        const mb = (Number(res.size || file.size) / (1024 * 1024)).toFixed(2);
        pdfStatusEl.textContent = `تم رفع الملف وحفظه بنجاح (${mb} ميجابايت) ✓`;
      }
      if (pdfTestLink) {
        pdfTestLink.href = res.url;
        pdfTestLink.hidden = false;
      }
      if (pdfClearBtn) pdfClearBtn.hidden = false;
      const lbl = document.querySelector('label[for="f-pdf-upload"]');
      if (lbl) lbl.textContent = 'استبدال ملف PDF';
      state.formDirty = true;
    } catch (err) {
      if (pdfStatusEl) pdfStatusEl.textContent = err.message;
      if (errBox) {
        errBox.textContent = err.message;
        errBox.hidden = false;
      }
    } finally {
      if (saveBtn) saveBtn.disabled = false;
      if (pdfProgressEl) pdfProgressEl.hidden = true;
      if (pdfUpload) pdfUpload.value = '';
    }
  };

  pdfUpload?.addEventListener('change', () => handlePdfFile(pdfUpload.files?.[0]));
  pdfDropzone?.addEventListener('dragover', (e) => {
    e.preventDefault();
    pdfDropzone.classList.add('is-drag');
  });
  pdfDropzone?.addEventListener('dragleave', () => {
    pdfDropzone.classList.remove('is-drag');
  });
  pdfDropzone?.addEventListener('drop', (e) => {
    e.preventDefault();
    pdfDropzone.classList.remove('is-drag');
    const file = e.dataTransfer?.files?.[0];
    if (file) handlePdfFile(file);
  });
  pdfClearBtn?.addEventListener('click', () => {
    if (pdfInput) pdfInput.value = '';
    if (pdfNameEl) pdfNameEl.textContent = 'لم يتم إرفاق ملف PDF بعد';
    if (pdfStatusEl) pdfStatusEl.textContent = 'ارفع ملف PDF من جهازك ليتم حفظه وإتاحته للتنزيل المباشر.';
    if (pdfTestLink) {
      pdfTestLink.href = '#';
      pdfTestLink.hidden = true;
    }
    pdfClearBtn.hidden = true;
    const lbl = document.querySelector('label[for="f-pdf-upload"]');
    if (lbl) lbl.textContent = 'اختيار ورفع ملف PDF';
    state.formDirty = true;
  });

  const updateLiveCitation = () => {
    const preview = document.getElementById('f-citation-preview');
    if (!preview || !form) return;
    preview.textContent = formatCitation({
      authors: form.authors.value.trim() || 'اسم المؤلف',
      translator: form.translator.value.trim(),
      year: form.year.value.trim() || '2026',
      edition: form.edition.value.trim(),
      language: form.language.value.trim(),
      doi: form.doi.value.trim(),
      title: form.title.value.trim() || 'عنوان الكتاب',
    });
  };
  ['title', 'authors', 'translator', 'year', 'edition', 'language', 'doi'].forEach((name) => {
    form?.[name]?.addEventListener('input', updateLiveCitation);
    form?.[name]?.addEventListener('change', updateLiveCitation);
  });

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errBox = document.getElementById('dash-form-error');
    const saveBtn = document.getElementById('dash-dialog-save');
    const payload = {
      recordCode: form.recordCode.value.trim(),
      title: form.title.value.trim(),
      arabic: form.arabic.value.trim(),
      authors: form.authors.value.trim(),
      translator: form.translator.value.trim(),
      field: form.field.value.trim(),
      year: form.year.value.trim(),
      edition: form.edition.value.trim(),
      pages: form.pages.value.trim(),
      language: form.language.value.trim(),
      status: form.status.value,
      doi: form.doi.value.trim(),
      issn: form.issn.value.trim(),
      pdf: form.pdf.value.trim(),
      cover: form.cover.value.trim(),
      summary: form.summary.value.trim(),
      keywords: form.keywords.value.trim(),
    };

    errBox.hidden = true;
    if (payload.status === 'published' && !resolvePdfUrl(payload.pdf)) {
      errBox.textContent = 'يرجى رفع وإرفاق ملف PDF فعلي للكتاب قبل نشره في الفهرس العام.';
      errBox.hidden = false;
      return;
    }
    saveBtn.disabled = true;
    saveBtn.textContent = 'جارٍ الحفظ...';
    try {
      const isNew = state.editingBookId === '__new__';
      if (isNew) {
        await createBook(payload);
      } else {
        await updateBook(state.editingBookId, payload);
      }
      state.editingBookId = null;
      bookDialog?.close();
      await refreshData();
      render();
      showToast(isNew ? 'تمت إضافة الكتاب وحفظه في السجل.' : 'تم حفظ التعديلات ومزامنتها مع الفهرس.');
    } catch (err) {
      errBox.textContent = err.message;
      errBox.hidden = false;
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = 'حفظ التعديلات';
    }
  });

  const confirmDialog = document.getElementById('dash-confirm-dialog');
  const closeConfirm = () => {
    state.pendingConfirm = null;
    confirmDialog?.close();
  };
  document.getElementById('dash-confirm-cancel')?.addEventListener('click', closeConfirm);
  document.getElementById('dash-confirm-x')?.addEventListener('click', closeConfirm);
  confirmDialog?.addEventListener('close', () => {
    state.pendingConfirm = null;
  });
  document.getElementById('dash-confirm-ok')?.addEventListener('click', async () => {
    const fn = state.pendingConfirm;
    closeConfirm();
    if (fn) {
      try {
        await fn();
      } catch (err) {
        showToast(err.message);
      }
    }
  });
}

export async function mountDashboard(container, options = {}) {
  hostEl = container;
  portalOptions = { user: '', role: 'owner', deviceId: null, publicUrl: '/', storage: 'local-fs', onLogout: null, ...options };
  await refreshData();
  render();
}
