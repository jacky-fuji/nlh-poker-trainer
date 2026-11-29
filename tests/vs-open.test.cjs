'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {loadTrainer} = require('./load-trainer.cjs');

/* Aggregates verified 2026-11-29 against the Pokalab app's own
   displayed values (BTN vs CO, SB vs BTN, BB vs BTN exact) and the
   published NL50 PDF tree for the BB rows (within 0.5pt). */
const EXPECTED_AGG = {
  'MP vs UTG': [91.9, 0.0, 8.1], 'CO vs UTG': [91.6, 0.0, 8.4], 'CO vs MP': [90.4, 0.0, 9.6],
  'BTN vs UTG': [87.6, 5.2, 7.2], 'BTN vs MP': [86.0, 5.5, 8.5], 'BTN vs CO': [84.1, 5.3, 10.5],
  'SB vs UTG': [90.1, 4.3, 5.7], 'SB vs MP': [88.5, 4.2, 7.3], 'SB vs CO': [86.1, 4.8, 9.1],
  'SB vs BTN': [83.0, 4.1, 12.9],
  'BB vs UTG': [78.2, 16.7, 5.1], 'BB vs MP': [75.0, 18.5, 6.5], 'BB vs CO': [70.1, 21.5, 8.4],
  'BB vs BTN': [59.8, 27.6, 12.6], 'BB vs SB': [48.9, 32.8, 18.3]
};
const combos = hk => hk.length === 2 ? 6 : (hk[2] === 's' ? 4 : 12);

test('vs-open table: 15 matchups, complete and normalized', () => {
  const app = loadTrainer();
  const keys = app.VsOpen.keys();
  assert.equal(keys.length, 15);
  for (const key of keys) {
    const s = app.VsOpen.spot(key);
    const hands = Object.keys(s.hands);
    assert.equal(hands.length, 169, key);
    let agg = [0, 0, 0], total = 0;
    for (const hk of hands) {
      const h = s.hands[hk];
      const sum = h.fold + h.call + h.raise;
      assert.ok(Math.abs(sum - 1) < 0.002, `${key} ${hk} sums to ${sum}`);
      const n = combos(hk);
      agg[0] += n * h.fold; agg[1] += n * h.call; agg[2] += n * h.raise; total += n;
    }
    const exp = EXPECTED_AGG[key];
    assert.ok(exp, `expected aggregates recorded for ${key}`);
    agg.forEach((v, i) => {
      assert.ok(Math.abs(100 * v / total - exp[i]) < 0.15, `${key} agg[${i}] ${100 * v / total} vs ${exp[i]}`);
    });
    assert.equal(s.hands.AA.raise, 1, `${key} AA always 3-bets`);
    assert.equal(s.hands['72o'].fold, 1, `${key} 72o always folds`);
  }
});

test('vs-open table: call option exists only where the tree has one', () => {
  const app = loadTrainer();
  for (const key of app.VsOpen.keys()) {
    const s = app.VsOpen.spot(key);
    const hero = s.hero;
    const expectCall = hero === 'BTN' || hero === 'SB' || hero === 'BB';
    assert.equal(s.hasCall, expectCall, key);
    const f = app.VsOpen.freqs(key, 'A5s');
    assert.equal(Object.hasOwn(f, 'call'), expectCall, `${key} freqs call key`);
    assert.equal(s.openTo, s.opener === 'SB' ? 3 : 2.5, key);
  }
  assert.equal(app.VsOpen.spot('BTN vs CO').threeBetTo, 7.5);
  assert.equal(app.VsOpen.spot('SB vs BTN').threeBetTo, 12);
  assert.equal(app.VsOpen.spot('BB vs BTN').threeBetTo, 13);
  assert.equal(app.VsOpen.spot('BB vs SB').threeBetTo, 9);
  for (const [seat, pct] of Object.entries({UTG: 17.6, MP: 22.2, CO: 29.1, BTN: 43.4, SB: 43.6})) {
    assert.equal(app.VSOPEN_OPEN_PCT[seat], pct, `open% ${seat}`);
  }
});

function dealVsOpen(app, key, hk) {
  const next = app.nextVsOpenQuestion;
  const s = app.VsOpen.spot(key);
  try {
    app.nextVsOpenQuestion = () => ({mode: 'vsopen', vsKey: key, heroPos: s.hero, opener: s.opener,
      hk, cards: app.dealHandClass(hk)});
    app.state.mode = 'vsopen';
    app.newQuestion();
    assert.equal(app.cur.vsKey, key);
    assert.equal(app.cur.hk, hk);
  } finally {
    app.nextVsOpenQuestion = next;
  }
}

test('vs-open drill: BTN vs CO offers call, grades by chart frequency', () => {
  const app = loadTrainer();
  dealVsOpen(app, 'BTN vs CO', 'JTs'); // call 63.85% / 3-bet 36.15%
  const row = app.$('actionRow').innerHTML;
  assert.match(row, /data-a="call"/);
  assert.match(row, /3ベット/);
  app.answer('call');
  assert.equal(app.$('verdict').textContent, '◎ 正解');
  assert.match(app.$('freqList').innerHTML, /コール/);
  assert.match(app.$('explainSub').textContent, /Pokalab/);
  assert.match(app.$('explain').textContent, /JTs は BTN から/);
  assert.equal(app.stats.total, 1);
  assert.equal(app.stats.correct, 1);
  assert.equal(app.stats.byPos['対オープン'].t, 1);
});

test('vs-open drill: MP vs UTG has no call button and folds a trash hand correctly', () => {
  const app = loadTrainer();
  dealVsOpen(app, 'MP vs UTG', '72o');
  const row = app.$('actionRow').innerHTML;
  assert.doesNotMatch(row, /data-a="call"/);
  app.answer('raise');
  assert.equal(app.$('verdict').textContent, '× ミス');
  assert.match(app.$('explain').textContent, /コールがありません/);
  assert.equal(app.stats.correct, 0);
});

test('vs-open drill: BB defends AA with a 3-bet', () => {
  const app = loadTrainer();
  dealVsOpen(app, 'BB vs BTN', 'AA');
  assert.match(app.$('actionRow').innerHTML, /追加 1.5BB/);
  app.answer('raise');
  assert.equal(app.$('verdict').textContent, '◎ 正解');
  assert.match(app.$('freqList').innerHTML, /レイズ/);
});
