import {
  LOGO_URL,
  SPPH_LOGO_URL,
  escapeHtml,
  getAuthChallenge,
  getAuthSession,
  loginWithCredentials,
  loginWithInviteToken,
  logoutSession,
  renderFutureCodersDarkFooterSignature,
  setAuthContext,
} from '/portal-assets/admin-api.js';
import { setTrustedHtml } from '/portal-assets/trusted-ui.js';

const appEl = document.getElementById('portal-app');

function extractAndScrubInviteToken() {
  const hashRaw = location.hash ? location.hash.slice(1) : '';
  const hashParams = new URLSearchParams(hashRaw);
  const url = new URL(location.href);
  const fromHash = hashParams.get('invite') || '';
  const fromQuery = url.searchParams.get('invite') || '';
  const token = (fromHash || fromQuery).trim();

  if (fromHash || fromQuery) {
    hashParams.delete('invite');
    url.searchParams.delete('invite');
    const nextSearch = url.searchParams.toString();
    const nextHash = hashParams.toString();
    const cleanUrl = `${url.pathname}${nextSearch ? `?${nextSearch}` : ''}${nextHash ? `#${nextHash}` : ''}`;
    history.replaceState({}, '', cleanUrl);
  }
  return token;
}

function renderLoginShell({ inviteToken, inviteMeta, errorMsg = '' }) {
  const hasInvite = Boolean(inviteToken);
  const requiresPin = Boolean(inviteMeta?.requiresPin);
  return `<div class="auth-shell">
    <div class="topline"></div>
    <header class="auth-header">
      <div class="auth-header-inner">
        <div class="auth-brand-pair">
          <img src="${LOGO_URL}" alt="شعار جامعة السعيد" width="246" height="60">
          <span class="auth-brand-sep" aria-hidden="true"></span>
          <img class="auth-spph-logo" src="${SPPH_LOGO_URL}" alt="شعار دار جامعة السعيد للطباعة والنشر" width="44" height="42">
        </div>
        <span class="auth-header-tag">إدارة الكتب المنشورة</span>
      </div>
    </header>

    <main class="auth-main">
      <section class="auth-card">
        <p class="auth-overline">${hasInvite ? 'دعوة تحرير الفهرس' : 'دار جامعة السعيد للطباعة والنشر'}</p>
        <h1>${hasInvite ? 'تفعيل حساب التحرير' : 'تسجيل الدخول'}</h1>
        <p class="auth-sub">
          ${
            hasInvite
              ? `حساب مخصص لـ <strong>${escapeHtml(inviteMeta?.label || 'مسؤول النشر')}</strong>. أدخل رمز التفعيل للمتابعة.`
              : 'أدخل بيانات الحساب للوصول إلى لوحة إدارة الكتب.'
          }
        </p>

        ${errorMsg ? `<div class="auth-error">${escapeHtml(errorMsg)}</div>` : ''}

        ${
          hasInvite
            ? `<form id="invite-login-form" class="auth-form">
                ${
                  requiresPin
                    ? `<div class="auth-field">
                        <label for="invite-pin">رمز التفعيل (PIN)</label>
                        <input id="invite-pin" name="pin" type="password" required autocomplete="one-time-code" class="mono" placeholder="أدخل رمز التفعيل">
                      </div>`
                    : ''
                }
                <button type="submit" class="btn btn-primary auth-submit" id="invite-submit-btn">متابعة الدخول</button>
                <button type="button" class="btn btn-light" id="switch-password-login">الدخول بحساب الإدارة</button>
              </form>`
            : `<form id="password-login-form" class="auth-form" autocomplete="on">
                <div class="auth-field">
                  <label for="login-username">اسم المستخدم</label>
                  <input id="login-username" name="username" type="text" required autocomplete="username" placeholder="اسم المستخدم">
                </div>
                <div class="auth-field">
                  <label for="login-password">كلمة المرور</label>
                  <input id="login-password" name="password" type="password" required autocomplete="current-password" placeholder="••••••••••••">
                </div>
                <div class="auth-field">
                  <label for="login-totp">رمز المصادقة (6 أرقام)</label>
                  <input id="login-totp" name="totp" type="text" inputmode="numeric" pattern="\\d{6}" maxlength="6" autocomplete="one-time-code" class="mono" placeholder="000000">
                </div>
                <div class="auth-honeypot" aria-hidden="true">
                  <label for="login-website">Website</label>
                  <input id="login-website" name="website" type="text" tabindex="-1" autocomplete="off">
                </div>
                <button type="submit" class="btn btn-primary auth-submit" id="login-submit-btn">دخول</button>
              </form>`
        }
      </section>
    </main>

    <footer class="auth-footer">
      <div class="auth-footer-inner">
        <span>© 2026 جامعة السعيد · دار الطباعة والنشر</span>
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

let activeInviteToken = extractAndScrubInviteToken();

async function bootPortal() {
  const sessionInfo = await getAuthSession();

  if (sessionInfo.authenticated && sessionInfo.csrfToken) {
    setAuthContext({ csrfToken: sessionInfo.csrfToken, role: sessionInfo.role || 'owner' });
    activeInviteToken = '';
    document.body.classList.add('is-dashboard');
    ensureDashboardCssLoaded();
    try {
      const { mountDashboard } = await import('/portal-assets/dashboard.js');
      await mountDashboard(appEl, {
        user: sessionInfo.user,
        role: sessionInfo.role || 'owner',
        deviceId: sessionInfo.deviceId || null,
        publicUrl: sessionInfo.publicUrl || '/',
        universityUrl: sessionInfo.universityUrl || 'https://alsaeeduni.edu.ye',
        storage: sessionInfo.storage || 'local-fs',
        onLogout: async () => {
          await logoutSession();
          document.body.classList.remove('is-dashboard');
          location.reload();
        },
      });
      return;
    } catch (err) {
      if (err?.status === 401 || /مفتاح|مصرح|إلغاء/.test(err?.message || '')) {
        await logoutSession().catch(() => {});
        document.body.classList.remove('is-dashboard');
      } else {
        throw err;
      }
    }
  }

  document.body.classList.remove('is-dashboard');
  let challengeData = { challenge: '', inviteMeta: null };
  if (activeInviteToken) {
    challengeData = await getAuthChallenge(activeInviteToken).catch(() => ({ challenge: '', inviteMeta: null }));
  }

  const drawLogin = (errorMsg = '') => {
    setTrustedHtml(
      appEl,
      renderLoginShell({
        inviteToken: activeInviteToken,
        inviteMeta: challengeData.inviteMeta,
        errorMsg,
      })
    );

    document.getElementById('switch-password-login')?.addEventListener('click', () => {
      activeInviteToken = '';
      drawLogin();
    });

    document.getElementById('invite-login-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('invite-submit-btn');
      const pinVal = document.getElementById('invite-pin')?.value.trim() || '';
      btn.disabled = true;
      btn.textContent = 'جارٍ التحقق...';
      try {
        if (!challengeData.challenge) {
          challengeData = await getAuthChallenge(activeInviteToken);
        }
        await loginWithInviteToken({
          token: activeInviteToken,
          pin: pinVal,
          challenge: challengeData.challenge,
        });
        activeInviteToken = '';
        await bootPortal();
      } catch (err) {
        challengeData = await getAuthChallenge(activeInviteToken).catch(() => ({ challenge: '', inviteMeta: null }));
        if (!/PIN|التفعيل|التحقق/.test(err.message)) {
          activeInviteToken = '';
        }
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
