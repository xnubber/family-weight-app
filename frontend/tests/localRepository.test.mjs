import test from 'node:test';
import assert from 'node:assert/strict';

// 提供輕量記憶體 localStorage 模擬，供純單機儲存庫於 Node.js 測試環境中執行完整持久化驗證
const storageMap = new Map();
globalThis.localStorage = {
  getItem: (key) => (storageMap.has(key) ? storageMap.get(key) : null),
  setItem: (key, val) => { storageMap.set(key, String(val)); },
  removeItem: (key) => { storageMap.delete(key); },
  clear: () => { storageMap.clear(); }
};

const { LocalRepository } = await import('../www/js/services/storage/localRepository.js');

test.beforeEach(async () => {
  storageMap.clear();
  await LocalRepository.clearAllLocalData();
});

test('LocalRepository manages members, weight/height records, growth fields, and cascade delete', async () => {
  const child = await LocalRepository.addMember('local', {
    name: '小寶',
    type: 'human',
    birth_date: '2021-06-15',
    gender: 'male',
    track_height: true,
    height_cm: 108.5,
    father_height_cm: 176,
    mother_height_cm: 162,
    target_weight: 20
  });

  assert.equal(child.name, '小寶');
  assert.equal(child.gender, 'male');
  assert.equal(child.father_height_cm, 176);
  assert.equal(child.mother_height_cm, 162);
  assert.equal(child.track_height, true);
  assert.equal(child.has_privacy_pin, false);
  assert.equal('privacy_pin_hash' in child, false);

  const wRec = await LocalRepository.addRecord('local', {
    member_id: child.id,
    weight_kg: 18.6,
    recorded_at: '2026-06-01',
    note: '早起量測'
  });
  assert.equal(wRec.weight_kg, 18.6);

  const hRec1 = await LocalRepository.addHeightRecord('local', {
    member_id: child.id,
    height_cm: 110.2,
    recorded_at: '2026-06-01'
  });
  const hRec2 = await LocalRepository.addHeightRecord('local', {
    member_id: child.id,
    height_cm: 111.4,
    recorded_at: '2026-06-15'
  });
  assert.equal(hRec1.height_cm, 110.2);

  // 最新身高應自動同步至成員主檔 height_cm
  let all = await LocalRepository.getAllData();
  assert.equal(all.members[0].height_cm, 111.4);
  assert.equal(all.targetHistory.length, 1);

  // 刪除最新身高後應回退至前一筆身高；刪完最後一筆應重設為 null
  await LocalRepository.deleteHeightRecord('local', hRec2.id);
  all = await LocalRepository.getAllData();
  assert.equal(all.members[0].height_cm, 110.2);

  await LocalRepository.deleteHeightRecord('local', hRec1.id);
  all = await LocalRepository.getAllData();
  assert.equal(all.members[0].height_cm, null);

  // 寵物不允許新增身高紀錄
  const cat = await LocalRepository.addMember('local', { name: '咪咪', type: 'cat' });
  await assert.rejects(
    () => LocalRepository.addHeightRecord('local', { member_id: cat.id, height_cm: 30, recorded_at: '2026-06-15' })
  );

  // 刪除成員應級聯刪除其體重、身高與目標體重歷史
  await LocalRepository.deleteMember('local', child.id);
  all = await LocalRepository.getAllData();
  assert.equal(all.members.length, 1);
  assert.equal(all.members[0].id, cat.id);
  assert.equal(all.records.length, 0);
  assert.equal(all.heightRecords.length, 0);
  assert.equal(all.targetHistory.length, 0);
});

test('LocalRepository enforces PBKDF2 PIN verification, lockout, and protected member updates & deletes', async () => {
  const member = await LocalRepository.addMember('local', {
    name: '媽媽',
    type: 'human',
    hide_weight: true,
    privacy_pin: '2468',
    target_weight: 54
  });

  assert.equal(member.hide_weight, true);
  assert.equal(member.has_privacy_pin, true);
  assert.equal('privacy_pin_hash' in member, false);

  const wRec = await LocalRepository.addRecord('local', {
    member_id: member.id,
    weight_kg: 53.5,
    recorded_at: '2026-06-05'
  });

  // 正確 PIN 驗證通過
  const ok = await LocalRepository.verifyMemberPin('local', member.id, '2468');
  assert.deepEqual(ok, { verified: true, has_privacy_pin: true });

  // 錯誤 PIN 驗證失敗
  const wrong = await LocalRepository.verifyMemberPin('local', member.id, '0000');
  assert.deepEqual(wrong, { verified: false, has_privacy_pin: true });

  // 未提供正確 current_pin 時不可取消隱私遮蔽或修改目標體重
  await assert.rejects(
    () => LocalRepository.updateMember('local', member.id, { hide_weight: false })
  );
  await assert.rejects(
    () => LocalRepository.updateMember('local', member.id, { target_weight: 52, current_pin: '9999' })
  );

  // 提供正確 current_pin 後成功更新目標體重並寫入 targetHistory（並歸零失敗計數）
  const updated = await LocalRepository.updateMember('local', member.id, {
    target_weight: 52,
    current_pin: '2468'
  });
  assert.equal(updated.target_weight, 52);

  // 未提供正確 current_pin 時不可刪除受保護成員之紀錄或成員本身
  await assert.rejects(
    () => LocalRepository.deleteRecord('local', wRec.id)
  );
  await assert.rejects(
    () => LocalRepository.deleteMember('local', member.id)
  );

  // 提供正確 current_pin 後可刪除體重紀錄
  await LocalRepository.deleteRecord('local', wRec.id, { currentPin: '2468' });
  assert.equal((await LocalRepository.getAllData()).records.length, 0);

  // 連續錯誤 5 次後應觸發冷卻鎖定
  for (let i = 0; i < 5; i += 1) {
    const res = await LocalRepository.verifyMemberPin('local', member.id, '1111');
    assert.equal(res.verified, false);
  }
  await assert.rejects(
    () => LocalRepository.verifyMemberPin('local', member.id, '2468')
  );
});

test('LocalRepository exports and restores full JSON backups and builds clean cloud migration bundles', async () => {
  const m = await LocalRepository.addMember('local', {
    name: '小美',
    type: 'human',
    birth_date: '2020-03-10',
    gender: 'female',
    track_height: true,
    father_height_cm: 174,
    mother_height_cm: 160,
    hide_weight: true,
    privacy_pin: '1357',
    target_weight: 22
  });
  await LocalRepository.addRecord('local', {
    member_id: m.id,
    weight_kg: 21.5,
    recorded_at: '2026-06-10'
  });
  await LocalRepository.addHeightRecord('local', {
    member_id: m.id,
    height_cm: 116.5,
    recorded_at: '2026-06-10'
  });

  const snapshot = await LocalRepository.exportBackupSnapshot({ appVersion: '2.20.0', edition: 'store' });
  assert.equal(snapshot.schema, 'kinpaws-backup');
  assert.equal(snapshot.data.members.length, 1);

  const migration = await LocalRepository.buildCloudMigrationBundle();
  assert.equal(migration.schema, 'kinpaws-cloud-migration');
  assert.equal('privacy_pin_hash' in migration.members[0], false);

  await LocalRepository.clearAllLocalData();
  const cleared = await LocalRepository.getAllData();
  assert.equal(cleared.members.length, 0);

  const imported = await LocalRepository.importBackupSnapshot(snapshot);
  assert.deepEqual(imported.summary, {
    members: 1,
    records: 1,
    heightRecords: 1,
    targetHistory: 1
  });
  assert.equal(imported.data.members[0].gender, 'female');
  assert.equal(imported.data.members[0].father_height_cm, 174);
  assert.equal(imported.data.members[0].has_privacy_pin, true);

  // 還原後原本的 PBKDF2 PIN 仍可正確驗證
  const pinCheck = await LocalRepository.verifyMemberPin('local', m.id, '1357');
  assert.equal(pinCheck.verified, true);
});
