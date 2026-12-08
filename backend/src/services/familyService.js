import { getSupabaseClient } from '../config/supabase.js';
import { getTwoYearsAgoDate } from '../utils/date.js';
import { sanitizeMember } from '../utils/security.js';
import {
  HEIGHT_RECORD_SELECT_COLUMNS,
  OPTIONAL_MEMBER_COLUMNS,
  TARGET_HISTORY_SELECT_COLUMNS,
  WEIGHT_RECORD_SELECT_COLUMNS,
  detectMissingOptionalColumn,
  fetchAllRows,
  getActiveMemberSelectClause,
  isMissingTableError,
  markMissingMemberColumn
} from '../utils/dbQuery.js';
import logger from '../utils/logger.js';

async function fetchMembersWithColumnFallback(supabase, familyCode) {
  for (let attempt = 0; attempt <= OPTIONAL_MEMBER_COLUMNS.length; attempt += 1) {
    const selectClause = getActiveMemberSelectClause();
    const res = await fetchAllRows(() =>
      supabase
        .from('members')
        .select(selectClause)
        .eq('family_code', familyCode)
        .order('created_at', { ascending: true })
    );
    if (!res.error) return res;

    const missingCol = detectMissingOptionalColumn(res.error);
    if (!missingCol) return res;
    logger.warn(`members 表尚未新增 ${missingCol} 欄位，已加入快取並略過查詢（請執行對應 SQL 遷移）`);
    markMissingMemberColumn(missingCol);
  }
  return { data: [], error: null };
}

export function createFamilyService({ getClient = getSupabaseClient } = {}) {
  return {
    async getFamilyDataset({ familyCode, timeZone, requestId }) {
      const cutoffDate = getTwoYearsAgoDate(timeZone);
      const supabase = getClient();

      const [membersRes, recordsRes, heightRecordsRes, historyRes] = await Promise.all([
        fetchMembersWithColumnFallback(supabase, familyCode),
        fetchAllRows(() =>
          supabase
            .from('weight_records')
            .select(WEIGHT_RECORD_SELECT_COLUMNS)
            .eq('family_code', familyCode)
            .gte('recorded_at', cutoffDate)
            .order('recorded_at', { ascending: true })
            .order('created_at', { ascending: true })
        ),
        fetchAllRows(() =>
          supabase
            .from('height_records')
            .select(HEIGHT_RECORD_SELECT_COLUMNS)
            .eq('family_code', familyCode)
            .order('recorded_at', { ascending: true })
            .order('created_at', { ascending: true })
        ),
        fetchAllRows(() =>
          supabase
            .from('target_weight_history')
            .select(TARGET_HISTORY_SELECT_COLUMNS)
            .eq('family_code', familyCode)
            .order('effective_date', { ascending: true })
            .order('created_at', { ascending: true })
        )
      ]);

      if (membersRes.error) throw membersRes.error;
      if (recordsRes.error) throw recordsRes.error;

      let heightRecords = [];
      if (heightRecordsRes.error) {
        if (isMissingTableError(heightRecordsRes.error)) {
          logger.warn('尚未建立 height_records 資料表，請執行 backend/sql/007_height_records.sql', { requestId });
        } else {
          throw heightRecordsRes.error;
        }
      } else {
        heightRecords = heightRecordsRes.data || [];
      }

      let targetHistory = [];
      if (historyRes.error) {
        if (isMissingTableError(historyRes.error)) {
          logger.warn('尚未建立 target_weight_history 資料表，請執行 backend/sql/001_target_weight_history.sql', {
            requestId
          });
        } else {
          throw historyRes.error;
        }
      } else {
        targetHistory = historyRes.data || [];
      }

      const sortedMembers = [...(membersRes.data || [])]
        .sort((a, b) => {
          const aOrder = Number.isInteger(a.sort_order) ? a.sort_order : Number.MAX_SAFE_INTEGER;
          const bOrder = Number.isInteger(b.sort_order) ? b.sort_order : Number.MAX_SAFE_INTEGER;
          if (aOrder !== bOrder) return aOrder - bOrder;
          return String(a.created_at || '').localeCompare(String(b.created_at || ''));
        })
        .map(sanitizeMember);

      return {
        members: sortedMembers,
        records: recordsRes.data || [],
        heightRecords,
        targetHistory
      };
    }
  };
}
