#!/usr/bin/env node
'use strict';

// Exercise the shipped UI and Web Audio graph, including a cold offline launch.
// Run: node scripts/verify-table-sounds.cjs (Playwright and Chromium required).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {Site, openProfile, ready, clearHttpCache} = require('./verify-pwa.cjs');

// A second, silent output branch meters the actual PCM reaching the native
// destination. The original context, signal path and autoplay policy stay intact.
function attachAudioMeter() {
  const meters = new Map(), voices = new WeakMap(), first = new WeakMap();
  const probe = {starts: [], nonSilentBlocks: 0, peak: 0};
  window.tableAudioProbe = probe;
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function(...args) {
    const result = connect.apply(this, args);
    if (args[0] instanceof AudioDestinationNode) {
      const ctx = this.context;
      if (!meters.has(ctx)) {
        const meter = ctx.createScriptProcessor(512, 1, 1);
        meter.onaudioprocess = event => {
          let peak = 0;
          for (const sample of event.inputBuffer.getChannelData(0)) peak = Math.max(peak, Math.abs(sample));
          if (peak > 0.0001) probe.nonSilentBlocks++;
          probe.peak = Math.max(probe.peak, peak);
        };
        // The unmodified output buffer of the meter contains only zeroes.
        connect.call(meter, ctx.destination);
        meters.set(ctx, meter);
      }
      connect.call(this, meters.get(ctx));
    }
    return result;
  };
  const set = AudioParam.prototype.setValueAtTime;
  AudioParam.prototype.setValueAtTime = function(value, ...rest) {
    if (!first.has(this)) first.set(this, value);
    return set.call(this, value, ...rest);
  };
  const proto = AudioScheduledSourceNode.prototype, start = proto.start, stop = proto.stop;
  proto.start = function(...args) {
    const result = start.apply(this, args);
    if (this instanceof OscillatorNode) {
      const pulse = {type: this.type, frequency: first.get(this.frequency) ?? this.frequency.value,
        at: args[0] ?? this.context.currentTime, end: null};
      probe.starts.push(pulse);
      voices.set(this, pulse);
    }
    return result;
  };
  proto.stop = function(...args) {
    const result = stop.apply(this, args);
    if (voices.has(this)) voices.get(this).end = args[0] ?? this.context.currentTime;
    return result;
  };
  probe.finished = () => {
    const last = probe.starts.at(-1);
    if (!last) return true;
    const ctx = [...meters.keys()].at(-1);
    return ctx && last.end !== null && ctx.currentTime > last.end + 0.07;
  };
}

const count = page => page.evaluate(() => tableAudioProbe.starts.length);
const tableReady = page => page.locator('#fpNext:enabled,#fpActions [data-fp-action]:enabled').first().waitFor();
const toggle = page => page.locator('#fpSound');

async function audible(page, action, label) {
  const initial = await page.evaluate(() => ({n: tableAudioProbe.starts.length, blocks: tableAudioProbe.nonSilentBlocks}));
  await action();
  await page.waitForFunction(({n, blocks}) => tableAudioProbe.starts.length > n &&
    tableAudioProbe.nonSilentBlocks > blocks && tableAudioProbe.finished(), initial, {timeout: 6000});
  const pulses = await page.evaluate(n => tableAudioProbe.starts.slice(n), initial.n);
  assert.ok(pulses.every(p => p.end > p.at && p.frequency > 0), label + ': a tone had no positive duration/frequency');
  assert.ok(Math.max(...pulses.map(p => p.end)) - pulses[0].at < 1, label + ' should be a short cue sequence');
  return pulses.map(p => [p.type, p.frequency]);
}

async function quiet(page, action, label) {
  const before = await count(page);
  await action();
  // Scheduling occurs at commit. Allow an additional paint for display-only updates.
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  assert.equal(await count(page), before, label + ' unexpectedly scheduled audio');
}

async function pageAt(context, site, errors, offline = false) {
  await context.addInitScript(attachAudioMeter);
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(String(e)));
  const response = await page.goto(site.url);
  if (offline) {
    assert.ok(response.fromServiceWorker());
    assert.equal(await page.evaluate(() => navigator.onLine), false);
  }
  await ready(page);
  await page.locator('#tab-play').click();
  return page;
}

async function mutedSession(page) {
  assert.equal(await toggle(page).getAttribute('aria-pressed'), 'false');
  assert.equal(await count(page), 0, 'opening the table lobby should be silent by default');
  await quiet(page, async () => {
    await page.locator('#fpStart').click();
    await tableReady(page);
    for (let i = 0; i < 50 && !await page.locator('#fpNext').isVisible(); i++) {
      const actions = page.locator('#fpActions');
      const button = actions.locator('[data-fp-action="check"]:enabled, [data-fp-action="call"]:enabled').first();
      await button.click();
      await tableReady(page);
    }
    await page.locator('#fpNext').waitFor();
  }, 'default-off deal and play');
  await toggle(page).click();
  assert.equal(await toggle(page).getAttribute('aria-pressed'), 'true');
  await quiet(page, async () => {
    await page.locator('#fpStar').click();
    await tableReady(page);
    await page.evaluate(() => FreePlay.open());
    await page.locator('#fpPause').click();
    await page.locator('#fpSummary .fp-summary-net').waitFor({timeout: 90000});
    await page.locator('#fpHistory [data-fp-hand]').first().click();
    await page.locator('#fpReplay').waitFor();
    await page.locator('#fpReplayNext').click();
    await page.locator('#fpReplayPrev').click();
    await page.locator('#fpBackReview').click();
    await page.locator('#fpResume').click();
    await tableReady(page);
  }, 'bookmark, passive refresh and replay');
}

async function reachDecision(page) {
  // A BB walk may immediately finish a deal without a new hero turn. The
  // dealer rotates, so the following deal provides a decision in that case.
  for (let deals = 0; deals < 2 && await page.locator('#fpNext').isVisible(); deals++) {
    await page.locator('#fpNext').click();
    await tableReady(page);
  }
  const button = page.locator('#fpActions [data-fp-action="check"]:enabled, #fpActions [data-fp-action="call"]:enabled').first();
  await button.waitFor();
  return button;
}

async function audibleSession(page) {
  const button = await reachDecision(page);
  await page.waitForFunction(() => tableAudioProbe.starts.length > 0 && tableAudioProbe.finished());
  await audible(page, async () => { await button.click(); await tableReady(page); }, 'offline IndexedDB-committed decision');
  await reachDecision(page);
  await page.reload();
  await ready(page);
  return audible(page, async () => { await page.locator('#tab-play').click(); await tableReady(page); },
    'reopening a saved hero turn');
}

// The real engine provides three legal, isolated decisions with known audio
// meanings. Calibrating each via the UI avoids tying tests to a tuning, waveform
// count or action mix produced by the bots in a randomly dealt game.
function installDecisions() {
  const session = {id: 'sound-acceptance', number: 1, completed: 0, net: 0, status: 'playing', starred: false};
  let hand, sessionScreen, scenario;
  const passive = () => {
    const legal = FreeEngine.legal(hand);
    FreeEngine.act(hand, {type: legal.call ? 'call' : 'check'});
  };
  const controls = {
    start() { sessionScreen = 'table'; render(); },
    act(action) {
      render(true);
      FreeEngine.act(hand, action);
      if (scenario === 'batch') while (!hand.done && hand.actor !== 0) passive();
      if (scenario === 'raise') while (!hand.done && hand.actor !== 0) FreeEngine.act(hand, {type: 'fold'});
      render();
    },
    star() { session.starred = !session.starred; render(); }
  };
  function render(busy = false) {
    FreePlayUI.render({screen: sessionScreen, busy, session: sessionScreen === 'lobby' ? null : session,
      table: sessionScreen === 'lobby' ? null : FreeEngine.view(hand), sessions: [], hands: [],
      profiles: [null, ...FreePlayBots.profiles]}, controls);
  }
  function load(kind) {
    scenario = kind;
    const river = kind === 'check' || kind === 'chip';
    hand = FreeEngine.newHand({button: river ? 0 : 3, seed: 20261129, number: 1});
    if (river) {
      while (hand.street !== 'river') passive();
      if (kind === 'check') {
        while (hand.actor !== 0) passive();
      } else {
        FreeEngine.act(hand, {type: 'raise', to: FreeEngine.legal(hand).maxTo});
        while (hand.actor !== 0) FreeEngine.act(hand, {type: 'fold'});
      }
    }
    sessionScreen = kind === 'turn' ? 'lobby' : 'table';
    render();
  }
  window.soundCases = {load, render};
}

async function verifyCues(page, reopenedTurn) {
  await page.evaluate(installDecisions);
  const load = kind => page.evaluate(kind => soundCases.load(kind), kind);
  const press = action => page.locator('#fpActions [data-fp-action="' + action + '"]').click();
  await load('turn');
  const turn = await audible(page, () => page.locator('#fpStart').click(), 'your turn');
  assert.deepEqual(reopenedTurn, turn, 'a saved turn should alert once without replaying old actions');
  await load('check');
  const check = await audible(page, () => press('check'), 'check');
  await load('chip');
  const chip = await audible(page, () => press('call'), 'chips');
  assert.equal(new Set([check, chip, turn].map(tone => JSON.stringify(tone))).size, 3,
    'check, chips and own turn must sound distinct');
  await load('raise');
  await quiet(page, async () => {
    await press('raise');
    await page.locator('#fpRaisePresets [data-fp-preset="2.5"]').click();
  }, 'previewing a raise size');
  assert.deepEqual(await audible(page, () => page.locator('#fpSubmitRaise').click(), 'confirmed raise'), chip);
  await load('chip');
  await quiet(page, () => press('fold'), 'fold ending the hand');

  await load('batch');
  const many = await audible(page, () => press('call'), 'hero and CPU street');
  assert.deepEqual(many, [...chip, ...check, ...turn],
    'a CPU batch should play the hero, the last audible opponent and the new turn, once each');
  await quiet(page, async () => {
    await page.evaluate(() => { soundCases.render(true); soundCases.render(); soundCases.render(); });
    await page.locator('#fpStar').click();
  }, 'repainting the exact same hand');
  await toggle(page).click();
  assert.equal(await toggle(page).getAttribute('aria-pressed'), 'false');
  await quiet(page, async () => { await load('chip'); await press('call'); }, 'muted legal wager');
  return page.evaluate(() => ({blocks: tableAudioProbe.nonSilentBlocks, peak: tableAudioProbe.peak}));
}

async function main() {
  const site = new Site({}), directory = fs.mkdtempSync(path.join(os.tmpdir(), 'nlh-table-sounds-'));
  const profile = path.join(directory, 'profile'), errors = [];
  let context;
  try {
    await site.start();
    context = await openProfile(profile);
    let page = await pageAt(context, site, errors);
    await mutedSession(page);
    await clearHttpCache(page);
    await context.close();
    context = null;
    await site.stop();

    context = await openProfile(profile, true);
    page = await pageAt(context, site, errors, true);
    await tableReady(page);
    assert.equal(await toggle(page).getAttribute('aria-pressed'), 'true', 'enabled preference survived a cold offline launch');
    assert.equal(await count(page), 0, 'reopening the completed hand must be silent');
    const reopenedTurn = await audibleSession(page);
    const output = await verifyCues(page, reopenedTurn);
    await page.reload();
    await ready(page);
    await page.locator('#tab-play').click();
    assert.equal(await toggle(page).getAttribute('aria-pressed'), 'false', 'muted preference survived an offline reload');
    assert.equal(await count(page), 0, 'reopening a muted table must be silent');
    assert.deepEqual(errors, []);
    console.log('PASS  real Chromium Web Audio: three distinct cues, ' + output.blocks +
      ' non-silent PCM blocks (peak ' + output.peak.toFixed(4) + '); default mute, cold offline preferences and silent replay/passive renders.');
  } finally {
    try { if (context) await context.close(); }
    finally { await site.stop(); fs.rmSync(directory, {recursive: true, force: true}); }
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
