import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import zhTW from '../www/js/utils/locales/zh-TW.js';
import en from '../www/js/utils/locales/en.js';
import ja from '../www/js/utils/locales/ja.js';
import {
  getMemberById,
  getMemberHeightRecords,
  getMemberRecords,
  getMemberTargetHistory,
  rebuildAppDataIndexes,
  state
} from '../www/js/state.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WWW_DIR = path.resolve(__dirname, '../www');

function collectJsFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'vendor') continue;
      results.push(...collectJsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      results.push(full);
    }
  }
  return results;
}

test('i18n locale dictionaries have 100% key parity across zh-TW, en, and ja', () => {
  const zhKeys = Object.keys(zhTW).sort();
  const enKeys = Object.keys(en).sort();
  const jaKeys = Object.keys(ja).sort();

  assert.deepEqual(enKeys, zhKeys, 'en.js keys must exactly match zh-TW.js');
  assert.deepEqual(jaKeys, zhKeys, 'ja.js keys must exactly match zh-TW.js');

  for (const [localeName, dict] of [['zh-TW', zhTW], ['en', en], ['ja', ja]]) {
    for (const [k, v] of Object.entries(dict)) {
      assert.equal(typeof v, 'string', `${localeName}.${k} must be a string`);
      assert.ok(v.trim().length > 0, `${localeName}.${k} must not be empty`);
    }
  }
});

test('all HTML data-i18n* attributes and static JS t(...) keys exist in zh-TW.js', () => {
  const html = fs.readFileSync(path.join(WWW_DIR, 'index.html'), 'utf8');
  const missingHtmlKeys = [];
  const attrRegex = /data-i18n(?:-[a-z-]+)?="([^"]+)"/g;
  for (const match of html.matchAll(attrRegex)) {
    const key = match[1];
    if (!(key in zhTW)) {
      missingHtmlKeys.push(key);
    }
  }
  assert.deepEqual(missingHtmlKeys, [], `Missing HTML i18n keys: ${missingHtmlKeys.join(', ')}`);

  const jsFiles = collectJsFiles(WWW_DIR);
  const missingJsKeys = [];
  const tCallRegex = /\bt\(\s*'([a-zA-Z0-9_.-]+)'/g;
  for (const file of jsFiles) {
    if (file.includes(`${path.sep}locales${path.sep}`)) continue;
    const content = fs.readFileSync(file, 'utf8');
    for (const match of content.matchAll(tCallRegex)) {
      const key = match[1];
      if (!(key in zhTW)) {
        missingJsKeys.push(`${path.relative(WWW_DIR, file)} -> ${key}`);
      }
    }
  }
  assert.deepEqual(missingJsKeys, [], `Missing JS t() keys: ${missingJsKeys.join(', ')}`);
});

test('strict CSP, zero XSS sinks, and zero native window.confirm() calls across frontend/www', () => {
  const html = fs.readFileSync(path.join(WWW_DIR, 'index.html'), 'utf8');

  // 不得有 inline style="..." 與無 src 的 inline <script>
  assert.equal(/\sstyle\s*=\s*"/i.test(html), false, 'index.html must not contain inline style attributes');
  const scriptTags = [...html.matchAll(/<script\b([^>]*)>/gi)];
  for (const [, attrs] of scriptTags) {
    assert.ok(/\bsrc\s*=/i.test(attrs), `All <script> tags must load external files (found: <script${attrs}>)`);
  }

  // 必須載入首屏防閃爍主題腳本，且不可鎖死雙指縮放
  assert.ok(html.includes('src="./theme-boot.js"'), 'index.html must load ./theme-boot.js in head');
  assert.equal(/user-scalable\s*=\s*no/i.test(html), false, 'viewport must not disable user scaling');
  assert.equal(/maximum-scale\s*=\s*1(\.0)?\b/i.test(html), false, 'viewport must not cap maximum-scale to 1.0');

  // 所有 #modal-* 對話框均須具備無障礙 ARIA 語意，並包含自訂確認彈窗 #modal-confirm
  assert.ok(html.includes('id="modal-confirm"'), 'index.html must include #modal-confirm');
  const modalDivs = [...html.matchAll(/<div[^>]*\bid="modal-[^"]+"[^>]*>/gi)];
  assert.ok(modalDivs.length >= 8, 'Expected at least 8 modal dialogs in index.html');
  for (const [tag] of modalDivs) {
    assert.ok(tag.includes('role="dialog"'), `Modal missing role="dialog": ${tag}`);
    assert.ok(tag.includes('aria-modal="true"'), `Modal missing aria-modal="true": ${tag}`);
  }

  // 檢查所有非 vendor JS 檔：禁止 innerHTML/outerHTML/insertAdjacentHTML/eval/native confirm
  const forbiddenPatterns = [
    { name: 'innerHTML', regex: /\.innerHTML\b/ },
    { name: 'outerHTML', regex: /\.outerHTML\b/ },
    { name: 'insertAdjacentHTML', regex: /\.insertAdjacentHTML\b/ },
    { name: 'document.write', regex: /\bdocument\.write\s*\(/ },
    { name: 'eval', regex: /\beval\s*\(/ },
    { name: 'native confirm()', regex: /(?:\bwindow\.)?\bconfirm\s*\(/ }
  ];

  const violations = [];
  for (const file of collectJsFiles(WWW_DIR)) {
    const content = fs.readFileSync(file, 'utf8');
    // 移除單行註解避免註解說明誤報
    const stripped = content.replace(/\/\/.*$/gm, '');
    for (const rule of forbiddenPatterns) {
      if (rule.regex.test(stripped)) {
        violations.push(`${path.relative(WWW_DIR, file)}: ${rule.name}`);
      }
    }
  }
  assert.deepEqual(violations, [], `Security / UX audit violations: ${violations.join('; ')}`);
});

test('state.js Map index helpers provide accurate O(1) lookups', () => {
  state.appData = {
    members: [
      { id: 'm1', name: 'A' },
      { id: 'm2', name: 'B' }
    ],
    records: [
      { id: 'r1', member_id: 'm1', weight_kg: 60 },
      { id: 'r2', member_id: 'm2', weight_kg: 5 },
      { id: 'r3', member_id: 'm1', weight_kg: 59.5 }
    ],
    heightRecords: [
      { id: 'h1', member_id: 'm1', height_cm: 120 }
    ],
    targetHistory: [
      { id: 't1', member_id: 'm1', target_weight: 58 }
    ]
  };
  rebuildAppDataIndexes();

  assert.equal(getMemberById('m1')?.name, 'A');
  assert.equal(getMemberById('missing'), null);
  assert.equal(getMemberRecords('m1').length, 2);
  assert.equal(getMemberRecords('m2').length, 1);
  assert.equal(getMemberRecords('missing').length, 0);
  assert.equal(getMemberHeightRecords('m1').length, 1);
  assert.equal(getMemberTargetHistory('m1').length, 1);
});
