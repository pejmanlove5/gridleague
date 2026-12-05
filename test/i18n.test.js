import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SUPPORTED_LANGS } from '../server/config.js';
import { LANGS } from '../public/js/i18n.js';
import en from '../public/js/locales/en.js';

const placeholders = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');

test('the language picker and the server accept the same languages', () => {
  assert.deepEqual(Object.keys(LANGS).sort(), [...SUPPORTED_LANGS].sort());
});

for (const code of SUPPORTED_LANGS.filter((c) => c !== 'en')) {
  test(`locale ${code}: same keys and {placeholders} as English`, async () => {
    const dict = (await import(`../public/js/locales/${code}.js`)).default;
    assert.deepEqual(Object.keys(dict), Object.keys(en), 'keys must match en.js (same order)');
    for (const [key, value] of Object.entries(dict)) {
      assert.equal(typeof value, 'string', key);
      assert.ok(value.trim().length > 0, `${key} is empty`);
      assert.equal(placeholders(value), placeholders(en[key]), `placeholders of ${key}`);
      assert.ok(!/[٠-٩۰-۹]/.test(value), `${key}: use Latin digits only`);
    }
  });
}
