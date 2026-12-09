// Browser smoke test: walks every screen on a phone and a tablet viewport and fails on console
// errors. Needs Playwright (not a project dependency). Start a server first, then:
//   node e2e/smoke.mjs http://localhost:8080/ [screenshotDir]
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright'); // global install is fine (uses NODE_PATH)

const BASE = process.argv[2] || 'http://localhost:8080/';
const SHOTS = process.argv[3];
const VIEWPORTS = { phone: { width: 360, height: 760 }, tablet: { width: 820, height: 1180 } };
const errors = [];

async function run(name, viewport, gl) {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, hasTouch: true, locale: 'sw-KE' });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error' && !/fonts\.g|net::ERR|Failed to load resource/.test(m.text())) errors.push(`${name}: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  const shot = async (n) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}-${n}.png`, fullPage: true });
  const step = async (label, fn) => { try { await fn(); } catch (e) { errors.push(`${name} @ ${label}: ${e.message.split('\n')[0]}`); await shot(`ERR-${label.replace(/\W+/g, '_')}`); } };

  await page.goto(BASE); await page.waitForSelector('#phone');
  await shot('01-login');
  await step('login', async () => {
    await page.fill('#phone', gl.phone); await page.fill('#pin', gl.pin);
    await page.click('button[type=submit]');
    await page.waitForSelector('#code:visible');
    await page.fill('#code', gl.code); await page.click('button[type=submit]');
    await page.waitForSelector('.consent');
  });
  await shot('02-consent');
  await step('consent', async () => { await page.check('#c-data'); await page.click('.consent button[type=submit]'); await page.waitForSelector('.pl'); });
  await page.waitForTimeout(800);
  await shot('03-welcome');
  await step('mark done', async () => {
    await page.click('.pl-btn >> nth=0'); await page.waitForSelector('.sheet');
    await shot('04-mark');
    await page.click('.opt.st-done'); await page.fill('.sheet textarea', 'Imefanyika (majaribio)'); await page.click('.sheet-ft .btn-green');
    await page.waitForSelector('.pl.st-done');
  });
  await step('members', async () => { await page.click('a.tab[href="#/members"]'); await page.waitForSelector('.mcard'); await shot('05-members'); await page.click('.mcard-main >> nth=0'); await page.waitForSelector('.member-detail'); await shot('06-member'); await page.keyboard.press('Escape'); });
  await step('yield', async () => { await page.click('a.tab[href="#/yield"]'); await page.waitForSelector('.big-figure'); await shot('07-yield'); await page.click('.chip-btn:has-text("Pilipili")'); await page.waitForSelector('.ranked'); await page.click('.ranked button'); await page.waitForSelector('.harvest'); await shot('08-chilli'); await page.keyboard.press('Escape'); });
  await step('msaidizi off', async () => { await page.click('a.tab[href="#/msaidizi"]'); await page.waitForSelector('.soon'); await shot('09-msaidizi-soon'); });
  await step('trainings', async () => {
    await page.click('a.tab[href="#/trainings"]'); await page.waitForSelector('.crop-card'); await shot('10-trainings');
    await page.click('.crop-card >> nth=0'); await page.waitForSelector('.guide'); await shot('11-guide');
    await page.click('a:has-text("Fanya mtihani")'); await page.waitForSelector('.test');
    for (const fs of await page.$$('fieldset.q')) await (await fs.$('input')).check();
    await page.click('.test button[type=submit]'); await page.waitForSelector('.result'); await shot('12-test');
  });
  await step('report offline', async () => {
    await page.evaluate(() => window.__glapp.setDemoOffline(true));
    await page.goto(BASE + '#/reports/new'); await page.waitForSelector('.report-form');
    await page.fill('.report-form textarea', 'Swali la mfano kutoka kwa majaribio');
    await page.click('.report-form button[type=submit]'); await page.waitForSelector('.status-steps');
    await shot('13-report-saved');
    await page.evaluate(() => window.__glapp.setDemoOffline(false));
    await page.goto(BASE + '#/reports');
    await page.waitForFunction(() => document.querySelector('.thread .rs-sent, .thread .rs-seen'), null, { timeout: 8000 }).catch(() => {});
    await page.click('.thread >> nth=0');
    await page.waitForFunction(() => document.querySelectorAll('.status-steps li.done').length >= 2, null, { timeout: 8000 }).catch(async () => {
      await page.evaluate(() => window.__glapp.rerender()); await page.waitForFunction(() => document.querySelectorAll('.status-steps li.done').length >= 2, null, { timeout: 4000 });
    });
  });
  await page.evaluate(() => window.__glapp.setDemoOffline(false));
  await step('english', async () => { await page.click('.lang'); await page.goto(BASE + '#/home'); await page.waitForSelector('text=From your TA\'s plan'); await shot('14-english'); });
  await step('demo + flag', async () => {
    await page.goto(BASE + '#/demo'); await page.waitForSelector('.demo');
    if (await page.$('.demo input[type=password]')) { await page.fill('.demo input[type=password]', process.env.ADMIN_KEY || 'k'); await page.click('.demo .btn-sm'); }
    await page.waitForSelector('.demo table');
    await shot('15-demo');
    const box = page.locator('label.check:has-text("ai_advice_enabled") input'); await box.check();
    await page.waitForTimeout(500);
    await page.evaluate(() => window.__glapp.sync.syncAll()); await page.waitForTimeout(800);
    await page.goto(BASE + '#/msaidizi/problem'); await page.waitForSelector('.crop-grid'); await shot('16-advice');
    await page.evaluate(() => window.__glapp.api.call('admin.setFlag', { flag: 'ai_advice_enabled', value: false }, { admin: true }));
  });
  await browser.close();
}

const GLS = [{ phone: '0700000001', pin: '1234', code: '111111' }, { phone: '0700000003', pin: '3456', code: '333333' }];
let i = 0;
for (const [n, v] of Object.entries(VIEWPORTS)) await run(n, v, GLS[i++]);
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
console.log('smoke ok');
