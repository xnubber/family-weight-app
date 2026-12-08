import { getSupabaseClient } from '../config/supabase.js';
import { getTodayDate, getTwoYearsAgoDate } from '../utils/date.js';
import { verifyPrivacyPin } from '../utils/security.js';
import {
  HEIGHT_RECORD_SELECT_COLUMNS,
  WEIGHT_RECORD_SELECT_COLUMNS,
  detectMissingOptionalColumn,
  isMissingTableError,
  markMissingMemberColumn
} from '../utils/dbQuery.js';
import logger from '../utils/logger.js';

const CLEANUP_THROTTLE_MS = 24 * 60 * 60 * 1000; // 每家庭每 24 小時最多觸發一次過期體重清理
const MAX_CLEANUP_CACHE_ENTRIES = 5000;

export function createRecordService({ getClient = getSupabaseClient, cleanupThrottleMs = CLEANUP_THROTTLE_MS } = {}) {
  const lastCleanupByFamily = new Map();

  function shouldRunExpiredCleanup(familyCode, now = Date.now()) {
    const lastRun = lastCleanupByFamily.get(familyCode) || 0;
    if (now - lastRun < cleanupThrottleMs) return false;
    if (lastCleanupByFamily.size >= MAX_CLEANUP_CACHE_ENTRIES) {
      const oldestKey = lastCleanupByFamily.keys().next().value;
      if (oldestKey !== undefined) lastCleanupByFamily.delete(oldestKey);
    }
    lastCleanupByFamily.set(familyCode, now);
    return true;
  }

  // 依據成員目前最新的身高紀錄自動同步回 members.height_cm（刪空最後一筆時重設為 null）
  async function syncMemberLatestHeight(supabase, familyCode, memberId, requestId) {
    const { data: latestList, error: latestErr } = await supabase
      .from('height_records')
      .select('height_cm')
      .eq('family_code', familyCode)
      .eq('member_id', memberId)
      .order('recorded_at', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(1);

    if (latestErr) {
      logger.warn('查詢成員最新身高紀錄失敗', { memberId, requestId, error: latestErr.message });
      return;
    }

    let nextHeight = null;
    if (Array.isArray(latestList) && latestList.length > 0) {
      const parsed = Number(latestList[0].height_cm);
      if (!Number.isFinite(parsed)) return;
      nextHeight = parsed;
    }

    const { error: updErr } = await supabase
      .from('members')
      .update({ height_cm: nextHeight })
      .eq('id', memberId)
      .eq('family_code', familyCode);

    if (updErr) {
      logger.warn('同步成員最新身高至 members.height_cm 失敗', { memberId, requestId, error: updErr.message });
    }
  }

  return {
    resetCleanupThrottle() {
      lastCleanupByFamily.clear();
    },

    async createWeightRecord({ familyCode, memberId, weightKg, recordedAt, note, timeZone, requestId }) {
      const supabase = getClient();

      const { data: ownerMember, error: ownerErr } = await supabase
        .from('members')
        .select('id')
        .eq('id', memberId)
        .eq('family_code', familyCode)
        .maybeSingle();

      if (ownerErr) {
        logger.error('驗證成員所屬家庭失敗', { member_id: memberId, requestId, error: ownerErr.message });
        return { status: 500, messageKey: 'verifyMemberOwnerFailed' };
      }
      if (!ownerMember) {
        return { status: 403, messageKey: 'addRecordForbidden' };
      }

      const { data, error } = await supabase
        .from('weight_records')
        .insert({
          family_code: familyCode,
          member_id: memberId,
          weight_kg: weightKg,
          recorded_at: recordedAt || getTodayDate(timeZone),
          note
        })
        .select(WEIGHT_RECORD_SELECT_COLUMNS)
        .single();

      if (error) {
        logger.error('新增體重紀錄失敗', { member_id: memberId, requestId, error: error.message });
        return { status: 500, messageKey: 'addRecordFailed' };
      }

      // 節流非同步清理超過兩年的舊紀錄（每家庭 24 小時最多一次，避免批量記錄時重複打 DB）
      if (shouldRunExpiredCleanup(familyCode)) {
        const cutoffDate = getTwoYearsAgoDate(timeZone);
        Promise.resolve(
          supabase
            .from('weight_records')
            .delete()
            .eq('family_code', familyCode)
            .lt('recorded_at', cutoffDate)
        )
          .then(({ error: delErr } = {}) => {
            if (delErr) logger.warn('清理過期體重紀錄失敗', { requestId, error: delErr.message });
          })
          .catch((delEx) => {
            logger.warn('清理過期體重紀錄發生例外', { requestId, error: delEx?.message || String(delEx) });
          });
      }

      return { status: 201, data };
    },

    async deleteWeightRecord({ id, familyCode, currentPin, requestId }) {
      const supabase = getClient();

      // 先確認紀錄存在與歸屬，並檢查所屬成員是否啟用個人隱私 PIN 保護
      const { data: existingRecord, error: recErr } = await supabase
        .from('weight_records')
        .select('id, member_id')
        .eq('id', id)
        .eq('family_code', familyCode)
        .maybeSingle();

      if (recErr) {
        logger.error('刪除前讀取體重紀錄失敗', { id, requestId, error: recErr.message });
        return { status: 500, messageKey: 'deleteRecordFailed' };
      }
      if (!existingRecord) {
        return { status: 404, messageKey: 'recordNotFoundDelete' };
      }

      if (existingRecord.member_id) {
        const { data: owner, error: ownerErr } = await supabase
          .from('members')
          .select('id, privacy_pin_hash')
          .eq('id', existingRecord.member_id)
          .eq('family_code', familyCode)
          .maybeSingle();

        if (ownerErr) {
          const missingCol = detectMissingOptionalColumn(ownerErr);
          if (missingCol === 'privacy_pin_hash') {
            markMissingMemberColumn('privacy_pin_hash');
          } else {
            logger.error('刪除體重前讀取成員隱私設定失敗', { id, requestId, error: ownerErr.message });
            return { status: 500, messageKey: 'deleteRecordFailed' };
          }
        } else if (owner?.privacy_pin_hash) {
          const pinOk = currentPin
            ? await verifyPrivacyPin(currentPin, owner.privacy_pin_hash)
            : false;
          if (!pinOk) {
            return { status: 403, messageKey: 'pinRequiredForDelete', pinFailed: true };
          }
        }
      }

      const { data, error } = await supabase
        .from('weight_records')
        .delete()
        .eq('id', id)
        .eq('family_code', familyCode)
        .select('id');

      if (error) {
        logger.error('刪除體重紀錄失敗', { id, requestId, error: error.message });
        return { status: 500, messageKey: 'deleteRecordFailed' };
      }
      if (!data || data.length === 0) {
        return { status: 404, messageKey: 'recordNotFoundDelete' };
      }

      return { status: 204 };
    },

    async createHeightRecord({ familyCode, memberId, heightCm, recordedAt, note, timeZone, requestId }) {
      const supabase = getClient();

      const { data: ownerMember, error: ownerErr } = await supabase
        .from('members')
        .select('id, type')
        .eq('id', memberId)
        .eq('family_code', familyCode)
        .maybeSingle();

      if (ownerErr) {
        logger.error('驗證成員所屬家庭失敗（身高紀錄）', { member_id: memberId, requestId, error: ownerErr.message });
        return { status: 500, messageKey: 'verifyMemberOwnerFailed' };
      }
      if (!ownerMember) {
        return { status: 403, messageKey: 'addHeightRecordForbidden' };
      }
      if (ownerMember.type !== 'human') {
        return { status: 400, messageKey: 'addHeightRecordPetForbidden' };
      }

      const roundedHeight = Math.round(Number(heightCm) * 10) / 10;
      const { data, error } = await supabase
        .from('height_records')
        .insert({
          family_code: familyCode,
          member_id: memberId,
          height_cm: roundedHeight,
          recorded_at: recordedAt || getTodayDate(timeZone),
          note
        })
        .select(HEIGHT_RECORD_SELECT_COLUMNS)
        .single();

      if (error) {
        if (isMissingTableError(error)) {
          logger.warn('尚未建立 height_records 資料表，請執行 backend/sql/007_height_records.sql', { requestId });
          return { status: 400, messageKey: 'heightMigrationRequired' };
        }
        logger.error('新增身高紀錄失敗', { member_id: memberId, requestId, error: error.message });
        return { status: 500, messageKey: 'addHeightRecordFailed' };
      }

      await syncMemberLatestHeight(supabase, familyCode, memberId, requestId);
      return { status: 201, data };
    },

    async deleteHeightRecord({ id, familyCode, requestId }) {
      const supabase = getClient();
      const { data, error } = await supabase
        .from('height_records')
        .delete()
        .eq('id', id)
        .eq('family_code', familyCode)
        .select('id, member_id');

      if (error) {
        if (isMissingTableError(error)) {
          return { status: 400, messageKey: 'heightMigrationRequired' };
        }
        logger.error('刪除身高紀錄失敗', { id, requestId, error: error.message });
        return { status: 500, messageKey: 'deleteHeightRecordFailed' };
      }
      if (!data || data.length === 0) {
        return { status: 404, messageKey: 'recordNotFoundDelete' };
      }

      const memberId = data[0].member_id;
      if (memberId) {
        await syncMemberLatestHeight(supabase, familyCode, memberId, requestId);
      }

      return { status: 204 };
    }
  };
}
