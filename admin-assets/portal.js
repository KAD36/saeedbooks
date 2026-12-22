import {
  LOGO_URL,
  escapeHtml,
  getAuthSession,
  loginWithCredentials,
  loginWithInviteToken,
  logoutSession,
  renderFutureCodersDarkFooterSignature,
  setCsrfToken,
} from '/portal-assets/admin-api.js';

const appEl = document.getElementById('portal-app');

function renderLoginShell({ configured, totpRequired, inviteToken, errorMsg = '' }) {
  const hasInvite = Boolean(inviteToken);
  return `<div class="auth-shell">
    <div class="topline"></div>
    <header class="auth-header">
      <div class="auth-header-inner">
        <img src="${LOGO_URL}" alt="شعار جامعة السعيد">
        <span class="auth-header-tag">بوابة الإدارة المحمية · دار النشر</span>
      </div>
    </header>

    <main class="auth-main">
      <section class="auth-card">
        <p class="auth-overline">وصول مصرح للمسؤولين فقط</p>
        <h1>${hasInvite ? 'تأكيد الدخول عبر رابط الدعوة' : 'تسجيل الدخول إلى إدارة الكتب'}</h1>
        <p class="auth-sub">
          ${
            hasInvite
              ? 'هذا الرابط مشفّر ومخصص لدخول لمرة واحدة فقط. اضغط الزر أدناه لتفعيل جلستك الآمنة.'
              : 'أدخل بيانات حساب إدارة النشر للوصول إلى تحرير السجلات وحالة الكتب.'
          }
        </p>

        ${
          !configured && !hasInvite
            ? `<div class="auth-info" style="margin-bottom:14px">
                <strong>تنبيه إعداد الخادم:</strong> لم يتم ضبط متغيرات المصادقة (<code>ADMIN_USERNAME</code> و<code>ADMIN_PASSWORD_HASH</code> و<code>AUTH_SESSION_SECRET</code>) على البيئة الحالية بعد.
              </div>`
            : ''
        }

        ${errorMsg ? `<div class="auth-error" style="margin-bottom:14px">${escapeHtml(errorMsg)}</div>` : ''}

        ${
          hasInvite
            ? `<form id="invite-login-form" class="auth-form">
                <button type="submit" class="btn btn-primary auth-submit" id="invite-submit-btn">دخول آمن إلى لوحة الإدارة</button>
                <button type="button" class="btn btn-light" id="switch-password-login">أو تسجيل الدخول بكلمة المرور</button>
              </form>`
            : `<form id="password-login-form" class="auth-form" autocomplete="on">
                <div class="auth-field">
                  <label for="login-username">اسم المستخدم</label>
                  <input id="login-username" name="username" type="text" required autocomplete="username" placeholder="alsaeed-editor">
                </div>
                <div class="auth-field">
                  <label for="login-password">كلمة المرور</label>
                  <input id="login-password" name="password" type="password" required autocomplete="current-password" placeholder="••••••••••••">
                </div>
                ${
                  totpRequired
                    ? `<div class="auth-field">
                        <label for="login-totp">رمز المصادقة الثنائية (6 أرقام)</label>
                        <input id="login-totp" name="totp" type="text" inputmode="numeric" pattern="\\d{6}" maxlength="6" required autocomplete="one-time-code" class="mono" placeholder="123456">
                      </div>`
                    : ''
                }
                <div class="auth-honeypot" aria-hidden="true">
                  <label for="login-website">Website</label>
                  <input id="login-website" name="website" type="text" tabindex="-1" autocomplete="off">
                </div>
                <button type="submit" class="btn btn-primary auth-submit" id="login-submit-btn">تسجيل الدخول</button>
              </form>`
        }

        <ul class="auth-security-list">
          <li>جلسة مشفّرة (HttpOnly + SameSite=Strict + CSRF)</li>
          <li>حماية تلقائية ضد محاولات التخمين (5 محاولات كحد أقصى)</li>
          <li>قاعدة بيانات معزولة لا تقبل التعديل إلا بعد التحقق</li>
        </ul>
      </section>
    </main>

    <footer class="auth-footer">
      <div class="auth-footer-inner">
        <span>© 2026 جامعة السعيد · بوابة إدارة النشر</span>
        ${renderFutureCodersDarkFooterSignature()}
      </div>
    </footer>
  </div>`;
}

function ensureDashboardCssLoaded() {
  if (document.getElementById('ed-dashboard-css')) return;
  const link = document.createElement('link');
  link.id = 'ed-dashboard-css';
  link.rel = 'stylesheet';
  link.href = '/portal-assets/dashboard.css';
  document.head.appendChild(link);
}

async function bootPortal() {
  const url = new URL(location.href);
  let inviteToken = url.searchParams.get('invite') || '';
  const sessionInfo = await getAuthSession();

  if (sessionInfo.authenticated && sessionInfo.csrfToken) {
    setCsrfToken(sessionInfo.csrfToken);
    if (inviteToken) {
      url.searchParams.delete('invite');
      history.replaceState({}, '', url.pathname + url.search);
    }
    document.body.classList.add('is-dashboard');
    ensureDashboardCssLoaded();
    const { mountDashboard } = await import('/portal-assets/dashboard.js');
    await mountDashboard(appEl, {
      user: sessionInfo.user,
      publicUrl: sessionInfo.publicUrl || '/',
      onLogout: async () => {
        await logoutSession();
        document.body.classList.remove('is-dashboard');
        location.reload();
      },
    });
    return;
  }

  document.body.classList.remove('is-dashboard');

  const drawLogin = (errorMsg = '') => {
    appEl.innerHTML = renderLoginShell({
      configured: sessionInfo.configured,
      totpRequired: sessionInfo.totpRequired,
      inviteToken,
      errorMsg,
    });

    document.getElementById('switch-password-login')?.addEventListener('click', () => {
      inviteToken = '';
      url.searchParams.delete('invite');
      history.replaceState({}, '', url.pathname + url.search);
      drawLogin();
    });

    document.getElementById('invite-login-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('invite-submit-btn');
      btn.disabled = true;
      btn.textContent = 'جارٍ التحقق من الرابط...';
      try {
        await loginWithInviteToken(inviteToken);
        url.searchParams.delete('invite');
        history.replaceState({}, '', url.pathname + url.search);
        await bootPortal();
      } catch (err) {
        inviteToken = '';
        drawLogin(err.message);
      }
    });

    document.getElementById('password-login-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const form = e.currentTarget;
      const btn = document.getElementById('login-submit-btn');
      btn.disabled = true;
      btn.textContent = 'جارٍ التحقق...';
      try {
        await loginWithCredentials({
          username: form.username.value.trim(),
          password: form.password.value,
          totp: form.totp?.value?.trim() || '',
          website: form.website?.value || '',
        });
        await bootPortal();
      } catch (err) {
        drawLogin(err.message);
      }
    });
  };

  drawLogin();
}

bootPortal();
