import crypto from 'node:crypto';

const SAFE_REQUEST_ID_REGEX = /^[A-Za-z0-9._-]{8,64}$/;

// 為每個 HTTP 請求指派唯一 X-Request-Id（安全沿用或產生 UUID），供貫穿日誌與前端排錯追蹤
export function requestIdMiddleware(req, res, next) {
  const incoming = typeof req.headers['x-request-id'] === 'string'
    ? req.headers['x-request-id'].trim()
    : '';
  const requestId = SAFE_REQUEST_ID_REGEX.test(incoming)
    ? incoming
    : crypto.randomUUID();

  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  next();
}
