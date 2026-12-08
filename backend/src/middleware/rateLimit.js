import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import logger from '../utils/logger.js';
import { maskSensitiveUrl } from '../utils/security.js';
import { getBackendMessage } from '../utils/messages.js';

// 健康檢查專用限流：每分鐘最多 30 次，防止用來灌爆日誌
export const healthLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    logger.warn('健康檢查觸發速率限制 (429)', { ip: req.ip, requestId: req.requestId });
    res.status(429).json({ error: getBackendMessage(req, 'tooManyRequests') });
  }
});

// 一般 API 限流：同一個 IP 每 15 分鐘最多 240 次請求（兼顧家用 Wi-Fi NAT 多人同時使用與批量記錄）
export const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 240,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.method === 'OPTIONS',
  handler: (req, res) => {
    logger.warn('觸發速率限制 (429)', {
      ip: req.ip,
      path: maskSensitiveUrl(req.originalUrl),
      requestId: req.requestId
    });
    res.status(429).json({ error: getBackendMessage(req, 'tooManyRequests') });
  }
});

// 失敗請求嚴格限流：抑制金鑰與同步碼暴力猜測（僅計算 4xx/5xx，每 15 分鐘最多 15 次）
export const authFailLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  skip: (req) => req.method === 'OPTIONS',
  handler: (req, res) => {
    logger.warn('觸發異常失敗請求限流 (429)', {
      ip: req.ip,
      path: maskSensitiveUrl(req.originalUrl),
      requestId: req.requestId
    });
    res.status(429).json({ error: getBackendMessage(req, 'tooManyFailedAttempts') });
  }
});

// 個人隱私 PIN 驗證專用限流：防止 4 位數密碼暴力猜測（涵蓋 verify-pin、PUT 與 DELETE；依正規化 IP + 資源 ID 分桶）
export const pinVerifyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  skip: (req) => req.method === 'OPTIONS',
  keyGenerator: (req) => `${ipKeyGenerator(req.ip || 'unknown')}:${req.params?.id || 'global'}`,
  handler: (req, res) => {
    logger.warn('觸發個人 PIN 驗證限流 (429)', {
      ip: req.ip,
      path: maskSensitiveUrl(req.originalUrl),
      requestId: req.requestId
    });
    res.status(429).json({ error: getBackendMessage(req, 'tooManyPinAttempts') });
  }
});
