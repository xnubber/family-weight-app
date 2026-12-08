import test from 'node:test';
import assert from 'node:assert/strict';

process.env.LOG_TO_FILE = 'false';

import {
  hashPrivacyPin,
  maskSensitiveUrl,
  safeEqual,
  sanitizeLogValue,
  sanitizeMember,
  verifyPrivacyPin
} from '../src/utils/security.js';
import { redactMeta } from '../src/utils/logger.js';

test('safeEqual compares strings in constant time and rejects non-strings', () => {
  assert.equal(safeEqual('secret-key-123', 'secret-key-123'), true);
  assert.equal(safeEqual('secret-key-123', 'secret-key-124'), false);
  assert.equal(safeEqual('short', 'much-longer-string'), false);
  assert.equal(safeEqual(undefined, 'abc'), false);
  assert.equal(safeEqual('abc', null), false);
});

test('sanitizeLogValue strips control characters and caps length at 200', () => {
  assert.equal(sanitizeLogValue('hello\r\nworld\t!'), 'hello  world !');
  assert.equal(sanitizeLogValue('a'.repeat(300)).length, 200);
});

test('maskSensitiveUrl masks familyCode segment and strips query parameters', () => {
  assert.equal(
    maskSensitiveUrl('/api/families/fam-1234567890abcdef/data?foo=bar'),
    '/api/families/fa***ef/data'
  );
  assert.equal(maskSensitiveUrl('/api/families/abcd/data'), '/api/families/****/data');
  assert.equal(maskSensitiveUrl('/api/health?deep=1'), '/api/health');
});

test('async hashPrivacyPin and verifyPrivacyPin hash with random salt and verify accurately', async () => {
  const hash1 = await hashPrivacyPin('2468');
  const hash2 = await hashPrivacyPin('2468');

  assert.ok(hash1.startsWith('scrypt$'));
  assert.notEqual(hash1, hash2, 'random salt should produce distinct hashes');

  assert.equal(await verifyPrivacyPin('2468', hash1), true);
  assert.equal(await verifyPrivacyPin(' 2468 ', hash1), true);
  assert.equal(await verifyPrivacyPin('0000', hash1), false);
  assert.equal(await verifyPrivacyPin('2468', 'invalid-hash'), false);
  assert.equal(await verifyPrivacyPin('1'.repeat(100), hash1), false);
  assert.equal(await verifyPrivacyPin(null, hash1), false);
});

test('sanitizeMember strips privacy_pin_hash and exposes has_privacy_pin boolean', () => {
  const sanitized = sanitizeMember({
    id: 'm-1',
    name: 'Test',
    hide_weight: 1,
    track_height: 0,
    privacy_pin_hash: 'scrypt$salt$hash'
  });

  assert.equal('privacy_pin_hash' in sanitized, false);
  assert.equal(sanitized.has_privacy_pin, true);
  assert.equal(sanitized.hide_weight, true);
  assert.equal(sanitized.track_height, false);
});

test('redactMeta masks credentials, PINs, and personal health fields recursively', () => {
  const safe = redactMeta({
    requestId: 'req-123',
    family_code: 'fam-1234567890abcdef',
    current_pin: '2468',
    height_cm: '112.5',
    birth_date: '2021-05-12',
    note: 'private note',
    nested: { weight_kg: '65.2', api_key: 'super-secret-key' }
  });

  assert.equal(safe.requestId, 'req-123');
  assert.equal(safe.family_code, 'fa***ef');
  assert.equal(safe.current_pin, '****');
  assert.equal(safe.height_cm, '11***.5');
  assert.equal(safe.birth_date, '20***12');
  assert.equal(safe.note, 'pr***te');
  assert.equal(safe.nested.weight_kg, '****');
  assert.equal(safe.nested.api_key, 'su***ey');
});
