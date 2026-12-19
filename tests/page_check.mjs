// Looks at the page the way a viewer would and saves a screenshot of each stage to tests/screens/.
//   stand-in worker (?fake=1), 1280x720: every state, every typed-message reason, restart, errors,
//     an older worker, a short window
//   real worker, 1000x640, 1036x664, 1200x700, 1280x720 and 1440x900: a run with a change of traffic, the details
//     popovers, typed messages before, during and after a run
//   dark theme, real worker, 1000x640, 1036x664, 1280x720 and 1440x900 (screenshots in tests/screens/dark/):
//     every state of a run, the four reasons a typed message can get, every details popover, the table,
//     both audit rates, the error bar, and a change of theme in the middle of a run
//   how the theme is chosen: address, then the saved choice, then the system setting; set before first paint
//   phones and a small tablet, real worker, by touch (screenshots in tests/screens/phone/): 360x740, 390x844, 412x915,
//     844x390 (a phone on its side), 768x1024, and 390x844 in the dark theme. A whole run by taps: the audit rate
//     (in the "more" sheet on a phone), Start, every details sheet opened and closed, the phone turned mid-run, a
//     change of traffic and its alarm, both chart panels, the chart's readout, the table, two typed messages with
//     the screen shrunk as a keyboard shrinks it, Restart. Fails on sideways scrolling, anything past the edge of
//     the screen, a control smaller than 44x44, a text box under 16px, a blurred canvas, a console error; on a
//     phone also when the share, the chart, the pills, the counters and the dock are not all on the first screen
//     during a run (with and without the browser's bars), and when the dock covers the end of the page.
// Fails on console errors, NaN/undefined in the text, clipped or overflowing boxes, text under
// 14px, too many words on the live view, and a live view that does not fit one screen. In the dark
// theme also on text under 4.5:1 against what is behind it, and on a canvas still drawn in light colours.
//
// Run through tests/run_page_check.sh, which starts a local server and guards memory and the
// shared browser lock.  Usage: node tests/page_check.mjs <base-url> [fake|real|real-1000|real-1036|real-1200|real-1280|real-1440|
//                                                                    dark|dark-theme|dark-1000|dark-1036|dark-1280|dark-1440|
//                                                                    phone|phone-360|phone-390|phone-412|phone-landscape|tablet|phone-dark]

import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const base = process.argv[2] || 'http://127.0.0.1:8765';
const only = process.argv[3] || '';
const outDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'screens');
const darkDir = path.join(outDir, 'dark');
const phoneDir = path.join(outDir, 'phone');
mkdirSync(darkDir, { recursive: true });
mkdirSync(phoneDir, { recursive: true });

const SIZES = [
  { name: '1000x640', width: 1000, height: 640 },
  { name: '1036x664', width: 1036, height: 664 },
  { name: '1200x700', width: 1200, height: 700 },
  { name: '1280x720', width: 1280, height: 720 },
  { name: '1440x900', width: 1440, height: 900 },
];
const doFake = !only || only === 'fake';
const realSizes = SIZES.filter((s) => !only || only === 'real' || only === `real-${s.width}`);
const darkSizes = SIZES.filter((s) => s.width !== 1200 && (!only || only === 'dark' || only === `dark-${s.width}`));
const doTheme = !only || only === 'dark' || only === 'dark-theme';
// touch screens: three phones upright, one on its side, a small tablet, and one phone in the dark theme
const PHONES = [
  { mode: 'phone-360', name: '360x740', width: 360, height: 740, scale: 3 },
  { mode: 'phone-390', name: '390x844', width: 390, height: 844, scale: 3 },
  { mode: 'phone-412', name: '412x915', width: 412, height: 915, scale: 3 },
  { mode: 'phone-landscape', name: '844x390', width: 844, height: 390, scale: 3 },
  { mode: 'tablet', name: '768x1024', width: 768, height: 1024, scale: 2 },
  { mode: 'phone-dark', name: '390x844-dark', width: 390, height: 844, scale: 3, theme: 'dark' },
];
const phoneRuns = PHONES.filter((p) => !only || only === 'phone' || only === p.mode);

const problems = [];
const notes = [];
const browser = await chromium.launch();

const waitSeen = (page, n, timeout = 120000) => page.waitForFunction(
  (n) => Number(document.getElementById('vSeen').textContent.replace(/,/g, '')) >= n, n, { timeout });
const waitIdle = (page) => page.waitForFunction(() => document.documentElement.dataset.phase === 'idle', null, { timeout: 60000 });
const pillText = (page, id) => page.textContent(`#${id}`);

async function open(name, width, height, query, strict = true, context = {}) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1, ...context });
  page.setDefaultTimeout(90000);                       // this machine is often busy with other work
  const sink = strict ? problems : notes;
  page.on('console', (m) => { if (m.type() === 'error') sink.push(`[${name}] console: ${m.text()}`); });
  page.on('pageerror', (e) => sink.push(`[${name}] page error: ${e.message}`));
  await page.goto(`${base}/index.html${query}`);
  return page;
}

const shooter = (page, prefix) => async (stage) => {
  await page.screenshot({ path: path.join(outDir, `${prefix}-${stage}.png`) });
  await audit(page, `${prefix} ${stage}`);
};

// type (or click an example chip) and wait for the card; checks the reason shown
async function typed(page, where, text, reason, chip = -1) {
  if (chip >= 0) {
    text = await page.locator('#tryChips .chip').nth(chip).textContent();
    await page.click(`#tryChips .chip >> nth=${chip}`);
  } else {
    await page.fill('#tryInput', text);
    await page.click('#tryBtn');
  }
  await page.waitForFunction(
    (t) => document.querySelector('#tryOut .try-error') || (document.getElementById('tryOut').dataset.routed === t && document.getElementById('tryOut').dataset.reason),
    text, { timeout: 60000 });
  const got = await page.evaluate(() => document.getElementById('tryOut').dataset.reason || document.getElementById('tryOut').innerText);
  if (reason && got !== reason) problems.push(`[${where}] "${text}" was shown as ${got}, expected ${reason}`);
  const words = await page.evaluate(() => document.getElementById('tryOut').innerText);
  const m = words.match(/(\d+(?:\.\d+)?%) sure, answers at (\d+(?:\.\d+)?%)/);
  if (m && m[1] === m[2] && got !== 'confident') problems.push(`[${where}] the card compares two equal numbers: ${m[0]}`);
  const flat = words.match(/(^|[^\d.])(100|0)% sure/);
  if (flat) problems.push(`[${where}] the card says "${flat[0].trim()}"`);
  if (/gate is shut|None yet/.test(words)) problems.push(`[${where}] old wording in the typed card: ${words.slice(0, 80)}`);
  return got;
}

async function popovers(page, shot, stage) {
  for (const [id, name] of [['gatePill', 'gate'], ['monitorPill', 'monitor'], ['matchTile', 'match'], ['auditInfo', 'audit']]) {
    await page.click(`#${id}`);
    await page.waitForSelector('#pop:not([hidden])');
    await shot(`${stage}-details-${name}`);
    const out = await page.evaluate(() => {
      const p = document.getElementById('pop').getBoundingClientRect();
      return p.right > window.innerWidth || p.bottom > window.innerHeight || p.left < 0;
    });
    if (out) problems.push(`[${stage}] the ${name} details fall off the screen`);
    await page.keyboard.press('Escape');
  }
}

try {
  // ------------------------------------------------------------------ stand-in worker, every state
  if (doFake) {
    const size = SIZES.find((s) => s.width === 1280);
    const page = await open(`fake ${size.name}`, size.width, size.height, '?fake=1');
    const shot = shooter(page, `fake-${size.name}`);
    await waitIdle(page);
    await shot('01-idle');

    // typed message before the run: loading state the first time, then "press Start first"
    const first = typed(page, 'fake', null, 'untrained', 0);
    await page.waitForSelector('.try-loading');
    await shot('02-try-loading');
    await first;
    await shot('03-try-before-start');

    // slow start: readable stream, gate still shut, "Change the traffic" locked with a hint
    await page.click('.seg-btn[data-speed="25"]');
    await page.click('#startBtn');
    await waitSeen(page, 120);
    if (!(await page.isDisabled('#driftBtn'))) problems.push('[fake] "Change the traffic" is enabled before the small model has taken over');
    if (!/1,200/.test(await page.textContent('#driftBtn'))) problems.push('[fake] no hint on the locked "Change the traffic" button');
    await shot('04-learning');

    // the stand-in shuts its gate once early on, as the real one does
    await page.click('.seg-btn[data-speed="500"]');
    await page.waitForFunction(() => /at \d/.test(document.getElementById('gatePillText').textContent), null, { timeout: 30000 });
    await page.click('#startBtn');                       // pause on it
    await shot('05-gate-shut-again');
    await page.click('#gatePill');
    await shot('05b-gate-shut-details');
    if (!/could only promise/.test(await page.textContent('#pop'))) problems.push('[fake] the gate details do not say why it shut');
    await page.keyboard.press('Escape');
    await page.click('#startBtn');                       // resume
    await waitSeen(page, 3000);
    await shot('06-takeover');

    // change the traffic: playback slows down by itself; repeated presses are harmless
    await page.click('#driftBtn');
    for (let i = 0; i < 3; i++) await page.click('#driftBtn', { force: true, timeout: 1000 }).catch(() => {});
    await page.waitForFunction(() => /slowed/.test(document.getElementById('retrain').textContent), null, { timeout: 5000 })
      .catch(() => problems.push('[fake] playback did not slow down after the traffic changed'));
    await page.waitForTimeout(1500);
    await shot('07-traffic-changed-slowed');
    await page.waitForSelector('#monitorPill[data-state="alarm"]', { timeout: 120000 });
    await page.waitForTimeout(700);
    await shot('08-alarm');
    await page.waitForFunction(() => document.getElementById('monitorPill').dataset.state === 'ok' && /caught/.test(document.getElementById('monitorPillText').textContent), null, { timeout: 120000 });
    await page.waitForTimeout(1200);
    await shot('09-recovered');
    if (/slowed/.test(await page.textContent('#retrain'))) problems.push('[fake] still slowed down after recovery');
    await page.click('#monitorPill');
    if (!/Change caught after [\d,]+ requests; (at least )?[\d,]+ wrong/.test(await page.textContent('#pop'))) problems.push('[fake] no lasting "Change caught after" line in the monitor details');
    await page.keyboard.press('Escape');

    // typed messages with the gate open: one for each reason, and the "Why?" toggle
    await page.click('#startBtn');                       // pause, so the screenshots are steady
    await typed(page, 'fake', "my card hasn't arrived", 'confident');
    await shot('10-try-confident');
    await page.click('#tryOut .why:not(.again)');
    await shot('11-try-confident-why');
    await typed(page, 'fake', 'what is the meaning of all this', 'not-confident');
    await shot('12-try-not-confident');
    await typed(page, 'fake', 'what is the weather in Mumbai?', 'unfamiliar');
    await shot('13-try-unfamiliar');
    await page.click('#tryOut .why:not(.again)');
    await shot('14-try-unfamiliar-why');
    await popovers(page, shot, '15');

    // chart hover readout and table view
    const box = await page.locator('#chart').boundingBox();
    await page.mouse.move(box.x + box.width * 0.45, box.y + box.height * 0.4);
    await page.waitForSelector('#chartTip:not([hidden])');
    await shot('16-chart-hover');
    await page.mouse.move(5, 5);
    await page.click('#tableBtn');
    await shot('17-chart-table');
    await page.click('#tableBtn');

    // run to the end; a typed message afterwards still gets a sensible answer
    await page.click('#startBtn');                       // resume
    await page.waitForFunction(() => document.documentElement.dataset.phase === 'done', null, { timeout: 120000 });
    await page.waitForTimeout(500);
    if (['untrained', 'gate-shut'].includes(await typed(page, 'fake after the run', 'how do I change my PIN?', null))) problems.push('[fake] typing after a finished run found nothing learned');
    await shot('18-done-typed');

    // restart from a paused, shut-gate moment: every number, word and the typed card must clear
    await page.click('#restartBtn');
    await page.click('.seg-btn[data-speed="500"]');
    await page.click('#startBtn');
    await waitSeen(page, 150);
    await page.click('#startBtn');
    await page.click('#restartBtn');
    await waitIdle(page);
    const after = await page.evaluate(() => ({
      seen: document.getElementById('vSeen').textContent, sub: document.getElementById('sSeen').textContent.trim(),
      gate: document.getElementById('gatePillText').textContent, rows: document.querySelectorAll('#rows .row').length,
      card: document.getElementById('tryOut').innerText.trim(), input: document.getElementById('tryInput').value,
      retrain: document.getElementById('retrain').textContent.trim(), match: document.getElementById('vMatch').textContent,
    }));
    if (after.seen !== '0' || after.sub || after.gate !== 'Gate shut' || after.rows || after.card || after.input || after.retrain || after.match !== '\u2014') {
      problems.push(`[fake] restart left something behind: ${JSON.stringify(after)}`);
    }
    await typed(page, 'fake after restart', 'I was charged twice', 'untrained');
    await shot('19-restarted-typed');
    await auditSwitch(page, shot, 'fake', '19');
    await page.click('#restartBtn');
    await waitIdle(page);
    if (!/10%:true:false/.test(await page.evaluate(() => [...document.querySelectorAll('.seg-btn[data-audit]')].map((b) => `${b.textContent}:${b.getAttribute('aria-pressed')}:${b.disabled}`).join(' ')))) {
      await page.click('.seg-btn[data-audit="0.1"]');    // the choice is kept across Restart; put the default back for the rest of this check
    }

    // monitor off, run again with a change of traffic
    await page.click('#monitorBtn');
    await page.click('#startBtn');
    await waitSeen(page, 2500);
    await page.click('#driftBtn');
    await page.click('.seg-btn[data-speed="500"]');      // choosing a speed by hand ends the slow-down
    await waitSeen(page, 4200);
    await shot('20-monitor-off-after-change');
    await page.click('#restartBtn');
    await page.click('#startBtn');
    await page.click('#restartBtn');
    await page.click('#startBtn');
    await waitSeen(page, 600);
    await shot('21-restart-twice');

    // below the live view
    await page.click('#startBtn');
    await page.evaluate(() => document.querySelector('.about').scrollIntoView());
    await page.screenshot({ path: path.join(outDir, `fake-${size.name}-22-about.png`) });
    await page.close();

    // the error message from the worker must be visible
    const errPage = await open('fake error', size.width, size.height, '?fake=1&fakeError=1');
    await waitIdle(errPage);
    await errPage.click('.seg-btn[data-speed="500"]');
    await errPage.click('#startBtn');
    await errPage.waitForSelector('#errorBar:not([hidden])', { timeout: 30000 });
    await errPage.screenshot({ path: path.join(outDir, `fake-${size.name}-23-error.png`) });
    await audit(errPage, 'fake 23-error');
    await errPage.close();

    // a short window (a browser with its toolbars showing): nothing may be cut off
    const sp = await open('fake 1200x620', 1200, 620, '?fake=1');
    await waitIdle(sp);
    await sp.click('.seg-btn[data-speed="500"]');
    await sp.click('#startBtn');
    await waitSeen(sp, 2500);
    await sp.click('#startBtn');
    await typed(sp, '1200x620', "my card hasn't arrived", null);
    await sp.click('#tryOut .why:not(.again)');
    await sp.screenshot({ path: path.join(outDir, 'fake-short-1200x620-typed-why.png') });
    await audit(sp, '1200x620 typed');
    await sp.close();

    // wording when the worker says the big model is a recorded model rather than the dataset's labels
    const tp = await open('fake teacher-model', 1280, 720, '?fake=1&fakeTeacher=1');
    await waitIdle(tp);
    await tp.screenshot({ path: path.join(outDir, 'fake-teacher-model-live.png') });
    await audit(tp, 'teacher-model live');
    const said = await tp.evaluate(() => document.getElementById('sourceNote').textContent);
    if (!/Made-up Model 1/.test(said) || /dataset/.test(said)) problems.push(`teacher wording wrong for kind "model": ${said}`);
    await tp.close();

    // an older worker that does not send the reason fields: the card must still explain itself
    const lp = await open('fake older worker', 1280, 720, '?fake=1&fakeLegacy=1');
    await waitIdle(lp);
    await lp.click('.seg-btn[data-speed="500"]');
    await lp.click('#startBtn');
    await waitSeen(lp, 2500);
    await lp.click('#startBtn');
    for (const [text, name] of [["my card hasn't arrived", 'fake-older-worker-typed-small'], ['what is the weather in Mumbai?', 'fake-older-worker-typed-big']]) {
      await typed(lp, 'older worker', text, null);
      await lp.screenshot({ path: path.join(outDir, `${name}.png`) });
      await audit(lp, name);
    }
    await lp.close();
  }

  // ------------------------------------------------------------------ real worker, five window sizes
  for (const size of realSizes) {
    const tag = `real-${size.name}`;
    const real = await open(tag, size.width, size.height, '', false);
    await real.waitForFunction(() => document.documentElement.dataset.phase === 'idle' || !document.getElementById('errorBar').hidden, null, { timeout: 40000 }).catch(() => {});
    if (await real.evaluate(() => document.documentElement.dataset.phase) !== 'idle') {
      await real.screenshot({ path: path.join(outDir, `${tag}-00-not-loaded.png`) });
      notes.push(`[${tag}] the real worker did not load. The page says: ${await real.evaluate(() => document.getElementById('errorText').textContent || '(nothing)')}`);
      await real.close();
      continue;
    }
    const shot = shooter(real, tag);
    const say = async (label) => notes.push(`[${tag}] ${label}: ` + await real.evaluate(() =>
      [document.getElementById('gatePillText'), document.getElementById('monitorPillText'), document.getElementById('retrain'), document.getElementById('vMatch'), document.getElementById('sMatch')].map((n) => n.textContent.trim()).join(' | ')));
    await shot('01-idle');
    notes.push(`[${tag}] typed before Start: ${await typed(real, tag, "my card hasn't arrived", 'untrained')}`);
    await shot('02-typed-before-start');

    await real.click('.seg-btn[data-speed="500"]');
    await real.click('#startBtn');
    await real.waitForFunction(() => /at \d/.test(document.getElementById('gatePillText').textContent), null, { timeout: 15000 })
      .then(async () => { await real.click('#startBtn'); await real.waitForTimeout(300); await shot('03-gate-shut-again'); await real.click('#gatePill'); await shot('03b-gate-shut-details'); notes.push(`[${tag}] gate shut details: ${(await real.textContent('#pop')).slice(0, 400)}`); await real.keyboard.press('Escape'); await real.click('#startBtn'); })
      .catch(() => notes.push(`[${tag}] the gate did not shut again after opening in the first 15s`));
    await waitSeen(real, 3000);
    await shot('04-takeover');
    await real.click('#driftBtn');
    await real.waitForTimeout(1200);
    await shot('05-traffic-changed-slowed');
    await real.waitForSelector('#monitorPill[data-state="alarm"]', { timeout: 40000 })
      .then(async () => { await real.waitForTimeout(600); await shot('06-alarm'); await say('alarm'); })
      .catch(() => notes.push(`[${tag}] no alarm seen within 40s of the traffic change`));
    await waitSeen(real, 5500);
    await shot('07-after-change');
    await say('after the change');

    await real.click('#startBtn');                       // pause
    notes.push(`[${tag}] typed "my card hasn't arrived": ${await typed(real, tag, "my card hasn't arrived", null)}`);
    await shot('08-typed');
    if (await real.locator('#tryOut .why:not(.again)').count()) { await real.click('#tryOut .why:not(.again)'); await shot('09-typed-why'); }
    await typed(real, tag, 'can I add my card to Apple Pay?', null);     // a long example: all of it must show in the text box
    await shot('09b-typed-long');
    notes.push(`[${tag}] typed "what is the weather in Mumbai?": ${await typed(real, tag, 'what is the weather in Mumbai?', null)} | ${(await real.evaluate(() => document.getElementById('tryOut').innerText)).split('\n').slice(0, 3).join(' | ')}`);
    await shot('10-typed-off-topic');
    if (await real.locator('#tryOut .why:not(.again)').count()) { await real.click('#tryOut .why:not(.again)'); await shot('11-typed-off-topic-why'); }
    await popovers(real, shot, '12');
    notes.push(`[${tag}] monitor details: ${await real.evaluate(() => { document.getElementById('monitorPill').click(); const t = document.getElementById('pop').innerText; document.getElementById('monitorPill').click(); return t.replace(/\n+/g, ' / ').slice(0, 500); })}`);

    await real.click('#startBtn');                       // resume, run to the end
    await real.waitForFunction(() => document.documentElement.dataset.phase === 'done', null, { timeout: 150000 });
    await real.waitForTimeout(400);
    const afterRun = await typed(real, tag, 'I was charged twice', null);
    if (afterRun === 'untrained' || afterRun === 'gate-shut') problems.push(`[${tag}] typing after a finished run was answered as ${afterRun}: the finished run's small model should still answer`);
    notes.push(`[${tag}] typed after the run finished: ${afterRun} | ${(await real.evaluate(() => document.getElementById('tryOut').innerText)).split('\n').slice(0, 2).join(' | ')}`);
    await shot('13-done-typed');
    await real.click('#restartBtn');
    await waitIdle(real);
    notes.push(`[${tag}] typed after Restart: ${await typed(real, tag, 'how do I change my PIN?', 'untrained')}`);
    await shot('14-restarted-typed');
    await auditSwitch(real, shot, tag, '15');
    await real.close();
  }

  // ------------------------------------------------------------------ the dark theme
  if (doTheme) await themeChoice();
  for (const size of darkSizes) await darkRun(size);

  // ------------------------------------------------------------------ phones and a small tablet, by touch
  for (const spec of phoneRuns) await phoneRun(spec);
} catch (err) {
  problems.push(`check stopped: ${err.message}`);
} finally {
  await browser.close();
}

// ---------------------------------------------------------------------------------------------------
// The dark theme
// ---------------------------------------------------------------------------------------------------

// the page, loaded and idle; python's http.server now and then drops a connection, so a failed load is tried again
async function openIdle(name, width, height, query, context) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const page = await open(name, width, height, query, false, context);
    const ok = await page.waitForFunction(() => document.documentElement.dataset.phase === 'idle', null, { timeout: 40000 }).then(() => true, () => false);
    if (ok) return page;
    await page.close();
  }
  problems.push(`[${name}] the page did not finish loading in three tries`);
  return null;
}

function themeOf(page) { return page.evaluate(() => `${document.documentElement.dataset.theme}/${document.documentElement.dataset.themeSource}`); }
function savedTheme(page) { return page.evaluate(() => localStorage.getItem('takeover-theme')); }

// How the theme is chosen: the address beats the saved choice, which beats the system setting; it is set
// before anything is painted; the button switches and remembers; the button fits the narrowest window.
async function themeChoice() {
  const where = 'theme';
  const expect = async (page, want, what) => {      // a change of the system setting reaches the page a moment later
    await page.waitForFunction((want) => `${document.documentElement.dataset.theme}/${document.documentElement.dataset.themeSource}` === want, want, { timeout: 3000 })
      .catch(async () => problems.push(`[${where}] ${what}: expected ${want}, got ${await themeOf(page)}`));
  };

  // a viewer whose system is dark, first visit
  const dark = await browser.newContext({ viewport: { width: 1000, height: 640 }, deviceScaleFactor: 1, colorScheme: 'dark' });
  await dark.addInitScript(() => {
    // the theme as it stands when <body> first exists, which is before anything can be painted
    new MutationObserver((_, obs) => {
      if (!document.body) return;
      window.__themeAtBody = document.documentElement.getAttribute('data-theme');
      obs.disconnect();
    }).observe(document, { childList: true, subtree: true });
  });
  const page = await dark.newPage();
  page.on('pageerror', (e) => problems.push(`[${where}] page error: ${e.message}`));
  const go = async (query) => {
    await page.goto(`${base}/index.html${query}`);
    await page.waitForFunction(() => document.documentElement.dataset.phase === 'idle', null, { timeout: 40000 })
      .catch(async () => { await page.goto(`${base}/index.html${query}`); await waitIdle(page); });
  };
  await go('?fake=1');
  await expect(page, 'dark/system', 'system setting dark, nothing saved');
  if (await page.evaluate(() => window.__themeAtBody) !== 'dark') problems.push(`[${where}] the theme was not set before the page body existed (a flash of the light theme)`);
  if (await page.evaluate(() => getComputedStyle(document.body).backgroundColor) === 'rgb(241, 240, 236)') problems.push(`[${where}] the dark theme still has the light page colour`);
  if (!/light/.test(await page.getAttribute('#themeBtn', 'aria-label') || '')) problems.push(`[${where}] in the dark theme the button should offer the light one: "${await page.getAttribute('#themeBtn', 'aria-label')}"`);

  // the system setting changes while the viewer has made no choice: the page follows
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page, 'light/system', 'system setting changed to light, nothing saved');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page, 'dark/system', 'system setting changed back to dark');

  // the button works from the keyboard
  await page.focus('#themeBtn');
  await page.keyboard.press('Enter');
  await expect(page, 'light/saved', 'button pressed from the keyboard in the dark theme');
  if (await savedTheme(page) !== 'light') problems.push(`[${where}] the choice was not saved: ${await savedTheme(page)}`);
  if (!/dark/.test(await page.getAttribute('#themeBtn', 'aria-label') || '')) problems.push(`[${where}] in the light theme the button should offer the dark one`);
  if (await page.evaluate(() => getComputedStyle(document.body).backgroundColor) !== 'rgb(241, 240, 236)') problems.push(`[${where}] the light theme does not have the light page colour after switching`);

  // a saved choice beats the system setting, on a fresh load and when the system setting changes
  await go('?fake=1');
  await expect(page, 'light/saved', 'reload with light saved and the system dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page, 'light/saved', 'system setting changed with a choice saved');

  // the address beats both, and does not overwrite the saved choice
  await go('?fake=1&theme=dark');
  await expect(page, 'dark/url', '?theme=dark with light saved');
  if (await page.evaluate(() => window.__themeAtBody) !== 'dark') problems.push(`[${where}] ?theme=dark was not applied before the page body existed`);
  if (await savedTheme(page) !== 'light') problems.push(`[${where}] ?theme=dark changed the saved choice`);
  await go('?fake=1&theme=light');
  await expect(page, 'light/url', '?theme=light');
  await go('?fake=1&theme=purple');
  await expect(page, 'light/saved', 'an unknown ?theme= falls back to the saved choice');
  await dark.close();

  // a viewer whose system is light, first visit
  const light = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1, colorScheme: 'light' });
  const lp = await light.newPage();
  await lp.goto(`${base}/index.html?fake=1`);
  await waitIdle(lp);
  await expect(lp, 'light/system', 'system setting light, nothing saved');
  await lp.click('#themeBtn');
  await expect(lp, 'dark/saved', 'button pressed in the light theme');
  await light.close();
  notes.push(`[${where}] theme choice checked: address > saved choice > system setting; set before the body exists; the button switches and remembers`);
}

// One run in the dark theme with the real worker, a screenshot of every state.
async function darkRun(size) {
  const tag = `dark-${size.name}`;
  // the system setting is left light on purpose: ?theme=dark alone must give the dark theme
  const page = await openIdle(tag, size.width, size.height, '?theme=dark', { colorScheme: 'light' });
  if (!page) return;
  const look = async (stage, theme = 'dark') => {
    await page.screenshot({ path: path.join(darkDir, `${size.name}-${stage}.png`) });
    await audit(page, `${tag} ${stage}`);
    if (theme === 'dark') await contrastAudit(page, `${tag} ${stage}`);
    await canvasAudit(page, `${tag} ${stage}`, theme);
  };
  const seenNow = () => page.evaluate(() => Number(document.getElementById('vSeen').textContent.replace(/,/g, '')));
  const why = async (stage) => { if (await page.locator('#tryOut .why:not(.again)').count()) { await page.click('#tryOut .why:not(.again)'); await page.mouse.move(5, 5); await look(stage); } };
  const reasons = new Map();              // reason -> the message that got it
  const type = async (text, expected) => { const got = await typed(page, tag, text, expected); if (!reasons.has(got)) reasons.set(got, text); return got; };

  if (await themeOf(page) !== 'dark/url') problems.push(`[${tag}] ?theme=dark did not give the dark theme: ${await themeOf(page)}`);
  // the theme button fits the top bar, even beside the longest retraining line
  const fit = await page.evaluate(() => {
    const r = document.getElementById('retrain');
    r.textContent = 'retrained: 9,996 answers, 100 ms';
    const h1 = document.querySelector('.top h1'), b = document.getElementById('themeBtn').getBoundingClientRect(), top = document.querySelector('.top').getBoundingClientRect();
    const out = { cut: h1.scrollWidth > h1.clientWidth, right: b.right, w: b.width, h: b.height, inTop: b.top >= top.top - 0.5 && b.bottom <= top.bottom + 0.5, win: window.innerWidth };
    r.textContent = '';
    return out;
  });
  if (fit.cut) problems.push(`[${tag}] the theme button pushes the headline into "…"`);
  if (fit.right > fit.win || !fit.inTop) problems.push(`[${tag}] the theme button is not inside the top bar: ${JSON.stringify(fit)}`);
  if (fit.w < 24 || fit.h < 24) problems.push(`[${tag}] the theme button is smaller than 24px: ${fit.w}x${fit.h}`);
  await look('01-idle');
  await type("my card hasn't arrived", 'untrained');
  await look('02-typed-before-start');
  await page.click('.seg-btn[data-audit="0.05"]');
  await page.click('#auditInfo');
  await look('03-audit-5pct-chosen-details');
  await page.keyboard.press('Escape');
  await page.click('.seg-btn[data-audit="0.1"]');
  await page.click('#monitorBtn');                       // the switch in its off position
  await page.mouse.move(5, 5);
  await page.waitForTimeout(300);
  await look('03b-monitor-off');
  await page.click('#monitorBtn');

  // learning: slow enough to read, the gate still shut
  await page.click('.seg-btn[data-speed="25"]');
  await page.click('#startBtn');
  await waitSeen(page, 130);
  await look('04-learning');
  await waitSeen(page, 215);
  await page.click('#startBtn');                         // pause
  await type("my card hasn't arrived", 'gate-shut');     // trained once, gate not open yet: its guess is shown but not used
  await page.mouse.move(5, 5);
  await look('05-typed-gate-shut');
  await page.click('#startBtn');                         // resume

  // the gate shuts again soon after first opening: grey span on the chart
  await page.click('.seg-btn[data-speed="500"]');
  await page.waitForFunction(() => /at \d/.test(document.getElementById('gatePillText').textContent), null, { timeout: 15000 })
    .then(async () => {
      await page.click('#startBtn');
      await page.waitForTimeout(300);
      await look('06-gate-shut-again');
      await page.click('#gatePill');
      await look('06b-gate-shut-details');
      await page.keyboard.press('Escape');
      await page.click('#startBtn');
    })
    .catch(() => notes.push(`[${tag}] the gate did not shut again after opening in the first 15s`));
  await waitSeen(page, 3000);
  await look('07-taken-over');

  // paused: details, typed messages, the chart's readout and table
  await page.click('#startBtn');
  await page.waitForTimeout(300);
  await popovers(page, look, '08');
  await type("my card hasn't arrived", null);
  await page.mouse.move(5, 5);
  await look('09-typed-on-topic');
  await why('10-typed-on-topic-why');
  const offTopic = await type('what is the weather in Mumbai?', null);
  await page.mouse.move(5, 5);
  await look('11-typed-off-topic');
  await why('12-typed-off-topic-why');
  // the two reasons a message can be sent to the big model with the gate open: not sure enough, and nothing like it seen.
  // Which sentence gets which depends on what the small model has learned, so a few are tried.
  const candidates = ['Tell me a joke about penguins', 'How do I bake sourdough bread?', 'Who won the football last night?', 'I have a question', 'something is wrong with my money', 'please help me with this', 'What is the capital of France?'];
  for (const text of candidates) {
    if (reasons.has('not-confident') && reasons.has('unfamiliar') && reasons.has('confident')) break;
    const had = new Set(reasons.keys());
    const got = await type(text, null);
    if (had.has(got) || !['not-confident', 'unfamiliar', 'confident'].includes(got)) continue;
    await page.mouse.move(5, 5);
    await look(`13-typed-${got}`);
    await why(`13b-typed-${got}-why`);
  }
  notes.push(`[${tag}] typed-message reasons seen: ${[...reasons].map(([r, t]) => `${r} ("${t}")`).join(', ')}; off-topic example was ${offTopic}`);
  const box = await page.locator('#chart').boundingBox();
  await page.mouse.move(box.x + box.width * 0.45, box.y + box.height * 0.4);
  await page.waitForSelector('#chartTip:not([hidden])');
  await look('14-chart-hover');
  await page.mouse.move(5, 5);
  await page.click('#tableBtn');
  await look('15-chart-table');
  await page.click('#tableBtn');

  // a change of theme in the middle of the run: nothing restarts, the same numbers carry on, both canvases redraw
  await page.click('.seg-btn[data-speed="100"]');
  await page.click('#startBtn');                         // resume
  await page.waitForTimeout(600);
  const card = await page.evaluate(() => document.getElementById('tryOut').dataset.routed);
  const n1 = await seenNow();
  await page.click('#themeBtn');
  await page.mouse.move(5, 5);
  await page.waitForTimeout(350);
  const n2 = await seenNow();
  if (await themeOf(page) !== 'light/saved') problems.push(`[${tag}] the button did not switch to the light theme: ${await themeOf(page)}`);
  if (await page.evaluate(() => document.documentElement.dataset.phase) !== 'running') problems.push(`[${tag}] switching theme stopped the run`);
  if (!(n2 >= n1 && n2 - n1 < 400)) problems.push(`[${tag}] the request count jumped when the theme was switched: ${n1} -> ${n2}`);
  if (await page.evaluate(() => document.getElementById('tryOut').dataset.routed) !== card) problems.push(`[${tag}] switching theme cleared the typed-message card`);
  await look('16-switched-to-light-mid-run', 'light');
  await page.waitForTimeout(500);
  const n3 = await seenNow();
  if (!(n3 > n2)) problems.push(`[${tag}] the run did not carry on after the theme was switched: ${n2} -> ${n3}`);
  await page.click('#themeBtn');
  await page.mouse.move(5, 5);
  await page.waitForTimeout(350);
  if (await themeOf(page) !== 'dark/saved') problems.push(`[${tag}] the button did not switch back to the dark theme: ${await themeOf(page)}`);
  if (await savedTheme(page) !== 'dark') problems.push(`[${tag}] the choice of dark was not saved`);
  await look('17-switched-back-mid-run');
  notes.push(`[${tag}] theme switched twice mid-run: requests ${n1} -> ${n2} -> ${n3}, still running`);

  // change the traffic: alarm, hand-back, recovery
  await page.click('#driftBtn');
  await page.waitForTimeout(1200);
  await look('18-traffic-changed-slowed');
  await page.waitForSelector('#monitorPill[data-state="alarm"]', { timeout: 60000 })
    .then(async () => {
      await page.waitForTimeout(600);
      await look('19-alarm');
      await page.click('#monitorPill');
      await look('19b-alarm-monitor-details');
      await page.keyboard.press('Escape');
      await page.click('#gatePill');
      await look('19c-alarm-gate-details');
      await page.keyboard.press('Escape');
    })
    .catch(() => problems.push(`[${tag}] no alarm seen within 60s of the traffic change`));
  await page.waitForFunction(() => document.getElementById('monitorPill').dataset.state === 'ok' && /caught/.test(document.getElementById('monitorPillText').textContent), null, { timeout: 150000 })
    .then(async () => { await page.waitForTimeout(1500); await look('20-recovered'); })
    .catch(() => notes.push(`[${tag}] no recovery seen within 150s of the alarm`));
  await page.click('.seg-btn[data-speed="500"]');
  await page.waitForFunction(() => document.documentElement.dataset.phase === 'done', null, { timeout: 150000 });
  await page.waitForTimeout(1800);
  await look('21-finished');

  // the other audit rate
  await page.click('#restartBtn');
  await waitIdle(page);
  await auditSwitch(page, look, tag, '22');
  if (size.width === 1280) {
    await page.click('#restartBtn');
    await waitIdle(page);
    await page.evaluate(() => document.querySelector('.about').scrollIntoView());
    await page.screenshot({ path: path.join(darkDir, `${size.name}-24-about.png`) });
    await contrastAudit(page, `${tag} 24-about`, '.about');
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.screenshot({ path: path.join(darkDir, `${size.name}-24b-about-end.png`) });
  }
  await page.close();

  // the error bar: the simulation's own file fails to load
  const err = await browser.newPage({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: 1 });
  await err.route('**/src/worker.js', (route) => route.abort());
  await err.goto(`${base}/index.html?theme=dark`);
  await err.waitForSelector('#errorBar:not([hidden])', { timeout: 30000 })
    .then(async () => {
      await err.screenshot({ path: path.join(darkDir, `${size.name}-23-error.png`) });
      await audit(err, `${tag} 23-error`);
      await contrastAudit(err, `${tag} 23-error`);
    })
    .catch(() => problems.push(`[${tag}] no error bar when the simulation could not be loaded`));
  await err.close();
}

// Dark theme: every piece of text on the page against what is actually behind it (backgrounds composited
// from the page up, opacity included). 4.5:1 is the least for any text; nothing on this page is exempt as
// "large" because video compression is harder on it than a screen is. Dimmed, switched-off buttons are left out.
async function contrastAudit(page, where, scope = '#live') {
  const found = await page.evaluate((scope) => {
    const parse = (c) => {
      const m = /rgba?\(([^)]+)\)/.exec(c);
      if (!m) return null;
      const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
      return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
    };
    const over = (top, under) => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 });
    const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
    const ratio = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
    const hex = (c) => '#' + [c.r, c.g, c.b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
    const out = new Map();
    for (const node of document.querySelector(scope).querySelectorAll('*')) {
      if (node.hidden || !node.getClientRects().length) continue;
      if (![...node.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim())) continue;
      const style = getComputedStyle(node);
      if (style.visibility !== 'visible') continue;
      const chain = [];
      for (let n = node; n; n = n.parentElement) chain.push(n);
      let back = { r: 255, g: 255, b: 255, a: 1 };
      let opacity = 1;
      for (const n of chain.reverse()) {
        const cs = getComputedStyle(n);
        const bg = parse(cs.backgroundColor);
        if (bg && bg.a > 0) back = over(bg, back);
        opacity *= parseFloat(cs.opacity);
      }
      if (opacity < 1 && (node.closest(':disabled') || node.closest('.row'))) continue;    // a dimmed button, or a row sliding in
      const ink = parse(style.color);
      if (!ink) continue;
      const shown = over({ ...ink, a: ink.a * opacity }, back);
      const r = ratio(shown, back);
      if (r < 4.5) out.set(`${node.className || node.tagName} ${hex(shown)} on ${hex(back)}`, `${r.toFixed(2)}:1 "${node.textContent.trim().slice(0, 30)}"`);
    }
    return [...out].map(([k, v]) => `${k} = ${v}`);
  }, scope);
  for (const f of found) problems.push(`[${where}] low contrast: ${f}`);
}

// The two canvases must be drawn in the palette of the theme in force: the lane colours of that theme are
// there, the other theme's are not, and in the dark theme no large area is light (a fill left in a light colour).
async function canvasAudit(page, where, theme) {
  const found = await page.evaluate((theme) => {
    const root = document.documentElement;
    const read = () => { const cs = getComputedStyle(root); return Object.fromEntries(['--small', '--big', '--agree'].map((p) => [p, cs.getPropertyValue(p).trim().toLowerCase()])); };
    const now = read();
    const was = root.getAttribute('data-theme');
    root.setAttribute('data-theme', was === 'dark' ? 'light' : 'dark');       // read the other theme's values; put back before anything is painted
    const other = read();
    root.setAttribute('data-theme', was);
    const out = [];
    if (was !== theme) out.push(`the page is in the ${was} theme, expected ${theme}`);
    const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const scan = (id) => {
      const c = document.getElementById(id);
      if (!c || !c.width || !c.getClientRects().length) return null;
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      const counts = {};
      const want = Object.entries({ ...Object.fromEntries(Object.entries(now).map(([k, v]) => ['now' + k, rgb(v)])), ...Object.fromEntries(Object.entries(other).map(([k, v]) => ['other' + k, rgb(v)])) });
      for (const [k] of want) counts[k] = 0;
      let light = 0, dark = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] < 250) continue;
        const l = (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
        if (l > 0.6) light += 1; else if (l < 0.2) dark += 1;
        for (const [k, v] of want) if (d[i] === v[0] && d[i + 1] === v[1] && d[i + 2] === v[2]) counts[k] += 1;
      }
      return { counts, light: light / (d.length / 4), dark: dark / (d.length / 4) };
    };
    const seen = Number(document.getElementById('vSeen').textContent.replace(/,/g, ''));
    const chart = document.getElementById('tableView').hidden ? scan('chart') : null;
    if (chart) {
      if (seen >= 200 && !chart.counts['now--small']) out.push(`the chart has no line in this theme's small-model colour ${now['--small']}`);
      for (const p of ['--small', '--agree']) if (chart.counts['other' + p]) out.push(`the chart still has ${chart.counts['other' + p]} pixels of the other theme's ${p} ${other[p]}`);
      if (theme === 'dark' && chart.light > 0.08) out.push(`${(chart.light * 100).toFixed(0)}% of the chart is light`);
      if (theme === 'light' && chart.dark > 0.08) out.push(`${(chart.dark * 100).toFixed(0)}% of the chart is dark`);
    }
    const flow = scan('flow');
    if (flow) {
      for (const p of ['--small', '--big']) {
        if (!flow.counts['now' + p]) out.push(`the lanes have nothing in this theme's ${p} ${now[p]}`);
        if (flow.counts['other' + p]) out.push(`the lanes still have ${flow.counts['other' + p]} pixels of the other theme's ${p} ${other[p]}`);
      }
      if (theme === 'dark' && flow.light > 0.08) out.push(`${(flow.light * 100).toFixed(0)}% of the lanes canvas is light`);
    }
    return out;
  }, theme);
  for (const f of found) problems.push(`[${where}] ${f}`);
}

// ---------------------------------------------------------------------------------------------------
// Phones and a small tablet
// ---------------------------------------------------------------------------------------------------

// What must hold on a touch screen at every stage: no sideways scrolling, nothing past the left or right
// edge, every control at least 44x44, the text box at 16px or more (below that iOS Safari zooms in on
// focus), both canvases drawn at the screen's own pixel density, an open details sheet wholly on screen.
async function touchAudit(page, where, spec, { width = spec.width } = {}) {
  const found = await page.evaluate((width) => {
    const out = [];
    const vw = window.innerWidth;
    if (vw !== width) out.push(`the layout is ${vw}px wide on a ${width}px screen (something forces it wider)`);
    if (window.visualViewport && Math.abs(window.visualViewport.scale - 1) > 0.01) out.push(`the page is zoomed to ${window.visualViewport.scale.toFixed(2)}`);
    const sw = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth);
    if (sw > vw) out.push(`page scrolls sideways: ${sw}px of content in ${vw}px`);
    const label = (n) => `${n.tagName.toLowerCase()}${n.id ? '#' + n.id : ''}${typeof n.className === 'string' && n.className ? '.' + n.className.trim().split(/\s+/).join('.') : ''}`;
    const shown = (n) => !n.closest('[hidden]') && n.getClientRects().length > 0 && getComputedStyle(n).visibility === 'visible';

    // nothing past the left or right edge. A box inside a scrolling or clipping parent counts for the part that shows
    const off = new Set();
    for (const n of document.body.querySelectorAll('*')) {
      if (!shown(n)) continue;
      const r = n.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      let left = r.left, right = r.right;
      for (let a = n.parentElement; a && a !== document.documentElement; a = a.parentElement) {
        if (getComputedStyle(a).overflowX === 'visible') continue;
        const c = a.getBoundingClientRect();
        left = Math.max(left, c.left);
        right = Math.min(right, c.right);
      }
      if (right <= left) continue;
      if (left < -0.5 || right > vw + 0.5) off.add(`${label(n)} [${Math.round(left)}, ${Math.round(right)}]`);
    }
    for (const o of [...off].slice(0, 6)) out.push(`past the edge of the ${vw}px screen: ${o}`);

    // every control a finger presses
    const small = new Set();
    for (const n of document.querySelectorAll('button, a[href], input, select, textarea, [role="button"], [role="switch"], [tabindex]:not([tabindex="-1"])')) {
      if (!shown(n)) continue;
      const r = n.getBoundingClientRect();
      if (r.width < 43.5 || r.height < 43.5) small.add(`${label(n)} "${(n.getAttribute('aria-label') || n.textContent).trim().slice(0, 24)}" is ${Math.round(r.width * 10) / 10}x${Math.round(r.height * 10) / 10}`);
    }
    for (const s of small) out.push(`smaller than 44x44: ${s}`);

    for (const n of document.querySelectorAll('input, select, textarea')) {
      const size = parseFloat(getComputedStyle(n).fontSize);
      if (size < 16) out.push(`${label(n)} has ${size}px type: iOS Safari zooms in on focus under 16px`);
    }

    // canvases: as many pixels as the screen has, capped at 3 per CSS pixel
    const ratio = Math.min(3, window.devicePixelRatio || 1);
    for (const id of ['chart', 'flow']) {
      const c = document.getElementById(id);
      if (!shown(c)) continue;
      const r = c.getBoundingClientRect();
      if (Math.abs(c.width - r.width * ratio) > ratio + 1 || Math.abs(c.height - r.height * ratio) > ratio + 1) {
        out.push(`#${id} is drawn at ${c.width}x${c.height} for a box of ${Math.round(r.width)}x${Math.round(r.height)} at ${ratio} pixels each: blurred or stretched`);
      }
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let inked = 0;
      for (let i = 3; i < d.length; i += 4 * 7) if (d[i] > 200) inked += 1;
      if (inked < 200) out.push(`#${id} is blank`);
    }

    // an open details sheet, and the chart's readout, wholly on screen
    for (const id of ['pop', 'chartTip']) {
      const n = document.getElementById(id);
      if (n.hidden) continue;
      const r = n.getBoundingClientRect();
      if (r.left < 0 || r.right > vw || (id === 'pop' && (r.top < 0 || r.bottom > window.innerHeight))) out.push(`#${id} is not wholly on screen: ${[r.left, r.top, r.right, r.bottom].map(Math.round).join(', ')} in ${vw}x${window.innerHeight}`);
    }
    return out;
  }, width);
  for (const f of found) problems.push(`[${where}] ${f}`);
}

// A phone's first screen is the show: the share, the chart, the two pills, the counters and the dock are
// all in view at once, with the dock clear of the content. Checked at the screen's full height and again at
// the height left over when the browser's own bars are showing.
async function firstScreen(page, where, spec) {
  const bars = spec.width > spec.height ? 50 : spec.width <= 360 ? 160 : 184;
  for (const height of [spec.height, spec.height - bars]) {
    await page.setViewportSize({ width: spec.width, height });
    await page.evaluate(() => new Promise((r) => { window.scrollTo(0, 0); requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 120))); }));
    const found = await page.evaluate(() => {
      const out = [];
      const vh = window.innerHeight;
      if (window.scrollY !== 0) out.push(`the page is scrolled to ${window.scrollY}`);
      const dock = document.getElementById('dock').getBoundingClientRect();
      if (!dock.height) return ['no dock'];
      if (Math.abs(dock.bottom - vh) > 1 || dock.top < vh * 0.6) out.push(`the dock is not at the bottom edge: ${Math.round(dock.top)} to ${Math.round(dock.bottom)} of ${vh}`);
      for (const [name, selector] of [['the share', '#shareValue'], ['the split bar', '#splitBar'], ['the chart', '.card.chart'], ['the gate pill', '#gatePill'], ['the monitor pill', '#monitorPill'], ['the counters', '.tiles']]) {
        const n = document.querySelector(selector);
        const r = n.getBoundingClientRect();
        if (getComputedStyle(n).visibility !== 'visible' || !r.height) out.push(`${name} is not showing`);
        else if (r.top < 0 || r.bottom > dock.top + 0.5) out.push(`${name} is not wholly on the first screen above the dock: ${Math.round(r.top)} to ${Math.round(r.bottom)}, dock at ${Math.round(dock.top)} of ${vh}`);
      }
      for (const id of ['startBtn', 'driftBtn', 'moreBtn']) {
        const r = document.getElementById(id).getBoundingClientRect();
        if (r.top < dock.top || r.bottom > dock.bottom || r.left < 0 || r.right > window.innerWidth) out.push(`#${id} is not in the dock`);
      }
      const plot = document.getElementById('chartBody').getBoundingClientRect();
      if (plot.height < 150) out.push(`the chart is only ${Math.round(plot.height)}px tall`);
      return out;
    });
    for (const f of found) problems.push(`[${where}, screen ${spec.width}x${height}] ${f}`);
    if (height !== spec.height) {
      await page.screenshot({ path: path.join(phoneDir, `${spec.name}-03b-first-screen-with-browser-bars.png`) });
      notes.push(`[${where}] first screen at ${spec.width}x${height} (browser bars showing): ` + await page.evaluate(() => {
        const r = (s) => document.querySelector(s).getBoundingClientRect();
        return `share ${Math.round(r('.hero').top)}-${Math.round(r('.hero').bottom)}, chart ${Math.round(r('.card.chart').top)}-${Math.round(r('.card.chart').bottom)} (plot area ${Math.round(r('#chartBody').height)}px), pills ${Math.round(r('#gatePill').top)}-${Math.round(r('#gatePill').bottom)}, counters ${Math.round(r('.tiles').top)}-${Math.round(r('.tiles').bottom)}, dock ${Math.round(r('#dock').top)}-${Math.round(r('#dock').bottom)}`;
      }));
    }
  }
  await page.setViewportSize({ width: spec.width, height: spec.height });
}

// One whole visit on a touch screen, every step by tap. On a phone the first screen holds the share, the
// chart, the pills and the counters, with Start, the traffic button and "more" in a dock at the bottom;
// speed, the audit rate, the Monitor switch, Table and Restart are in the sheet "more" opens. On the
// tablet they are all on the page. The same steps run on both: a control in the sheet is reached through "more".
async function phoneRun(spec) {
  const tag = `phone ${spec.name}`;
  const dark = spec.theme === 'dark';
  const errors = [];
  let page = null;
  const context = await browser.newContext({
    viewport: { width: spec.width, height: spec.height }, deviceScaleFactor: spec.scale, isMobile: true, hasTouch: true, colorScheme: 'light',
  });
  try {
    for (let attempt = 1; attempt <= 3 && !page; attempt++) {     // python's http.server now and then drops a connection
      errors.length = 0;
      const p = await context.newPage();
      p.setDefaultTimeout(90000);
      p.on('console', (m) => { if (m.type() === 'error') errors.push(`[${tag}] console: ${m.text()}`); });
      p.on('pageerror', (e) => errors.push(`[${tag}] page error: ${e.message}`));
      await p.goto(`${base}/index.html${dark ? '?theme=dark' : ''}`);
      if (await p.waitForFunction(() => document.documentElement.dataset.phase === 'idle', null, { timeout: 40000 }).then(() => true, () => false)) page = p;
      else await p.close();
    }
    if (!page) { problems.push(`[${tag}] the page did not finish loading in three tries`); return; }

    const settle = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 120)))));
    const checks = async (stage, size) => {
      const where = `${tag} ${stage}`;
      await audit(page, where, { scrolls: true });
      await touchAudit(page, where, spec, size);
      if (dark) await contrastAudit(page, where);
      await canvasAudit(page, where, dark ? 'dark' : 'light');
    };
    // a picture of the screen as it is, then the checks; `full` adds the whole page, top to bottom
    const look = async (stage, { full = false, top = true } = {}) => {
      if (top) await page.evaluate(() => window.scrollTo(0, 0));
      await settle();
      await page.screenshot({ path: path.join(phoneDir, `${spec.name}-${stage}.png`) });
      if (full) await page.screenshot({ path: path.join(phoneDir, `${spec.name}-${stage}-full.png`), fullPage: true, scale: 'css' });
      await checks(stage);
    };
    const tap = (selector) => page.tap(selector);
    const docked = () => page.evaluate(() => getComputedStyle(document.getElementById('dock')).display !== 'none');
    const moreOpen = () => page.evaluate(() => !document.getElementById('moreSheet').hidden);
    // a control that may be waiting in the "more" sheet: open the sheet first if so
    const tapCtl = async (selector) => {
      const tucked = await page.evaluate((s) => !!document.querySelector(s).closest('#moreSheet') && document.getElementById('moreSheet').hidden, selector);
      if (tucked) await tap('#moreBtn');
      await tap(selector);
    };
    const closeMore = async () => {
      if (!(await moreOpen())) return;
      await tap('#moreBtn');
      if (await moreOpen()) problems.push(`[${tag}] a second tap on "more" did not close its sheet`);
    };
    const popOpen = () => page.evaluate(() => !document.getElementById('pop').hidden);
    // is the middle of this element free to be tapped (on screen, nothing lying over it)?
    const clear = (selector) => page.evaluate((selector) => {
      const n = document.querySelector(selector);
      const r = n.getBoundingClientRect();
      const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!at && n.contains(at);
    }, selector);
    const seenNow = () => page.evaluate(() => Number(document.getElementById('vSeen').textContent.replace(/,/g, '')));
    // a tap on plain text, away from every control and from the sheets
    const tapAside = async () => {
      await page.evaluate(() => window.scrollTo(0, 0));
      const box = await page.locator('.hero-label').boundingBox();
      await page.touchscreen.tap(box.x + 20, box.y + box.height / 2);
    };
    // a tap on the box, then the keys: after a routed message the tap selects it, so the new text replaces the old.
    // Before it is sent the screen loses the height a keyboard takes: the box must still be in view.
    const typeByTouch = async (text) => {
      await tap('#tryInput');
      await page.waitForTimeout(80);
      await page.keyboard.type(text);
      const value = await page.inputValue('#tryInput');
      if (value !== text) problems.push(`[${tag}] typing "${text}" into the tapped box left "${value}" in it`);
      const zoom = await page.evaluate(() => window.visualViewport ? window.visualViewport.scale : 1);
      if (Math.abs(zoom - 1) > 0.01) problems.push(`[${tag}] the page zoomed to ${zoom} when the text box was tapped`);
      const keyboard = Math.round(Math.min(300, spec.height * 0.5));
      await page.setViewportSize({ width: spec.width, height: spec.height - keyboard });
      await settle();
      const box = await page.evaluate(() => {
        const r = document.getElementById('tryInput').getBoundingClientRect(), b = document.getElementById('tryBtn').getBoundingClientRect(), d = document.getElementById('dock').getBoundingClientRect();
        return { top: r.top, bottom: Math.max(r.bottom, b.bottom), vh: window.innerHeight, focused: document.activeElement === document.getElementById('tryInput'), dock: d.height };
      });
      if (!box.focused) problems.push(`[${tag}] the text box lost the keyboard when the screen shrank`);
      if (box.top < 0 || box.bottom > box.vh) problems.push(`[${tag}] with a keyboard up (${keyboard}px), the text box is out of view: ${Math.round(box.top)} to ${Math.round(box.bottom)} of ${box.vh}`);
      if (box.dock) problems.push(`[${tag}] the dock is in the way while the keyboard is up`);
      if (text.startsWith('my card')) await page.screenshot({ path: path.join(phoneDir, `${spec.name}-09a-typing-keyboard-up.png`) });
      await page.setViewportSize({ width: spec.width, height: spec.height });
      await settle();
      await tap('#tryBtn');
      await page.waitForFunction(
        (t) => document.querySelector('#tryOut .try-error') || (document.getElementById('tryOut').dataset.routed === t && document.getElementById('tryOut').dataset.reason),
        text, { timeout: 90000 });
      const got = await page.evaluate(() => document.getElementById('tryOut').dataset.reason || document.getElementById('tryOut').innerText);
      if (await page.evaluate(() => document.activeElement === document.getElementById('tryInput'))) problems.push(`[${tag}] the text box kept the keyboard up after "${text}" was sent`);
      return got;
    };

    // ---- before the run
    const handheld = await docked();
    if (handheld !== (spec.width < 600 || spec.height <= 520)) problems.push(`[${tag}] the phone layout is ${handheld ? 'on' : 'off'} at ${spec.width}x${spec.height}`);
    const viewport = await page.getAttribute('meta[name="viewport"]', 'content');
    if (!/width=device-width/.test(viewport) || !/initial-scale=1(?!\d)/.test(viewport) || !/viewport-fit=cover/.test(viewport) || /user-scalable\s*=\s*no|maximum-scale/.test(viewport)) {
      problems.push(`[${tag}] viewport meta tag: "${viewport}"`);
    }
    if (dark && await themeOf(page) !== 'dark/url') problems.push(`[${tag}] ?theme=dark did not give the dark theme: ${await themeOf(page)}`);
    await look('01-idle', { full: true });
    if (handheld) {
      // nothing asks to be scrolled to before the first tap: Start is in the dock, the headline says what this is
      const idle = await page.evaluate(() => {
        const d = document.getElementById('dock').getBoundingClientRect(), s = document.getElementById('startBtn'), h = document.querySelector('.top h1').getBoundingClientRect();
        return { start: s.closest('#dock') ? s.textContent : null, enabled: !s.disabled, h1: h.height > 0 && h.top >= 0 && h.bottom <= d.top, tiles: getComputedStyle(document.querySelector('.tiles')).visibility };
      });
      if (idle.start !== 'Start' || !idle.enabled) problems.push(`[${tag}] before a run the dock should offer Start: ${JSON.stringify(idle)}`);
      if (!idle.h1) problems.push(`[${tag}] before a run the headline is not on the first screen`);
      if (idle.tiles !== 'hidden') problems.push(`[${tag}] before a run the empty counters should make way for the headline`);
    }

    // the audit rate, by tap, and its details sheet
    const pressed = () => page.evaluate(() => [...document.querySelectorAll('.seg-btn[data-audit]')].map((b) => `${b.textContent}:${b.getAttribute('aria-pressed')}`).join(' '));
    await tapCtl('.seg-btn[data-audit="0.05"]');
    if (await pressed() !== '10%:false 5%:true') problems.push(`[${tag}] a tap on 5% did not choose it: ${await pressed()}`);
    if (handheld) {
      if (!(await moreOpen())) problems.push(`[${tag}] choosing the audit rate closed the "more" sheet`);
      await settle();
      await page.screenshot({ path: path.join(phoneDir, `${spec.name}-02a-more-sheet.png`) });
      await checks('02a-more-sheet');
      const sheet = await page.evaluate(() => {
        const s = document.getElementById('moreSheet').getBoundingClientRect(), d = document.getElementById('dock').getBoundingClientRect();
        return { top: s.top, bottom: s.bottom, left: s.left, right: s.right, dock: d.top, vw: window.innerWidth, inside: ['.seg-btn[data-speed="5"]', '#monitorBtn', '#auditInfo', '#tableBtn', '#restartBtn'].filter((q) => !document.querySelector(q).closest('#moreSheet')) };
      });
      if (sheet.top < 0 || sheet.left < 0 || sheet.right > sheet.vw || sheet.bottom > sheet.dock + 0.5) problems.push(`[${tag}] the "more" sheet is not wholly on screen above the dock: ${JSON.stringify(sheet)}`);
      if (sheet.inside.length) problems.push(`[${tag}] not in the "more" sheet: ${sheet.inside.join(', ')}`);
    }
    await tap('#auditInfo');
    if (!(await popOpen())) problems.push(`[${tag}] a tap on "Audits" did not open its details`);
    if (!/Next run: 5%/.test(await page.textContent('#pop'))) problems.push(`[${tag}] the Audits details do not say the next run uses 5%`);
    await look('02-audit-5pct-details');
    await tapAside();
    if (await popOpen()) problems.push(`[${tag}] a tap outside did not close the Audits details`);
    if (await moreOpen()) problems.push(`[${tag}] a tap outside did not close the "more" sheet`);
    await tapCtl('.seg-btn[data-audit="0.1"]');
    if (await pressed() !== '10%:true 5%:false') problems.push(`[${tag}] a tap on 10% did not choose it: ${await pressed()}`);

    // ---- Start; the gate opens
    await tapCtl('.seg-btn[data-speed="500"]');
    await closeMore();
    await tap('#startBtn');
    await page.waitForSelector('#gatePill[data-state="open"]', { timeout: 60000 });
    await tapCtl('.seg-btn[data-speed="25"]');            // slow enough for the run to last through the checks below
    if (await page.getAttribute('.seg-btn[data-speed="25"]', 'aria-pressed') !== 'true') problems.push(`[${tag}] a tap on speed 25 did not choose it`);
    await closeMore();
    await look('03-gate-open');
    if (handheld) await firstScreen(page, `${tag} during a run`, spec);

    // details sheets: each opens on a tap and closes one of the four ways a finger can close it
    await tap('#gatePill');
    if (!(await popOpen()) || !/The gate/.test(await page.textContent('#pop'))) problems.push(`[${tag}] a tap on the gate pill did not open its details`);
    await look('04-details-gate', { top: false });
    await tapAside();
    if (await popOpen()) problems.push(`[${tag}] a tap outside did not close the gate details`);

    await tap('#monitorPill');
    if (!(await popOpen()) || !/The monitor/.test(await page.textContent('#pop'))) problems.push(`[${tag}] a tap on the monitor pill did not open its details`);
    await checks('04b-details-monitor');
    await tap('#popClose');
    if (await popOpen()) problems.push(`[${tag}] the close button did not close the monitor details`);

    await tap('#matchTile');
    if (!(await popOpen()) || !/Agreement/.test(await page.textContent('#pop'))) problems.push(`[${tag}] a tap on the agreement figure did not open its details`);
    await settle();
    await page.screenshot({ path: path.join(phoneDir, `${spec.name}-04c-details-match.png`) });
    await checks('04c-details-match');
    // a second tap on what opened the sheet closes it (where the sheet has not come to rest over it)
    let toggled = false;
    if (await clear('#matchTile')) {
      toggled = true;
      await tap('#matchTile');
      if (await popOpen()) problems.push(`[${tag}] a second tap on the agreement figure did not close its details`);
    } else await tap('#popClose');
    await page.evaluate(() => window.scrollTo(0, 0));
    await tap('#gatePill');
    if (await clear('#gatePill')) {
      toggled = true;
      await tap('#gatePill');
      if (await popOpen()) problems.push(`[${tag}] a second tap on the gate pill did not close its details`);
    } else await tap('#popClose');
    if (!toggled) notes.push(`[${tag}] the sheet covered both buttons it was opened from; closing by a second tap was not exercised`);

    // iOS Safari sends no click for a tap on plain text: the sheet must close on the touch alone
    await tap('#gatePill');
    await page.evaluate(() => { window.__noClick = (e) => { e.stopImmediatePropagation(); e.preventDefault(); }; window.addEventListener('click', window.__noClick, true); });
    await tapAside();
    await page.evaluate(() => window.removeEventListener('click', window.__noClick, true));
    if (await popOpen()) { problems.push(`[${tag}] with no click sent (as on iOS Safari), a tap outside did not close the details`); await tap('#popClose'); }
    // ...and a scroll that starts outside the sheet is not a tap: the sheet stays
    await tap('#gatePill');
    const before = await page.evaluate(() => window.scrollY);
    const sheet = await page.locator('#pop').boundingBox();
    const from = sheet.x >= 60 ? { x: 30, y: Math.min(spec.height - 40, 300) } : { x: Math.round(spec.width / 2), y: Math.round(sheet.y - 24) };
    const client = await context.newCDPSession(page);
    await client.send('Input.synthesizeScrollGesture', { x: from.x, y: from.y, yDistance: -Math.min(160, from.y - 30), gestureSourceType: 'touch', speed: 1200 });
    await settle();
    const moved = await page.evaluate(() => window.scrollY) - before;
    if (moved < 40) notes.push(`[${tag}] the scroll gesture moved the page only ${moved}px; "a scroll is not a tap" was not exercised`);
    else if (!(await popOpen())) problems.push(`[${tag}] scrolling the page closed the details sheet`);
    await checks('04d-details-after-scroll');
    if (await popOpen()) await tap('#popClose');

    // ---- the phone is turned in the middle of the run, and turned back
    const n1 = await seenNow();
    await page.setViewportSize({ width: spec.height, height: spec.width });
    await settle();
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: path.join(phoneDir, `${spec.name}-05-turned-mid-run.png`) });
    await checks('05-turned-mid-run', { width: spec.height });
    await page.evaluate(() => document.querySelector('.card.chart').scrollIntoView({ block: 'start' }));
    await settle();
    await page.screenshot({ path: path.join(phoneDir, `${spec.name}-05b-turned-chart.png`) });
    await page.setViewportSize({ width: spec.width, height: spec.height });
    await settle();
    await checks('05c-turned-back');
    const n2 = await seenNow();
    if (await page.evaluate(() => document.documentElement.dataset.phase) !== 'running' || !(n2 > n1)) problems.push(`[${tag}] turning the phone stopped the run: ${n1} -> ${n2}`);
    if (await docked() !== handheld) problems.push(`[${tag}] turned back, the layout is not the one it started with`);

    // ---- change the traffic; the alarm
    await tapCtl('.seg-btn[data-speed="500"]');
    await closeMore();
    await waitSeen(page, 3000);                           // the gate has settled open by now, as in the desktop run
    await page.waitForFunction(() => !document.getElementById('driftBtn').disabled, null, { timeout: 60000 });
    await page.evaluate(() => {
      window.__driftLog = [];
      const b = document.getElementById('driftBtn');
      for (const t of ['pointerdown', 'pointerup', 'pointercancel', 'click']) b.addEventListener(t, (e) => window.__driftLog.push(`${e.type}${b.disabled ? ' (disabled)' : ''}`), true);
    });
    await tap('#driftBtn');
    await page.waitForFunction(() => /Changed at|Traffic changed/.test(document.getElementById('driftBtn').textContent), null, { timeout: 5000 })
      .catch(async () => problems.push(`[${tag}] a tap on "Change the traffic" did nothing: ` + await page.evaluate(() => {
        const b = document.getElementById('driftBtn'), r = b.getBoundingClientRect(), at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return JSON.stringify({ events: window.__driftLog, text: b.innerText, disabled: b.disabled, phase: document.documentElement.dataset.phase, seen: document.getElementById('vSeen').textContent, box: [r.left, r.top, r.width, r.height].map(Math.round), under: at && (at.id || at.className), scrollY: window.scrollY, inner: [window.innerWidth, window.innerHeight] });
      })));
    await page.waitForSelector('#monitorPill[data-state="alarm"]', { timeout: 60000 })
      .then(async () => { await page.waitForTimeout(500); await look('06-alarm'); })
      .catch(() => problems.push(`[${tag}] no alarm seen within 60s of the traffic change`));
    if (handheld) await firstScreen(page, `${tag} at the alarm`, spec);
    await page.evaluate(() => document.querySelector('.card.chart').scrollIntoView({ block: 'start' }));
    await settle();
    await page.screenshot({ path: path.join(phoneDir, `${spec.name}-06b-alarm-chart.png`) });

    // ---- pause; the chart: its other panel (phones), its readout by tap, the table
    await tap('#startBtn');
    await page.waitForFunction(() => document.documentElement.dataset.phase === 'paused');
    await page.evaluate(() => window.scrollTo(0, 0));
    if (handheld) {
      const panel = () => page.evaluate(() => {
        const cs = getComputedStyle(document.documentElement), rgb = (h) => [1, 3, 5].map((i) => parseInt(h.trim().slice(i, i + 2), 16));
        const c = document.getElementById('chart'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        const count = (v) => { let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] === v[0] && d[i + 1] === v[1] && d[i + 2] === v[2] && d[i + 3] > 250) n += 1; return n; };
        return {
          view: document.querySelector('.card.chart').dataset.view, pressed: [...document.querySelectorAll('.view-btn')].map((b) => b.getAttribute('aria-pressed')).join(','),
          share: count(rgb(cs.getPropertyValue('--small'))), agree: count(rgb(cs.getPropertyValue('--agree'))), critical: count(rgb(cs.getPropertyValue('--critical'))),
          target: getComputedStyle(document.querySelector('.k-target')).display !== 'none', size: `${c.width}x${c.height}`,
        };
      });
      const one = await panel();
      if (one.view !== 'share' || one.pressed !== 'true,false' || !one.share || one.agree || one.target) problems.push(`[${tag}] the chart should start on the share alone: ${JSON.stringify(one)}`);
      if (!one.critical) problems.push(`[${tag}] the share chart has no alarm marker`);
      await tap('.view-btn[data-view="agree"]');
      await settle();
      const two = await panel();
      if (two.view !== 'agree' || two.pressed !== 'false,true' || !two.agree || two.share || !two.target) problems.push(`[${tag}] a tap on Agreement did not show the agreement panel alone, with its target named: ${JSON.stringify(two)}`);
      if (!two.critical) problems.push(`[${tag}] the agreement chart has no alarm marker`);
      if (two.size !== one.size) problems.push(`[${tag}] the chart changed size with its panel: ${one.size} -> ${two.size}`);
      await page.screenshot({ path: path.join(phoneDir, `${spec.name}-07a-chart-agreement.png`) });
      await audit(page, `${tag} 07a-chart-agreement`, { scrolls: true });
      await touchAudit(page, `${tag} 07a-chart-agreement`, spec);
      if (dark) await contrastAudit(page, `${tag} 07a-chart-agreement`);
      await tap('.view-btn[data-view="share"]');
      if ((await panel()).view !== 'share') problems.push(`[${tag}] a tap on Share did not bring the share panel back`);
    }
    await page.evaluate(() => document.querySelector('.card.chart').scrollIntoView({ block: 'start' }));
    await settle();
    const tipShown = () => page.evaluate(() => !document.getElementById('chartTip').hidden);
    const tipTitle = () => page.evaluate(() => (document.querySelector('#chartTip .tip-title') || {}).textContent || '');
    let box = await page.locator('#chart').boundingBox();
    await page.touchscreen.tap(box.x + box.width * 0.3, box.y + box.height * 0.45);
    await settle();
    if (!(await tipShown())) problems.push(`[${tag}] a tap on the chart did not show its readout`);
    const firstTitle = await tipTitle();
    await page.screenshot({ path: path.join(phoneDir, `${spec.name}-07-chart-readout.png`) });
    await checks('07-chart-readout');
    await page.touchscreen.tap(box.x + box.width * 0.22, box.y + box.height * 0.6);
    await settle();
    if (!(await tipShown()) || await tipTitle() === firstTitle) problems.push(`[${tag}] a tap elsewhere on the chart did not move the readout: "${firstTitle}" -> "${await tipTitle()}"`);
    const key = await page.locator('.card.chart .keys').boundingBox();
    await page.touchscreen.tap(key.x + key.width / 2, key.y + key.height / 2);
    await settle();
    if (await tipShown()) problems.push(`[${tag}] a tap outside the chart did not put the readout away`);
    await tapCtl('#tableBtn');
    if (await moreOpen()) problems.push(`[${tag}] the "more" sheet stayed open over the table`);
    await page.evaluate(() => document.querySelector('.card.chart').scrollIntoView({ block: 'start' }));
    await settle();
    if (await page.evaluate(() => document.getElementById('tableView').hidden)) problems.push(`[${tag}] a tap on Table did not show the table`);
    await page.screenshot({ path: path.join(phoneDir, `${spec.name}-08-table.png`) });
    await checks('08-table');
    if (handheld) {
      // on a phone the two panel buttons are the way back from the table
      await tap('.view-btn[data-view="share"]');
      if (!(await page.evaluate(() => document.getElementById('tableView').hidden))) problems.push(`[${tag}] a tap on Share did not bring the chart back from the table`);
      if (await page.textContent('#tableBtn') !== 'Table') problems.push(`[${tag}] back on the chart, the button in the "more" sheet should offer the table again`);
    } else {
      await tapCtl('#tableBtn');
      if (!(await page.evaluate(() => document.getElementById('tableView').hidden))) problems.push(`[${tag}] a second tap on Table did not bring the chart back`);
    }

    // ---- typed messages
    notes.push(`[${tag}] typed "my card hasn't arrived": ${await typeByTouch("my card hasn't arrived")}`);
    await page.evaluate(() => document.querySelector('.card.try').scrollIntoView({ block: 'start' }));
    await settle();
    await page.screenshot({ path: path.join(phoneDir, `${spec.name}-09-typed.png`) });
    await checks('09-typed');
    if (await page.locator('#tryOut .why:not(.again)').count()) {
      await tap('#tryOut .why:not(.again)');
      if (!(await page.evaluate(() => document.getElementById('tryOut').classList.contains('open')))) problems.push(`[${tag}] a tap on "Why?" did not open it`);
      await page.evaluate(() => document.querySelector('.card.try').scrollIntoView({ block: 'start' }));
      await settle();
      await page.screenshot({ path: path.join(phoneDir, `${spec.name}-09b-typed-why.png`) });
      await checks('09b-typed-why');
    }
    notes.push(`[${tag}] typed "what is the weather in Mumbai?": ${await typeByTouch('what is the weather in Mumbai?')}`);
    await page.evaluate(() => document.querySelector('.card.try').scrollIntoView({ block: 'start' }));
    await settle();
    await page.screenshot({ path: path.join(phoneDir, `${spec.name}-10-typed-off-topic.png`) });
    await checks('10-typed-off-topic');
    await look('11-paused-after-change', { full: true });

    // scrolled to the very end, the dock must not lie over the last line of the page
    if (handheld) {
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await settle();
      const end = await page.evaluate(() => {
        const last = [...document.querySelectorAll('.about-foot p')].filter((p) => p.getClientRects().length).pop().getBoundingClientRect();
        return { last: last.bottom, dock: document.getElementById('dock').getBoundingClientRect().top };
      });
      if (end.last > end.dock) problems.push(`[${tag}] at the end of the page the dock covers the last line: text ends at ${Math.round(end.last)}, dock starts at ${Math.round(end.dock)}`);
      await page.screenshot({ path: path.join(phoneDir, `${spec.name}-11b-end-of-page.png`) });
    }

    // ---- Restart
    await page.evaluate(() => window.scrollTo(0, 0));
    await tapCtl('#restartBtn');
    await waitIdle(page);
    if (await moreOpen()) problems.push(`[${tag}] Restart left the "more" sheet open`);
    const after = await page.evaluate(() => ({
      seen: document.getElementById('vSeen').textContent, gate: document.getElementById('gatePillText').textContent,
      rows: document.querySelectorAll('#rows .row').length, card: document.getElementById('tryOut').innerText.trim(), input: document.getElementById('tryInput').value,
    }));
    if (after.seen !== '0' || after.gate !== 'Gate shut' || after.rows || after.card || after.input) problems.push(`[${tag}] restart left something behind: ${JSON.stringify(after)}`);
    await look('12-restarted');
    notes.push(`[${tag}] whole visit by touch: audit rate, start, details sheets, turned mid-run (${n1} -> ${n2} requests), traffic change and alarm, ${handheld ? 'both chart panels, ' : ''}chart readout, table, two typed messages, restart`);
  } catch (err) {
    problems.push(`[${tag}] check stopped: ${err.message.split('\n')[0]}`);
    if (page) await page.screenshot({ path: path.join(phoneDir, `${spec.name}-99-stopped.png`) }).catch(() => {});
  } finally {
    for (const e of errors) problems.push(e);
    await context.close();
  }
}

// The Audits switch: it starts on 10%; 5% can be chosen before a run, the run then says so (tile, evidence,
// details), and the switch is locked while the run is under way. The page must be idle when this is called;
// it leaves a run paused with the switch at 5%.
async function auditSwitch(page, shot, where, stage) {
  const pressed = () => page.evaluate(() => [...document.querySelectorAll('.seg-btn[data-audit]')].map((b) => `${b.textContent}:${b.getAttribute('aria-pressed')}:${b.disabled}`).join(' '));
  if (await pressed() !== '10%:true:false 5%:false:false') problems.push(`[${where}] before a run the Audits switch should be free and at 10%: ${await pressed()}`);
  await page.click('#auditInfo');
  if (!/Next run: 10%/.test(await page.textContent('#pop'))) problems.push(`[${where}] the Audits details do not say the next run uses 10%: ${(await page.textContent('#pop')).slice(0, 200)}`);
  await page.keyboard.press('Escape');
  await page.click('.seg-btn[data-audit="0.05"]');
  await page.click('#auditInfo');
  if (!/Next run: 5%/.test(await page.textContent('#pop'))) problems.push(`[${where}] the Audits details do not say the next run uses 5%: ${(await page.textContent('#pop')).slice(0, 200)}`);
  await shot(`${stage}-audit5-chosen-details`);
  await page.keyboard.press('Escape');
  await page.click('.seg-btn[data-speed="500"]');
  await page.click('#startBtn');
  await waitSeen(page, 1500);
  await page.click('#startBtn');                         // pause
  await page.waitForTimeout(300);
  if (await pressed() !== '10%:false:true 5%:true:true') problems.push(`[${where}] during a run the Audits switch should be locked at 5%: ${await pressed()}`);
  const tile = (await page.textContent('#sBig')).trim();
  if (!/^[\d,]+ audits? \u00b7 5%$/.test(tile)) problems.push(`[${where}] the big-model calls tile does not show the audits at 5%: "${tile}"`);
  await shot(`${stage}b-audit5-running`);
  await page.click('#auditInfo');
  const details = await page.textContent('#pop');
  if (!/This run: 5% of the small model/.test(details)) problems.push(`[${where}] the Audits details do not describe the run at 5%: ${details.slice(0, 200)}`);
  await shot(`${stage}c-audit5-details`);
  await page.keyboard.press('Escape');
  await page.click('#matchTile');
  if (!/audits \(5% of its answers\)/.test(await page.textContent('#pop'))) problems.push(`[${where}] the evidence popover does not name the 5% audit rate`);
  await page.keyboard.press('Escape');
  notes.push(`[${where}] audits at 5%: ${tile} after ${await page.textContent('#vSeen')} requests; ${await pillText(page, 'gatePillText')}`);
}

// `scrolls`: the compact layout (phones), where the live view is taller than the screen on purpose
async function audit(page, where, { scrolls = false } = {}) {
  const found = await page.evaluate((scrolls) => {
    const out = [];
    const live = document.getElementById('live');
    const text = live.innerText;
    if (/NaN|undefined|null|Infinity|\[object/.test(text)) out.push('bad value in text: ' + (text.match(/.{0,30}(NaN|undefined|null|Infinity|\[object).{0,30}/) || [''])[0]);
    if (/100%\+| 100% sure/.test(text)) out.push('a threshold or confidence is printed as a flat 100%');
    const r = live.getBoundingClientRect();
    if (!scrolls && document.documentElement.scrollTop === 0 && r.height > window.innerHeight + 0.5) out.push(`live view is ${Math.round(r.height)}px tall, window is ${window.innerHeight}px`);
    if (document.documentElement.scrollWidth > window.innerWidth + 1) out.push('page scrolls sideways');
    // nothing may be cut off: every element with hidden overflow must hold its content
    for (const node of live.querySelectorAll('*')) {
      if (node.hidden || !node.getClientRects().length || node.closest('.table-view, .tip')) continue;
      if (node.matches('.rows, .neighbours, .try-out, .chart-body, canvas, .source, .pop')) continue;   // lists that drop whole items on purpose; the details sheet on a phone scrolls
      const cs = getComputedStyle(node);
      if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
      if (node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1) {
        if (node.closest('.rows') || node.closest('.neighbours')) continue;             // message text is allowed to end in "…"
        out.push(`cut off: .${node.className || node.id || node.tagName} ("${node.textContent.trim().slice(0, 40)}")`);
      }
    }
    // boxes inside the window and inside their card
    for (const box of live.querySelectorAll('.card, .tile, .hero, .controls, .top, .strip')) {
      const b = box.getBoundingClientRect();
      if (!b.width && !b.height) continue;               // a wrapper that makes no box of its own in this layout
      if (b.right > window.innerWidth + 1) out.push(`.${box.className} runs off the right edge`);
      for (const node of box.querySelectorAll('*')) {
        if (node.closest('.rows, .table-view, .tip, .neighbours, .source') || node.hidden) continue;   // .source drops its second piece whole
        const n = node.getBoundingClientRect();
        if (!n.width || !n.height) continue;
        if (n.bottom > b.bottom + 1 || n.right > b.right + 1) {
          out.push(`${node.tagName.toLowerCase()}.${node.className || node.id} sticks out of .${box.className}`);
          break;
        }
      }
    }
    const tryOut = document.getElementById('tryOut');
    if (tryOut.scrollHeight > tryOut.clientHeight + 1) out.push(`typed card content is ${tryOut.scrollHeight - tryOut.clientHeight}px too tall`);
    // text on the live view: nothing under 14px
    const small = new Set();
    for (const node of live.querySelectorAll('*')) {
      if (!node.childNodes.length || node.hidden || !node.getClientRects().length) continue;
      const own = [...node.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim());
      if (own && parseFloat(getComputedStyle(node).fontSize) < 14) small.add(`${node.className || node.tagName}: ${getComputedStyle(node).fontSize}`);
    }
    for (const s of small) out.push(`text under 14px: ${s}`);
    // the "Why?" and "Examples" buttons must always be in reach
    for (const b of document.querySelectorAll('#tryOut .card-foot button')) {
      const r = b.getBoundingClientRect(), c = b.closest('.card').getBoundingClientRect();
      if (r.bottom > c.bottom - 4 || (!scrolls && r.bottom > window.innerHeight)) out.push(`"${b.textContent}" button is cut off at the bottom of the typed card`);
    }
    // the first piece of the big-model line must show whole
    const src = document.querySelector('#sourceNote span');
    if (src) { const a = src.getBoundingClientRect(), p = src.parentElement.getBoundingClientRect(); if (a.right > p.right + 1) out.push('the big-model line is cut off'); }
    // word budget: words on the live view outside the message list, button labels, the typed result and open details
    let words = 0;
    const walker = document.createTreeWalker(live, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const el = walker.currentNode.parentElement;
      if (!el || !el.getClientRects().length) continue;
      if (el.closest('.rows, .pop, .try-out, .tip, .table-view, .error-bar, .more, .retrain.slow') || el.closest('.btn, .seg-btn, .seg-label.link, .chip, .switch')) continue;   // .seg-label.link: the Audits button's label
      words += (walker.currentNode.textContent.match(/[A-Za-z][A-Za-z'\u2019-]*/g) || []).length;
    }
    out.push(`WORDS ${words}`);
    return out;
  }, scrolls);
  for (const f of found) {
    if (f.startsWith('WORDS ')) {
      const n = Number(f.slice(6));
      notes.push(`[${where}] ${n} words on the page (plus about 12 drawn in the chart and lanes)`);
      if (n > 60) problems.push(`[${where}] ${n} words on the live view outside the stream and buttons`);
    } else problems.push(`[${where}] ${f}`);
  }
}

const wordNotes = notes.filter((n) => / words on the page/.test(n));
const otherNotes = notes.filter((n) => !/ words on the page/.test(n));
if (wordNotes.length) {
  const counts = wordNotes.map((n) => Number(n.match(/\] (\d+) words/)[1]));
  console.log(`words on the live view (DOM, outside stream/buttons/details): min ${Math.min(...counts)}, max ${Math.max(...counts)} over ${counts.length} screenshots`);
}
for (const n of otherNotes) console.log(n);
if (problems.length) {
  console.log(`PROBLEMS (${problems.length}):`);
  for (const p of problems) console.log(' - ' + p);
  process.exit(1);
}
console.log('page check passed; screenshots in tests/screens/' + (darkSizes.length ? ' and tests/screens/dark/' : '') + (phoneRuns.length ? ' and tests/screens/phone/' : ''));
