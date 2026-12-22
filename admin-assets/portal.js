import {
  LOGO_URL,
  escapeHtml,
  getAuthChallenge,
  getAuthSession,
  loginWithCredentials,
  loginWithInviteToken,
  logoutSession,
  renderFutureCodersDarkFooterSignature,
  setAuthContext,
} from '/portal-assets/admin-api.js';

const appEl = document.getElementById('portal-app');

function renderLoginShell({ configured, totpRequired, inviteToken, inviteMeta, errorMsg = '' }) {
  const hasInvite = Boolean(inviteToken);
  const requiresPin = Boolean(inviteMeta?.requiresPin);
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
        <p class="auth-overline">${hasInvite ? 'دعوة دخول مقيدة بجهاز واحد' : 'وصول مخصص للمالك · Future Coders'}</p>
        <h1>${hasInvite ? 'ربط الجهاز وتفعيل الدخول' : 'تسجيل الدخول إلى إدارة الكتب'}</h1>
        <p class="auth-sub">
          ${
            hasInvite
              ? `دعوة مخصصة لـ <strong>${escapeHtml(inviteMeta?.label || 'المسؤول المعتمد')}</strong>. عند التفعيل، يُقفل هذا الرابط نهائيًا على هذا الجهاز والمتصفح فقط ولا يعمل على أي جهاز آخر.`
              : 'أدخل بيانات حساب المالك للتحكم في الفهرس وإصدار روابط الدخول المقيدة.'
          }
        </p>

        ${
          !configured && !hasInvite
            ? `<div class="auth-info" style="margin-bottom:14px">
                <strong>تنبيه إعداد الخادم:</strong> لم يتم ضبط متغيرات المصادقة على البيئة الحالية بعد.
              </div>`
            : ''
        }

        ${errorMsg ? `<div class="auth-error" style="margin-bottom:14px">${escapeHtml(errorMsg)}</div>` : ''}

        ${
          hasInvite
            ? `<form id="invite-login-form" class="auth-form">
                ${
                  requiresPin
                    ? `<div class="auth-field">
                        <label for="invite-pin">رمز التفعيل الإضافي (PIN)</label>
                        <input id="invite-pin" name="pin" type="password" required autocomplete="one-time-code" class="mono" placeholder="أدخل رمز التفعيل المرسل لك">
                      </div>`
                    : ''
                }
                <button type="submit" class="btn btn-primary auth-submit" id="invite-submit-btn">تفعيل وربط هذا الجهاز نهائيًا</button>
                <button type="button" class="btn btn-light" id="switch-password-login">دخول المالك بكلمة المرور</button>
              </form>`
            : `<form id="password-login-form" class="auth-form" autocomplete="on">
                <div class="auth-field">
                  <label for="login-username">اسم المستخدم (المالك)</label>
                  <input id="login-username" name="username" type="text" required autocomplete="username" placeholder="alsaeed-owner">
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
          <li>ربط الجهاز بمفتاح تشفير ECDSA P-256 غير قابل للتصدير</li>
          <li>حرق فوري للرابط بعد أول استخدام مع قفل منع التكرار</li>
          <li>جلسة محصنة (HttpOnly + SameSite=Strict + CSRF + 2FA)</li>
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
    setAuthContext({ csrfToken: sessionInfo.csrfToken, role: sessionInfo.role || 'owner' });
    if (inviteToken) {
      url.searchParams.delete('invite');
      history.replaceState({}, '', url.pathname + url.search);
    }
    document.body.classList.add('is-dashboard');
    ensureDashboardCssLoaded();
    try {
      const { mountDashboard } = await import('/portal-assets/dashboard.js');
      await mountDashboard(appEl, {
        user: sessionInfo.user,
        role: sessionInfo.role || 'owner',
        deviceId: sessionInfo.deviceId || null,
        publicUrl: sessionInfo.publicUrl || '/',
        onLogout: async () => {
          await logoutSession();
          document.body.classList.remove('is-dashboard');
          location.reload();
        },
      });
      return;
    } catch (err) {
      // e.g., if device key was wiped or device revoked (401)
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
  if (inviteToken) {
    challengeData = await getAuthChallenge(inviteToken).catch(() => ({ challenge: '', inviteMeta: null }));
  }

  const drawLogin = (errorMsg = '') => {
    appEl.innerHTML = renderLoginShell({
      configured: sessionInfo.configured,
      totpRequired: sessionInfo.totpRequired,
      inviteToken,
      inviteMeta: challengeData.inviteMeta,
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
      const pinVal = document.getElementById('invite-pin')?.value.trim() || '';
      btn.disabled = true;
      btn.textContent = 'جارٍ توليد مفتاح الجهاز وتفعيل الجلسة...';
      try {
        if (!challengeData.challenge) {
          challengeData = await getAuthChallenge(inviteToken);
        }
        await loginWithInviteToken({
          token: inviteToken,
          pin: pinVal,
          challenge: challengeData.challenge,
        });
        url.searchParams.delete('invite');
        history.replaceState({}, '', url.pathname + url.search);
        await bootPortal();
      } catch (err) {
        challengeData = await getAuthChallenge(inviteToken).catch(() => ({ challenge: '', inviteMeta: null }));
        if (!/PIN|التفعيل/.test(err.message)) {
          inviteToken = '';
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
