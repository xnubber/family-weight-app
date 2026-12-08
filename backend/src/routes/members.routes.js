import { Router } from 'express';
import { extractPrivacyPinHeader, resolveFamilyCode } from '../middleware/auth.js';
import { pinVerifyLimiter } from '../middleware/rateLimit.js';
import { createMemberService } from '../services/memberService.js';
import {
  uuidSchema,
  createMemberSchema,
  updateMemberSchema,
  verifyPinSchema,
  reorderMembersSchema,
  formatZodError
} from '../schemas/validation.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { getBackendMessage } from '../utils/messages.js';
import logger from '../utils/logger.js';

export function createMembersRoutes({
  memberService = createMemberService(),
  pinLimiter = pinVerifyLimiter
} = {}) {
  const router = Router();
  const pinMiddlewares = pinLimiter ? [pinLimiter] : [];

  // 驗證個別成員的 4 位數個人隱私 PIN 密碼（套用嚴格防暴力破解限流）
  router.post('/:id/verify-pin', ...pinMiddlewares, asyncHandler(async (req, res) => {
    const idParsed = uuidSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      return res.status(400).json({ error: getBackendMessage(req, 'invalidMemberId') });
    }
    const bodyParsed = verifyPinSchema.safeParse(req.body);
    if (!bodyParsed.success) {
      return res.status(400).json({ error: formatZodError(bodyParsed.error, req) });
    }
    const resolved = resolveFamilyCode(req);
    if (resolved.errorStatus) {
      return res.status(resolved.errorStatus).json({ error: resolved.errorMessage });
    }

    const result = await memberService.verifyPin({
      id: idParsed.data,
      familyCode: resolved.familyCode,
      pin: bodyParsed.data.pin,
      requestId: req.requestId
    });

    if (result.pinFailed) {
      logger.warn('個人隱私 PIN 驗證失敗', { id: idParsed.data, ip: req.ip, requestId: req.requestId });
    }
    if (result.messageKey) {
      return res.status(result.status).json({ error: getBackendMessage(req, result.messageKey) });
    }
    return res.status(result.status).json(result.data);
  }));

  // 新增成員
  router.post('/', asyncHandler(async (req, res) => {
    const parsed = createMemberSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: formatZodError(parsed.error, req) });
    }
    const resolved = resolveFamilyCode(req, parsed.data.family_code);
    if (resolved.errorStatus) {
      return res.status(resolved.errorStatus).json({ error: resolved.errorMessage });
    }

    const result = await memberService.createMember({
      familyCode: resolved.familyCode,
      input: parsed.data,
      timeZone: req.clientTimeZone,
      requestId: req.requestId
    });

    if (result.messageKey) {
      return res.status(result.status).json({ error: getBackendMessage(req, result.messageKey) });
    }
    logger.info('新增成員成功', { id: result.data.id, type: parsed.data.type, requestId: req.requestId });
    return res.status(201).json(result.data);
  }));

  // 批量更新成員顯示順序（必須定義於 PUT /:id 之前）
  router.put('/reorder', asyncHandler(async (req, res) => {
    const bodyParsed = reorderMembersSchema.safeParse(req.body);
    if (!bodyParsed.success) {
      return res.status(400).json({ error: formatZodError(bodyParsed.error, req) });
    }
    const resolved = resolveFamilyCode(req);
    if (resolved.errorStatus) {
      return res.status(resolved.errorStatus).json({ error: resolved.errorMessage });
    }

    const result = await memberService.reorderMembers({
      familyCode: resolved.familyCode,
      memberIds: bodyParsed.data.member_ids,
      requestId: req.requestId
    });

    if (result.messageKey) {
      return res.status(result.status).json({ error: getBackendMessage(req, result.messageKey) });
    }
    logger.info('更新成員排序成功', { count: bodyParsed.data.member_ids.length, requestId: req.requestId });
    return res.status(result.status).json(result.data);
  }));

  // 更新成員資料（同時套用 pinVerifyLimiter，防止透過 PUT 暴力嘗試 current_pin）
  router.put('/:id', ...pinMiddlewares, asyncHandler(async (req, res) => {
    const idParsed = uuidSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      return res.status(400).json({ error: getBackendMessage(req, 'invalidMemberId') });
    }
    const bodyParsed = updateMemberSchema.safeParse(req.body);
    if (!bodyParsed.success) {
      return res.status(400).json({ error: formatZodError(bodyParsed.error, req) });
    }
    const resolved = resolveFamilyCode(req);
    if (resolved.errorStatus) {
      return res.status(resolved.errorStatus).json({ error: resolved.errorMessage });
    }

    const result = await memberService.updateMember({
      id: idParsed.data,
      familyCode: resolved.familyCode,
      input: bodyParsed.data,
      timeZone: req.clientTimeZone,
      requestId: req.requestId
    });

    if (result.pinFailed) {
      logger.warn('修改受 PIN 保護的成員設定遭拒', { id: idParsed.data, ip: req.ip, requestId: req.requestId });
    } else if (result.status === 404) {
      logger.warn('更新成員遭拒（找不到成員或非所屬家庭）', { id: idParsed.data, ip: req.ip, requestId: req.requestId });
    }
    if (result.messageKey) {
      return res.status(result.status).json({ error: getBackendMessage(req, result.messageKey) });
    }
    logger.info('更新成員資料成功', { id: idParsed.data, requestId: req.requestId });
    return res.json(result.data);
  }));

  // 刪除成員（若該成員啟用個人 PIN 保護，須於 Header 夾帶 X-Privacy-Pin 並受 pinVerifyLimiter 防護）
  router.delete('/:id', ...pinMiddlewares, asyncHandler(async (req, res) => {
    const idParsed = uuidSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      return res.status(400).json({ error: getBackendMessage(req, 'invalidMemberId') });
    }
    const resolved = resolveFamilyCode(req);
    if (resolved.errorStatus) {
      return res.status(resolved.errorStatus).json({ error: resolved.errorMessage });
    }

    const result = await memberService.deleteMember({
      id: idParsed.data,
      familyCode: resolved.familyCode,
      currentPin: extractPrivacyPinHeader(req),
      requestId: req.requestId
    });

    if (result.pinFailed) {
      logger.warn('刪除受 PIN 保護的成員遭拒', { id: idParsed.data, ip: req.ip, requestId: req.requestId });
    } else if (result.status === 404) {
      logger.warn('刪除成員遭拒（找不到成員或非所屬家庭）', { id: idParsed.data, ip: req.ip, requestId: req.requestId });
    }
    if (result.messageKey) {
      return res.status(result.status).json({ error: getBackendMessage(req, result.messageKey) });
    }
    logger.info('刪除成員成功', { id: idParsed.data, requestId: req.requestId });
    return res.status(204).send();
  }));

  return router;
}

export default createMembersRoutes();
