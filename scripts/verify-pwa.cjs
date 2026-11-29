#!/usr/bin/env node
'use strict';

// Acceptance test only. Requires Node, Playwright, Chromium and the historical
// commits below in local Git history. CHROMIUM_PATH can select a system browser.
// The test serves all releases locally with temporary browser profiles.
// Run with: node scripts/verify-pwa.cjs
// On Linux add --installed to install, cold-launch and uninstall a real PWA.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {chromium} = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const MOUNT = '/nlh-poker-trainer/';
const withInstalledApp = process.argv.slice(2).includes('--installed');
const HISTORIC_RELEASES = {
  v3: '58e625756e4ae75aa71dbaed15d907f7293c8dee',
  v4: '69be40464ea563d909f70e2563e8125d3bdcacb8',
  v5: '1c986cf5c094336218ddb41c9bc03b99c7b69d38',
  v6: '1f734ebce405d9324606d2102ed5950da0299548',
  v7: 'abc7e4450b17996381daef4f16282cc35e1c3331',
  v8: '36009e755356c10cacc1ca12589368ce5181ab47'
};
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.css': 'text/css', '.ico': 'image/x-icon'
};
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

class Site {
  constructor(releases = HISTORIC_RELEASES) {
    this.release = 'current';
    this.blockedFile = null;
    this.failures = 0;
    // A single run represents a single deployment, even while the checkout
    // is being edited. Serve and verify the same byte snapshot throughout.
    this.archives = {current: new Map()};
    for (const entry of fs.readdirSync(ROOT, {withFileTypes: true})) {
      if (entry.isFile() && MIME[path.extname(entry.name)]) {
        this.archives.current.set(entry.name, fs.readFileSync(path.join(ROOT, entry.name)));
      }
    }
    for (const [release, commit] of Object.entries(releases)) {
      const files = execFileSync('git', ['ls-tree', '--name-only', commit], {cwd: ROOT, encoding: 'utf8'});
      const archive = new Map();
      for (const file of files.trim().split('\n').filter(file => MIME[path.extname(file)])) {
        archive.set(file, execFileSync('git', ['show', commit + ':' + file], {cwd: ROOT, maxBuffer: 4 * 1024 * 1024}));
      }
      this.archives[release] = archive;
    }
    this.server = http.createServer((req, res) => {
      const pathname = new URL(req.url, 'http://localhost').pathname;
      const file = pathname.startsWith(MOUNT) ? pathname.slice(MOUNT.length) || 'index.html' : '';
      if (file && file === this.blockedFile) {
        this.failures++;
        res.writeHead(503, {'Cache-Control': 'no-store'}).end('Test download interruption');
        return;
      }
      const type = MIME[path.extname(file)];
      const bytes = type && this.archives[this.release].get(file);
      if (!bytes) {
        res.writeHead(404, {'Cache-Control': 'no-store'}).end();
        return;
      }
      // Old HTTP-cache entries can survive a service worker update.
      res.writeHead(200, {'Content-Type': type, 'Cache-Control': file === 'sw.js' ? 'no-store' : 'public, max-age=86400'}).end(bytes);
    });
  }
  async start() {
    await new Promise((resolve, reject) => {
      this.server.once('error', reject).listen(this.port || 0, '127.0.0.1', () => {
        this.server.removeListener('error', reject);
        resolve();
      });
    });
    this.port = this.server.address().port;
    this.url = 'http://127.0.0.1:' + this.port + MOUNT;
  }
  async stop() {
    if (!this.server.listening) return;
    await new Promise((resolve, reject) => {
      this.server.close(error => error ? reject(error) : resolve());
      this.server.closeAllConnections();
    });
  }
}

function chromiumPath() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  if (fs.existsSync(chromium.executablePath())) return chromium.executablePath();
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    for (const name of ['chromium', 'chromium-browser', 'google-chrome']) {
      const candidate = path.join(dir, name);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  throw new Error('Install Chromium via Playwright or set CHROMIUM_PATH.');
}

function isolatedOsEnvironment(profile) {
  const root = path.dirname(profile);
  const data = path.join(root, 'xdg-data'), config = path.join(root, 'xdg-config');
  const cache = path.join(root, 'xdg-cache'), desktop = path.join(root, 'desktop');
  for (const directory of [data, config, cache, desktop]) fs.mkdirSync(directory, {recursive: true});
  const quotedDesktop = desktop.replace(/["$\\\x60]/g, character => '\\' + character);
  fs.writeFileSync(path.join(config, 'user-dirs.dirs'), 'XDG_DESKTOP_DIR="' + quotedDesktop + '"\n');
  return {...process.env, XDG_DATA_HOME: data, XDG_CONFIG_HOME: config, XDG_CACHE_HOME: cache};
}

async function openProfile(profile, offline = false, device = {}) {
  const context = await chromium.launchPersistentContext(profile, {
    executablePath: chromiumPath(), headless: true, offline,
    env: withInstalledApp ? isolatedOsEnvironment(profile) : undefined,
    viewport: {width: 375, height: 812}, isMobile: true, hasTouch: true, deviceScaleFactor: 2, ...device
  });
  context.setDefaultTimeout(15000);
  return context;
}

async function clearHttpCache(page) {
  const session = await page.context().newCDPSession(page);
  await session.send('Network.clearBrowserCache');
  await session.detach();
}

async function ready(page) {
  await page.locator('#offlineStatus[data-state="ready"]').waitFor();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
}

async function sessionTotal(page) {
  await page.locator('#tab-stats').click();
  const total = await page.locator('#view-stats #sbTotal').innerText();
  await page.locator('#tab-train').click();
  return Number(total);
}

function currentRfi(page) {
  return page.evaluate(() => {
    const pos = document.querySelector('#heroLabel b').textContent;
    const hk = document.querySelector('#heroLabel .hand-class').textContent;
    const cards = Array.from(document.querySelectorAll('#heroCards .pcard'), card => card.textContent);
    const format = document.querySelector('#segFormat [aria-pressed="true"]').dataset.f;
    return {mode: 'rfi', pos, hk, cards, format, raiseFreq: getFreq(hk, pos)};
  });
}

async function assertScores(page, expected, review = false) {
  await page.locator('#tab-stats').click();
  await page.waitForFunction(total => document.getElementById('sbTotal').textContent === String(total), expected.total);
  const actual = await page.evaluate(() => stats);
  for (const field of ['total', 'correct', 'streak', 'best', 'byPos', 'misses']) {
    assert.deepEqual(actual[field], expected[field], 'restored scores: ' + field);
  }
  if ('analysis' in expected) assert.deepEqual(actual.analysis, expected.analysis, 'all recorded analysis observations');
  const pct = (correct, total) => Math.round(correct / total * 100) + '%';
  assert.deepEqual(await page.locator('#view-stats > .scorebar b').allTextContents(),
    [String(expected.total), expected.total ? pct(expected.correct, expected.total) : '—', String(expected.streak), String(expected.best)]);
  const rows = await page.locator('#posStats .statbar-row').evaluateAll(rows => Object.fromEntries(rows.map(row =>
    [row.querySelector('.nm').textContent, row.querySelector('.vl').textContent])));
  assert.deepEqual(rows, Object.fromEntries(Object.entries(expected.byPos).map(([pos, {t, c}]) =>
    [pos, pct(c, t) + '（' + c + '/' + t + '）'])));
  assert.deepEqual(await page.locator('#missList .missitem strong').allTextContents(), expected.misses.slice(0, 12).map(miss => miss.hk));
  assert.equal(await page.locator('#reviewBtn').isEnabled(), expected.misses.length > 0);
  if (review) {
    await page.locator('#reviewBtn').click();
    assert.deepEqual(await currentRfi(page), expected.misses[0], 'review restores the actual format, seat, hand and suits');
  } else await page.locator('#tab-train').click();
}

async function assertAnalysisCounts(page, expected) {
  const counts = await page.evaluate(() => {
    const result = {};
    for (const format of ['6max', '9max']) {
      for (const deal of ['random', 'cycle', 'review']) {
        const n = PracticeAnalysis.rfiSummary(stats.analysis, format, deal).total;
        if (n) result[format + '/' + deal] = n;
      }
      const n = PracticeAnalysis.flopSummary(stats.analysis, format).total;
      if (n) result[format + '/flop'] = n;
    }
    return result;
  });
  assert.deepEqual(counts, expected, 'only genuinely observed answers enter their own format and deal');
}

async function verifyTargetedReview(page, target) {
  await page.locator('#tab-stats').click();
  await page.locator('#analysisFormat').selectOption(target.q.format);
  await page.locator('#analysisDeal').selectOption('cycle');
  assert.equal(await page.locator('#analysisRfiTotal').innerText(), '1', 'dashboard shows the one newly recorded answer');
  assert.equal(await page.locator('#analysisRfiWrong').innerText(), '1');
  const seat = page.locator('[data-analysis-position="' + target.q.pos + '"]');
  if (await seat.getAttribute('open') === null) await seat.locator(':scope > summary').click();
  const button = seat.locator('[data-analysis-review="' + target.kind + '"][data-position="' + target.q.pos + '"]');
  await button.click();
  const hand = await currentRfi(page);
  assert.deepEqual([hand.format, hand.pos, hand.hk], [target.q.format, target.q.pos, target.q.hk],
    'category practice reopens the selected seat and hand class');
}

async function recordFirstAnalyzedHand(page, previous) {
  await assertScores(page, previous, true);
  await assertAnalysisCounts(page, {});
  await page.locator('#segFormat [data-f="9max"]').click();
  const setting = await reveal(page.locator('#rfiDealMode'));
  await setting.selectOption('cycle');
  const q = await currentRfi(page);
  const kind = q.raiseFreq === 0 ? 'outside' : 'missed';
  if (kind === 'outside') {
    await page.locator('#actionRow [data-a="raise"]').click();
    await page.locator('#sizeRow button').first().click();
  } else await page.locator('#actionRow [data-a="fold"]').click();
  await page.locator('#feedback.show #verdict.bad').waitFor();
  const expected = structuredClone(previous);
  expected.total++;
  (expected.byPos[q.pos] ??= {t: 0, c: 0}).t++;
  expected.misses.unshift(q);
  await assertScores(page, expected);
  await assertAnalysisCounts(page, {'9max/cycle': 1});
  expected.analysis = await page.evaluate(() => stats.analysis);
  const target = {q, kind};
  await page.reload();
  await ready(page);
  await assertScores(page, expected);
  await verifyTargetedReview(page, target);
  console.log('PASS  v6 scores and original miss cards migrate without invented analytics; a new cycle mistake has working targeted review after reload.');
  return {expected, target};
}

async function scoreAcrossTabs(page, site) {
  await page.locator('#segFormat [data-f="9max"]').click();
  const miss = await currentRfi(page);
  // All 9-max RFI decisions are pure raise/fold, so a limp is always a miss.
  await page.locator('#actionRow [data-a="call"]').click();
  await page.locator('#feedback.show #verdict.bad').waitFor();
  await page.locator('#nextBtn').click();
  const next = await currentRfi(page);
  let rfiAnswer = page.locator('#actionRow [data-a="fold"]');
  if (next.raiseFreq === 1) {
    await page.locator('#actionRow [data-a="raise"]').click();
    rfiAnswer = page.locator('#sizeRow button').first();
  }
  const other = await page.context().newPage();
  try {
    await other.goto(site.url);
    await other.locator('#segMode [data-m="compare"]').click();
    await other.locator('#compareThemes [data-theme="stack"]').click();
    const goodStack = await other.evaluate(() => STACK_DRILLS.find(drill => drill.id === cur.drillId).correctId);
    const stackAnswer = other.locator('#compareActions [data-choice="' + goodStack + '"]');

    // Hold the real browser lock until both registered answer handlers have
    // queued for it. Ordinary sequential clicks cannot reliably detect a lost update.
    const lockName = 'nlh-poker-trainer.stats.v1';
    await page.evaluate(name => new Promise(held => {
      navigator.locks.request(name, () => new Promise(release => {
        window.releaseScoreTestLock = release;
        held();
      }));
    }), lockName);
    try {
      await Promise.all([rfiAnswer.click(), stackAnswer.click()]);
      await page.evaluate(async name => {
        const deadline = performance.now() + 5000;
        while (performance.now() < deadline) {
          const {pending} = await navigator.locks.query();
          if (pending.filter(lock => lock.name === name).length === 2) return;
          await new Promise(resolve => setTimeout(resolve, 20));
        }
        throw new Error('Both answer handlers must queue for the score lock');
      }, lockName);
    } finally {
      await page.evaluate(() => { window.releaseScoreTestLock(); delete window.releaseScoreTestLock; });
    }
    await Promise.all([page.locator('#feedback.show #verdict.good').waitFor(), other.locator('#compareVerdict.good').waitFor()]);
    const byPos = {[miss.pos]: {t: 1, c: 0}, 'スタック': {t: 1, c: 1}};
    const seat = byPos[next.pos] ??= {t: 0, c: 0};
    seat.t++;
    seat.c++;
    const expected = {total: 3, correct: 2, streak: 2, best: 2, byPos, misses: [miss]};
    await Promise.all([assertScores(page, expected), assertScores(other, expected)]);
    await Promise.all([assertAnalysisCounts(page, {'9max/random': 2}), assertAnalysisCounts(other, {'9max/random': 2})]);
    expected.analysis = await page.evaluate(() => stats.analysis);
    console.log('PASS  simultaneous graded answers in two real tabs preserve every answer, the streak, the position breakdown and the RFI miss.');
    return expected;
  } finally {
    await other.close();
  }
}

async function resetOfflineScores(page, site) {
  const other = await page.context().newPage();
  try {
    await other.goto(site.url);
    const before = await other.evaluate(() => stats);
    assert.ok(before.total > 0 && before.misses.length > 0);
    const miss = before.misses[0];
    const oldScore = {total: 1, correct: 0, streak: 0, best: 0, byPos: {[miss.pos]: {t: 1, c: 0}}, misses: [miss]};
    const writeLegacy = () => other.evaluate(score => localStorage.setItem('nlh-poker-trainer.stats.v1', JSON.stringify(score)), oldScore);
    await writeLegacy();
    await page.reload();
    await ready(page);
    await assertScores(page, before);
    await page.locator('#tab-stats').click();
    page.once('dialog', dialog => dialog.dismiss());
    await page.locator('#clearStats').click();
    await assertScores(page, before);
    await page.locator('#tab-stats').click();
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#clearStats').click();
    const empty = {total: 0, correct: 0, streak: 0, best: 0, byPos: {}, misses: []};
    await Promise.all([assertScores(page, empty), assertScores(other, empty)]);
    assert.equal(await page.evaluate(() => localStorage.getItem('nlh-poker-trainer.stats.v1')), null);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('nlh-poker-trainer.stats.v2')).total), 0);
    // An older, still-open v6 tab can write its v1 snapshot after the reset.
    // The v2 empty score is authoritative when the app is next opened.
    await writeLegacy();
    await page.reload();
    await ready(page);
    await assertScores(page, empty);
    await assertAnalysisCounts(page, {});
    console.log('PASS  confirmed reset clears both tabs and analytics; an offline reload ignores a later stale v6 write.');
  } finally {
    await other.close();
  }
}

async function reveal(control) {
  const closedSections = control.locator('xpath=ancestor::details[not(@open)]');
  while (await closedSections.count()) await closedSections.first().locator(':scope > summary').click();
  return control;
}

async function checkInstallability(page, startUrl) {
  const session = await page.context().newCDPSession(page);
  try {
    const manifest = await session.send('Page.getAppManifest');
    assert.equal(new URL(manifest.url).pathname, MOUNT + 'manifest.webmanifest');
    assert.deepEqual(manifest.errors, [], 'Chromium manifest validation');
    const {appId} = await session.send('Page.getAppId');
    assert.equal(appId, startUrl, 'installed identity must stay under the project path');
    const {product} = await session.send('Browser.getVersion');
    try {
      const {installabilityErrors} = await session.send('Page.getInstallabilityErrors');
      assert.deepEqual(installabilityErrors, [], 'Chromium installability errors');
      console.log('PASS  ' + product + ' reports no manifest or installability errors.');
    } catch (error) {
      if (!/wasn.t found|method not found/i.test(error.message)) throw error;
      console.log('INFO  ' + product + ' validated the manifest. Its CDP version omits the installability diagnostic.');
    }
  } finally {
    await session.detach();
  }
}

async function updateWorker(page) {
  return page.evaluate(async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    const terminal = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('No terminal state for the service worker update')), 20000);
      reg.addEventListener('updatefound', () => {
        const worker = reg.installing;
        worker.addEventListener('statechange', () => {
          if (worker.state === 'activated' || worker.state === 'redundant') {
            clearTimeout(timer);
            resolve(worker.state);
          }
        });
      }, {once: true});
    });
    const [state] = await Promise.all([terminal, reg.update()]);
    return state;
  });
}

async function contentsOfCurrentCache(page, site) {
  const snapshot = await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    const manifestUrl = document.querySelector('link[rel="manifest"]').href;
    const manifest = await (await fetch(manifestUrl)).json();
    const startUrl = new URL(manifest.start_url, manifestUrl).href;
    const icons = manifest.icons.map(icon => ({...icon, href: new URL(icon.src, manifestUrl).href}));
    const required = new Set([reg.scope, startUrl, manifestUrl, ...icons.map(icon => icon.href),
      ...Array.from(document.querySelectorAll('link[rel="icon"],link[rel="apple-touch-icon"],link[rel="stylesheet"],link[rel="preload"]'), link => link.href),
      ...Array.from(document.querySelectorAll('script[src]'), script => script.src)]);
    required.add(new URL('free-play-review-worker.js', reg.scope).href);
    const cacheName = 'nlh-poker-trainer-v9:' + reg.scope;
    if (!(await caches.has(cacheName))) throw new Error('Missing release cache: ' + cacheName);
    const cache = await caches.open(cacheName);
    for (const request of await cache.keys()) required.add(request.url);
    const bytes = {};
    for (const url of required) {
      const hit = await cache.match(url);
      if (!hit || !hit.ok) throw new Error('Missing cached asset: ' + url);
      const digest = await crypto.subtle.digest('SHA-256', await hit.arrayBuffer());
      bytes[url] = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
    }
    return {scope: reg.scope, startUrl, icons, required: [...required], cacheName, bytes};
  });
  assert.equal(new URL(snapshot.scope).pathname, MOUNT);
  assert.equal(snapshot.startUrl, new URL('index.html', snapshot.scope).href);
  for (const size of [192, 512]) {
    assert.ok(snapshot.icons.some(icon => icon.type === 'image/png' && icon.sizes.split(/\s+/).includes(size + 'x' + size)));
  }
  for (const url of snapshot.required) {
    assert.ok(url.startsWith(snapshot.scope), 'unexpected runtime dependency outside the mount: ' + url);
    const file = new URL(url).pathname.slice(MOUNT.length) || 'index.html';
    assert.equal(snapshot.bytes[url], sha256(site.archives.current.get(file)), 'stale or incorrect cached contents: ' + file);
  }
  return {startUrl: snapshot.startUrl, cacheName: snapshot.cacheName};
}

async function readTableRecords(page) {
  return page.evaluate(async () => {
    const value = request => new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const opening = indexedDB.open('nlh-free-play-v1');
    opening.onupgradeneeded = () => opening.transaction.abort();
    const db = await value(opening);
    try {
      const tx = db.transaction(['meta', 'sessions', 'hands']);
      const [active, sessions, hands] = await Promise.all([
        value(tx.objectStore('meta').get('active')), value(tx.objectStore('sessions').getAll()), value(tx.objectStore('hands').getAll())
      ]);
      return {active, session: sessions.find(session => session.id === active), hands: hands.filter(hand => hand.sessionId === active)};
    } finally { db.close(); }
  });
}

async function playBeforeUpgrade(page) {
  await page.locator('#tab-play').click();
  await page.locator('#fpStart').click();
  const controls = page.locator('#fpActions [data-fp-action]:enabled, #fpNext:enabled');
  const next = page.locator('#fpNext:enabled');
  await controls.first().waitFor();
  for (let decisions = 0; !await next.isVisible(); decisions++) {
    assert.ok(decisions < 10, 'the old table must settle the first hand after folds or checks');
    const action = page.locator('#fpActions [data-fp-action="fold"]:enabled, #fpActions [data-fp-action="check"]:enabled').first();
    await action.click();
    await controls.first().waitFor();
  }
  await page.locator('#fpStar').click();
  await page.locator('#fpStar[aria-pressed="true"]:enabled').waitFor();
  // A walk can finish a new hand before a hero decision. Leave the old app
  // precisely at an actionable decision, with the first hand bookmarked.
  do {
    const number = Number(await page.locator('#fpTable').getAttribute('data-hand'));
    assert.ok(number < 20, 'the old table must offer a hero decision');
    await next.click();
    await page.locator('#fpTable[data-hand="' + (number + 1) + '"]').waitFor();
    await controls.first().waitFor();
  } while (await next.isVisible());
  const records = await readTableRecords(page);
  assert.ok(records.session && records.session.completed >= 1 && records.hands[0].starred);
  const cards = await page.locator('#fpHeroCards .fp-card').allTextContents();
  assert.equal(cards.length, 2);
  return {...records, cards};
}

async function assertRestoredTable(page, {active, session, hands, cards}) {
  await page.locator('#fpTable[data-hand="' + session.number + '"]').waitFor();
  await page.locator('#fpActions [data-fp-action]:enabled').first().waitFor();
  assert.deepEqual(await readTableRecords(page), {active, session, hands}, 'upgrade changed committed play, past payouts or the bookmark');
  assert.deepEqual(await page.locator('#fpHeroCards .fp-card').allTextContents(), cards, 'exact pending cards are visible');
}

async function upgradeTest(site, profile, previous) {
  site.release = previous;
  const legacyCache = 'nlh-poker-trainer-' + previous + (previous === 'v3' ? '' : ':' + site.url);
  const sibling = new URL('/sibling-trainer/', site.url).href;
  const keptCaches = ['other-offline-app', 'nlh-poker-trainer-v3', 'nlh-poker-trainer-v4:' + sibling,
    'nlh-poker-trainer-v10:' + site.url];
  let context = await openProfile(profile);
  let installedId;
  let legacyScores;
  let oldTable;
  try {
    const page = await context.newPage();
    await page.goto(site.url);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    if (previous !== 'v3') await ready(page);
    assert.ok(await page.evaluate(name => caches.has(name), legacyCache));
    const legacySession = await context.newCDPSession(page);
    const legacyId = (await legacySession.send('Page.getAppId')).appId;
    await legacySession.detach();
    assert.equal(legacyId, new URL('index.html', site.url).href);
    if (withInstalledApp && ['v6', 'v7', 'v8'].includes(previous)) {
      await installStandalone(context, legacyId, site.url);
      installedId = legacyId;
    }
    await page.evaluate(async names => {
      for (const key of names) {
        const cache = await caches.open(key);
        await cache.put('/sibling-trainer/saved', new Response('sibling data'));
      }
    }, keptCaches);
    site.release = 'current';
    const interruptedAsset = {v6: 'stats-analysis-ui.js', v7: 'free-play-review-worker.js', v8: 'free-play-ui.js'};
    site.blockedFile = interruptedAsset[previous] || 'position-solutions.js';
    const failedBefore = site.failures;
    assert.equal(await updateWorker(page), 'redundant', 'incomplete update must not activate');
    assert.ok(site.failures > failedBefore, 'the interrupted asset must actually be requested');
    assert.ok(await page.evaluate(async scope => !(await caches.match(scope, {cacheName: 'nlh-poker-trainer-v9:' + scope})), site.url),
      'failed install must not publish a partially populated v9 shell');
    await site.stop();
    await context.setOffline(true);
    const oldPage = await page.reload();
    assert.ok(oldPage.fromServiceWorker(), 'earlier worker should still serve the old page offline');
    assert.equal(sha256(await oldPage.body()), sha256(site.archives[previous].get('index.html')), 'old release must remain complete');
    if (previous !== 'v3') await ready(page);
    if (previous === 'v7' || previous === 'v8') {
      legacyScores = await scoreAcrossTabs(page, site);
      if (previous === 'v8') oldTable = await playBeforeUpgrade(page);
    } else if (previous === 'v6') {
      await page.locator('#segFormat [data-f="9max"]').click();
      const miss = await currentRfi(page);
      await page.locator('#actionRow [data-a="call"]').click();
      await page.locator('#feedback.show #verdict.bad').waitFor();
      legacyScores = {total: 1, correct: 0, streak: 0, best: 0, byPos: {[miss.pos]: {t: 1, c: 0}}, misses: [miss]};
      assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('nlh-poker-trainer.stats.v1'))), legacyScores,
        'published v6 saved a real RFI answer while offline');
    } else {
      await page.locator('#actionRow [data-a="raise"]').click();
      await page.locator('#sizeRow button').first().click();
      if (previous === 'v5') assert.equal(await sessionTotal(page), 1);
      else assert.equal(await page.locator('#sbTotal').innerText(), '1');
    }
    site.blockedFile = null;
    await site.start();
    await context.setOffline(false);
    assert.equal(await updateWorker(page), 'activated');
    if (previous !== 'v3') {
      // The active worker claims old documents that check for an exact
      // readiness version. New and unrecognized clients see the actual release.
      await ready(page);
      const status = release => page.evaluate(release => new Promise((resolve, reject) => {
        const channel = new MessageChannel();
        const timer = setTimeout(() => reject(Error('No readiness response')), 5000);
        channel.port1.onmessage = event => { clearTimeout(timer); channel.port1.close(); resolve(event.data); };
        const request = {type: 'nlh-offline-status', repair: false};
        if (release) request.release = release;
        navigator.serviceWorker.controller.postMessage(request, [channel.port2]);
      }), release);
      assert.deepEqual(await status(), {version: 4, release: 5, ready: true});
      assert.deepEqual(await status(6), {version: 4, release: 6, ready: true});
      assert.deepEqual(await status(7), {version: 4, release: 7, ready: true});
      assert.deepEqual(await status(8), {version: 4, release: 8, ready: true});
      assert.deepEqual(await status(9), {version: 4, release: 9, ready: true});
      assert.deepEqual(await status(10), {version: 4, release: 9, ready: true});
    }
    await page.reload();
    await ready(page);
    assert.equal((await contentsOfCurrentCache(page, site)).startUrl, legacyId);
    const newSession = await context.newCDPSession(page);
    assert.equal((await newSession.send('Page.getAppId')).appId, legacyId, 'installed identity must survive the upgrade');
    await newSession.detach();
    assert.ok(await page.locator('[data-m="compare"]').isVisible());
    const preserved = await page.evaluate(async names => {
      return Promise.all(names.map(async key => {
        const response = await caches.match('/sibling-trainer/saved', {cacheName: key});
        return response ? response.text() : null;
      }));
    }, keptCaches);
    assert.deepEqual(preserved, keptCaches.map(() => 'sibling data'), 'other apps and newer installers retain their data');
    assert.ok(await page.evaluate(async ({name, scope}) => !(await caches.match(scope, {cacheName: name})),
      {name: legacyCache, scope: site.url}), 'v9 retires its earlier cached shell');
    console.log('PASS  ' + previous + ' remains playable after a failed upgrade. Retrying installs v9 with the same app ID and preserves other caches.');
    const migrated = previous === 'v6' ? await recordFirstAnalyzedHand(page, legacyScores) : {expected: legacyScores};
    if (previous === 'v7' || previous === 'v8') await assertScores(page, legacyScores, true);
    if (oldTable) {
      await page.locator('#tab-play').click();
      await assertRestoredTable(page, oldTable);
      const sound = page.locator('#fpSound');
      assert.equal(await sound.getAttribute('aria-pressed'), 'false', 'sound starts muted in the upgraded app');
      await sound.click();
      assert.equal(await sound.getAttribute('aria-pressed'), 'true');
    }
    if (installedId) {
      await clearHttpCache(page);
      await context.close();
      context = null;
      await site.stop();
      context = await openProfile(profile, true);
      await verifyInstalledLaunch(context, installedId, site, previous + ' installation upgraded to v9', migrated.expected, migrated.target, oldTable);
      await site.start();
    }
  } finally {
    await uninstallAndClose(context, profile, installedId);
  }
}

async function verifyOfflinePractice(page) {
  assert.equal(await page.locator('#offlineStatus').innerText(), 'オフライン準備完了');
  async function score(button) {
    const before = await sessionTotal(page);
    await button.click();
    await page.locator('#feedback.show:visible, #compareFeedback:visible').first().waitFor();
    assert.equal(await sessionTotal(page), before + 1, 'answer must be graded exactly once');
  }
  async function hint(id, value) {
    const control = await reveal(page.locator('#' + id));
    await control.selectOption(value);
  }
  for (const format of ['6max', '9max']) {
    await page.locator('#segFormat [data-f="' + format + '"]').click();
    const dealMode = await reveal(page.locator('#rfiDealMode'));
    await dealMode.selectOption('cycle');
    await page.locator('#actionRow [data-a="raise"]').click();
    await score(page.locator('#sizeRow button').first());
    assert.ok(await page.locator('#feedback.show').isVisible());
  }
  await page.locator('[data-m="flop"]').click();
  const forms = new Set();
  const observed = {total: 0, overcalls: 0, missedCalls: 0, lossBB: 0};
  for (let i = 0; i < 6 && forms.size < 2; i++) {
    const call = page.locator('#actionRow [data-a="call"]');
    if (await call.isVisible()) {
      await hint('hintEquity', 'after');
      const ev = await page.evaluate(() => {
        const {ev, finalPot} = flopCallMetrics(cur.spot);
        return Math.abs(ev) <= Number.EPSILON * finalPot ? 0 : ev;
      });
      await score(ev < 0 ? call : page.locator('#actionRow [data-a="fold"]'));
      observed.total++;
      if (ev < 0) observed.overcalls++;
      if (ev > 0) observed.missedCalls++;
      observed.lossBB += Math.abs(ev);
      assert.match(await page.locator('#equityValue').innerText(), /[\d.]+%/);
      forms.add('act');
    } else {
      await score(page.locator('#sizeRow button').first());
      forms.add('size');
    }
    await page.locator('#nextBtn').click();
  }
  assert.equal(forms.size, 2, 'both original flop forms must be usable offline');
  const flop = await page.evaluate(() => PracticeAnalysis.flopSummary(stats.analysis, '9max'));
  assert.deepEqual([flop.total, flop.overcalls, flop.missedCalls], [observed.total, observed.overcalls, observed.missedCalls]);
  assert.ok(Math.abs(flop.lossBB - observed.lossBB) < 1e-9, 'the dashboard retains the EV lost on actual answers');
  await page.locator('#tab-stats').click();
  await page.locator('#analysisFormat').selectOption('9max');
  assert.equal(await page.locator('#analysisFlopTotal').innerText(), observed.total + '問');
  const flopDetails = page.locator('#analysisFlop');
  if (await flopDetails.getAttribute('open') === null) await flopDetails.locator(':scope > summary').click();
  assert.match(await flopDetails.locator('.analysis-flop-line').innerText(), /EV差の合計.*BB/);
  await page.locator('#tab-train').click();
  console.log('PASS  offline flop decisions reach the correct format dashboard with the matching counts and EV loss.');
  await page.locator('[data-m="compare"]').click();
  await page.locator('#compareThemes [data-theme="position"]').click();
  const hand = async () => (await page.locator('#compareHand .pcard').allTextContents()).sort();
  const initialHand = await hand();
  const initialSeat = await page.locator('#compareHandLabel').innerText();
  await page.locator('#compareOtherSeat').click();
  assert.deepEqual(await hand(), initialHand);
  assert.notEqual(await page.locator('#compareHandLabel').innerText(), initialSeat);
  await score(page.locator('#compareActions [data-choice]').first());
  await page.locator('#compareOtherSeat').click();
  const initialDepth = await page.locator('#compareMeta').innerText();
  await page.locator('#compareSameSeatDepth').click();
  assert.deepEqual(await hand(), initialHand);
  assert.notEqual(await page.locator('#compareMeta').innerText(), initialDepth);
  const node = await reveal(page.locator('#compareNode'));
  const facingJam = await node.locator('option[value$="VsJam"]:enabled').first().getAttribute('value');
  await node.selectOption(facingJam);
  await hint('hintOdds', 'always');
  await hint('hintEquity', 'always');
  await hint('hintEv', 'always');
  assert.match(await page.locator('#oddsValue').innerText(), /\d/);
  assert.match(await page.locator('#equityValue').innerText(), /[\d.]+%/);
  assert.match(await page.locator('#evValue').innerText(), /\d/);
  await score(page.locator('#compareActions [data-choice="call"]'));
  assert.ok(await page.locator('#compareFeedback').isVisible());
  await hint('hintEv', 'never');
  assert.ok(!(await page.locator('#evHint').isVisible()));
  assert.ok(!(await page.locator('#compareActionEv').isVisible()));
  await page.locator('#compareThemes [data-theme="stack"]').click();
  await hint('hintEv', 'always');
  assert.ok(!(await page.locator('#evHint').isVisible()));
  await score(page.locator('#compareActions [data-choice]').first());
  assert.ok(await page.locator('#compareFeedback').isVisible());
  const stackExplanation = await reveal(page.locator('#comparePolicy'));
  assert.ok((await stackExplanation.innerText()).trim(), 'graded stack case explains the result');
  const firstStack = await page.locator('#compareHistory').innerText();
  await page.locator('#comparePair').click();
  assert.notEqual(await page.locator('#compareHistory').innerText(), firstStack);
  await score(page.locator('#compareActions [data-choice]').first());
  assert.ok(await page.locator('#compareFeedback').isVisible());
  assert.ok(await page.evaluate(() => document.documentElement.clientWidth === 375 &&
    document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1),
    'mobile document has horizontal overflow');
}

async function retryWithSessionWork(site, profile, scenario) {
  site.release = 'current';
  site.blockedFile = 'stack-drills.js';
  const editRange = scenario === 'edited';
  const context = await openProfile(profile);
  try {
    const page = await context.newPage();
    await page.goto(site.url);
    await page.locator('#offlineStatus[data-state="error"]').waitFor();
    assert.equal(await page.evaluate(() => typeof STACK_DRILLS), 'undefined');
    if (editRange) {
      await page.locator('#tab-range').click();
      await page.locator('#rangeGrid [data-hk="AA"]').click();
      await page.locator('#tab-train').click();
    } else {
      await page.locator('#actionRow [data-a="raise"]').click();
      await page.locator('#sizeRow button').first().click();
      await page.locator('#feedback.show').waitFor();
    }
    if (scenario === 'saved') {
      await page.reload();
      await page.locator('#offlineStatus[data-state="error"]').waitFor();
      assert.equal(await sessionTotal(page), 1, 'a previous score is present but this page has no new answers');
    }
    site.blockedFile = null;
    await page.locator('#offlineRetry').click();
    if (scenario !== 'saved') {
      await page.locator('#offlineStatus[data-state="reload"]').waitFor();
      assert.equal(await sessionTotal(page), editRange ? 0 : 1);
      if (editRange) assert.equal(await page.evaluate(() => Object.keys(custom).length), 1);
      assert.match(await page.locator('#offlineRetry').innerText(), /保存した版/);
      await page.locator('#offlineRetry').click();
    }
    await ready(page);
    assert.equal(await sessionTotal(page), editRange ? 0 : 1);
    assert.ok(await page.evaluate(() => Array.isArray(STACK_DRILLS) && STACK_DRILLS.length > 0));
    if (scenario === 'saved') console.log('PASS  a saved score survives automatic single-click recovery when the new page has no ongoing work.');
    else console.log('PASS  recovery preserves ' + (editRange ? 'unscored range edits' : 'scored work') +
      ' until the user chooses to reopen the complete app.');
  } finally {
    await context.close();
  }
}

async function interruptedBootstrap(site, profile) {
  site.release = 'current';
  site.blockedFile = 'offline-ready.js';
  const context = await openProfile(profile);
  try {
    const page = await context.newPage();
    await page.goto(site.url);
    await page.locator('#offlineStatus[data-state="error"]').waitFor();
    assert.equal(await page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())), false);
    const originalPage = await page.evaluate(() => performance.timeOrigin);
    await page.locator('#actionRow [data-a="raise"]').click();
    await page.locator('#sizeRow button').first().click();
    await page.locator('#feedback.show').waitFor();
    site.blockedFile = null;
    await page.locator('#offlineRetry').click();
    await ready(page);
    assert.equal(await sessionTotal(page), 1);
    assert.equal(await page.evaluate(() => performance.timeOrigin), originalPage, 'bootstrap retry should retain the open page');
    await contentsOfCurrentCache(page, site);
    console.log('PASS  retrying an interrupted readiness script completes offline preparation in the original scored session.');
  } finally {
    await context.close();
  }
}

async function interruptedAnalysisAsset(site, profile, file) {
  site.release = 'current';
  const context = await openProfile(profile);
  try {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    let previousAnalysis;
    if (file === 'stats-analysis.js') {
      site.blockedFile = null;
      await page.goto(site.url);
      await ready(page);
      await page.locator('#segFormat [data-f="9max"]').click();
      await page.locator('#actionRow [data-a="call"]').click();
      await page.locator('#feedback.show #verdict.bad').waitFor();
      await assertAnalysisCounts(page, {'9max/random': 1});
      previousAnalysis = await page.evaluate(() => stats.analysis);
      const {cacheName} = await contentsOfCurrentCache(page, site);
      assert.ok(await page.evaluate(async ({cacheName, file}) =>
        (await caches.open(cacheName)).delete(new URL(file, document.baseURI)), {cacheName, file}));
      await clearHttpCache(page);
    }
    site.blockedFile = file;
    await page.goto(site.url);
    await page.locator('#offlineStatus[data-state="error"]').waitFor();
    assert.ok(await page.locator('#offlineRetry').isVisible());
    const started = await page.evaluate(() => performance.timeOrigin);
    const isLoaded = () => page.evaluate(file => {
      if (file === 'stats-analysis.js') return typeof PracticeAnalysis !== 'undefined';
      if (file === 'stats-analysis-ui.js') return typeof PracticeAnalysisUI !== 'undefined';
      return document.querySelector('link[href="stats-analysis.css"]').sheet?.cssRules.length > 0;
    }, file);
    assert.equal(await isLoaded(), false, file + ' must be missing from the interrupted document');
    const handView = () => page.locator('#fpTable').evaluate(table => ({
      number: table.dataset.hand, street: table.dataset.street, pot: table.querySelector('#fpPot').textContent,
      cards: Array.from(table.querySelectorAll('.fp-card'), card => card.textContent)
    }));
    let runningHand;
    if (file.endsWith('.js')) {
      await page.locator('#tab-stats').click();
      assert.match(await page.locator('#practiceAnalysis').innerText(), /分析.*読み込めません/);
      await page.locator('#tab-train').click();
    } else {
      // Only the separate analytics stylesheet was interrupted. A user
      // can already have a live hand before retrying offline preparation.
      await page.locator('#tab-play').click();
      await page.locator('#fpStart').click();
      await page.locator('#fpTable').waitFor();
      runningHand = await handView();
    }
    if (previousAnalysis) {
      await page.locator('#segFormat [data-f="9max"]').click();
      await page.locator('#actionRow [data-a="call"]').click();
      await page.locator('#feedback.show #verdict.bad').waitFor();
      const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('nlh-poker-trainer.stats.v2')));
      assert.equal(saved.total, 2);
      assert.deepEqual(saved.analysis, previousAnalysis, 'an ordinary answer must preserve historical analysis when the model is missing');
    }
    site.blockedFile = null;
    await page.locator('#offlineRetry').click();
    if (previousAnalysis || runningHand) {
      await page.locator('#offlineStatus[data-state="reload"]').waitFor();
      assert.equal(await page.evaluate(() => performance.timeOrigin), started, 'current work remains open until confirmation');
      await page.locator('#offlineRetry').click();
    }
    await ready(page);
    assert.notEqual(await page.evaluate(() => performance.timeOrigin), started,
      'a ready cache must reopen the incomplete document after an explicit retry');
    assert.equal(await isLoaded(), true);
    if (runningHand) {
      await page.locator('#tab-play').click();
      await page.locator('#fpTable').waitFor();
      assert.deepEqual(await handView(), runningHand);
    }
    await page.locator('#tab-stats').click();
    await page.locator('#analysisFormat').waitFor();
    if (previousAnalysis) {
      assert.equal(await sessionTotal(page), 2);
      await assertAnalysisCounts(page, {'9max/random': 1});
    }
    assert.deepEqual(errors, [], 'interrupted analysis assets should leave the rest of the app operable: ' + file);
    console.log('PASS  interrupting ' + file + ' blocks readiness; retry loads the complete analysis dashboard.');
  } finally {
    await context.close();
  }
}

async function installStandalone(context, manifestId, installUrl) {
  const control = await context.browser().newBrowserCDPSession();
  try {
    await control.send('PWA.install', {manifestId, installUrlOrBundleUrl: installUrl});
    try {
      await control.send('PWA.changeAppUserSettings', {manifestId, displayMode: 'standalone'});
      const state = await control.send('PWA.getOsAppState', {manifestId});
      assert.ok(Number.isInteger(state.badgeCount), 'installed app has an OS registration');
    } catch (error) {
      await control.send('PWA.uninstall', {manifestId});
      throw error;
    }
  } finally {
    await control.detach();
  }
}

async function interruptedTableAsset(site, profile, file) {
  site.release = 'current';
  site.blockedFile = file;
  const failures = site.failures;
  const context = await openProfile(profile);
  try {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(site.url);
    await page.locator('#offlineStatus[data-state="error"]').waitFor();
    assert.ok(site.failures > failures);
    const started = await page.evaluate(() => performance.timeOrigin);
    if (file.endsWith('.js') && file !== 'free-play-review-worker.js') {
      await page.locator('#tab-play').click();
      assert.match(await page.locator('#freePlayPanel').innerText(), /読み込/);
      await page.locator('#tab-train').click();
    }
    site.blockedFile = null;
    await page.locator('#offlineRetry').click();
    await ready(page);
    if (file !== 'free-play-review-worker.js') assert.notEqual(await page.evaluate(() => performance.timeOrigin), started);
    await page.locator('#tab-play').click();
    await page.locator('#fpStart').waitFor();
    assert.deepEqual(errors, [], 'interrupted table asset prevented recovery: ' + file);
    console.log('PASS  missing ' + file + ' blocks install; explicit retry restores the complete practice table.');
  } finally {
    await context.close();
  }
}

async function uninstallAndClose(context, profile, manifestId) {
  try {
    if (manifestId) {
      context ||= await openProfile(profile, true);
      const control = await context.browser().newBrowserCDPSession();
      try { await control.send('PWA.uninstall', {manifestId}); }
      finally { await control.detach(); }
    }
  } finally {
    if (context) await context.close();
  }
}

async function launchStandalone(context, manifestId) {
  const control = await context.browser().newBrowserCDPSession();
  try {
    const [app] = await Promise.all([
      context.waitForEvent('page'),
      control.send('PWA.launch', {manifestId})
    ]);
    await app.waitForURL(manifestId);
    return app;
  } finally {
    await control.detach();
  }
}

async function verifyInstalledLaunch(context, manifestId, site, origin, expectedScores, targetReview, expectedTable) {
  const app = await launchStandalone(context, manifestId);
  try {
    await ready(app);
    assert.ok(await app.evaluate(() => matchMedia('(display-mode: standalone)').matches));
    assert.equal(await app.evaluate(() => navigator.onLine), false);
    await contentsOfCurrentCache(app, site);
    if (expectedScores) await assertScores(app, expectedScores, true);
    if (targetReview) {
      await verifyTargetedReview(app, targetReview);
      const raise = targetReview.q.raiseFreq === 1;
      await app.locator('#actionRow [data-a="' + (raise ? 'raise' : 'fold') + '"]').click();
      if (raise) await app.locator('#sizeRow button').first().click();
      await app.locator('#feedback.show #verdict.good').waitFor();
      assert.equal(await sessionTotal(app), expectedScores.total + 1);
      await assertAnalysisCounts(app, {'9max/cycle': 1, '9max/review': 1});
      await app.locator('#tab-stats').click();
      assert.match(await app.locator('#analysisReviewSummary').innerText(), /1問中\s*1問正解/);
      await app.locator('#tab-train').click();
      console.log('PASS  a cold offline installed app drills its recorded weakness and counts the correct rehearsal separately from the original deal.');
    }
    await app.locator('[data-m="compare"]').click();
    for (const theme of ['position', 'stack']) {
      await app.locator('#compareThemes [data-theme="' + theme + '"]').click();
      const before = await sessionTotal(app);
      await app.locator('#compareActions [data-choice]').first().click();
      await app.locator('#compareFeedback').waitFor();
      assert.equal(await sessionTotal(app), before + 1);
    }
    const updated = await app.evaluate(() => stats);
    await app.locator('#tab-play').click();
    if (expectedTable) {
      await assertRestoredTable(app, expectedTable);
      const sound = app.locator('#fpSound');
      assert.equal(await sound.getAttribute('aria-pressed'), 'true', 'sound preference survives the cold offline launch');
      await sound.click();
      assert.equal(await sound.getAttribute('aria-pressed'), 'false');
      await app.locator('#fpPause').click();
      await app.locator('#fpSummary .fp-summary-net').waitFor();
      await app.locator('#fpOnlyStarred').check();
      await app.locator('#fpHistory [data-fp-hand="1"]').click();
      assert.deepEqual(await app.locator('#fpReplay .fp-hero-cards .fp-card').allTextContents(), expectedTable.hands[0].cards);
      console.log('PASS  the v8 installation retained its exact live table and a playable bookmarked hand; the offline v9 sound toggle remembered its setting.');
    } else await app.locator('#fpStart').waitFor();
    const restored = expectedScores ? ', restored the pre-shutdown scores and exact RFI hand,' : '';
    console.log('PASS  ' + origin + ' cold-launched in a standalone window' + restored + ' and scored both comparison themes offline.');
    return updated;
  } finally {
    await app.close();
  }
}

async function freshInstallAndColdLaunch(site, profile) {
  site.release = 'current';
  site.blockedFile = 'flop-matchups.js';
  let context = await openProfile(profile);
  let installedId;
  try {
    let page = await context.newPage();
    await page.goto(site.url);
    await page.locator('#offlineStatus[data-state="error"]').waitFor();
    assert.ok(await page.locator('#offlineRetry').isVisible());
    assert.equal(await page.evaluate(() => !!navigator.serviceWorker.controller), false);
    await page.locator('[data-m="flop"]').click();
    await page.locator('#flopBankWarning').waitFor();
    assert.equal(await page.evaluate(() => hasFlopMatchups), false);
    site.blockedFile = null;
    await page.locator('#offlineRetry').click();
    // No test-initiated reload here. A user with no recorded answers should
    // be able to use the formerly missing bank on this same retry.
    await page.waitForFunction(() => typeof hasFlopMatchups !== 'undefined' && hasFlopMatchups);
    await ready(page);
    const {startUrl, cacheName} = await contentsOfCurrentCache(page, site);
    await checkInstallability(page, startUrl);
    assert.ok(await page.evaluate(() => hasFlopMatchups));
    assert.ok(await page.evaluate(async name => {
      const cache = await caches.open(name);
      return cache.delete(new URL('icon-512.png', location.href));
    }, cacheName), 'simulate eviction of an indispensable cached asset');
    await site.stop();
    await context.setOffline(true);
    assert.ok((await page.reload()).fromServiceWorker());
    await page.locator('#offlineStatus[data-state="error"]').waitFor();
    assert.ok(await page.locator('#offlineRetry').isVisible());
    await site.start();
    await context.setOffline(false);
    await page.locator('#offlineRetry').click();
    await ready(page);
    await contentsOfCurrentCache(page, site);
    console.log('PASS  the readiness indicator detects an evicted shell asset offline and user retry restores its exact bytes.');
    let savedScores = await scoreAcrossTabs(page, site);
    await page.reload();
    await ready(page);
    await assertScores(page, savedScores, true);
    console.log('PASS  reloading restores the exact score, position breakdown and the same two physical cards for RFI review.');
    if (withInstalledApp) {
      await installStandalone(context, startUrl, site.url);
      installedId = startUrl;
    }
    await clearHttpCache(page);
    await context.close();
    context = null;
    await site.stop();

    // A new browser process with the same profile, no listening server,
    // ordinary HTTP cache cleared and Chromium set offline before navigation.
    context = await openProfile(profile, true);
    const probe = await context.newPage();
    await assert.rejects(probe.goto(new URL('/uncached-network-probe', startUrl).href), /net::ERR_/);
    await probe.close();
    if (installedId) savedScores = await verifyInstalledLaunch(context, installedId, site, 'fresh v9 installation', savedScores);
    page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const response = await page.goto(startUrl);
    assert.ok(response.fromServiceWorker(), 'cold start must be served by the installed worker');
    await ready(page);
    assert.equal(await page.evaluate(() => navigator.onLine), false);
    assert.ok(await page.evaluate(() => hasFlopMatchups));
    await assertScores(page, savedScores, true);
    await verifyOfflinePractice(page);
    const secondNavigation = await page.goto(site.url + '?from=offline-home');
    assert.ok(secondNavigation.fromServiceWorker());
    await ready(page);
    assert.ok(await page.locator('[data-m="compare"]').isVisible());
    await resetOfflineScores(page, site);
    assert.deepEqual(errors, [], 'uncaught error during offline practice');
    console.log('PASS  interrupted first preparation recovered. Cold mobile launch and all four practice themes work with the server stopped.');
  } finally {
    await uninstallAndClose(context, profile, installedId);
  }
}

async function main() {
  if (withInstalledApp && process.platform !== 'linux') throw new Error('--installed uses an isolated Linux XDG environment.');
  const site = new Site();
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'nlh-pwa-'));
  try {
    await site.start();
    for (const release of Object.keys(HISTORIC_RELEASES)) {
      await upgradeTest(site, path.join(temp, 'upgrade-' + release), release);
    }
    await interruptedBootstrap(site, path.join(temp, 'bootstrap'));
    for (const file of ['stats-analysis.js', 'stats-analysis-ui.js', 'stats-analysis.css']) {
      await interruptedAnalysisAsset(site, path.join(temp, 'interrupted-' + file), file);
    }
    for (const file of ['free-play-engine.js', 'free-play-bots.js', 'free-play-review.js', 'free-play-postflop.js',
      'free-play-flop-data.js', 'free-play-flop-reference.js', 'free-play-river-reference.js',
      'free-play-ui.js', 'free-play.js', 'free-play-review-worker.js', 'free-play.css']) {
      await interruptedTableAsset(site, path.join(temp, 'interrupted-' + file), file);
    }
    for (const scenario of ['scored', 'edited', 'saved']) {
      await retryWithSessionWork(site, path.join(temp, scenario), scenario);
    }
    await freshInstallAndColdLaunch(site, path.join(temp, 'fresh'));
  } finally {
    await site.stop();
    fs.rmSync(temp, {recursive: true, force: true});
  }
}

if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = {Site, openProfile, clearHttpCache, ready, installStandalone, launchStandalone, uninstallAndClose};
