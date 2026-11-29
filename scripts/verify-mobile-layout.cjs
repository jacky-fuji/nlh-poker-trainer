#!/usr/bin/env node
'use strict';

// Real Chromium in mobile portrait CSS pixels. Playwright is optional for the app.
// node scripts/verify-mobile-layout.cjs
// node scripts/verify-mobile-layout.cjs --report-only --root /path/to/older/checkout
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {chromium} = require('playwright');

const argumentsList = process.argv.slice(2);
const input = argumentsList.indexOf('--root');
const root = input < 0 ? path.resolve(__dirname, '..') : path.resolve(argumentsList[input + 1]);
const reportOnly = argumentsList.includes('--report-only');
const viewports = [[320, 568], [375, 667], [390, 844]];

function executablePath() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  if (fs.existsSync(chromium.executablePath())) return chromium.executablePath();
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    for (const name of ['chromium', 'chromium-browser', 'google-chrome']) {
      const candidate = path.join(dir, name);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  throw Error('Install a Playwright Chromium build or set CHROMIUM_PATH.');
}

function serve(req, res) {
  const name = new URL(req.url, 'http://localhost').pathname.slice(1) || 'index.html';
  const type = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
    '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml'}[path.extname(name)];
  const file = path.join(root, name);
  if (!type || !/^[\w.-]+$/.test(name) || !fs.existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, {'Content-Type': type, 'Cache-Control': 'no-store'}).end(fs.readFileSync(file));
}

// Executed in the page. Render each banked deal through the production renderer
// to measure real text wrapping, cards and controls without random sampling.
function measureFormat(format) {
  const $ = selector => document.querySelector(selector);
  const visible = el => el && el.getClientRects().length && el.getBoundingClientRect().height > 0;
  const summaries = {}, issues = new Map(), measuredTables = new Set();
  function issue(label, detail) {
    if (!issues.has(label)) issues.set(label, detail);
  }
  function tap(el, detail) {
    if (!visible(el)) return;
    const r = el.getBoundingClientRect();
    if (r.width < 43.99 || r.height < 43.99) issue('target ' + detail, r.width.toFixed(1) + '×' + r.height.toFixed(1));
  }
  function checkContent(selector, detail) {
    for (const el of document.querySelectorAll(selector)) {
      if (!visible(el)) continue;
      const r = el.getBoundingClientRect(), css = getComputedStyle(el);
      if (r.left < -1 || r.right > innerWidth + 1) issue('horizontal ' + selector, detail + ' ' + el.textContent.trim());
      if (el.clientWidth && el.scrollWidth > el.clientWidth + 1 && /hidden|clip/.test(css.overflowX)) {
        issue('clipped width ' + selector, detail + ' ' + el.textContent.trim());
      }
      if (el.clientHeight && el.scrollHeight > el.clientHeight + 1 && /hidden|clip/.test(css.overflowY)) {
        issue('clipped height ' + selector, detail + ' ' + el.textContent.trim());
      }
    }
  }
  function tableLabels(detail) {
    const variant = cur.mode + cur.heroPos + (cur.spot?.streetActions.map(a => a.pos + a.action).join() || '');
    if (measuredTables.has(variant)) return;
    measuredTables.add(variant);
    const labels = [];
    for (const el of document.querySelectorAll('#seatLayer .ppos, #seatLayer .pstack, #seatLayer .pstatus, #seatLayer .dealerbtn, #boardRow .pcard, #potLine')) {
      if (!visible(el) || !el.textContent.trim()) continue;
      const seat = el.closest('.pseat');
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let text = walker.nextNode(); text; text = walker.nextNode()) {
        const content = text.textContent.trim();
        if (!content) continue;
        let clipped = false;
        for (let parent = text.parentElement; parent && parent !== el.parentElement; parent = parent.parentElement) {
          if (getComputedStyle(parent).clipPath !== 'none') clipped = true; // accessible name with no visible ink
        }
        if (clipped) continue;
        const range = new Range();
        range.selectNodeContents(text);
        for (const rect of range.getClientRects()) {
          if (rect.width && rect.height) labels.push({rect, group: seat || el, text: content});
        }
      }
    }
    for (let i = 0; i < labels.length; i++) for (let j = i + 1; j < labels.length; j++) {
      const a = labels[i], b = labels[j];
      if (a.group === b.group) continue;
      const width = Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left);
      const height = Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top);
      if (width > 2 && height > 2) issue('overlapping table text', detail + ', ' + a.text + ' / ' + b.text + ' (' + width.toFixed(1) + '×' + height.toFixed(1) + ')');
    }
  }
  function capture(group, id) {
    window.scrollTo({top: 0, behavior: 'instant'});
    const selector = cur.mode === 'compare' ? '#compareActions button' : '#actionRow button, #sizeRow button';
    const buttons = Array.from(document.querySelectorAll(selector)).filter(b => visible(b) && !b.disabled);
    if (!buttons.length) throw Error(group + ' ' + id + ' has no enabled answer');
    const bounds = buttons.map(b => b.getBoundingClientRect());
    const y = Math.max(...bounds.map(r => r.bottom));
    const row = summaries[group] || (summaries[group] = {count: 0, max: 0, worst: '', tap: Infinity});
    row.count++;
    row.tap = Math.min(row.tap, ...bounds.map(r => Math.min(r.width, r.height)));
    if (group === 'RFI random' && id === 'BTN AKs') row.buttonAks = y;
    if (y > row.max) { row.max = y; row.worst = id; }
    if (scrollY !== 0 || document.documentElement.scrollWidth > innerWidth + 1) issue('document overflow', group + ' ' + id);
    if (group === 'RFI amount' && visible($('#cancelRaise'))) {
      const back = $('#cancelRaise');
      tap(back, 'RFI Back');
      if (back.getBoundingClientRect().bottom > innerHeight + 0.5) issue('RFI Back below viewport', id);
    }
    for (const [i, b] of buttons.entries()) {
      tap(b, group + ' ' + b.textContent.trim());
      if (b.tabIndex < 0 || !(b.textContent.trim() || b.getAttribute('aria-label'))) issue('unnamed or non-tabbable answer', group + ' ' + id);
      const r = bounds[i], x = r.left + r.width / 2, y = r.top + r.height / 2;
      if (y >= 0 && y < innerHeight && !b.contains(document.elementFromPoint(x, y))) issue('answer is covered', group + ' ' + id);
    }
    if (cur.mode !== 'compare') tableLabels(id);
    checkContent('#qText, #compareQuestion, #compareHistory, #compareSituation, #compareMeta, #heroLabel, #potLine, #actionHistory, #boardRow .pcard, #heroCards .pcard, #compareBoard .pcard, #compareHand .pcard, ' + selector, id);
  }
  function render(deal) {
    cur = deal;
    cur.stacks = genStacks();
    answered = false;
    renderQuestion();
  }
  const compareButton = $('#segMode [data-m="compare"]');
  $('#segFormat [data-f="' + format + '"]').click();
  $('#segMode [data-m="rfi"]').click();
  const topButtons = [...document.querySelectorAll('#segFormat button, #segMode button')].filter(visible);
  const rowTops = sel => [...document.querySelectorAll(sel)].filter(visible).map(b => b.getBoundingClientRect().top);
  const sameRow = tops => tops.length && Math.max(...tops) - Math.min(...tops) <= 2;
  if (topButtons.length !== 6 || !sameRow(rowTops('#segFormat button')) || !sameRow(rowTops('#segMode button')))
    issue('format or mode controls wrap or are missing', format);
  for (const b of topButtons) if (b.scrollWidth > b.clientWidth + 1) issue('selector label clipped: ' + b.textContent.trim(), format);
  for (const b of [...topButtons, ...document.querySelectorAll('.tabs button')]) tap(b, b.textContent.trim());
  for (const dealMode of ['random', 'cycle']) {
    const control = $('#rfiDealMode');
    control.value = dealMode;
    control.dispatchEvent(new Event('change'));
    const seats = FORMATS[format].positions.filter(s => s !== 'BB');
    for (const seat of seats) {
      for (const hk of ['77', 'AKs', 'T9o']) {
        const total = seats.length * 169;
        const cards = hk === 'AKs' ? ['A♠', 'K♠'] : dealHandClass(hk);
        const deal = {mode: 'rfi', heroPos: seat, hk, cards};
        if (dealMode === 'cycle') Object.assign(deal, {cycleStep: total, cycleTotal: total});
        render(deal);
        capture('RFI ' + dealMode, seat + ' ' + hk);
        if (dealMode === 'random' && hk === 'AKs') {
          $('#actionRow [data-a="raise"]').click();
          capture('RFI amount', seat);
        }
      }
    }
  }
  $('#segMode [data-m="flop"]').click();
  for (const spot of FLOP_SPOTS) {
    const heroPos = spot.heroPos || 'BTN', id = spot.board.join('') + ' ' + heroPos;
    render({mode: 'flop', spot, heroPos, hk: handKeyFromCards(...spot.hero), cards: spot.hero.slice()});
    if (!visible($('#heroCards')) || !visible($('#boardRow')) ||
        $('#heroCards').innerText.replace(/\s/g, '') !== spot.hero.join('') ||
        $('#boardRow').innerText.replace(/\s/g, '') !== spot.board.join('')) issue('missing dealt cards', id);
    if (spot.type === 'act') {
      const question = $('#qText').innerText.replace(/\s/g, '');
      for (const [seat, hole] of Object.entries(spot.showdown.opponents)) {
        if (!question.includes(seat) || !question.includes(hole.join(''))) issue('missing known opponent in question', id);
      }
    }
    capture('flop ' + spot.type, id);
  }
  compareButton.click();
  $('#compareThemes [data-theme="position"]').click();
  for (const b of document.querySelectorAll('#compareThemes button')) tap(b, b.textContent.trim());
  // Each legal private hand and public line in the current (filtered) bank.
  const shape = (board, spr, node) => board + ' SPR' + spr + ' ' + node;
  const switched = new Set(), seen = new Set();
  let n = 0;
  for (const solution of POSITION_SOLUTIONS) {
    for (const model of solution.models) for (const rows of Object.values(model.policy)) {
      n += rows.filter(row => row.reach > 1e-8 && row.ev).length;
    }
  }
  for (let i = 0; i <= 2 * n && seen.size < n; i++) {
    const id = shape(cur.solutionId, cur.spr, cur.node);
    const key = id + ' ' + cur.handKey;
    if (!seen.has(key)) {
      seen.add(key);
      capture('comparison position', key);
    }
    if (!switched.has(id)) {
      switched.add(id);
      const select = $('#compareNode'), alternative = [...select.options].find(o => !o.disabled && o.value !== select.value);
      if (alternative) {
        select.value = alternative.value;
        select.dispatchEvent(new Event('change'));
        if (visible($('#compareSelectionNote'))) capture('comparison changed hand', id + ' to ' + alternative.value);
      }
    }
    if (seen.size < n) ComparisonPractice.next();
  }
  if (seen.size !== n) throw Error('Incomplete comparison position coverage');
  $('#compareThemes [data-theme="stack"]').click();
  const stackIds = new Set();
  for (let i = 0; i <= 2 * STACK_DRILLS.length && stackIds.size < STACK_DRILLS.length; i++) {
    if (!stackIds.has(cur.drillId)) { stackIds.add(cur.drillId); capture('comparison stack', cur.drillId); }
    if (stackIds.size < STACK_DRILLS.length) ComparisonPractice.next();
  }
  if (stackIds.size !== STACK_DRILLS.length) throw Error('Incomplete stack coverage');
  return {summaries, issues: Object.fromEntries(issues)};
}

async function keyboardAccess(page) {
  const keyboard = page.keyboard;
  async function activate(selector, key = 'Enter') {
    const button = page.locator(selector).first();
    assert.ok(await button.isVisible(), selector + ' visible');
    await button.focus();
    await keyboard.press(key);
  }
  async function disclosure(selector) {
    await activate(selector + ' > summary');
    assert.ok(await page.locator(selector).evaluate(d => d.open), selector + ' opens with keyboard');
    const bounds = await page.locator(selector + ' > summary').boundingBox();
    assert.ok(bounds && bounds.height >= 44 && bounds.width >= 44, selector + ' summary target');
  }
  await activate('#segMode [data-m="rfi"]', 'Space');
  await disclosure('#rfiDealControls');
  await page.locator('#rfiDealMode').selectOption('cycle');
  assert.ok(await page.locator('#rfiCycleProgress').isVisible(), 'cycle progress accessible');
  await activate('#rfiDealControls > summary');
  const currentQuestion = await page.evaluateHandle(() => cur);
  const rfiSnapshot = () => page.evaluate(() => ({
    cards: cur.cards.slice(), seat: cur.heroPos, stacks: {...cur.stacks}, step: cur.cycleStep,
    publicCards: document.getElementById('heroCards').innerText, score: stats.total, correct: stats.correct, answered
  }));
  const dealt = await rfiSnapshot();
  await activate('#actionRow [data-a="raise"]', 'Space');
  assert.equal(await page.evaluate(() => document.activeElement === document.querySelector('#sizeRow button')), true);
  const amounts = page.locator('#sizeRow button:visible');
  for (let i = 0; i < await amounts.count(); i++) await keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'cancelRaise', 'Tab reaches Back after raise amounts');
  await keyboard.press('Enter');
  assert.ok(await page.evaluate(ref => cur === ref, currentQuestion), 'Back preserves the question object');
  assert.deepEqual(await rfiSnapshot(), dealt, 'Back preserves the cards, cycle step and unscored state');
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('data-a')), 'raise', 'Back returns focus to Raise');
  assert.equal(await amounts.count(), 0);
  await currentQuestion.dispose();
  await disclosure('#mathHints details');
  for (const id of ['hintOdds', 'hintEquity', 'hintEv']) {
    const select = page.locator('#' + id);
    const box = await select.boundingBox();
    assert.ok(box && box.height >= 44 && box.width >= 44, id + ' select target');
    await select.focus();
    await keyboard.press('End');
    await keyboard.press('Enter');
    assert.equal(await select.inputValue(), 'never', id + ' keyboard selection');
    await select.selectOption('after');
  }
  await activate('#mathHints summary');
  if (await page.locator('#spotDetails').count()) {
    await disclosure('#spotDetails');
    assert.ok(await page.locator('#sitMeta').isVisible() && await page.locator('#sizeNote').isVisible(), 'scenario detail accessible');
    await activate('#spotDetails > summary');
  }
  const before = await page.locator('#sbTotal').textContent();
  assert.ok(!await page.locator('#sbTotal').isVisible(), 'score hidden on practice screen');
  assert.equal(await page.locator('#segStakes button:visible').count(), 0, 'stake selector absent');
  await activate('#actionRow [data-a="fold"], #actionRow [data-a="nonraise"]', 'Space');
  await page.locator('#feedback.show #verdict').waitFor();
  await activate('#tab-stats');
  assert.equal(await page.locator('#view-stats #sbTotal').innerText(), String(Number(before) + 1));
  await activate('#tab-train');
  await activate('#segMode [data-m="compare"]');
  await activate('#compareThemes [data-theme="position"]');
  await disclosure('#compareRanges');
  assert.ok(await page.locator('#compareRangesText').isVisible(), 'both ranges accessible');
  await activate('#compareRanges > summary');
  await activate('#compareActions button', 'Space');
  await page.locator('#compareVerdict').waitFor();
}

async function analysisAccess(page) {
  const form = '#analysisFormat';
  const deal = '#analysisDeal';
  const zone = '[data-analysis-position="BTN"]';
  await page.evaluate(() => {
    const sample = emptyStats();
    const rfi = (format, deal, pos, hk, action) => {
      state.format = format;
      const raiseFreq = getFreq(hk, pos);
      const ok = action === 'raise' ? raiseFreq > 0 : raiseFreq < 1;
      return applyStatsChange(sample, {ok, pos, miss: null,
        analysisEntry: {kind: 'rfi', format, deal, pos, hk, action, raiseFreq}});
    };
    state.format = '6max';
    for (const hk of ALL_HANDS.slice(0, 35)) {
      const action = getFreq(hk, 'BTN') > 0 ? 'raise' : 'fold';
      rfi('6max', 'random', 'BTN', hk, action);
    }
    rfi('6max', 'random', 'BTN', '72o', 'raise');
    rfi('9max', 'cycle', 'CO', 'AA', 'fold');
    applyStatsChange(sample, {ok: false, pos: 'フロップ', miss: null,
      analysisEntry: {kind: 'flop', format: '6max', action: 'call', callEV: -5.333}});
    localStorage.setItem(STATS_STORAGE_KEY, JSON.stringify(sample));
  });
  await page.reload();
  await page.locator('#offlineStatus[data-state="ready"]').waitFor();
  await page.locator('#tab-stats').click();
  assert.equal(await page.locator('#analysisRfiTotal').innerText(), '36');
  assert.equal(await page.locator('#analysisRfiWrong').innerText(), '1');
  const layout = await page.locator(form + ', ' + deal).evaluateAll(controls => controls.map(control => {
    const {top, width, height} = control.getBoundingClientRect();
    return {top, width, height};
  }));
  for (const item of layout) assert.ok(item.width >= 44 && item.height >= 44, 'filter touch target');
  assert.ok(Math.abs(layout[0].top - layout[1].top) < 1, 'analysis filters sit side by side');

  const button = page.locator(zone + ' > summary');
  await button.focus();
  await page.keyboard.press('Enter');
  const target = page.locator('[data-analysis-review="outside"][data-position="BTN"]');
  await target.waitFor();
  assert.match(await page.locator(zone).innerText(), /72o/);
  assert.ok((await target.boundingBox()).height >= 44, 'targeted review touch target');
  await page.locator('#analysisGridToggle-BTN').click();
  assert.equal(await page.locator('[data-analysis-grid="BTN"] .analysis-cell').count(), 169);
  await page.locator('#analysisHand-BTN').selectOption('72o');
  assert.match(await page.locator(zone + ' .analysis-hand-result').innerText(), /72o.*1問.*1回/);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'expanded analysis has no horizontal overflow');
  await page.locator('#analysisFlop > summary').click();
  assert.match(await page.locator('#analysisFlop').innerText(), /5\.33 BB/);

  await page.locator(form).selectOption('9max');
  await page.locator(deal).selectOption('cycle');
  assert.equal(await page.locator('#analysisRfiTotal').innerText(), '1');
  assert.equal(await page.locator('#analysisRfiWrong').innerText(), '1');
  assert.match(await page.locator('[data-analysis-position="CO"] > summary').innerText(), /見送り 1/);
  await page.locator(form).selectOption('6max');
  await page.locator(deal).selectOption('random');
  assert.equal(await page.locator(zone).evaluate(details => details.open), true, 'the seat expansion survives filter changes');
  await target.click();
  assert.deepEqual(await page.evaluate(() => [state.format, cur.deal, cur.heroPos, cur.hk]), ['6max', 'review', 'BTN', '72o']);
  await page.locator('#actionRow [data-a="fold"]').click();
  await page.locator('#feedback.show #verdict.good').waitFor();
  await page.locator('#tab-stats').click();
  assert.equal(await page.locator('#analysisRfiTotal').innerText(), '36');
  assert.match(await page.locator('#analysisReviewSummary').innerText(), /1問中 1問正解/);
}

async function run() {
  const server = http.createServer(serve);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  const failures = [];
  try {
    browser = await chromium.launch({headless: true, executablePath: executablePath()});
    console.log('Chromium ' + browser.version() + ', mobile portrait, DPR 1, CSS pixels. Root ' + root);
    for (const [width, height] of viewports) {
      const context = await browser.newContext({viewport: {width, height}, isMobile: true, hasTouch: true, deviceScaleFactor: 1});
      try {
        await context.addInitScript(() => {
          let seed = 20261128;
          Math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
        });
        const page = await context.newPage();
        await page.goto('http://127.0.0.1:' + server.address().port + '/');
        await page.waitForFunction(() => document.querySelector('#offlineStatus').dataset.state === 'ready');
        await page.evaluate(() => document.fonts.ready);
        for (const format of ['6max', '9max']) {
          const {summaries, issues} = await page.evaluate(measureFormat, format);
          const prefix = width + '×' + height + ' ' + format;
          const groups = [];
          for (const [name, row] of Object.entries(summaries)) {
            const reference = row.buttonAks ? ' [BTN A♠K♠ ' + Math.ceil(row.buttonAks) + 'px]' : '';
            groups.push(name + ' ' + Math.ceil(row.max) + 'px (' + row.count + ')' + reference);
            if (row.max > height + 0.5) failures.push(prefix + ' ' + name + ' bottom ' + row.max.toFixed(1) + 'px: ' + row.worst);
          }
          for (const [key, value] of Object.entries(issues)) failures.push(prefix + ' ' + key + ': ' + value);
          const minTarget = Math.min(...Object.values(summaries).map(row => row.tap));
          console.log(prefix + ': ' + groups.join(', ') + '; smallest answer dimension ' + minTarget.toFixed(1) + 'px');
        }
        if (!reportOnly) {
          await keyboardAccess(page);
          await analysisAccess(page);
        }
      } finally { await context.close(); }
    }
  } finally {
    if (browser) await browser.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
  if (failures.length) {
    for (const failure of failures) console.error(failure);
    if (!reportOnly) process.exitCode = 1;
  } else console.log('All measured options fit and all target/overflow checks passed.');
}

run().catch(error => { console.error(error); process.exitCode = 1; });
