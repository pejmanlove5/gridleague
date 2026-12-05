import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { startTestApp } from './helpers.js';

describe('static pages', () => {
  let t;
  before(async () => {
    t = await startTestApp({ env: { CONTACT_EMAIL: 'help@example.com', DESIGNER_NAME: 'Pejman <b>', APP_NAME: 'Grid & League' } });
  });
  after(() => t.close());

  test('privacy and terms pages are served, filled in and escaped', async () => {
    const origin = t.base;
    for (const page of ['/privacy.html', '/terms.html', '/privacy', '/terms']) {
      const res = await fetch(origin + page);
      assert.equal(res.status, 200, page);
      const html = await res.text();
      assert.ok(!html.includes('%%'), `${page}: unreplaced placeholder`);
      assert.ok(html.includes('Grid &amp; League'), `${page}: app name is escaped`);
      assert.ok(html.includes('Pejman &lt;b&gt;'), `${page}: designer is escaped`);
      assert.ok(!html.includes('<b>'), `${page}: no injected markup`);
      assert.ok(html.includes('mailto:help@example.com'), `${page}: contact link`);
      assert.match(res.headers.get('content-security-policy') || '', /default-src 'self'/);
    }
  });

  test('the main page has no unreplaced placeholders and loads the mock SDK in mock mode', async () => {
    const res = await fetch(`${t.base}/`);
    const html = await res.text();
    assert.ok(!html.includes('%%'));
    assert.ok(html.includes('/dev/mock-pi-sdk.js'));
  });
});
