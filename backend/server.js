import { config, validateEnv } from './src/config/env.js';
import { createApp } from './src/app.js';
import logger from './src/utils/logger.js';

validateEnv();

const app = createApp();
const server = app.listen(config.port, () => {
  logger.info(`Backend API running on port ${config.port}`);
});

let isShuttingDown = false;

function gracefulShutdown(signal, exitCode = 0) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  logger.info(`收到 ${signal}，正在優雅關閉伺服器並等待進行中請求完成...`);

  const forceTimer = setTimeout(() => {
    logger.error('優雅關機逾時，強制結束程序');
    process.exit(1);
  }, config.shutdownTimeoutMs);
  forceTimer.unref();

  server.close((err) => {
    clearTimeout(forceTimer);
    if (err) {
      logger.error('關閉 HTTP 伺服器時發生錯誤', { stack: err.stack || String(err) });
      process.exit(1);
    }
    logger.info('HTTP 伺服器已安全關閉');
    process.exit(exitCode);
  });
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM', 0));
process.on('SIGINT', () => gracefulShutdown('SIGINT', 0));

process.on('unhandledRejection', (reason) => {
  logger.error('偵測到未捕捉的 Promise Rejection', {
    stack: reason instanceof Error ? reason.stack : String(reason)
  });
});

process.on('uncaughtException', (err) => {
  logger.error('偵測到未捕捉的同步例外，即將安全關閉程序', {
    stack: err?.stack || String(err)
  });
  gracefulShutdown('uncaughtException', 1);
});