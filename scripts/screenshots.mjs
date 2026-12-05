// Takes the README screenshots: starts the app in mock mode (fake Pi, throw-away database, sample players),
// drives it like a person on a 390x844 phone and saves PNGs to docs/screenshots.
//
//   npm i -D playwright && npx playwright install chromium
//   npm run screenshots              (or: node scripts/screenshots.mjs [outDir])
//
// The Pi sign-in, the payment and every league player are simulated. Nothing here talks to Pi Network.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as sudoku from '../shared/sudoku.js';
import { seedDemoPlayers } from './seed-demo.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(process.argv[2] || join(ROOT, 'docs', 'screenshots'));
const PORT = Number(process.env.SHOTS_PORT || 8099);
const BASE = `http://127.0.0.1:${PORT}`;
const log = (...a) => console.log(...a);

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  console.error('Playwright is not installed. Run: npm i -D playwright && npx playwright install chromium');
  process.exit(1);
}

async function runFlow() {
    const browser = await chromium.launch();
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'fa-IR' });
    // Screenshots show the real UI: hide the "interactive demo" strip that mock mode adds on top.
    await ctx.addInitScript(() => {
      document.addEventListener('DOMContentLoaded', () => {
        const s = document.createElement('style');
        s.textContent = '.demo-banner{display:none!important}';
        document.head.append(s);
      });
    });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
    // "full" = grow the viewport to the page height (a fullPage capture would paint the fixed tab bar mid-page).
    const shot = async (name, full = false) => {
      if (full) {
        const hgt = await page.evaluate(() => Math.ceil(document.documentElement.scrollHeight));
        if (hgt > 844) { await page.setViewportSize({ width: 390, height: hgt }); await page.waitForTimeout(300); }
      }
      await page.screenshot({ path: `${OUT}/${name}.png` });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(150);
    };
    const step = async (name, fn) => { try { await fn(); log('ok  ', name); } catch (e) { log('FAIL', name, String(e.message).split('\n')[0]); } };
    const settle = (ms = 350) => page.waitForTimeout(ms);

    const readPuzzle = () => page.evaluate(() => [...document.querySelectorAll('.board .cell')].map((c) => (c.classList.contains('given') ? c.textContent.trim() : '0')).join(''));
    async function fill(kind, puzzle, count) {
      const sol = sudoku.solve(puzzle, kind, { limit: 1 }).solution;
      const empties = [...puzzle].map((c, i) => (c === '0' ? i : -1)).filter((i) => i >= 0);
      const take = count == null ? empties : empties.slice(0, count);
      for (const i of take) {
        await page.locator('.board .cell').nth(i).click();
        await page.locator('.pad button').nth(sol[i] - 1).click();
      }
      return { sol, empties, take };
    }

    await step('landing', async () => {
      await page.goto(BASE + '/?mockuser=demo_pioneer');
      await page.waitForSelector('.hero');
      await settle();
      await shot('01-landing-fa');
    });
    await step('sign in', async () => {
      await page.click('.hero button.btn.primary');
      await page.waitForSelector('.puzzle-card');
      await settle();
      await shot('02-home-fa-new', true);
    });
    await step('mini mid-game', async () => {
      await page.click('a.puzzle-card[href="#/play/mini"]');
      await page.waitForSelector('.board .cell');
      await settle();
      const puzzle = await readPuzzle();
      const { sol, empties } = await fill('mini', puzzle, 11);
      // pencil notes on two cells
      await page.locator('.tools .tool').nth(2).click();
      for (const i of [empties[13], empties[14]]) {
        await page.locator('.board .cell').nth(i).click();
        for (const d of [2, 5, 6]) await page.locator('.pad button').nth(d - 1).click();
      }
      await page.locator('.tools .tool').nth(2).click();
      // one hint (amber digit)
      await page.locator('.board .cell').nth(empties[11]).click();
      await page.locator('.tools .tool').nth(3).click();
      await settle(500);
      await page.locator('.board .cell').nth(empties[12]).click();
      await settle();
      await shot('03-play-mini-fa');
      // finish
      for (const i of empties.slice(11)) {
        const cls = await page.locator('.board .cell').nth(i).getAttribute('class');
        if (cls.includes('hint')) continue;
        await page.locator('.board .cell').nth(i).click();
        await page.locator('.pad button').nth(sol[i] - 1).click();
      }
      await page.waitForSelector('.sheet');
      await settle(500);
      await shot('04-solved-fa');
      await page.locator('.sheet .actions .btn').nth(2).click();
      await page.waitForSelector('.puzzle-card');
    });
    await step('classic mid-game', async () => {
      await page.click('a.puzzle-card[href="#/play/classic"]');
      await page.waitForSelector('.board .cell');
      await settle();
      const puzzle = await readPuzzle();
      const { empties } = await fill('classic', puzzle, 26);
      await page.locator('.tools .tool').nth(2).click();
      for (const i of [empties[27], empties[28], empties[30]]) {
        await page.locator('.board .cell').nth(i).click();
        for (const d of [1, 4, 7, 9]) await page.locator('.pad button').nth(d - 1).click();
      }
      await page.locator('.tools .tool').nth(2).click();
      await page.locator('.board .cell').nth(empties[26]).click();
      await settle();
      await shot('05-play-classic-fa');
      // finish through the API so the league has both results
      await page.evaluate(async (solution) => {
        const token = localStorage.getItem('gl:token');
        const h = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token };
        const s = await (await fetch('/api/play/start', { method: 'POST', headers: h, body: JSON.stringify({ kind: 'classic' }) })).json();
        await fetch('/api/play/submit', { method: 'POST', headers: h, body: JSON.stringify({ kind: 'classic', day: s.day, grid: solution }) });
      }, sudoku.solve(puzzle, 'classic', { limit: 1 }).solution.join(''));
    });
    await step('home solved', async () => {
      await page.evaluate(() => { location.hash = '#/'; location.reload(); });
      await page.waitForSelector('.puzzle-card');
      await settle(600);
      await shot('06-home-fa-solved', true);
    });
    await step('league', async () => {
      await page.click('.tabbar a:nth-child(2)');
      await page.waitForSelector('.list .item');
      await settle();
      await shot('07-league-fa', true);
      await page.locator('.seg button').nth(2).click();
      await page.waitForSelector('.list .item');
      await settle();
      await shot('08-board-classic-fa', true);
    });
    await step('store + payment', async () => {
      await page.click('.tabbar a:nth-child(3)');
      await page.waitForSelector('.shop-item');
      await settle();
      await shot('09-store-fa', true);
      await page.locator('.shop-item .btn.primary').first().click();
      await page.waitForSelector('#mock-pay');
      await settle();
      await shot('10-pay-dialog-fa');
      await page.click('#mock-pay');
      await page.waitForSelector('.toast');
      await settle(500);
      await shot('11-store-after-fa');
    });
    await step('profile', async () => {
      await page.click('.tabbar a:nth-child(4)');
      await page.waitForSelector('.stats');
      await settle();
      await shot('12-profile-fa', true);
    });
    await step('english + light theme', async () => {
      await page.selectOption('#lang', 'en');
      await settle(500);
      await page.selectOption('#theme', 'light');
      await settle(400);
      await page.click('.tabbar a:nth-child(1)');
      await page.waitForSelector('.puzzle-card');
      await settle(500);
      await shot('13-home-en-light', true);
    });
    await step('practice', async () => {
      await page.evaluate(() => { location.hash = '#/practice/mini'; });
      await page.waitForSelector('.board .cell');
      await settle(600);
      await shot('14-practice-en-light');
    });
    await step('buy aurora theme + show it', async () => {
      await page.evaluate(() => { location.hash = '#/store'; });
      await page.waitForSelector('.shop-item');
      await settle();
      await page.locator('.shop-item .btn.primary').nth(2).click();
      await page.waitForSelector('#mock-pay');
      await page.click('#mock-pay');
      await page.waitForSelector('.toast');
      await settle(600);
      await page.evaluate(() => { location.hash = '#/me'; });
      await page.waitForSelector('#theme');
      await page.selectOption('#theme', 'aurora');
      await page.selectOption('#lang', 'fa');
      await settle(600);
      await page.evaluate(() => { location.hash = '#/'; });
      await page.waitForSelector('.puzzle-card');
      await settle(900);
      await shot('15-home-fa-aurora', true);
      await page.evaluate(() => { location.hash = '#/league'; });
      await page.waitForSelector('.list .item');
      await settle(700);
      await shot('16-league-fa-aurora', true);
    });
    log('console/page errors:', errors.length ? errors.slice(0, 8) : 'none');
    await browser.close();
}

// ---------------------------------------------------------------- orchestration
const tmp = mkdtempSync(join(tmpdir(), 'gridleague-shots-'));
const dbPath = join(tmp, 'shots.db');
mkdirSync(OUT, { recursive: true });
const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.js')], {
  cwd: ROOT,
  env: { ...process.env, NODE_ENV: 'development', MOCK_PI: '1', PORT: String(PORT), DB_PATH: dbPath },
  stdio: 'ignore',
});
let failed = false;
try {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`${BASE}/healthz`)).ok) break;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  log('seeded', await seedDemoPlayers({ base: BASE, dbPath }), 'sample players');
  await runFlow();
  log('screenshots saved to', OUT);
} catch (err) {
  failed = true;
  console.error(err);
} finally {
  server.kill();
  rmSync(tmp, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
