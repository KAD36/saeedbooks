import {
  FUTURE_CODERS,
  LOGO_URL,
  OFFICIAL_URL,
  escapeHtml,
  formatCitation,
  parsePageCount,
  renderFutureCodersDarkFooterSignature,
  resolvePdfUrl,
  splitKeywords,
  splitPeople,
} from '/portal-assets/catalog-api.js';

export {
  FUTURE_CODERS,
  LOGO_URL,
  OFFICIAL_URL,
  escapeHtml,
  formatCitation,
  parsePageCount,
  renderFutureCodersDarkFooterSignature,
  resolvePdfUrl,
  splitKeywords,
  splitPeople,
};

export const STATUS_LABELS = {
  published: 'منشور',
  draft: 'مسودة',
  archived: 'مؤرشف',
};

let currentCsrfToken = '';

export function setCsrfToken(token) {
  currentCsrfToken = String(token || '');
}

export function formatNumber(num) {
  return new Intl.NumberFormat('en-US').format(Number(num || 0));
}

export function formatDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('ar-YE', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

async function apiJson(url, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (currentCsrfToken && options.method && options.method !== 'GET') {
    headers['X-CSRF-Token'] = currentCsrfToken;
  }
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

export async function loginWithCredentials({ username, password, totp, website }) {
  const res = await apiJson('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password, totp, website }),
  });
  if (res.csrfToken) setCsrfToken(res.csrfToken);
  return res;
}

export async function loginWithInviteToken(token) {
  const res = await apiJson('/api/auth/token-login', {
    method: 'POST',
    body: JSON.stringify({ token }),
  });
  if (res.csrfToken) setCsrfToken(res.csrfToken);
  return res;
}

export async function logoutSession() {
  await apiJson('/api/auth/logout', { method: 'POST', body: '{}' });
  setCsrfToken('');
}

export async function createInviteLink({ label, ttlMinutes }) {
  return apiJson('/api/auth/invite', {
    method: 'POST',
    body: JSON.stringify({ label, ttlMinutes }),
  });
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
