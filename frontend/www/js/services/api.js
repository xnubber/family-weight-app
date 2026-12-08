import { getActiveLocale, t } from '../utils/i18n.js';
import { getActiveTimeZone } from '../utils/timezone.js';

const DEFAULT_TIMEOUT_MS = 15000;

// 執行期設定由未納入版控的 config.js 注入至 window.__APP_CONFIG__（範本見 config.example.js）
function getApiBaseUrl() {
  const configured = window.__APP_CONFIG__?.API_BASE_URL;
  return (typeof configured === 'string' && configured.trim()) || 'http://localhost:3000/api';
}

function getApiKey() {
  const configured = window.__APP_CONFIG__?.APP_API_KEY;
  if (typeof configured === 'string' && configured.trim()) {
    return configured.trim();
  }
  return (localStorage.getItem('appApiKey') || '').trim();
}

function isLocalhostUrl(urlStr) {
  try {
    const parsed = new URL(urlStr);
    return parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

function createApiError(message, { status = 0, isRetryable = false } = {}) {
  const err = new Error(message);
  err.status = status;
  err.isRetryable = Boolean(isRetryable);
  return err;
}

export function hasInjectedApiKey() {
  return Boolean(typeof window.__APP_CONFIG__?.APP_API_KEY === 'string' && window.__APP_CONFIG__.APP_API_KEY.trim());
}

async function request(endpoint, familyCode, options = {}) {
  const baseUrl = getApiBaseUrl();
  if (!baseUrl.startsWith('https://') && !isLocalhostUrl(baseUrl)) {
    throw createApiError(t('api.httpsRequired'));
  }

  const apiKey = getApiKey();
  if (!apiKey) {
    throw createApiError(t('api.missingKey'));
  }

  const { timeoutMs = DEFAULT_TIMEOUT_MS, headers: extraHeaders, ...fetchOptions } = options;
  const headers = {
    'Content-Type': 'application/json',
    'X-API-Key': apiKey,
    'Accept-Language': getActiveLocale(),
    'X-Timezone': getActiveTimeZone(),
    ...(familyCode ? { 'X-Family-Code': familyCode } : {}),
    ...(extraHeaders || {})
  };

  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  let timeoutId = null;
  if (controller && timeoutMs > 0) {
    timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  }

  let res;
  try {
    res = await fetch(`${baseUrl}${endpoint}`, {
      ...fetchOptions,
      headers,
      ...(controller ? { signal: controller.signal } : {})
    });
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw createApiError(t('api.timeout'), { isRetryable: true });
    }
    throw createApiError(err?.message || t('api.serverError'), { isRetryable: true });
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }

  if (res.status === 400) {
    const body = await res.json().catch(() => null);
    throw createApiError(body?.error || t('api.badRequest'), { status: 400 });
  }
  if (res.status === 401) throw createApiError(t('api.unauthorized'), { status: 401 });
  if (res.status === 403) {
    const body = await res.json().catch(() => null);
    throw createApiError(body?.error || t('api.forbidden'), { status: 403 });
  }
  if (res.status === 404) throw createApiError(t('api.notFound'), { status: 404 });
  if (res.status === 429) {
    const body = await res.json().catch(() => null);
    throw createApiError(body?.error || t('api.rateLimit'), { status: 429 });
  }
  if (!res.ok) {
    throw createApiError(t('api.serverError'), {
      status: res.status,
      isRetryable: res.status >= 500
    });
  }

  return res.status === 204 ? null : res.json();
}

export const FamilyAPI = {
  getAllData: (familyCode) =>
    request(`/families/${encodeURIComponent(familyCode)}/data`, familyCode),
  addMember: (familyCode, payload) =>
    request('/members', familyCode, { method: 'POST', body: JSON.stringify({ ...payload, family_code: familyCode }) }),
  updateMember: (familyCode, id, payload) =>
    request(`/members/${encodeURIComponent(id)}`, familyCode, { method: 'PUT', body: JSON.stringify(payload) }),
  reorderMembers: (familyCode, memberIds) =>
    request('/members/reorder', familyCode, { method: 'PUT', body: JSON.stringify({ member_ids: memberIds }) }),
  verifyMemberPin: (familyCode, id, pin) =>
    request(`/members/${encodeURIComponent(id)}/verify-pin`, familyCode, { method: 'POST', body: JSON.stringify({ pin }) }),
  deleteMember: (familyCode, id, { currentPin } = {}) =>
    request(`/members/${encodeURIComponent(id)}`, familyCode, {
      method: 'DELETE',
      ...(currentPin ? { headers: { 'X-Privacy-Pin': currentPin } } : {})
    }),
  addRecord: (familyCode, payload) =>
    request('/records', familyCode, { method: 'POST', body: JSON.stringify({ ...payload, family_code: familyCode }) }),
  deleteRecord: (familyCode, id, { currentPin } = {}) =>
    request(`/records/${encodeURIComponent(id)}`, familyCode, {
      method: 'DELETE',
      ...(currentPin ? { headers: { 'X-Privacy-Pin': currentPin } } : {})
    }),
  addHeightRecord: (familyCode, payload) =>
    request('/height-records', familyCode, { method: 'POST', body: JSON.stringify({ ...payload, family_code: familyCode }) }),
  deleteHeightRecord: (familyCode, id) =>
    request(`/height-records/${encodeURIComponent(id)}`, familyCode, { method: 'DELETE' })
};
