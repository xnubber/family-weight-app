import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  createHeightRecordSchema,
  createMemberSchema,
  createRecordSchema,
  formatZodError,
  isValidFamilyCode,
  reorderMembersSchema,
  updateMemberSchema,
  verifyPinSchema
} from '../src/schemas/validation.js';
import {
  ZOD_MESSAGE_TRANSLATIONS,
  getBackendMessage,
  resolveLocaleFromHeader
} from '../src/utils/messages.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test('isValidFamilyCode rejects default weak code and short codes', () => {
  assert.equal(isValidFamilyCode('my-family-2026'), false);
  assert.equal(isValidFamilyCode('short-code'), false);
  assert.equal(isValidFamilyCode('fam-0123456789abcdef'), true);
});

test('Zod schemas enforce strictObject (no mass assignment) and field bounds', () => {
  const validMember = createMemberSchema.safeParse({
    name: '小寶',
    type: 'human',
    gender: 'male',
    birth_date: '2021-05-12',
    track_height: true,
    height_cm: 112.4,
    father_height_cm: 175,
    mother_height_cm: 162
  });
  assert.equal(validMember.success, true);

  // 額外未定義欄位應遭 z.strictObject 拒絕
  const massAssign = createMemberSchema.safeParse({
    name: '駭客',
    type: 'human',
    is_admin: true
  });
  assert.equal(massAssign.success, false);
  assert.equal(formatZodError(massAssign.error, 'en'), 'Request contains disallowed extra fields');

  // updateMemberSchema 不可完全空物件
  const emptyUpdate = updateMemberSchema.safeParse({});
  assert.equal(emptyUpdate.success, false);
  assert.equal(formatZodError(emptyUpdate.error, 'en'), 'At least one field must be provided to update');

  // 重複 member_ids 應遭 reorderMembersSchema 拒絕
  const id = '11111111-1111-4111-8111-111111111111';
  assert.equal(reorderMembersSchema.safeParse({ member_ids: [id, id] }).success, false);
  assert.equal(reorderMembersSchema.safeParse({ member_ids: [id] }).success, true);

  // PIN 格式驗證
  assert.equal(verifyPinSchema.safeParse({ pin: '1234' }).success, true);
  assert.equal(verifyPinSchema.safeParse({ pin: '12a4' }).success, false);

  // 體重與身高紀錄 Schema
  assert.equal(
    createRecordSchema.safeParse({ member_id: id, weight_kg: 65.5, recorded_at: '2026-06-15' }).success,
    true
  );
  assert.equal(
    createRecordSchema.safeParse({ member_id: id, weight_kg: 999 }).success,
    false
  );
  assert.equal(
    createHeightRecordSchema.safeParse({ member_id: id, height_cm: 120.5, recorded_at: '2026-06-15' }).success,
    true
  );
  assert.equal(
    createHeightRecordSchema.safeParse({ member_id: id, height_cm: 10 }).success,
    false
  );
});

test('resolveLocaleFromHeader and getBackendMessage resolve zh-TW, en, ja accurately', () => {
  assert.equal(resolveLocaleFromHeader('ja-JP,ja;q=0.9'), 'ja');
  assert.equal(resolveLocaleFromHeader('zh-TW,zh;q=0.9'), 'zh-TW');
  assert.equal(resolveLocaleFromHeader('en-US,en;q=0.9'), 'en');
  assert.equal(resolveLocaleFromHeader('fr-FR'), 'en');
  assert.equal(resolveLocaleFromHeader(''), 'zh-TW');

  assert.ok(getBackendMessage('en', 'pinRequiredForDelete').includes('PIN'));
  assert.ok(getBackendMessage('ja', 'notFound').length > 0);
});

test('100% of Zod Chinese error messages in validation.js have en & ja translations in messages.js', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../src/schemas/validation.js'), 'utf8');
  // 擷取所有單引號內含中文字元的錯誤訊息字串（排除註解）
  const noComments = source.replace(/\/\/.*$/gm, '');
  const zhMessageMatches = [...noComments.matchAll(/'([^'\n]*[\u4e00-\u9fff][^'\n]*)'/g)].map((m) => m[1]);
  const uniqueMessages = [...new Set(zhMessageMatches)];

  assert.ok(uniqueMessages.length > 20, 'Expected to extract Zod error messages from validation.js');

  const missing = [];
  for (const msg of uniqueMessages) {
    const entry = ZOD_MESSAGE_TRANSLATIONS[msg];
    if (!entry || !entry.en || !entry.ja) {
      missing.push(msg);
    }
  }
  assert.deepEqual(missing, [], `Zod messages missing en/ja translations: ${missing.join(', ')}`);
});
