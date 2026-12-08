import { Router } from 'express';
import { extractPrivacyPinHeader, resolveFamilyCode } from '../middleware/auth.js';
import { pinVerifyLimiter } from '../middleware/rateLimit.js';
import { createRecordService } from '../services/recordService.js';
import {
  uuidSchema,
  createRecordSchema,
  formatZodError
} from '../schemas/validation.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { getBackendMessage } from '../utils/messages.js';
import logger from '../utils/logger.js';

export function createRecordsRoutes({
  recordService = createRecordService(),
  pinLimiter = pinVerifyLimiter
} = {}) {
  const router = Router();
  const pinMiddlewares = pinLimiter ? [pinLimiter] : [];

  // 新增體重紀錄 — 驗證欄位格式並確認 member_id 確實隸屬於同一 family_code
  router.post('/', asyncHandler(async (req, res) => {
    const parsed = createRecordSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: formatZodError(parsed.error, req) });
    }
    const resolved = resolveFamilyCode(req, parsed.data.family_code);
    if (resolved.errorStatus) {
      return res.status(resolved.errorStatus).json({ error: resolved.errorMessage });
    }

    const result = await recordService.createWeightRecord({
      familyCode: resolved.familyCode,
      memberId: parsed.data.member_id,
      weightKg: parsed.data.weight_kg,
      recordedAt: parsed.data.recorded_at,
      note: parsed.data.note,
      timeZone: req.clientTimeZone,
      requestId: req.requestId
    });

    if (result.status === 403) {
      logger.warn('跨家庭新增體重紀錄遭拒', { member_id: parsed.data.member_id, ip: req.ip, requestId: req.requestId });
    }
    if (result.messageKey) {
      return res.status(result.status).json({ error: getBackendMessage(req, result.messageKey) });
    }
    logger.info('新增體重紀錄成功', { id: result.data.id, member_id: parsed.data.member_id, requestId: req.requestId });
    return res.status(201).json(result.data);
  }));

  // 刪除單筆體重紀錄 — 若所屬成員啟用個人 PIN 保護，須於 Header 夾帶 X-Privacy-Pin
  router.delete('/:id', ...pinMiddlewares, asyncHandler(async (req, res) => {
    const idParsed = uuidSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      return res.status(400).json({ error: getBackendMessage(req, 'invalidRecordId') });
    }
    const resolved = resolveFamilyCode(req);
    if (resolved.errorStatus) {
      return res.status(resolved.errorStatus).json({ error: resolved.errorMessage });
    }

    const result = await recordService.deleteWeightRecord({
      id: idParsed.data,
      familyCode: resolved.familyCode,
      currentPin: extractPrivacyPinHeader(req),
      requestId: req.requestId
    });

    if (result.pinFailed) {
      logger.warn('刪除受 PIN 保護成員的體重紀錄遭拒', { id: idParsed.data, ip: req.ip, requestId: req.requestId });
    } else if (result.status === 404) {
      logger.warn('刪除體重紀錄遭拒（找不到紀錄或非所屬家庭）', { id: idParsed.data, ip: req.ip, requestId: req.requestId });
    }
    if (result.messageKey) {
      return res.status(result.status).json({ error: getBackendMessage(req, result.messageKey) });
    }
    logger.info('刪除體重紀錄成功', { id: idParsed.data, requestId: req.requestId });
    return res.status(204).send();
  }));

  return router;
}

export default createRecordsRoutes();
