import express from 'express';
import helmet from 'helmet';
import { config } from './config/env.js';
import { getSupabaseClient } from './config/supabase.js';
import { requestIdMiddleware } from './middleware/requestId.js';
import { corsMiddleware } from './middleware/cors.js';
import { clientLocaleMiddleware } from './middleware/locale.js';
import { jsonGzipMiddleware } from './middleware/compression.js';
import { apiLimiter, authFailLimiter, healthLimiter, pinVerifyLimiter } from './middleware/rateLimit.js';
import { requestLogger } from './middleware/requestLogger.js';
import { apiKeyAuth } from './middleware/auth.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { createFamilyService } from './services/familyService.js';
import { createMemberService } from './services/memberService.js';
import { createRecordService } from './services/recordService.js';
import { createHealthRoutes } from './routes/health.routes.js';
import { createFamiliesRoutes } from './routes/families.routes.js';
import { createMembersRoutes } from './routes/members.routes.js';
import { createRecordsRoutes } from './routes/records.routes.js';
import { createHeightRecordsRoutes } from './routes/heightRecords.routes.js';

export function createApp({
  supabase = null,
  disableRateLimit = false,
  cleanupThrottleMs
} = {}) {
  const app = express();
  const getClient = supabase ? () => supabase : getSupabaseClient;

  const familyService = createFamilyService({ getClient });
  const memberService = createMemberService({ getClient });
  const recordService = createRecordService({
    getClient,
    ...(cleanupThrottleMs !== undefined ? { cleanupThrottleMs } : {})
  });

  // 1. Render 位於反向代理後方，開啟 trust proxy 才能正確取得真實 IP
  app.set('trust proxy', config.trustProxyHops);

  // 1.5 為每個請求指派唯一 X-Request-Id
  app.use(requestIdMiddleware);

  // 2. 基礎 HTTP 安全標頭
  app.use(helmet());

  // 3. 嚴格 CORS 與 OPTIONS 預檢處理
  app.use(corsMiddleware);
  app.options('*', corsMiddleware);

  // 3.5 解析客戶端語系（Accept-Language）與時區（X-Timezone）
  app.use(clientLocaleMiddleware);

  // 4. 限制單筆請求大小為 10kb
  app.use(express.json({ limit: '10kb' }));

  // 4.5 輕量零依賴 JSON gzip 壓縮（>= 1KB）
  app.use(jsonGzipMiddleware());

  // 5. HTTP 請求日誌中介層
  app.use(requestLogger);

  // 6. 公開健康檢查端點（支援 ?deep=1 資料庫就緒檢查）
  app.use('/api', createHealthRoutes({
    getClient,
    limiter: disableRateLimit ? null : healthLimiter
  }));

  // 7. 受保護 API 端點（限流 + API Key 驗證）
  if (disableRateLimit) {
    app.use('/api', apiKeyAuth);
  } else {
    app.use('/api', apiLimiter, authFailLimiter, apiKeyAuth);
  }

  const effectivePinLimiter = disableRateLimit ? null : pinVerifyLimiter;
  app.use('/api/families', createFamiliesRoutes({ familyService }));
  app.use('/api/members', createMembersRoutes({ memberService, pinLimiter: effectivePinLimiter }));
  app.use('/api/records', createRecordsRoutes({ recordService, pinLimiter: effectivePinLimiter }));
  app.use('/api/height-records', createHeightRecordsRoutes({ recordService }));

  // 8. 統一 JSON 404 與全域錯誤處理中介層
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
