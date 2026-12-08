import crypto from 'node:crypto';
import { Router } from 'express';
import { resolveFamilyCode } from '../middleware/auth.js';
import { createFamilyService } from '../services/familyService.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import logger from '../utils/logger.js';

function computeWeakEtag(payload) {
  const hash = crypto
    .createHash('sha256')
    .update(JSON.stringify(payload))
    .digest('hex')
    .slice(0, 24);
  return `W/"${hash}"`;
}

function isEtagMatched(ifNoneMatchHeader, etag) {
  if (typeof ifNoneMatchHeader !== 'string' || !ifNoneMatchHeader.trim()) return false;
  const normalizedTarget = etag.replace(/^W\//, '');
  return ifNoneMatchHeader
    .split(',')
    .map((part) => part.trim())
    .some((tag) => tag === '*' || tag === etag || tag.replace(/^W\//, '') === normalizedTarget);
}

export function createFamiliesRoutes({ familyService = createFamilyService() } = {}) {
  const router = Router();

  // 取得家庭資料（成員、近兩年體重紀錄、身高紀錄與目標體重歷史，支援 ETag 304 條件快取）
  router.get('/:familyCode/data', asyncHandler(async (req, res) => {
    const { familyCode: paramCode } = req.params;
    const resolved = resolveFamilyCode(req, paramCode);
    if (resolved.errorStatus) {
      logger.warn('讀取家庭資料被拒（同步碼驗證失敗）', { ip: req.ip, requestId: req.requestId });
      return res.status(resolved.errorStatus).json({ error: resolved.errorMessage });
    }
    const { familyCode } = resolved;

    const payload = await familyService.getFamilyDataset({
      familyCode,
      timeZone: req.clientTimeZone,
      requestId: req.requestId
    });

    const etag = computeWeakEtag(payload);
    res.setHeader('Cache-Control', 'private, no-cache');
    res.setHeader('ETag', etag);

    if (isEtagMatched(req.headers['if-none-match'], etag)) {
      logger.debug('讀取家庭資料命中 ETag (304)', { requestId: req.requestId });
      return res.status(304).end();
    }

    logger.info('讀取家庭資料成功', {
      requestId: req.requestId,
      membersCount: payload.members.length,
      recordsCount: payload.records.length,
      heightRecordsCount: payload.heightRecords.length,
      targetHistoryCount: payload.targetHistory.length
    });
    return res.json(payload);
  }));

  return router;
}

export default createFamiliesRoutes();
