'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {loadTrainer} = require('./load-trainer.cjs');

const formats = {
  '6max': ['UTG', 'MP', 'CO', 'BTN', 'SB'],
  '9max': ['UTG', 'UTG+1', 'MP', 'MP+1', 'HJ', 'CO', 'BTN', 'SB']
};
const ranks = '23456789TJQKA';
const deck = Array.from('♠♥♦♣', suit => Array.from(ranks, rank => rank + suit)).flat();
const holdings = new Map();
for (const a of deck) {
  for (const b of deck) {
    if (a === b) continue;
    const [high, low] = ranks.indexOf(a[0]) >= ranks.indexOf(b[0]) ? [a, b] : [b, a];
    const hk = high[0] + low[0] + (high[0] === low[0] ? '' : high[1] === low[1] ? 's' : 'o');
    if (!holdings.has(hk)) holdings.set(hk, new Set());
    holdings.get(hk).add(a + b);
  }
}

function select(app, id, attribute, value) {
  app.$(id).querySelectorAll('button').find(b => b.getAttribute(attribute) === value).onclick();
}

function dealMode(app, value) {
  const input = app.$('rfiDealMode');
  input.value = value;
  input.onchange();
}

function spotKey(app) { return app.cur.heroPos + '|' + app.cur.hk; }

function play(app, action) {
  select(app, 'actionRow', 'data-a', action);
  if (action === 'raise') app.$('sizeRow').querySelectorAll('button')[0].onclick();
}

test('hand-class dealing can produce both card orders of every physical holding', () => {
  const app = loadTrainer({seed: 731261});
  assert.equal(holdings.size, 169);
  let combinations = 0;
  for (const [hk, expected] of holdings) {
    const observed = new Set();
    for (let i = 0; i < 1024; i++) observed.add(app.dealHandClass(hk).join(''));
    assert.deepEqual(observed, expected, hk);
    combinations += observed.size / 2;
  }
  assert.equal(combinations, 1326);
});

for (const [format, seats] of Object.entries(formats)) {
  test(format + ' deals two complete shuffled seat × hand-class cycles through the quiz', () => {
    const app = loadTrainer({seed: 240169});
    select(app, 'segFormat', 'data-f', format);
    dealMode(app, 'cycle');
    const total = 169 * seats.length;
    const expected = new Set(seats.flatMap(seat => [...holdings.keys()].map(hk => seat + '|' + hk)));
    const orders = [];
    for (let pass = 0; pass < 2; pass++) {
      const order = new Set();
      for (let i = 0; i < total; i++) {
        if (i || pass) app.$('nextBtn').onclick();
        const key = spotKey(app);
        assert.ok(!order.has(key), 'repeated ' + key + ' in cycle ' + (pass + 1));
        order.add(key);
        assert.ok(holdings.get(app.cur.hk).has(app.cur.cards.join('')), key);
        assert.equal(app.cur.cycleStep, i + 1);
        assert.equal(app.$('rfiCycleProgress').hidden, false);
        assert.ok(app.$('rfiCycleProgress').textContent.includes((i + 1) + ' / ' + total));

        let action = app.srcFreq(app.cur.hk, app.cur.heroPos) >= 0.5 ? 'raise' : 'fold';
        if (format === '6max' && action === 'fold' && app.cur.heroPos === 'SB') action = 'nonraise';
        const minority = format === '6max' && (key === 'BTN|84s' || key === 'SB|64s');
        if (minority) action = key === 'BTN|84s' ? 'raise' : 'nonraise';
        play(app, action);
        if (minority) assert.match(app.$('verdict').textContent, /混合/);
      }
      assert.deepEqual(order, expected);
      orders.push([...order]);
    }
    assert.notEqual(orders[0].at(-1), orders[1][0]);
    assert.notDeepEqual(orders[0], orders[1]);
    assert.equal(app.stats.total, 2 * total);
    assert.equal(app.stats.correct, app.stats.total);
  });
}

test('a new cycle avoids an immediate repeat even when the shuffle draws the previous final spot', () => {
  const app = loadTrainer();
  // First shuffle swaps only the two ends. The second shuffle leaves the
  // canonical order intact, so its next card would repeat the prior last.
  let initialSwap = true;
  app.Math.random = () => {
    if (!initialSwap) return 0.99999;
    initialSwap = false;
    return 0;
  };
  dealMode(app, 'cycle');
  for (let i = 1; i < 845; i++) app.newQuestion();
  assert.equal(spotKey(app), 'SB|22');
  app.newQuestion();
  assert.equal(app.cur.cycleStep, 1);
  assert.notEqual(spotKey(app), 'SB|22');
  assert.equal(app.stats.total, 0);
});

test('format, stakes, modes, tabs and missed-hand review preserve the session cycles', () => {
  const app = loadTrainer({seed: 229});
  assert.equal(app.$('rfiDealMode').value, 'random');
  dealMode(app, 'cycle');
  const first = app.cur;
  for (const tab of ['range', 'learn', 'stats', 'train']) app.$('tab-' + tab).onclick();
  select(app, 'segStakes', 'data-s', '25');
  assert.equal(app.cur, first);
  assert.equal(app.cur.cycleStep, 1);
  assert.equal(app.stats.total, 0);
  select(app, 'segFormat', 'data-f', '9max');
  assert.equal(app.cur.cycleStep, 1);
  const miss = app.cur;
  play(app, 'allin');
  assert.equal(app.stats.total, 1);
  select(app, 'segStakes', 'data-s', '13');
  assert.equal(app.cur.cycleStep, 2);
  select(app, 'segMode', 'data-m', 'flop');
  assert.equal(app.$('rfiDealControls').hidden, true);
  select(app, 'segFormat', 'data-f', '6max');
  select(app, 'segMode', 'data-m', 'rfi');
  assert.equal(app.$('rfiDealControls').hidden, false);
  assert.equal(app.cur.cycleStep, 2);
  assert.notEqual(spotKey(app), first.heroPos + '|' + first.hk);

  app.$('reviewBtn').onclick();
  assert.equal(app.state.format, '9max');
  assert.equal(app.state.stakes, '25');
  assert.equal(spotKey(app), miss.heroPos + '|' + miss.hk);
  assert.deepEqual(app.cur.cards, miss.cards);
  assert.equal(app.$('rfiCycleProgress').hidden, true);
  assert.equal(app.stats.total, 1);
  play(app, app.srcFreq(miss.hk, miss.heroPos) ? 'raise' : 'fold');
  app.$('nextBtn').onclick();
  assert.equal(app.cur.cycleStep, 3);
  dealMode(app, 'random');
  assert.equal(app.$('rfiCycleProgress').hidden, true);
  dealMode(app, 'cycle');
  assert.equal(app.cur.cycleStep, 4);
  select(app, 'segFormat', 'data-f', '6max');
  assert.equal(app.cur.cycleStep, 3);
  assert.equal(app.stats.total, 2);
  assert.equal(app.stats.correct, 1);
});
