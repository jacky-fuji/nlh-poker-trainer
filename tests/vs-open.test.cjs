'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {loadTrainer} = require('./load-trainer.cjs');

/* NL50 tree (RELEASE 22). Aggregates verified 2026-11-29 against
   the Pokalab app's own displayed values for all 15 matchups
   (exact to display rounding) and the published NL50 PDF tree
   for the BB rows (exact). */
const EXPECTED_AGG = {
  'MP vs UTG': [91.9, 0.0, 8.1], 'CO vs UTG': [91.7, 0.0, 8.3], 'CO vs MP': [90.4, 0.0, 9.6],
  'BTN vs UTG': [87.4, 5.4, 7.2], 'BTN vs MP': [85.9, 5.8, 8.3], 'BTN vs CO': [83.9, 5.4, 10.6],
  'SB vs UTG': [90.0, 4.3, 5.7], 'SB vs MP': [88.5, 4.3, 7.2], 'SB vs CO': [86.2, 4.8, 9.1],
  'SB vs BTN': [82.9, 4.3, 12.8],
  'BB vs UTG': [78.3, 16.6, 5.1], 'BB vs MP': [75.0, 18.2, 6.7], 'BB vs CO': [70.0, 21.5, 8.5],
  'BB vs BTN': [59.7, 27.6, 12.7], 'BB vs SB': [48.4, 33.2, 18.3]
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
  for (const [seat, pct] of Object.entries({UTG: 17.6, MP: 22.3, CO: 29.1, BTN: 43.6, SB: 43.5})) {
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
  dealVsOpen(app, 'BTN vs CO', 'JTs'); // call 62% / 3-bet 38% (NL50 tree)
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
