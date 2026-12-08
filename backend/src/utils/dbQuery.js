// Supabase 查詢輔助工具：分批 range 拉取（解除 PostgREST 1,000 筆上限）、明確欄位白名單與缺失欄位降級快取

export const MEMBER_SELECT_COLUMNS = [
  'id',
  'family_code',
  'name',
  'type',
  'avatar',
  'breed',
  'birth_date',
  'gender',
  'father_height_cm',
  'mother_height_cm',
  'bcs_score',
  'pet_activity_factor',
  'height_cm',
  'track_height',
  'target_weight',
  'hide_weight',
  'privacy_pin_hash',
  'sort_order',
  'created_at'
];

export const WEIGHT_RECORD_SELECT_COLUMNS =
  'id, family_code, member_id, weight_kg, recorded_at, note, created_at';

export const HEIGHT_RECORD_SELECT_COLUMNS =
  'id, family_code, member_id, height_cm, recorded_at, note, created_at';

export const TARGET_HISTORY_SELECT_COLUMNS =
  'id, member_id, target_weight, effective_date, created_at';

export const OPTIONAL_MEMBER_COLUMNS = [
  'avatar',
  'hide_weight',
  'privacy_pin_hash',
  'breed',
  'birth_date',
  'gender',
  'father_height_cm',
  'mother_height_cm',
  'bcs_score',
  'pet_activity_factor',
  'sort_order',
  'track_height'
];

const MISSING_COLUMN_CACHE_TTL_MS = 5 * 60 * 1000;
const missingMemberColumns = new Map(); // columnName -> expiresAt

export function isMissingTableError(error) {
  return error?.code === '42P01' || error?.code === 'PGRST205';
}

export function isMissingRpcError(error) {
  return error?.code === '42883' || error?.code === 'PGRST202';
}

export function detectMissingOptionalColumn(error) {
  if (error?.code !== '42703' && error?.code !== 'PGRST204') return null;
  const msg = String(error?.message || '').toLowerCase();
  return OPTIONAL_MEMBER_COLUMNS.find((col) => msg.includes(col)) || null;
}

export function markMissingMemberColumn(colName, now = Date.now()) {
  if (!colName) return;
  missingMemberColumns.set(colName, now + MISSING_COLUMN_CACHE_TTL_MS);
}

export function getKnownMissingMemberColumns(now = Date.now()) {
  const active = new Set();
  for (const [col, expiresAt] of missingMemberColumns.entries()) {
    if (expiresAt > now) {
      active.add(col);
    } else {
      missingMemberColumns.delete(col);
    }
  }
  return active;
}

export function clearMissingMemberColumnsCache() {
  missingMemberColumns.clear();
}

export function getActiveMemberSelectClause(now = Date.now()) {
  const missing = getKnownMissingMemberColumns(now);
  return MEMBER_SELECT_COLUMNS.filter((col) => !missing.has(col)).join(', ');
}

/**
 * 分批拉取超過 Supabase PostgREST 單次 1,000 筆上限的所有資料列
 * @param {() => any} buildQuery - 回傳尚未呼叫 .range() 的 Supabase QueryBuilder
 * @param {{ pageSize?: number, maxRows?: number }} options
 */
export async function fetchAllRows(buildQuery, { pageSize = 1000, maxRows = 20000 } = {}) {
  const allRows = [];
  let offset = 0;

  while (offset < maxRows) {
    const end = Math.min(offset + pageSize - 1, maxRows - 1);
    const query = buildQuery();
    const { data, error } = typeof query.range === 'function'
      ? await query.range(offset, end)
      : await query;

    if (error) {
      return { data: null, error };
    }

    const batch = Array.isArray(data) ? data : [];
    allRows.push(...batch);

    if (typeof query.range !== 'function' || batch.length < pageSize) {
      break;
    }
    offset += pageSize;
  }

  return { data: allRows, error: null };
}
