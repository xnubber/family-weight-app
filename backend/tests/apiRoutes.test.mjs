import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import zlib from 'node:zlib';

const TEST_API_KEY = 'test-backend-api-key-0123456789abcdef';
const TEST_FAMILY = 'fam-testfamilycode00001';

process.env.NODE_ENV = 'test';
process.env.LOG_TO_FILE = 'false';
process.env.LOG_LEVEL = 'error';
process.env.APP_API_KEY = TEST_API_KEY;
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
process.env.ALLOWED_ORIGINS = 'https://localhost,capacitor://localhost';

const { createApp } = await import('../src/app.js');
const { clearMissingMemberColumnsCache } = await import('../src/utils/dbQuery.js');

/**
 * 輕量記憶體內 MockSupabase：模擬 Supabase PostgREST 查詢、1000 筆單次上限、range 分頁、CRUD 與 RPC
 */
function createMockSupabase({ rpcMissing = false, dbDown = false } = {}) {
  const tables = {
    members: [],
    weight_records: [],
    height_records: [],
    target_weight_history: []
  };
  const counters = {
    rpcCalls: 0,
    weightDeleteQueries: 0
  };

  function applyFilters(rows, filters) {
    return rows.filter((row) =>
      filters.every((f) => {
        const v = row[f.col];
        if (f.op === 'eq') return v === f.val;
        if (f.op === 'gte') return String(v ?? '') >= String(f.val);
        if (f.op === 'lt') return String(v ?? '') < String(f.val);
        return true;
      })
    );
  }

  function applyOrders(rows, orders) {
    if (!orders.length) return rows;
    return [...rows].sort((a, b) => {
      for (const { col, ascending } of orders) {
        const av = a[col] ?? '';
        const bv = b[col] ?? '';
        const cmp = String(av).localeCompare(String(bv));
        if (cmp !== 0) return ascending ? cmp : -cmp;
      }
      return 0;
    });
  }

  function makeQuery(table) {
    const state = {
      op: 'select',
      payload: null,
      filters: [],
      orders: [],
      range: null,
      limit: null,
      singleMode: null
    };

    const builder = {
      select(_cols, _opts) {
        return builder;
      },
      insert(payload) {
        state.op = 'insert';
        state.payload = payload;
        return builder;
      },
      update(payload) {
        state.op = 'update';
        state.payload = payload;
        return builder;
      },
      delete() {
        state.op = 'delete';
        return builder;
      },
      eq(col, val) {
        state.filters.push({ op: 'eq', col, val });
        return builder;
      },
      gte(col, val) {
        state.filters.push({ op: 'gte', col, val });
        return builder;
      },
      lt(col, val) {
        state.filters.push({ op: 'lt', col, val });
        return builder;
      },
      order(col, { ascending = true } = {}) {
        state.orders.push({ col, ascending });
        return builder;
      },
      limit(n) {
        state.limit = n;
        return builder;
      },
      range(from, to) {
        state.range = [from, to];
        return builder;
      },
      single() {
        state.singleMode = 'single';
        return builder;
      },
      maybeSingle() {
        state.singleMode = 'maybeSingle';
        return builder;
      },
      then(resolve, reject) {
        try {
          if (dbDown) {
            return resolve({ data: null, error: { code: '08006', message: 'connection refused' } });
          }
          const store = tables[table];
          if (!store) {
            return resolve({ data: null, error: { code: '42P01', message: `missing table ${table}` } });
          }

          if (state.op === 'insert') {
            const items = Array.isArray(state.payload) ? state.payload : [state.payload];
            const inserted = items.map((item) => {
              const row = {
                id: crypto.randomUUID(),
                created_at: new Date().toISOString(),
                ...item
              };
              store.push(row);
              return { ...row };
            });
            const data = state.singleMode ? inserted[0] : inserted;
            return resolve({ data, error: null });
          }

          if (state.op === 'update') {
            const matched = applyFilters(store, state.filters);
            const updated = matched.map((row) => {
              Object.assign(row, state.payload);
              return { ...row };
            });
            if (state.singleMode === 'maybeSingle') {
              return resolve({ data: updated[0] || null, error: null });
            }
            return resolve({ data: updated, error: null });
          }

          if (state.op === 'delete') {
            if (table === 'weight_records' && state.filters.some((f) => f.op === 'lt')) {
              counters.weightDeleteQueries += 1;
            }
            const toDelete = new Set(applyFilters(store, state.filters));
            const deleted = [...toDelete].map((r) => ({ ...r }));
            tables[table] = store.filter((r) => !toDelete.has(r));
            // 模擬外鍵 ON DELETE CASCADE
            if (table === 'members' && deleted.length > 0) {
              const deletedIds = new Set(deleted.map((m) => m.id));
              tables.weight_records = tables.weight_records.filter((r) => !deletedIds.has(r.member_id));
              tables.height_records = tables.height_records.filter((r) => !deletedIds.has(r.member_id));
              tables.target_weight_history = tables.target_weight_history.filter((h) => !deletedIds.has(h.member_id));
            }
            return resolve({ data: deleted, error: null });
          }

          // SELECT：刻意比照真實 Supabase PostgREST，單次未給 range 時最多回傳 1000 筆
          let rows = applyOrders(applyFilters(store, state.filters), state.orders).map((r) => ({ ...r }));
          if (state.range) {
            const [from, to] = state.range;
            rows = rows.slice(from, to + 1);
          } else if (state.limit !== null) {
            rows = rows.slice(0, state.limit);
          } else {
            rows = rows.slice(0, 1000);
          }

          if (state.singleMode === 'maybeSingle') {
            return resolve({ data: rows[0] || null, error: null });
          }
          if (state.singleMode === 'single') {
            return resolve({ data: rows[0] || null, error: rows[0] ? null : { code: 'PGRST116', message: 'not found' } });
          }
          return resolve({ data: rows, error: null });
        } catch (err) {
          return reject ? reject(err) : Promise.reject(err);
        }
      }
    };
    return builder;
  }

  return {
    tables,
    counters,
    from: (table) => makeQuery(table),
    async rpc(fnName, params) {
      counters.rpcCalls += 1;
      if (rpcMissing) {
        return { data: null, error: { code: '42883', message: `function ${fnName} does not exist` } };
      }
      if (fnName === 'reorder_family_members') {
        const rank = new Map(params.p_member_ids.map((id, idx) => [id, idx]));
        let count = 0;
        for (const m of tables.members) {
          if (m.family_code === params.p_family_code && rank.has(m.id)) {
            m.sort_order = rank.get(m.id);
            count += 1;
          }
        }
        return { data: count, error: null };
      }
      return { data: null, error: { code: '42883', message: 'unknown rpc' } };
    }
  };
}

async function startTestServer(options = {}) {
  const mockSupabase = createMockSupabase(options);
  const app = createApp({ supabase: mockSupabase, disableRateLimit: true, ...options });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  return {
    baseUrl,
    mockSupabase,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

function authHeaders(extra = {}) {
  return {
    'Content-Type': 'application/json',
    'X-API-Key': TEST_API_KEY,
    'X-Family-Code': TEST_FAMILY,
    'Accept-Language': 'zh-TW',
    'X-Timezone': 'Asia/Taipei',
    ...extra
  };
}

test.beforeEach(() => {
  clearMissingMemberColumnsCache();
});

test('health endpoint supports liveness, deep readiness, X-Request-Id, JSON 404, auth 401, and CORS 403', async () => {
  const srv = await startTestServer();
  try {
    const health = await fetch(`${srv.baseUrl}/api/health`);
    assert.equal(health.status, 200);
    assert.ok(health.headers.get('x-request-id'));
    assert.equal((await health.json()).status, 'ok');

    const deepOk = await fetch(`${srv.baseUrl}/api/health?deep=1`);
    assert.equal(deepOk.status, 200);
    assert.equal((await deepOk.json()).db, 'ok');

    // 缺少 API Key -> 401
    const unauth = await fetch(`${srv.baseUrl}/api/families/${TEST_FAMILY}/data`);
    assert.equal(unauth.status, 401);

    // 未授權 Origin -> 403
    const badCors = await fetch(`${srv.baseUrl}/api/health`, {
      headers: { Origin: 'https://evil.example.com' }
    });
    assert.equal(badCors.status, 403);

    // 未知路由 -> 統一 JSON 404（非 HTML）
    const notFound = await fetch(`${srv.baseUrl}/api/unknown-route`, { headers: authHeaders() });
    assert.equal(notFound.status, 404);
    assert.match(notFound.headers.get('content-type') || '', /application\/json/);
    const nfBody = await notFound.json();
    assert.ok(typeof nfBody.error === 'string' && nfBody.error.length > 0);
  } finally {
    await srv.close();
  }

  // DB 故障時 ?deep=1 應回傳 503
  const downSrv = await startTestServer({ dbDown: true });
  try {
    const deepFail = await fetch(`${downSrv.baseUrl}/api/health?deep=1`);
    assert.equal(deepFail.status, 503);
    assert.equal((await deepFail.json()).db, 'error');
  } finally {
    await downSrv.close();
  }
});

test('GET /api/families/:code/data paginates beyond 1000 rows, supports ETag 304 and gzip compression', async () => {
  const srv = await startTestServer();
  try {
    const memId = crypto.randomUUID();
    srv.mockSupabase.tables.members.push({
      id: memId,
      family_code: TEST_FAMILY,
      name: '大明',
      type: 'human',
      sort_order: 0,
      created_at: '2026-01-01T00:00:00Z'
    });

    // 寫入 1,250 筆體重紀錄，驗證突破 PostgREST 預設 1,000 筆截斷上限
    for (let i = 0; i < 1250; i += 1) {
      srv.mockSupabase.tables.weight_records.push({
        id: crypto.randomUUID(),
        family_code: TEST_FAMILY,
        member_id: memId,
        weight_kg: 65.0 + (i % 10) * 0.1,
        recorded_at: '2026-06-01',
        note: `rec-${i}`,
        created_at: `2026-06-01T00:00:${String(i % 60).padStart(2, '0')}Z`
      });
    }

    // 首次拉取（帶 gzip）
    const res1 = await fetch(`${srv.baseUrl}/api/families/${TEST_FAMILY}/data`, {
      headers: authHeaders({ 'Accept-Encoding': 'gzip' })
    });
    assert.equal(res1.status, 200);
    const etag = res1.headers.get('etag');
    assert.ok(etag && etag.startsWith('W/"'));
    assert.equal(res1.headers.get('cache-control'), 'private, no-cache');
    assert.equal(res1.headers.get('content-encoding'), 'gzip');

    const body1 = await res1.json();
    assert.equal(body1.records.length, 1250);

    // 帶 If-None-Match 再次請求應回傳 304 Not Modified
    const res304 = await fetch(`${srv.baseUrl}/api/families/${TEST_FAMILY}/data`, {
      headers: authHeaders({ 'If-None-Match': etag })
    });
    assert.equal(res304.status, 304);
  } finally {
    await srv.close();
  }
});

test('member & weight record CRUD enforces async PIN protection on PUT and DELETE, and throttles 24h cleanup', async () => {
  const srv = await startTestServer();
  try {
    // 1. 建立受 PIN 保護成員
    const createRes = await fetch(`${srv.baseUrl}/api/members`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({
        name: '媽媽',
        type: 'human',
        hide_weight: true,
        privacy_pin: '2468',
        target_weight: 54
      })
    });
    assert.equal(createRes.status, 201);
    const member = await createRes.json();
    assert.equal(member.has_privacy_pin, true);
    assert.equal('privacy_pin_hash' in member, false);

    // 2. verify-pin 正確／錯誤驗證
    const badPinRes = await fetch(`${srv.baseUrl}/api/members/${member.id}/verify-pin`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ pin: '0000' })
    });
    assert.equal(badPinRes.status, 403);

    const goodPinRes = await fetch(`${srv.baseUrl}/api/members/${member.id}/verify-pin`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ pin: '2468' })
    });
    assert.equal(goodPinRes.status, 200);
    assert.equal((await goodPinRes.json()).verified, true);

    // 3. PUT 修改目標體重未帶 PIN -> 403；帶正確 PIN -> 200
    const badPut = await fetch(`${srv.baseUrl}/api/members/${member.id}`, {
      method: 'PUT',
      headers: authHeaders(),
      body: JSON.stringify({ target_weight: 52 })
    });
    assert.equal(badPut.status, 403);

    const goodPut = await fetch(`${srv.baseUrl}/api/members/${member.id}`, {
      method: 'PUT',
      headers: authHeaders(),
      body: JSON.stringify({ target_weight: 52, current_pin: '2468' })
    });
    assert.equal(goodPut.status, 200);
    assert.equal((await goodPut.json()).target_weight, 52);

    // 4. 連續新增 3 筆體重紀錄，驗證過期資料清理受 24h 節流僅執行 1 次
    let lastRec = null;
    for (let i = 0; i < 3; i += 1) {
      const recRes = await fetch(`${srv.baseUrl}/api/records`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          member_id: member.id,
          weight_kg: 53.5 - i * 0.1,
          recorded_at: '2026-06-15'
        })
      });
      assert.equal(recRes.status, 201);
      lastRec = await recRes.json();
    }
    assert.equal(srv.mockSupabase.counters.weightDeleteQueries, 1);

    // 5. DELETE 體重紀錄未帶 PIN -> 403；帶錯誤 PIN -> 403；帶正確 X-Privacy-Pin -> 204
    const delRecNoPin = await fetch(`${srv.baseUrl}/api/records/${lastRec.id}`, {
      method: 'DELETE',
      headers: authHeaders()
    });
    assert.equal(delRecNoPin.status, 403);

    const delRecBadPin = await fetch(`${srv.baseUrl}/api/records/${lastRec.id}`, {
      method: 'DELETE',
      headers: authHeaders({ 'X-Privacy-Pin': '9999' })
    });
    assert.equal(delRecBadPin.status, 403);

    const delRecOk = await fetch(`${srv.baseUrl}/api/records/${lastRec.id}`, {
      method: 'DELETE',
      headers: authHeaders({ 'X-Privacy-Pin': '2468' })
    });
    assert.equal(delRecOk.status, 204);

    // 6. DELETE 成員未帶 PIN -> 403；帶正確 X-Privacy-Pin -> 204
    const delMemNoPin = await fetch(`${srv.baseUrl}/api/members/${member.id}`, {
      method: 'DELETE',
      headers: authHeaders()
    });
    assert.equal(delMemNoPin.status, 403);

    const delMemOk = await fetch(`${srv.baseUrl}/api/members/${member.id}`, {
      method: 'DELETE',
      headers: authHeaders({ 'X-Privacy-Pin': '2468' })
    });
    assert.equal(delMemOk.status, 204);
  } finally {
    await srv.close();
  }
});

test('height records sync latest height and reset to null when last record is deleted; reorder supports RPC & fallback', async () => {
  // 1. 測試身高同步與原子 RPC 排序
  const srv = await startTestServer();
  try {
    const childRes = await fetch(`${srv.baseUrl}/api/members`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ name: '小寶', type: 'human', track_height: true })
    });
    const child = await childRes.json();

    const petRes = await fetch(`${srv.baseUrl}/api/members`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ name: '咪咪', type: 'cat' })
    });
    const pet = await petRes.json();

    // 寵物新增身高應被拒 (400)
    const petHeightRes = await fetch(`${srv.baseUrl}/api/height-records`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ member_id: pet.id, height_cm: 30, recorded_at: '2026-06-15' })
    });
    assert.equal(petHeightRes.status, 400);

    // 小寶新增兩筆身高
    const h1 = await (await fetch(`${srv.baseUrl}/api/height-records`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ member_id: child.id, height_cm: 110.2, recorded_at: '2026-06-01' })
    })).json();
    const h2 = await (await fetch(`${srv.baseUrl}/api/height-records`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ member_id: child.id, height_cm: 111.5, recorded_at: '2026-06-15' })
    })).json();

    assert.equal(srv.mockSupabase.tables.members.find((m) => m.id === child.id).height_cm, 111.5);

    // 刪除較新身高 -> 回退至 110.2
    assert.equal(
      (await fetch(`${srv.baseUrl}/api/height-records/${h2.id}`, { method: 'DELETE', headers: authHeaders() })).status,
      204
    );
    assert.equal(srv.mockSupabase.tables.members.find((m) => m.id === child.id).height_cm, 110.2);

    // 刪除最後一筆身高 -> 正確重設為 null
    assert.equal(
      (await fetch(`${srv.baseUrl}/api/height-records/${h1.id}`, { method: 'DELETE', headers: authHeaders() })).status,
      204
    );
    assert.equal(srv.mockSupabase.tables.members.find((m) => m.id === child.id).height_cm, null);

    // 原子 RPC 排序
    const reorderRes = await fetch(`${srv.baseUrl}/api/members/reorder`, {
      method: 'PUT',
      headers: authHeaders(),
      body: JSON.stringify({ member_ids: [pet.id, child.id] })
    });
    assert.equal(reorderRes.status, 200);
    const reorderBody = await reorderRes.json();
    assert.equal(reorderBody.synced, true);
    assert.equal(reorderBody.atomic, true);
    assert.equal(srv.mockSupabase.tables.members.find((m) => m.id === pet.id).sort_order, 0);
    assert.equal(srv.mockSupabase.tables.members.find((m) => m.id === child.id).sort_order, 1);
  } finally {
    await srv.close();
  }

  // 2. 未執行 009 RPC 遷移時，自動無縫降級為逐筆更新
  const fallbackSrv = await startTestServer({ rpcMissing: true });
  try {
    const m1 = await (await fetch(`${fallbackSrv.baseUrl}/api/members`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ name: 'A', type: 'human' })
    })).json();
    const m2 = await (await fetch(`${fallbackSrv.baseUrl}/api/members`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ name: 'B', type: 'human' })
    })).json();

    const reorderRes = await fetch(`${fallbackSrv.baseUrl}/api/members/reorder`, {
      method: 'PUT',
      headers: authHeaders(),
      body: JSON.stringify({ member_ids: [m2.id, m1.id] })
    });
    assert.equal(reorderRes.status, 200);
    const body = await reorderRes.json();
    assert.equal(body.synced, true);
    assert.equal(fallbackSrv.mockSupabase.tables.members.find((m) => m.id === m2.id).sort_order, 0);
    assert.equal(fallbackSrv.mockSupabase.tables.members.find((m) => m.id === m1.id).sort_order, 1);
  } finally {
    await fallbackSrv.close();
  }

  // 確認 zlib 模組正常可用（保留乾淨驗證）
  assert.ok(zlib.gzipSync(Buffer.from('ok')).length > 0);
});
