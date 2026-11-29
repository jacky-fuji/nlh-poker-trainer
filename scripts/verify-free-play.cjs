#!/usr/bin/env node
'use strict';

// Browser acceptance, using only the table's visible controls for decisions.
// Run with Playwright and Chromium: node scripts/verify-free-play.cjs
// On Linux add --installed for a real OS-installed PWA cold launch.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {devices} = require('playwright');
const {Site, openProfile, clearHttpCache, ready, installStandalone, launchStandalone, uninstallAndClose} = require('./verify-pwa.cjs');
const Engine = require('../free-play-engine.js');

const HANDS = 100;
const installed = process.argv.includes('--installed');
const android = {userAgent: devices['Pixel 5'].userAgent, viewport: {width: 360, height: 640}, screen: {width: 360, height: 640}};
const sum = values => values.reduce((total, n) => total + n, 0);

// The test never mutates IndexedDB. Read the same committed snapshot across
// stores, including the persistent report cache when auditing the final archive.
async function stored(page, id, archive = false) {
  return page.evaluate(async ({id, archive}) => {
    const value = request => new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const opening = indexedDB.open('nlh-free-play-v1');
    opening.onupgradeneeded = () => opening.transaction.abort();
    const db = await value(opening);
    try {
      const tx = db.transaction(archive ? ['sessions','meta','hands','reports'] : ['sessions','meta']);
      const sessions = tx.objectStore('sessions');
      const [session, active, hands, reports] = await Promise.all([
        value(id ? sessions.get(id) : sessions.getAll()),
        value(tx.objectStore('meta').get('active')),
        archive ? value(tx.objectStore('hands').index('sessionId').getAll(id)) : [],
        archive ? value(tx.objectStore('reports').index('sessionId').getAll(id)) : []
      ]);
      return {session: id ? session : session[0], active, hands, reports};
    } finally { db.close(); }
  }, {id, archive});
}

async function commitAfter(page, session, action) {
  await action();
  const deadline = Date.now() + 15000;
  do {
    const {session: next} = await stored(page, session.id);
    if (next.revision > session.revision) {
      assert.equal(next.revision, session.revision + 1, 'one interaction makes one durable game change');
      return next;
    }
    await new Promise(resolve => setTimeout(resolve, 20));
  } while (Date.now() < deadline);
  throw Error('No durable response to the UI on hand ' + session.number + ': ' + await page.locator('#freePlayPanel').innerText());
}

async function publicTable(page, session) {
  const selector = '#fpTable[data-hand="' + session.number + '"]';
  await page.locator(selector).waitFor();
  // Busy renders disable buttons until the transaction (including CPU turns)
  // completes. The public tree must be ready for a decision or the next deal.
  await page.locator('#fpActions button[data-fp-action]:enabled, #fpNext:enabled, #fpRebuy:enabled').first().waitFor();
  const frame = await page.locator('#freePlayPanel').evaluate(panel => {
    const table = panel.querySelector('#fpTable');
    const texts = (root, css) => [...root.querySelectorAll(css)].map(node => node.textContent);
    const seats = [...table.querySelectorAll('[data-fp-seat]')].map(seat => ({
      pos: seat.getAttribute('aria-label').split('、')[1],
      stack: seat.querySelector('.fp-stack').textContent,
      shown: texts(seat, '.fp-card')
    }));
    const actions = [...panel.querySelectorAll('#fpActions button[data-fp-action]:enabled')];
    return {number: Number(table.dataset.hand), street: table.dataset.street, seats,
      board: texts(table, '#fpBoard .fp-card'), hero: texts(table, '#fpHeroCards .fp-card'),
      pot: table.querySelector('#fpPot').textContent, done: !!panel.querySelector('#fpNext, #fpRebuy'),
      actions: actions.map(button => button.dataset.fpAction), text: panel.innerText,
      labels: [...panel.querySelectorAll('[aria-label],[title]')].map(node => (node.getAttribute('aria-label') || '') + ' ' + node.title).join(' '),
      minTouch: Math.min(...actions.map(button => Math.min(button.offsetWidth, button.offsetHeight))),
      width: document.documentElement.clientWidth, documentWidth: document.documentElement.scrollWidth};
  });
  assert.equal(frame.number, session.number);
  assert.equal(frame.width, 360);
  assert.ok(frame.documentWidth <= frame.width + 1, 'horizontal overflow on the small Android viewport');
  assert.ok(frame.minTouch >= 40, 'offered action has a small touch target: ' + frame.minTouch);
  assert.doesNotMatch(frame.text + frame.labels, /ポットオッズ|エクイティ|EQT|期待値|コールEV|GTO|ソルバー|推奨アクション|レイズ頻度|勝率/i,
    'strategy advice leaked into a live or just-completed table');
  // Replay the durable actions in Node only to check the presented public
  // state. The policy below sees button names and the hand counter only.
  const view = Engine.view(Engine.replay(session.live.initial, session.live.actions), 0);
  assert.deepEqual(frame.hero, view.seats[0].cards);
  assert.deepEqual(frame.board, view.board);
  assert.deepEqual(frame.seats.map(s => s.pos), view.seats.map(s => s.pos));
  assert.deepEqual(frame.seats.map(s => 2 * parseFloat(s.stack.replace(/,/g, ''))), view.seats.map(s => s.stack));
  assert.equal(2 * Number(frame.pot.match(/[\d,.]+/)[0].replace(/,/g, '')), view.done ? view.result.pot : view.pot);
  assert.equal(frame.done, view.done);
  for (let i = 1; i < 6; i++) {
    assert.deepEqual(frame.seats[i].shown, view.done && view.result.reason === 'showdown' && !view.seats[i].folded ? view.seats[i].cards : [],
      'opponent cards exposed before public showdown or after folding');
  }
  if (!view.done) {
    assert.equal(view.actor, 0);
    const l = view.legal;
    const legal = [l.fold && 'fold', l.check && 'check', l.call > 0 && 'call',
      l.raise && l.minTo < l.maxTo && 'raise', l.raise && 'allin'].filter(Boolean);
    assert.deepEqual(frame.actions.slice().sort(), legal.sort(), 'table must offer exactly the legal actions');
  }
  return frame;
}

function choose(actions, number, first) {
  if (first && number % 13 === 1 && actions.includes('raise')) return 'raise';
  if (first && number % 11 === 3 && actions.includes('allin')) return 'allin';
  if (first && number % 4 === 0 && actions.includes('fold')) return 'fold';
  return actions.includes('check') ? 'check' : 'call';
}

async function answer(page, session, action, validateRaise) {
  const button = page.locator('#fpActions [data-fp-action="' + action + '"]');
  let to;
  if (action === 'raise') {
    await button.click();
    const input = page.locator('#fpRaiseTo');
    const min = Number(await input.getAttribute('min'));
    const submit = page.locator('#fpSubmitRaise');
    if (validateRaise) {
      for (const illegal of [min - 0.5, min + 0.25, Number(await input.getAttribute('max')) + 0.5]) {
        await input.fill(String(illegal));
        assert.ok(await submit.isDisabled(), 'illegal amount was submittable: ' + illegal);
      }
      assert.equal((await stored(page, session.id)).session.revision, session.revision);
    }
    await input.fill(String(min));
    to = min * 2;
  }
  const next = await commitAfter(page, session, () => action === 'raise' ? page.locator('#fpSubmitRaise').click() : button.click());
  const written = next.live.actions[session.live.actions.length];
  assert.equal(written.type, action === 'allin' ? 'raise' : action);
  if (to !== undefined) assert.equal(written.to, to, 'raise-to amount is preserved in half-BB');
  return next;
}

function verifyArchive(snapshot) {
  const {session, hands, reports} = snapshot;
  assert.equal(session.completed, HANDS);
  assert.equal(session.status, 'ended');
  assert.ok(!snapshot.active, 'ended sessions must release the one active table');
  assert.equal(hands.length, HANDS);
  assert.deepEqual(reports.map(r => r.number), hands.map(r => r.number));
  const results = {fold: 0, showdown: 0, sidePots: 0, refunds: 0, decisions: 0, covered: 0, withEV: 0, net: 0};
  let prevFinal = null;
  for (const [index, row] of hands.entries()) {
    assert.equal(row.number, index + 1);
    assert.equal(row.initial.button, (hands[0].initial.button + index) % 6);
    if (!prevFinal) {
      assert.deepEqual(row.initial.stacks, [200,200,200,200,200,200]);
    } else {
      // Stacks persist between hands (cash-game table): each deal starts
      // from the previous hand's final stacks. A CPU who cannot post the
      // big blind reloads to 200, and a busted hero rebuys to 200 (the
      // harness advances via the rebuy button in that case).
      const expected = prevFinal.slice();
      for (let i = 1; i < 6; i++) if (expected[i] < 2) expected[i] = 200;
      if (expected[0] < 2) expected[0] = 200;
      assert.deepEqual(row.initial.stacks, expected, 'hand ' + row.number + ' must start from the previous final stacks');
    }
    const hand = Engine.replay(row.initial, row.actions);
    const v = Engine.view(hand, 0);
    assert.equal(v.done, true);
    assert.equal(row.position, v.seats[0].pos);
    assert.deepEqual(row.cards, v.seats[0].cards);
    assert.equal(row.net, v.seats[0].stack - v.seats[0].start);
    assert.equal(row.pot, v.result.pot);
    assert.equal(sum(v.seats.map(s => s.stack)), sum(row.initial.stacks), 'chips must balance after every hand');
    assert.equal(sum(v.seats.map(s => s.total)), sum(v.result.payouts) + sum(v.result.refunds));
    for (const seat of v.seats) assert.equal(seat.stack, seat.start - seat.total + v.result.payouts[seat.index] + v.result.refunds[seat.index]);
    for (const pot of v.result.pots) {
      assert.equal(sum(pot.awards), pot.amount);
      assert.ok(pot.winners.every(i => pot.eligible.includes(i) && !v.seats[i].folded));
    }
    results[v.result.reason]++;
    results.sidePots += Number(v.result.pots.length > 1);
    results.refunds += Number(v.result.refunds.some(n => n > 0));
    const heroActions = v.history.filter(e => e.seat === 0 && ['check','fold','call','raise'].includes(e.type));
    const report = reports[index].analysis;
    assert.deepEqual(report.cards, row.cards);
    assert.deepEqual(report.board, v.board);
    assert.equal(report.netBB, row.net / 2);
    assert.equal(report.decisions.length, heroActions.length);
    assert.equal(report.coverage.total, report.coverage.compared + report.coverage.uncovered);
    for (const [i, decision] of report.decisions.entries()) {
      assert.equal(decision.action.type, heroActions[i].type);
      assert.equal(decision.street, heroActions[i].street);
      assert.equal(decision.board.length, {preflop: 0, flop: 3, turn: 4, river: 5}[decision.street]);
      if (decision.status === 'uncovered') assert.equal(decision.lossBB, null, 'unsupported spot was assigned a numerical EV loss');
    }
    results.decisions += heroActions.length;
    results.covered += report.coverage.compared;
    results.withEV += report.coverage.withEV;
    results.net += row.net;
    prevFinal = v.seats.map(s => s.stack);
  }
  assert.equal(session.net, results.net);
  assert.ok(results.fold && results.showdown && results.decisions > 0);
  return results;
}

async function reviewFirst(page, selected, checkBookmark = true) {
  const filter = page.locator('#fpOnlyStarred');
  if (checkBookmark) {
    await filter.check();
    assert.deepEqual(await page.locator('#fpHistory [data-fp-hand]').evaluateAll(items => items.map(b => Number(b.dataset.fpHand))), [1]);
  }
  await page.locator('#fpHistory [data-fp-hand="' + selected.number + '"]').click();
  const replay = page.locator('#fpReplay');
  await replay.waitFor();
  const slider = page.locator('#fpReplayRange');
  const last = Number(await slider.getAttribute('max'));
  assert.equal(last, selected.actions.length);
  assert.equal(await slider.inputValue(), '0');
  assert.deepEqual(await replay.locator('.fp-hero-cards .fp-card').allTextContents(), selected.cards);
  assert.equal(await replay.locator('.fp-board .fp-card').count(), 0);
  // Study replay reveals every seat's dealt cards from the first frame,
  // including players who folded (owner-requested behaviour, PR #2). The
  // live table still hides them until showdown; only the replay differs.
  assert.equal(await replay.locator('.fp-shown-cards .fp-card').count(), 10);
  assert.ok(await page.locator('#fpReplayPrev').isDisabled());
  await page.locator('#fpReplayNext').click();
  assert.equal(await slider.inputValue(), '1');
  await page.locator('#fpReplayPrev').click();
  await slider.focus();
  await slider.press('End');
  assert.equal(Number(await slider.inputValue()), last);
  assert.ok(await page.locator('#fpReplayNext').isDisabled());
  const view = Engine.view(Engine.replay(selected.initial, selected.actions), 0);
  const raw = Engine.replay(selected.initial, selected.actions);
  assert.deepEqual(await replay.locator('.fp-board .fp-card').allTextContents(), view.board);
  for (const seat of raw.seats.slice(1)) {
    assert.deepEqual(await replay.locator('[data-fp-seat="' + seat.index + '"] .fp-card').allTextContents(),
      seat.cards, 'study replay must show every dealt hand, folded or not');
  }
  const decision = page.locator('#fpPickDecision');
  if (await decision.isVisible()) {
    const step = await decision.locator('option').nth(1).getAttribute('value');
    await decision.selectOption(step);
    assert.equal(await slider.inputValue(), step);
    await replay.locator('.fp-decision').waitFor();
  }
  await page.locator('#fpBackReview').click();
  if (checkBookmark) await filter.uncheck();
}

async function verifyGraphAndOrder(page, hands) {
  const trend = [0];
  for (const row of hands) trend.push(trend.at(-1) + row.net / 2);
  const plot = await page.locator('#fpNetChart polyline').evaluate(line => Array.from(line.points, p => [p.x, p.y]));
  assert.equal(plot.length, trend.length, '100 hands fit individually on this chart');
  const low = trend.indexOf(Math.min(...trend)), high = trend.indexOf(Math.max(...trend));
  const scale = low === high ? 0 : (plot[high][1] - plot[low][1]) / (trend[high] - trend[low]);
  assert.ok(low === high || scale < 0);
  plot.forEach(([x, y], i) => {
    assert.ok(i === 0 || plot[i - 1][0] < x);
    assert.ok(Math.abs(y - (plot[low][1] + scale * (trend[i] - trend[low]))) < 0.03, 'incorrect cumulative BB at hand ' + i);
  });
  const byPot = hands.slice().sort((a, b) => b.pot - a.pot || b.number - a.number);
  await page.locator('#fpHistoryOrder').selectOption('pot');
  const more = page.locator('#fpMoreHands');
  while (await more.isVisible()) await more.click();
  assert.deepEqual(await page.locator('#fpHistory [data-fp-hand]').evaluateAll(items => items.map(b => Number(b.dataset.fpHand))), byPot.map(row => row.number));
  await reviewFirst(page, byPot[0], false);
  await page.locator('#fpHistoryOrder').selectOption('recent');
}

async function main() {
  if (installed && process.platform !== 'linux') throw Error('--installed requires Linux and temporary XDG directories.');
  const site = new Site({});
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nlh-free-play-'));
  const profile = path.join(dir, 'profile'), errors = [], outside = [], used = new Set(), streets = new Set();
  let context, appId, decisions = 0, cold = false, paused = false, firstRecord;
  const track = page => {
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => { if (/^https?:/.test(request.url()) && !request.url().startsWith(site.url)) outside.push(request.url()); });
  };
  try {
    await site.start();
    context = await openProfile(profile, false, android);
    let page = await context.newPage();
    track(page);
    await page.goto(site.url);
    await ready(page);
    assert.ok(await page.evaluate(() => /Android/i.test(navigator.userAgent) && navigator.maxTouchPoints > 0));
    if (installed) {
      const manifestId = new URL('index.html', site.url).href;
      await installStandalone(context, manifestId, site.url);
      appId = manifestId;
    }
    await page.locator('#tab-play').click();
    await page.locator('#fpStart').click();
    await page.locator('#fpTable').waitFor();
    let {session} = await stored(page);
    let acted = false;
    while (session.number <= HANDS) {
      const frame = await publicTable(page, session);
      if (!frame.done) {
        streets.add(frame.street);
        if (!cold && session.number >= 3 && session.live.actions.length) {
          const snapshot = await stored(page, session.id, true);
          await clearHttpCache(page);
          await context.close();
          context = null;
          await site.stop();
          context = await openProfile(profile, true, android);
          const probe = await context.newPage();
          await assert.rejects(probe.goto(new URL('/uncached-probe', site.url).href), /net::ERR_/);
          await probe.close();
          page = installed ? await launchStandalone(context, appId) : await context.newPage();
          track(page);
          if (!installed) assert.ok((await page.goto(site.url)).fromServiceWorker());
          await ready(page);
          assert.equal(await page.evaluate(() => navigator.onLine), false);
          if (installed) assert.ok(await page.evaluate(() => matchMedia('(display-mode: standalone)').matches));
          await page.locator('#tab-play').click();
          await page.locator('#fpTable').waitFor();
          assert.deepEqual(await stored(page, session.id, true), snapshot, 'cold restart changed the committed table, history or marks');
          assert.deepEqual(await publicTable(page, session), frame, 'cold restart changed the public decision');
          cold = true;
          console.log('PASS  stopped server and browser; cold offline launch restored the exact in-progress public decision and IndexedDB transactions.');
        }
        if (cold && !paused && session.number >= 5 && session.live.actions.length) {
          const original = session;
          session = await commitAfter(page, session, () => page.locator('#fpPause').click());
          assert.equal(session.status, 'paused');
          await page.locator('#fpSummary .fp-summary-net').waitFor({timeout: 120000});
          assert.equal(await page.locator('#fpHistory [data-fp-hand="' + session.number + '"]').count(), 0, 'unfinished hand leaked into review');
          await reviewFirst(page, firstRecord);
          session = await commitAfter(page, session, () => page.locator('#fpResume').click());
          assert.deepEqual(session.live, original.live);
          assert.equal(session.status, 'playing');
          paused = true;
        }
        const action = choose(frame.actions, session.number, !acted);
        session = await answer(page, session, action, !used.has('raise'));
        acted = true; used.add(action); decisions++;
      } else {
        if (session.number === 1) {
          session = await commitAfter(page, session, () => page.locator('#fpStar').click());
          firstRecord = (await stored(page, session.id, true)).hands[0];
          assert.ok(firstRecord.starred);
        }
        if (session.number === HANDS) break;
        if (session.number % 25 === 0) console.log('INFO  completed ' + session.number + ' hands through the live controls.');
        // Stacks persist between hands now; when the hero is busted the
        // done-state offers a rebuy button instead of the next-hand one.
        const advance = await page.locator('#fpNext').count() ? '#fpNext' : '#fpRebuy';
        session = await commitAfter(page, session, () => page.locator(advance).click());
        acted = false;
      }
    }
    assert.ok(cold && paused);
    assert.deepEqual([...used].sort(), ['allin','call','check','fold','raise']);
    assert.deepEqual([...streets].sort(), ['flop','preflop','river','turn']);
    const finishStarted = Date.now();
    session = await commitAfter(page, session, () => page.locator('#fpEnd').click());
    await page.locator('#fpSummary .fp-summary-net').waitFor({timeout: 240000});
    const finishSeconds = ((Date.now() - finishStarted) / 1000).toFixed(1);
    const snapshot = await stored(page, session.id, true);
    const audited = verifyArchive(snapshot);
    assert.equal(decisions, audited.decisions);
    const summaryLine = await page.locator('#fpSummary .fp-summary-net').innerText();
    assert.match(summaryLine, /^100ハンド/);
    const shownNet = summaryLine.match(/収支\s*([+−±-]?[\d,.]+)\s*BB/)[1].replace(/[,±]/g, '').replace('−', '-');
    assert.equal(Number(shownNet), audited.net / 2);
    await verifyGraphAndOrder(page, snapshot.hands);
    await reviewFirst(page, firstRecord);
    await page.locator('#fpLobby').click();
    await page.locator('[data-fp-session="' + session.id + '"]').click();
    await page.locator('#fpSummary .fp-summary-net').waitFor();
    assert.deepEqual(await stored(page, session.id, true), snapshot, 'opening archived review altered completed results or reports');
    assert.equal(await page.evaluate(() => stats.total), 0, 'free play must not grade a drill answer');
    assert.deepEqual(errors, []);
    assert.deepEqual(outside, [], 'free play attempted a request outside its offline app scope');
    console.log('PASS  100 hands at one 360×640 Android-emulated table, ' + decisions + ' actual hero decisions, ' +
      audited.fold + ' folds, ' + audited.showdown + ' showdowns, ' + audited.sidePots + ' side pots, ' + audited.refunds +
      ' hands with uncalled chips returned. ' + audited.covered + ' decisions matched a reference, ' + audited.withEV +
      ' had a numeric EV comparison; the end-of-session summary was ready in ' + finishSeconds +
      ' s. Verified all payouts, rotating seats, saved reports, cumulative BB and replay controls.');
  } finally {
    try { await uninstallAndClose(context, profile, appId); }
    finally { await site.stop(); fs.rmSync(dir, {recursive: true, force: true}); }
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
