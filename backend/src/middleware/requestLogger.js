import logger from '../utils/logger.js';
import { maskSensitiveUrl } from '../utils/security.js';

// HTTP 請求日誌中介層：記錄每個 API 的方法、遮罩後路徑、狀態碼、耗時與 Request ID
export function requestLogger(req, res, next) {
  const start = Date.now();
  res.on('finish', () => {
    const duration = Date.now() - start;
    const safeUrl = maskSensitiveUrl(req.originalUrl);
    const msg = `${req.method} ${safeUrl} ${res.statusCode} - ${duration}ms`;
    const meta = req.requestId ? { requestId: req.requestId } : {};

    if (res.statusCode >= 500) {
      logger.error(msg, { ...meta, ip: req.ip });
    } else if (res.statusCode >= 400) {
      logger.warn(msg, { ...meta, ip: req.ip });
    } else if (safeUrl === '/api/health') {
      logger.debug(msg, meta);
    } else {
      logger.info(msg, meta);
    }
  });
  next();
}
