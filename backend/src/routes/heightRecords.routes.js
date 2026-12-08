import { Router } from 'express';
import { resolveFamilyCode } from '../middleware/auth.js';
import { createRecordService } from '../services/recordService.js';
import {
  uuidSchema,
  createHeightRecordSchema,
  formatZodError
} from '../schemas/validation.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { getBackendMessage } from '../utils/messages.js';
import logger from '../utils/logger.js';

export function createHeightRecordsRoutes({ recordService = createRecordService() } = {}) {
  const router = Router();

  // 新增身高成長紀錄 — 驗證欄位格式、家庭歸屬並限家人使用，寫入後自動同步成員最新身高
  router.post('/', asyncHandler(async (req, res) => {
    const parsed = createHeightRecordSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: formatZodError(parsed.error, req) });
    }
    const resolved = resolveFamilyCode(req, parsed.data.family_code);
    if (resolved.errorStatus) {
      return res.status(resolved.errorStatus).json({ error: resolved.errorMessage });
    }

    const result = await recordService.createHeightRecord({
      familyCode: resolved.familyCode,
      memberId: parsed.data.member_id,
      heightCm: parsed.data.height_cm,
      recordedAt: parsed.data.recorded_at,
      note: parsed.data.note,
      timeZone: req.clientTimeZone,
      requestId: req.requestId
    });

    if (result.status === 403) {
      logger.warn('跨家庭新增身高紀錄遭拒', { member_id: parsed.data.member_id, ip: req.ip, requestId: req.requestId });
    }
    if (result.messageKey) {
      return res.status(result.status).json({ error: getBackendMessage(req, result.messageKey) });
    }
    logger.info('新增身高紀錄成功', { id: result.data.id, member_id: parsed.data.member_id, requestId: req.requestId });
    return res.status(201).json(result.data);
  }));

  // 刪除單筆身高紀錄 — 刪除後重新同步成員最新身高（刪空時重設為 null）
  router.delete('/:id', asyncHandler(async (req, res) => {
    const idParsed = uuidSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      return res.status(400).json({ error: getBackendMessage(req, 'invalidRecordId') });
    }
    const resolved = resolveFamilyCode(req);
    if (resolved.errorStatus) {
      return res.status(resolved.errorStatus).json({ error: resolved.errorMessage });
    }

    const result = await recordService.deleteHeightRecord({
      id: idParsed.data,
      familyCode: resolved.familyCode,
      requestId: req.requestId
    });

    if (result.status === 404) {
      logger.warn('刪除身高紀錄遭拒（找不到紀錄或非所屬家庭）', { id: idParsed.data, ip: req.ip, requestId: req.requestId });
    }
    if (result.messageKey) {
      return res.status(result.status).json({ error: getBackendMessage(req, result.messageKey) });
    }
    logger.info('刪除身高紀錄成功', { id: idParsed.data, requestId: req.requestId });
    return res.status(204).send();
  }));

  return router;
}

export default createHeightRecordsRoutes();
