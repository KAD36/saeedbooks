import {
  FUTURE_CODERS,
  LOGO_URL,
  OFFICIAL_URL,
  SPPH_LOGO_URL,
  escapeHtml,
  formatCitation,
  isSafeClientCoverUrl,
  parsePageCount,
  renderFutureCodersDarkFooterSignature,
  resolvePdfUrl,
  splitKeywords,
  splitPeople,
} from '/portal-assets/catalog-api.js';
import {
  buildDeviceProofHeader,
  signChallengeForInvite,
} from '/portal-assets/device-crypto.js';

export {
  FUTURE_CODERS,
  LOGO_URL,
  OFFICIAL_URL,
  SPPH_LOGO_URL,
  escapeHtml,
  formatCitation,
  isSafeClientCoverUrl,
  parsePageCount,
  renderFutureCodersDarkFooterSignature,
  resolvePdfUrl,
  splitKeywords,
  splitPeople,
};

export function getUniversityBookUrl(bookId) {
  return `${OFFICIAL_URL.replace(/\/+$/, '')}/books/${encodeURIComponent(String(bookId || '').trim())}`;
}

export const STATUS_LABELS = {
  published: 'منشور',
  draft: 'مسودة',
  archived: 'مؤرشف',
};

let currentCsrfToken = '';
let currentRole = 'owner';

export function setAuthContext({ csrfToken = '', role = 'owner' } = {}) {
  currentCsrfToken = String(csrfToken || '');
  currentRole = String(role || 'owner');
}

export function formatNumber(num) {
  return new Intl.NumberFormat('en-US').format(Number(num || 0));
}

export function formatDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('ar-YE-u-nu-latn', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

async function buildSecureHeaders(method, pathForProof, extraHeaders = {}, { sendJson = true, bodyText = '' } = {}) {
  const headers = { ...extraHeaders };
  if (sendJson) headers['Content-Type'] = 'application/json';
  if (currentCsrfToken && method !== 'GET' && method !== 'HEAD') {
    headers['X-CSRF-Token'] = currentCsrfToken;
  }
  if (currentRole === 'operator') {
    headers['X-Device-Proof'] = await buildDeviceProofHeader(method, pathForProof, bodyText);
  }
  return headers;
}

async function apiJson(url, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const parsedUrl = new URL(url, location.origin);
  const bodyText = typeof options.body === 'string' ? options.body : '';
  const canonicalPath = `${parsedUrl.pathname}${parsedUrl.search}`;
  const headers = await buildSecureHeaders(method, canonicalPath, options.headers || {}, { bodyText });
  const res = await fetch(url, {
    credentials: 'same-origin',
    ...options,
    headers,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `تعذر إتمام الطلب (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export async function downloadSecureExport(format, filename) {
  const url = `/api/export?format=${encodeURIComponent(format)}`;
  const headers = await buildSecureHeaders('GET', url, {}, { sendJson: false });
  const res = await fetch(url, { credentials: 'same-origin', headers, cache: 'no-store' });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || 'تعذر تنزيل الملف.');
  }
  const blob = await res.blob();
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(objUrl), 2000);
}

export async function loadAdminCatalog({ status = 'all', q = '' } = {}) {
  const params = new URLSearchParams();
  if (status) params.set('status', status);
  if (q) params.set('q', q);
  const data = await apiJson(`/api/books?${params.toString()}`, { cache: 'no-store' });
  return { ...data, sourceMode: 'api' };
}

export async function getAuthSession() {
  return apiJson('/api/auth/session', { cache: 'no-store' });
}

export async function getAuthChallenge(inviteToken = '') {
  return apiJson('/api/auth/challenge', {
    method: 'POST',
    body: JSON.stringify(inviteToken ? { invite: inviteToken } : {}),
    cache: 'no-store',
  });
}

export async function loginWithCredentials({ username, password, totp, website }) {
  const res = await apiJson('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password, totp, website }),
  });
  setAuthContext({ csrfToken: res.csrfToken, role: res.role });
  return res;
}

export async function loginWithInviteToken({ token, pin, challenge }) {
  const { publicKeyJwk, signature } = await signChallengeForInvite(challenge, token);
  const res = await apiJson('/api/auth/token-login', {
    method: 'POST',
    body: JSON.stringify({ token, pin, challenge, publicKeyJwk, signature }),
  });
  setAuthContext({ csrfToken: res.csrfToken, role: res.role });
  return res;
}

export async function logoutSession() {
  try {
    await apiJson('/api/auth/logout', { method: 'POST', body: '{}' });
  } finally {
    setAuthContext({ csrfToken: '', role: '' });
  }
}

export async function createInviteLink({ label, ttlMinutes, pin }) {
  return apiJson('/api/auth/invite', {
    method: 'POST',
    body: JSON.stringify({ label, ttlMinutes, pin }),
  });
}

export async function revokeDevice(deviceId) {
  return apiJson(`/api/auth/devices/${encodeURIComponent(deviceId)}/revoke`, {
    method: 'POST',
    body: '{}',
  });
}

export async function revokePendingInvite(jti) {
  return apiJson(`/api/auth/invites/${encodeURIComponent(jti)}/revoke`, {
    method: 'POST',
    body: '{}',
  });
}

export async function revokeAllSessionsApi() {
  return apiJson('/api/auth/revoke-all', { method: 'POST', body: '{}' });
}

export async function getSecuritySummary() {
  return apiJson('/api/auth/security-summary', { cache: 'no-store' });
}

export async function createBook(payload) {
  return apiJson('/api/books', { method: 'POST', body: JSON.stringify(payload) });
}

export async function updateBook(id, payload) {
  return apiJson(`/api/books/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(payload) });
}

export async function updateBookStatus(id, status) {
  return apiJson(`/api/books/${encodeURIComponent(id)}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
}

export async function deleteBook(id) {
  return apiJson(`/api/books/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function resetCatalog() {
  return apiJson('/api/books/reset', { method: 'POST', body: '{}' });
}

export async function clearActivity() {
  return apiJson('/api/activity/clear', { method: 'POST', body: '{}' });
}

export async function uploadCoverFile(file) {
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('تعذر قراءة ملف الصورة.'));
    reader.readAsDataURL(file);
  });
  return apiJson('/api/upload-cover', {
    method: 'POST',
    body: JSON.stringify({ filename: file.name, dataUrl }),
  });
}

function uploadPdfViaXhr(uploadUrl, file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl, true);
    xhr.setRequestHeader('Content-Type', 'application/pdf');
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && typeof onProgress === 'function') {
        const pct = Math.min(96, Math.max(8, Math.round((ev.loaded / ev.total) * 90) + 6));
        onProgress(pct);
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
      } else {
        reject(new Error(`تعذر رفع ملف PDF إلى وحدة التخزين السحابية (${xhr.status}).`));
      }
    };
    xhr.onerror = () => reject(new Error('تعذر الاتصال بوحدة التخزين السحابية أثناء رفع الملف.'));
    xhr.onabort = () => reject(new Error('تم إلغاء رفع ملف PDF.'));
    xhr.send(file);
  });
}

export async function uploadPdfFile(file, bookHint = '', onProgress = null) {
  if (!file) throw new Error('يرجى اختيار ملف PDF أولًا.');
  if (file.size <= 0) throw new Error('ملف PDF المختار فارغ.');
  if (file.size > 100 * 1024 * 1024) {
    throw new Error('حجم ملف PDF يتجاوز الحد الأقصى المسموح (100 ميجابايت).');
  }

  const headerBytes = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const headerHex = Array.from(headerBytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  if (!headerHex.startsWith('255044462d')) {
    throw new Error('الملف المختار ليس مستند PDF حقيقيًا (%PDF-).');
  }

  onProgress?.(4);
  const presign = await apiJson('/api/upload-pdf/presign', {
    method: 'POST',
    body: JSON.stringify({
      size: file.size,
      headerHex,
      bookHint: String(bookHint || '').slice(0, 48),
    }),
  });

  if (presign.mode === 'presigned' && presign.uploadUrl) {
    onProgress?.(6);
    await uploadPdfViaXhr(presign.uploadUrl, file, onProgress);
    onProgress?.(98);
    const confirmed = await apiJson('/api/upload-pdf/confirm', {
      method: 'POST',
      body: JSON.stringify({ confirmToken: presign.confirmToken }),
    });
    onProgress?.(100);
    return {
      ok: true,
      url: confirmed.url,
      size: confirmed.size,
      originalName: file.name,
    };
  }

  if (file.size > 35 * 1024 * 1024) {
    throw new Error('في وضع التشغيل المحلي، الحد الأقصى لرفع PDF المباشر هو 35 ميجابايت.');
  }
  const dataBase64 = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || '');
      const commaIdx = text.indexOf(',');
      resolve(commaIdx >= 0 ? text.slice(commaIdx + 1) : '');
    };
    reader.onerror = () => reject(new Error('تعذر قراءة محتوى ملف PDF.'));
    reader.readAsDataURL(file);
  });
  onProgress?.(60);
  const uploaded = await apiJson('/api/upload-pdf', {
    method: 'POST',
    body: JSON.stringify({ confirmToken: presign.confirmToken, dataBase64 }),
  });
  onProgress?.(100);
  return {
    ok: true,
    url: uploaded.url,
    size: uploaded.size,
    originalName: file.name,
  };
}
