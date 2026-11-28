#!/usr/bin/env node
'use strict';

// Acceptance test only. Requires Node, Playwright, Chromium and the v3 commit
// in the local Git history. CHROMIUM_PATH can point to a system installation.
// The test serves both real releases locally with temporary browser profiles.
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
const LEGACY = '58e625756e4ae75aa71dbaed15d907f7293c8dee';
const LEGACY_CACHE = 'nlh-poker-trainer-v3';
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.css': 'text/css', '.ico': 'image/x-icon'
};
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

class Site {
  constructor() {
    this.release = 'current';
    this.blockedFile = null;
    this.failures = 0;
    this.legacy = new Map();
    for (const file of ['index.html', 'sw.js', 'flop-matchups.js', 'manifest.webmanifest', 'icon.svg']) {
      this.legacy.set(file, execFileSync('git', ['show', LEGACY + ':' + file], {cwd: ROOT}));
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
      let bytes;
      if (type && /^[\w.-]+$/.test(file)) {
        if (this.release === 'v3') bytes = this.legacy.get(file);
        else if (fs.existsSync(path.join(ROOT, file))) bytes = fs.readFileSync(path.join(ROOT, file));
      }
      if (!bytes) {
        res.writeHead(404, {'Cache-Control': 'no-store'}).end();
        return;
      }
      // Make stale v3 HTTP entries a real possibility during a v4 update.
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

async function openProfile(profile, offline = false) {
  const context = await chromium.launchPersistentContext(profile, {
    executablePath: chromiumPath(), headless: true, offline,
    env: withInstalledApp ? isolatedOsEnvironment(profile) : undefined,
    viewport: {width: 375, height: 812}, isMobile: true, hasTouch: true, deviceScaleFactor: 2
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

async function contentsOfCurrentCache(page) {
  const snapshot = await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    const manifestUrl = document.querySelector('link[rel="manifest"]').href;
    const manifest = await (await fetch(manifestUrl)).json();
    const startUrl = new URL(manifest.start_url, manifestUrl).href;
    const icons = manifest.icons.map(icon => ({...icon, href: new URL(icon.src, manifestUrl).href}));
    const required = new Set([reg.scope, startUrl, manifestUrl, ...icons.map(icon => icon.href),
      ...Array.from(document.querySelectorAll('link[rel="icon"],link[rel="apple-touch-icon"],link[rel="stylesheet"],link[rel="preload"]'), link => link.href),
      ...Array.from(document.querySelectorAll('script[src]'), script => script.src)]);
    const cacheName = (await caches.keys()).find(name => name.startsWith('nlh-poker-trainer-v') && name.endsWith(':' + reg.scope));
    if (!cacheName) throw new Error('Missing release cache for ' + reg.scope);
    const cache = await caches.open(cacheName);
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
  assert.ok(snapshot.startUrl.startsWith(snapshot.scope));
  for (const size of [192, 512]) {
    assert.ok(snapshot.icons.some(icon => icon.type === 'image/png' && icon.sizes.split(/\s+/).includes(size + 'x' + size)));
  }
  assert.ok(Number(snapshot.cacheName.match(/-v(\d+):/)[1]) > 3, 'must upgrade the v3 cache');
  for (const url of snapshot.required) {
    assert.ok(url.startsWith(snapshot.scope), 'unexpected runtime dependency outside the mount: ' + url);
    const file = new URL(url).pathname.slice(MOUNT.length) || 'index.html';
    assert.equal(snapshot.bytes[url], sha256(fs.readFileSync(path.join(ROOT, file))), 'stale or incorrect cached contents: ' + file);
  }
  return {startUrl: snapshot.startUrl, cacheName: snapshot.cacheName};
}

async function upgradeTest(site, profile) {
  site.release = 'v3';
  const context = await openProfile(profile);
  try {
    const page = await context.newPage();
    await page.goto(site.url);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    assert.ok(await page.evaluate(name => caches.has(name), LEGACY_CACHE));
    const legacySession = await context.newCDPSession(page);
    const legacyId = (await legacySession.send('Page.getAppId')).appId;
    await legacySession.detach();
    assert.equal(legacyId, new URL('index.html', site.url).href);
    await page.evaluate(async name => {
      for (const key of ['other-offline-app', name]) {
        const cache = await caches.open(key);
        await cache.put('/sibling-trainer/saved', new Response('sibling data'));
      }
    }, LEGACY_CACHE);
    site.release = 'current';
    site.blockedFile = 'position-solutions.js';
    const failedBefore = site.failures;
    assert.equal(await updateWorker(page), 'redundant', 'incomplete update must not activate');
    assert.ok(site.failures > failedBefore, 'the interrupted asset must actually be requested');
    await site.stop();
    await context.setOffline(true);
    assert.ok((await page.reload()).fromServiceWorker(), 'the v3 worker should still serve the old page');
    assert.equal(await page.locator('[data-m="compare"]').count(), 0);
    await page.locator('#actionRow [data-a="raise"]').click();
    await page.locator('#sizeRow button').first().click();
    assert.equal(await page.locator('#sbTotal').innerText(), '1');
    site.blockedFile = null;
    await site.start();
    await context.setOffline(false);
    assert.equal(await updateWorker(page), 'activated');
    await page.reload();
    await ready(page);
    assert.equal((await contentsOfCurrentCache(page)).startUrl, legacyId);
    assert.ok(await page.locator('[data-m="compare"]').isVisible());
    const preserved = await page.evaluate(async name => {
      return Promise.all(['other-offline-app', name].map(async key => {
        const response = await caches.match('/sibling-trainer/saved', {cacheName: key});
        return response ? response.text() : null;
      }));
    }, LEGACY_CACHE);
    assert.deepEqual(preserved, ['sibling data', 'sibling data']);
    console.log('PASS  v3 remains playable after a failed upgrade. Retrying installs the current shell and preserves sibling caches.');
  } finally {
    await context.close();
  }
}

async function verifyOfflinePractice(page) {
  const total = async () => Number(await page.locator('#sbTotal').innerText());
  async function score(button) {
    const before = await total();
    await button.click();
    assert.equal(await total(), before + 1, 'answer must be graded exactly once');
  }
  async function hint(id, value) {
    await page.locator('#mathHints details').evaluate(details => { details.open = true; });
    await page.locator('#' + id).selectOption(value);
  }
  for (const format of ['6max', '9max']) {
    await page.locator('#segFormat [data-f="' + format + '"]').click();
    await page.locator('#rfiDealMode').selectOption('cycle');
    await page.locator('#actionRow [data-a="raise"]').click();
    await score(page.locator('#sizeRow button').first());
    assert.ok(await page.locator('#feedback.show').isVisible());
  }
  await page.locator('[data-m="flop"]').click();
  const forms = new Set();
  for (let i = 0; i < 6 && forms.size < 2; i++) {
    const call = page.locator('#actionRow [data-a="call"]');
    if (await call.isVisible()) {
      await hint('hintEquity', 'after');
      await score(call);
      assert.match(await page.locator('#equityValue').innerText(), /[\d.]+%/);
      forms.add('act');
    } else {
      await score(page.locator('#sizeRow button').first());
      forms.add('size');
    }
    await page.locator('#nextBtn').click();
  }
  assert.equal(forms.size, 2, 'both original flop forms must be usable offline');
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
  const node = page.locator('#compareNode');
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
  assert.match(await page.locator('#hintContext').innerText(), /スタック/);
  assert.ok(!(await page.locator('#evHint').isVisible()));
  await score(page.locator('#compareActions [data-choice]').first());
  assert.ok(await page.locator('#compareFeedback').isVisible());
  assert.ok((await page.locator('#comparePolicy').innerText()).trim());
  const firstStack = await page.locator('#compareHistory').innerText();
  await page.locator('#comparePair').click();
  assert.notEqual(await page.locator('#compareHistory').innerText(), firstStack);
  await score(page.locator('#compareActions [data-choice]').first());
  assert.ok(await page.locator('#compareFeedback').isVisible());
  assert.ok(await page.evaluate(() => document.documentElement.clientWidth === 375 &&
    document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1),
    'mobile document has horizontal overflow');
}

async function retryWithSessionWork(site, profile, editRange) {
  site.release = 'current';
  site.blockedFile = 'stack-drills.js';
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
    }
    site.blockedFile = null;
    await page.locator('#offlineRetry').click();
    await page.locator('#offlineStatus[data-state="reload"]').waitFor();
    assert.equal(await page.locator('#sbTotal').innerText(), editRange ? '0' : '1');
    if (editRange) assert.equal(await page.evaluate(() => Object.keys(custom).length), 1);
    assert.match(await page.locator('#offlineRetry').innerText(), /保存した版/);
    await page.locator('#offlineRetry').click();
    await ready(page);
    assert.ok(await page.evaluate(() => Array.isArray(STACK_DRILLS) && STACK_DRILLS.length > 0));
    console.log('PASS  recovery preserves ' + (editRange ? 'unscored range edits' : 'scored work') +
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
    site.blockedFile = null;
    await page.locator('#offlineRetry').click();
    await ready(page);
    assert.equal(await page.locator('#sbTotal').innerText(), '1');
    assert.equal(await page.evaluate(() => performance.timeOrigin), originalPage, 'bootstrap retry should retain the open page');
    await contentsOfCurrentCache(page);
    console.log('PASS  retrying an interrupted readiness script completes offline preparation in the original scored session.');
  } finally {
    await context.close();
  }
}

async function verifyInstalledLaunch(context, manifestId) {
  const control = await context.browser().newBrowserCDPSession();
  try {
    const [app] = await Promise.all([
      context.waitForEvent('page'),
      control.send('PWA.launch', {manifestId})
    ]);
    await app.waitForURL(manifestId);
    await ready(app);
    assert.ok(await app.evaluate(() => matchMedia('(display-mode: standalone)').matches));
    assert.equal(await app.evaluate(() => navigator.onLine), false);
    await app.locator('[data-m="compare"]').click();
    for (const theme of ['position', 'stack']) {
      await app.locator('#compareThemes [data-theme="' + theme + '"]').click();
      const before = Number(await app.locator('#sbTotal').innerText());
      await app.locator('#compareActions [data-choice]').first().click();
      assert.equal(Number(await app.locator('#sbTotal').innerText()), before + 1);
      assert.ok(await app.locator('#compareFeedback').isVisible());
    }
    await app.close();
    console.log('PASS  installed Chromium PWA cold-launched in a standalone window and scored both comparison themes offline.');
  } finally {
    await control.detach();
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
    assert.match(await page.locator('#sizeNote').innerText(), /追加の問題/);
    site.blockedFile = null;
    await page.locator('#offlineRetry').click();
    // No test-initiated reload here. A user with no recorded answers should
    // be able to use the formerly missing bank on this same retry.
    await page.waitForFunction(() => typeof hasFlopMatchups !== 'undefined' && hasFlopMatchups);
    await ready(page);
    const {startUrl, cacheName} = await contentsOfCurrentCache(page);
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
    await contentsOfCurrentCache(page);
    console.log('PASS  the readiness indicator detects an evicted shell asset offline and user retry restores its exact bytes.');
    if (withInstalledApp) {
      const control = await context.browser().newBrowserCDPSession();
      try {
        await control.send('PWA.install', {manifestId: startUrl, installUrlOrBundleUrl: site.url});
        installedId = startUrl;
        await control.send('PWA.changeAppUserSettings', {manifestId: installedId, displayMode: 'standalone'});
        const state = await control.send('PWA.getOsAppState', {manifestId: installedId});
        assert.ok(Number.isInteger(state.badgeCount), 'installed app has an OS registration');
      } finally {
        await control.detach();
      }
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
    if (installedId) await verifyInstalledLaunch(context, installedId);
    page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const response = await page.goto(startUrl);
    assert.ok(response.fromServiceWorker(), 'cold start must be served by the installed worker');
    await ready(page);
    assert.equal(await page.evaluate(() => navigator.onLine), false);
    assert.ok(await page.evaluate(() => hasFlopMatchups));
    await verifyOfflinePractice(page);
    const secondNavigation = await page.goto(site.url + '?from=offline-home');
    assert.ok(secondNavigation.fromServiceWorker());
    await ready(page);
    assert.ok(await page.locator('[data-m="compare"]').isVisible());
    assert.deepEqual(errors, [], 'uncaught error during offline practice');
    console.log('PASS  interrupted first preparation recovered. Cold mobile launch and all four practice themes work with the server stopped.');
  } finally {
    try {
      if (installedId) {
        context ||= await openProfile(profile, true);
        const control = await context.browser().newBrowserCDPSession();
        try { await control.send('PWA.uninstall', {manifestId: installedId}); }
        finally { await control.detach(); }
      }
    } finally {
      if (context) await context.close();
    }
  }
}

async function main() {
  if (withInstalledApp && process.platform !== 'linux') throw new Error('--installed uses an isolated Linux XDG environment.');
  const site = new Site();
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'nlh-pwa-'));
  try {
    await site.start();
    await upgradeTest(site, path.join(temp, 'upgrade'));
    await interruptedBootstrap(site, path.join(temp, 'bootstrap'));
    await retryWithSessionWork(site, path.join(temp, 'scored'), false);
    await retryWithSessionWork(site, path.join(temp, 'edited'), true);
    await freshInstallAndColdLaunch(site, path.join(temp, 'fresh'));
  } finally {
    await site.stop();
    fs.rmSync(temp, {recursive: true, force: true});
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
