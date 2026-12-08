import { getSupabaseClient } from '../config/supabase.js';
import { getTodayDate } from '../utils/date.js';
import { hashPrivacyPin, verifyPrivacyPin, sanitizeMember } from '../utils/security.js';
import {
  OPTIONAL_MEMBER_COLUMNS,
  detectMissingOptionalColumn,
  getActiveMemberSelectClause,
  getKnownMissingMemberColumns,
  isMissingRpcError,
  isMissingTableError,
  markMissingMemberColumn
} from '../utils/dbQuery.js';
import logger from '../utils/logger.js';

function normalizeTargetWeight(value) {
  if (value === null || value === undefined) return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function stripKnownMissingColumns(payload) {
  const missing = getKnownMissingMemberColumns();
  for (const col of missing) {
    if (col in payload) {
      delete payload[col];
    }
  }
}

async function fetchSingleMemberWithFallback(supabase, { id, familyCode }) {
  for (let attempt = 0; attempt <= OPTIONAL_MEMBER_COLUMNS.length; attempt += 1) {
    const selectClause = getActiveMemberSelectClause();
    const res = await supabase
      .from('members')
      .select(selectClause)
      .eq('id', id)
      .eq('family_code', familyCode)
      .maybeSingle();

    if (!res.error) return res;
    const missingCol = detectMissingOptionalColumn(res.error);
    if (!missingCol) return res;
    logger.warn(`members 表尚未新增 ${missingCol} 欄位，已加入快取並略過查詢`);
    markMissingMemberColumn(missingCol);
  }
  return { data: null, error: null };
}

async function appendTargetHistory(supabase, { familyCode, memberId, targetWeight, effectiveDate, timeZone, requestId }) {
  const { error } = await supabase.from('target_weight_history').insert({
    family_code: familyCode,
    member_id: memberId,
    target_weight: targetWeight,
    effective_date: effectiveDate || getTodayDate(timeZone)
  });
  if (error) {
    if (isMissingTableError(error)) {
      logger.warn('尚未建立 target_weight_history 資料表，略過寫入目標體重歷史', { requestId });
    } else {
      logger.warn('寫入目標體重歷史紀錄失敗', { memberId, requestId, error: error.message });
    }
  }
}

export function createMemberService({ getClient = getSupabaseClient } = {}) {
  return {
    async verifyPin({ id, familyCode, pin, requestId }) {
      const supabase = getClient();
      const { data: member, error } = await fetchSingleMemberWithFallback(supabase, { id, familyCode });

      if (error) {
        logger.error('讀取成員隱私密碼失敗', { id, requestId, error: error.message });
        return { status: 500, messageKey: 'verifyFailed' };
      }
      if (!member) {
        return { status: 404, messageKey: 'memberNotFound' };
      }
      if (!member.privacy_pin_hash) {
        return { status: 200, data: { verified: true, has_privacy_pin: false } };
      }

      const ok = await verifyPrivacyPin(pin, member.privacy_pin_hash);
      if (!ok) {
        return { status: 403, messageKey: 'incorrectPin', pinFailed: true };
      }
      return { status: 200, data: { verified: true, has_privacy_pin: true } };
    },

    async createMember({ familyCode, input, timeZone, requestId }) {
      const supabase = getClient();
      const {
        name,
        type,
        avatar,
        breed,
        birth_date,
        gender,
        father_height_cm,
        mother_height_cm,
        bcs_score,
        pet_activity_factor,
        hide_weight,
        track_height,
        privacy_pin,
        height_cm,
        target_weight,
        target_effective_date
      } = input;

      const isPet = type === 'cat' || type === 'dog';
      const insertPayload = {
        family_code: familyCode,
        name,
        type,
        height_cm: isPet ? null : (height_cm ?? null),
        target_weight: target_weight ?? null
      };
      if (avatar !== undefined) insertPayload.avatar = avatar;
      if (birth_date !== undefined) insertPayload.birth_date = birth_date;
      if (isPet) {
        if (breed !== undefined) insertPayload.breed = breed;
        if (bcs_score !== undefined) insertPayload.bcs_score = bcs_score;
        if (pet_activity_factor !== undefined) insertPayload.pet_activity_factor = pet_activity_factor;
      } else {
        if (track_height !== undefined) insertPayload.track_height = Boolean(track_height);
        if (gender !== undefined) insertPayload.gender = gender;
        if (father_height_cm !== undefined) insertPayload.father_height_cm = father_height_cm;
        if (mother_height_cm !== undefined) insertPayload.mother_height_cm = mother_height_cm;
      }
      if (hide_weight !== undefined) insertPayload.hide_weight = Boolean(hide_weight);
      if (hide_weight && privacy_pin) {
        insertPayload.privacy_pin_hash = await hashPrivacyPin(privacy_pin);
      }

      stripKnownMissingColumns(insertPayload);

      let data = null;
      let error = null;
      for (let attempt = 0; attempt <= OPTIONAL_MEMBER_COLUMNS.length; attempt += 1) {
        const resInsert = await supabase
          .from('members')
          .insert(insertPayload)
          .select(getActiveMemberSelectClause())
          .single();
        data = resInsert.data;
        error = resInsert.error;
        if (!error) break;

        const missingCol = detectMissingOptionalColumn(error);
        if (!missingCol) break;
        logger.warn(`members 表尚未新增 ${missingCol} 欄位，略過該欄位寫入（請執行對應 SQL 遷移）`, { requestId });
        markMissingMemberColumn(missingCol);
        delete insertPayload[missingCol];
      }

      if (error) {
        if (error.code === '23514' && type === 'dog') {
          logger.warn('新增狗狗成員遭資料庫 CHECK 條件拒絕，請執行 002_dog_and_avatar.sql', { requestId });
          return { status: 400, messageKey: 'dogMigrationRequired' };
        }
        logger.error('新增成員失敗', { requestId, error: error.message });
        return { status: 500, messageKey: 'addMemberFailed' };
      }

      if (data.target_weight !== null && data.target_weight !== undefined) {
        await appendTargetHistory(supabase, {
          familyCode,
          memberId: data.id,
          targetWeight: normalizeTargetWeight(data.target_weight),
          effectiveDate: target_effective_date || getTodayDate(timeZone),
          timeZone,
          requestId
        });
      }

      return { status: 201, data: sanitizeMember(data) };
    },

    async reorderMembers({ familyCode, memberIds, requestId }) {
      const supabase = getClient();

      // 優先使用單一交易原子 RPC（009_backend_optimization.sql），未遷移環境自動降級為逐筆更新
      if (typeof supabase.rpc === 'function') {
        const rpcRes = await supabase.rpc('reorder_family_members', {
          p_family_code: familyCode,
          p_member_ids: memberIds
        });
        if (!rpcRes.error) {
          return { status: 200, data: { synced: true, count: memberIds.length, atomic: true } };
        }
        if (detectMissingOptionalColumn(rpcRes.error) === 'sort_order') {
          markMissingMemberColumn('sort_order');
          return { status: 200, data: { synced: false, migration_required: true } };
        }
        if (!isMissingRpcError(rpcRes.error)) {
          logger.error('原子更新成員排序失敗', { requestId, error: rpcRes.error.message });
          return { status: 500, messageKey: 'reorderFailed' };
        }
        logger.debug('尚未建立 reorder_family_members RPC，自動降級為標準更新流程', { requestId });
      }

      const results = await Promise.all(
        memberIds.map((memberId, index) =>
          supabase
            .from('members')
            .update({ sort_order: index })
            .eq('id', memberId)
            .eq('family_code', familyCode)
        )
      );

      const firstErr = results.find((r) => r.error)?.error || null;
      if (firstErr) {
        if (detectMissingOptionalColumn(firstErr) === 'sort_order') {
          markMissingMemberColumn('sort_order');
          logger.warn('members 表尚未新增 sort_order 欄位，已略過雲端排序寫入（請執行 006_member_sort_order.sql）', {
            requestId
          });
          return { status: 200, data: { synced: false, migration_required: true } };
        }
        logger.error('更新成員排序失敗', { requestId, error: firstErr.message });
        return { status: 500, messageKey: 'reorderFailed' };
      }

      return { status: 200, data: { synced: true, count: memberIds.length } };
    },

    async updateMember({ id, familyCode, input, timeZone, requestId }) {
      const supabase = getClient();
      const { data: existing, error: fetchErr } = await fetchSingleMemberWithFallback(supabase, { id, familyCode });

      if (fetchErr) {
        logger.error('讀取原成員資料失敗', { id, requestId, error: fetchErr.message });
        return { status: 500, messageKey: 'updateMemberFailed' };
      }
      if (!existing) {
        return { status: 404, messageKey: 'memberNotFoundModify' };
      }

      // 若此成員已設定個人隱私 PIN，修改隱私設定、變更/清除 PIN 或修改目標體重前必須驗證原 PIN
      if (existing.privacy_pin_hash) {
        const wantsDisableHide = input.hide_weight === false && Boolean(existing.hide_weight);
        const wantsChangePin = input.privacy_pin !== undefined;
        const prevTarget = normalizeTargetWeight(existing.target_weight);
        const nextTarget = input.target_weight === undefined
          ? prevTarget
          : normalizeTargetWeight(input.target_weight);
        const wantsChangeTarget = input.target_weight !== undefined && prevTarget !== nextTarget;

        if (wantsDisableHide || wantsChangePin || wantsChangeTarget) {
          const pinOk = input.current_pin
            ? await verifyPrivacyPin(input.current_pin, existing.privacy_pin_hash)
            : false;
          if (!pinOk) {
            return { status: 403, messageKey: 'pinRequiredForProtectedEdit', pinFailed: true };
          }
        }
      }

      const isExistingPet = existing.type === 'cat' || existing.type === 'dog';
      const updatePayload = {};
      if (input.name !== undefined) updatePayload.name = input.name;
      if (input.avatar !== undefined) updatePayload.avatar = input.avatar;
      if (input.birth_date !== undefined) updatePayload.birth_date = input.birth_date;
      if (isExistingPet) {
        if (input.breed !== undefined) updatePayload.breed = input.breed;
        if (input.bcs_score !== undefined) updatePayload.bcs_score = input.bcs_score;
        if (input.pet_activity_factor !== undefined) {
          updatePayload.pet_activity_factor = input.pet_activity_factor;
        }
      } else {
        if (input.height_cm !== undefined) updatePayload.height_cm = input.height_cm;
        if (input.track_height !== undefined) updatePayload.track_height = Boolean(input.track_height);
        if (input.gender !== undefined) updatePayload.gender = input.gender;
        if (input.father_height_cm !== undefined) updatePayload.father_height_cm = input.father_height_cm;
        if (input.mother_height_cm !== undefined) updatePayload.mother_height_cm = input.mother_height_cm;
      }
      if (input.target_weight !== undefined) updatePayload.target_weight = input.target_weight;
      if (input.hide_weight !== undefined) {
        updatePayload.hide_weight = Boolean(input.hide_weight);
        if (!input.hide_weight && input.privacy_pin === undefined) {
          updatePayload.privacy_pin_hash = null;
        }
      }
      if (input.privacy_pin !== undefined) {
        const effectiveHide = input.hide_weight !== undefined
          ? Boolean(input.hide_weight)
          : Boolean(existing.hide_weight);
        updatePayload.privacy_pin_hash = effectiveHide && input.privacy_pin
          ? await hashPrivacyPin(input.privacy_pin)
          : null;
      }

      stripKnownMissingColumns(updatePayload);

      let data = null;
      let error = null;
      for (let attempt = 0; attempt <= OPTIONAL_MEMBER_COLUMNS.length; attempt += 1) {
        if (Object.keys(updatePayload).length === 0) {
          data = existing;
          error = null;
          break;
        }
        const resUpdate = await supabase
          .from('members')
          .update(updatePayload)
          .eq('id', id)
          .eq('family_code', familyCode)
          .select(getActiveMemberSelectClause())
          .maybeSingle();
        data = resUpdate.data;
        error = resUpdate.error;
        if (!error) break;

        const missingCol = detectMissingOptionalColumn(error);
        if (!missingCol) break;
        logger.warn(`members 表尚未新增 ${missingCol} 欄位，略過該欄位更新（請執行對應 SQL 遷移）`, { requestId });
        markMissingMemberColumn(missingCol);
        delete updatePayload[missingCol];
      }

      if (error) {
        logger.error('更新成員資料失敗', { id, requestId, error: error.message });
        return { status: 500, messageKey: 'updateMemberFailed' };
      }
      if (!data) {
        return { status: 404, messageKey: 'memberNotFoundModify' };
      }

      if (input.target_weight !== undefined) {
        const prevTarget = normalizeTargetWeight(existing.target_weight);
        const nextTarget = normalizeTargetWeight(input.target_weight);
        if (prevTarget !== nextTarget) {
          await appendTargetHistory(supabase, {
            familyCode,
            memberId: id,
            targetWeight: nextTarget,
            effectiveDate: input.target_effective_date || getTodayDate(timeZone),
            timeZone,
            requestId
          });
        }
      }

      return { status: 200, data: sanitizeMember(data) };
    },

    async deleteMember({ id, familyCode, currentPin, requestId }) {
      const supabase = getClient();
      // 先查出成員確認歸屬與是否啟用個人 PIN 保護
      const { data: existing, error: fetchErr } = await fetchSingleMemberWithFallback(supabase, { id, familyCode });

      if (fetchErr) {
        logger.error('刪除前讀取成員失敗', { id, requestId, error: fetchErr.message });
        return { status: 500, messageKey: 'deleteMemberFailed' };
      }
      if (!existing) {
        return { status: 404, messageKey: 'memberNotFoundDelete' };
      }

      if (existing.privacy_pin_hash) {
        const pinOk = currentPin
          ? await verifyPrivacyPin(currentPin, existing.privacy_pin_hash)
          : false;
        if (!pinOk) {
          return { status: 403, messageKey: 'pinRequiredForDelete', pinFailed: true };
        }
      }

      const { data, error } = await supabase
        .from('members')
        .delete()
        .eq('id', id)
        .eq('family_code', familyCode)
        .select('id');

      if (error) {
        logger.error('刪除成員失敗', { id, requestId, error: error.message });
        return { status: 500, messageKey: 'deleteMemberFailed' };
      }
      if (!data || data.length === 0) {
        return { status: 404, messageKey: 'memberNotFoundDelete' };
      }

      return { status: 204 };
    }
  };
}
