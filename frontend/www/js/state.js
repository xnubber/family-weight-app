import { isValidFamilyCode, generateFamilyCode } from './utils/validation.js';

function initFamilyCode() {
  try {
    const saved = (localStorage.getItem('familySyncCode') || '').trim();
    if (isValidFamilyCode(saved)) return saved;
    const generated = generateFamilyCode();
    localStorage.setItem('familySyncCode', generated);
    return generated;
  } catch {
    return generateFamilyCode();
  }
}

export const state = {
  familyCode: initFamilyCode(),
  appData: { members: [], records: [], heightRecords: [], targetHistory: [] },
  selectedMemberId: null,
  selectedRange: 'day', // 'day' | 'week' | 'month' | 'year'
  chartMetric: 'weight', // 'weight' | 'height'
  historyPage: 1,
  historyFilter: {
    active: false,
    startDate: '',
    endDate: ''
  }
};

// O(1) 成員與紀錄索引快取（消除全站重複 O(M*N) .filter() 線性掃描）
const EMPTY_LIST = Object.freeze([]);
let memberById = new Map();
let recordsByMemberId = new Map();
let heightRecordsByMemberId = new Map();
let targetHistoryByMemberId = new Map();

function buildGroupMap(items, keyField = 'member_id') {
  const map = new Map();
  if (!Array.isArray(items)) return map;
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    const key = item?.[keyField];
    if (key === undefined || key === null) continue;
    let bucket = map.get(key);
    if (!bucket) {
      bucket = [];
      map.set(key, bucket);
    }
    bucket.push(item);
  }
  return map;
}

export function rebuildAppDataIndexes() {
  const members = Array.isArray(state.appData?.members) ? state.appData.members : [];
  memberById = new Map();
  for (let i = 0; i < members.length; i += 1) {
    if (members[i]?.id !== undefined) {
      memberById.set(members[i].id, members[i]);
    }
  }
  recordsByMemberId = buildGroupMap(state.appData?.records);
  heightRecordsByMemberId = buildGroupMap(state.appData?.heightRecords);
  targetHistoryByMemberId = buildGroupMap(state.appData?.targetHistory);
}

export function getMemberById(memberId) {
  if (memberId === null || memberId === undefined) return null;
  if (memberById.has(memberId)) return memberById.get(memberId);
  return state.appData.members.find((m) => m.id === memberId) || null;
}

export function getMemberRecords(memberId) {
  if (memberId === null || memberId === undefined) return EMPTY_LIST;
  if (recordsByMemberId.has(memberId)) return recordsByMemberId.get(memberId);
  if (state.appData.records.length > 0 && recordsByMemberId.size === 0) {
    rebuildAppDataIndexes();
    return recordsByMemberId.get(memberId) || EMPTY_LIST;
  }
  return EMPTY_LIST;
}

export function getMemberHeightRecords(memberId) {
  if (memberId === null || memberId === undefined) return EMPTY_LIST;
  if (heightRecordsByMemberId.has(memberId)) return heightRecordsByMemberId.get(memberId);
  const list = state.appData.heightRecords || [];
  if (list.length > 0 && heightRecordsByMemberId.size === 0) {
    rebuildAppDataIndexes();
    return heightRecordsByMemberId.get(memberId) || EMPTY_LIST;
  }
  return EMPTY_LIST;
}

export function getMemberTargetHistory(memberId) {
  if (memberId === null || memberId === undefined) return EMPTY_LIST;
  if (targetHistoryByMemberId.has(memberId)) return targetHistoryByMemberId.get(memberId);
  const list = state.appData.targetHistory || [];
  if (list.length > 0 && targetHistoryByMemberId.size === 0) {
    rebuildAppDataIndexes();
    return targetHistoryByMemberId.get(memberId) || EMPTY_LIST;
  }
  return EMPTY_LIST;
}
