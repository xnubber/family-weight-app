import zlib from 'node:zlib';

const DEFAULT_THRESHOLD_BYTES = 1024;

// 零依賴輕量 gzip 壓縮中介層：僅對支援 gzip 且體積 >= threshold 的 JSON 回應啟用壓縮
export function jsonGzipMiddleware({ threshold = DEFAULT_THRESHOLD_BYTES } = {}) {
  return (req, res, next) => {
    const acceptEncoding = String(req.headers['accept-encoding'] || '');
    if (!/\bgzip\b/i.test(acceptEncoding)) {
      return next();
    }

    const originalJson = res.json.bind(res);
    res.json = (body) => {
      if (res.headersSent) {
        return originalJson(body);
      }

      const serialized = JSON.stringify(body);
      if (serialized === undefined) {
        return originalJson(body);
      }

      const buf = Buffer.from(serialized, 'utf8');
      res.vary('Accept-Encoding');

      if (buf.length < threshold) {
        return originalJson(body);
      }

      const compressed = zlib.gzipSync(buf, { level: zlib.constants.Z_BEST_SPEED });
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Content-Length', String(compressed.length));
      return res.send(compressed);
    };

    next();
  };
}
