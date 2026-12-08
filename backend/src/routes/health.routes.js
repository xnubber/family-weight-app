import { Router } from 'express';
import { getSupabaseClient } from '../config/supabase.js';
import { healthLimiter } from '../middleware/rateLimit.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { getBackendMessage } from '../utils/messages.js';
import logger from '../utils/logger.js';

export function createHealthRoutes({ getClient = getSupabaseClient, limiter = healthLimiter } = {}) {
  const router = Router();
  const middlewares = limiter ? [limiter] : [];

  router.get('/health', ...middlewares, asyncHandler(async (req, res) => {
    const isDeep = req.query.deep === '1' || req.query.deep === 'true';
    if (!isDeep) {
      return res.json({ status: 'ok', time: new Date().toISOString() });
    }

    const start = Date.now();
    try {
      const supabase = getClient();
      const { error } = await supabase
        .from('members')
        .select('id', { head: true, count: 'exact' })
        .limit(1);

      if (error) {
        logger.warn('深度健康檢查失敗（資料庫異常）', {
          requestId: req.requestId,
          error: error.message
        });
        return res.status(503).json({
          status: 'degraded',
          db: 'error',
          error: getBackendMessage(req, 'healthDbUnavailable'),
          time: new Date().toISOString()
        });
      }

      return res.json({
        status: 'ok',
        db: 'ok',
        latencyMs: Date.now() - start,
        time: new Date().toISOString()
      });
    } catch (err) {
      logger.warn('深度健康檢查發生例外', {
        requestId: req.requestId,
        error: err?.message || String(err)
      });
      return res.status(503).json({
        status: 'degraded',
        db: 'error',
        error: getBackendMessage(req, 'healthDbUnavailable'),
        time: new Date().toISOString()
      });
    }
  }));

  return router;
}

export default createHealthRoutes();
