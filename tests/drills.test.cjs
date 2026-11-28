'use strict';

const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const test = require('node:test');
const {loadTrainer} = require('./load-trainer.cjs');

const SEED = 20261128;
const ROUNDS = 500;
const ranks = '23456789TJQKA';
const deck = [...ranks].flatMap(rank => [...'♣♦♥♠'].map(suit => rank + suit));
const formats = {
  '6max': ['UTG', 'MP', 'CO', 'BTN', 'SB', 'BB'],
  '9max': ['UTG', 'UTG+1', 'MP', 'MP+1', 'HJ', 'CO', 'BTN', 'SB', 'BB']
};
const stakes = {'13': {sb: 1, bb: 3}, '25': {sb: 2, bb: 5}};
const sizes = [25, 33, 66, 80, 120];

function handKey(a, b) {
  const [high, low] = [a, b].sort((x, y) => ranks.indexOf(y[0]) - ranks.indexOf(x[0]));
  if (high[0] === low[0]) return high[0] + low[0];
  return high[0] + low[0] + (high[1] === low[1] ? 's' : 'o');
}

const pairs = [];
const classCounts = new Map();
for (const [i, a] of deck.entries()) {
  for (const b of deck.slice(i + 1)) {
    pairs.push([a, b]);
    const hand = handKey(a, b);
    classCounts.set(hand, (classCounts.get(hand) || 0) + 1);
  }
}

// The underlying bytes came from the publishers, independently of index.html.
// Order: listed seats (excluding BB), then ASCII-sorted hand keys, one byte per
// integer raise percentage. See docs/VERIFICATION.md for sources and date.
const chartHashes = {
  '6max': '010c0c414e5490fe922e85e884c080d3dbcbbb7972aacbf8a2cca533ca311263',
  '9max': 'cd0c956e7f38e01928e8c1957c5dc938fed16f1d9200ebbbfbf2fb95a330607c'
};

function rfiFrequencies(format, seat, raise) {
  if (format === '6max' && seat === 'SB') return {raise, nonraise: 1 - raise};
  return {raise, call: 0, fold: 1 - raise, allin: 0};
}

test('all 1,326 physical pairs, 2,197 published chart cells, and their action grades', t => {
  const app = loadTrainer();
  assert.equal(classCounts.size, 169);
  for (const [a, b] of pairs) {
    const hand = handKey(a, b);
    assert.equal(app.handKeyFromCards(a, b), hand);
    assert.equal(app.handKeyFromCards(b, a), hand);
  }
  for (const [hand, n] of classCounts) assert.equal(app.combos(hand), n, hand);
  const keys = [...classCounts.keys()].sort();
  assert.deepEqual([...app.ALL_HANDS].sort(), keys);
  for (const [format, seats] of Object.entries(formats)) {
    const cells = [];
    app.state.format = format;
    const openRates = [];
    for (const seat of seats.slice(0, -1)) {
      let weighted = 0;
      for (const hand of keys) {
        const raise = app.srcFreq(hand, seat);
        assert.ok(raise >= 0 && raise <= 1 && Math.abs(Math.round(100 * raise) - 100 * raise) < 1e-9);
        cells.push(Math.round(100 * raise));
        weighted += raise * classCounts.get(hand);
        app.cur.hk = hand;
        app.cur.heroPos = seat;
        const expected = rfiFrequencies(format, seat, raise);
        const actual = app.freqsForCurrent();
        assert.deepEqual({...actual}, expected, format + ' ' + seat + ' ' + hand);
        for (const [action, frequency] of Object.entries(expected)) {
          const verdict = app.judge(action, actual);
          assert.equal(verdict.ok, frequency > 0);
          assert.equal(verdict.cls, frequency >= 0.5 ? 'good' : frequency > 0 ? 'ok' : 'bad');
        }
      }
      const openRate = 100 * weighted / pairs.length;
      assert.ok(Math.abs(app.openPct(seat) - openRate) < 1e-10, format + ' ' + seat);
      openRates.push(seat + '=' + openRate.toFixed(2) + '%');
    }
    assert.equal(createHash('sha256').update(Buffer.from(cells)).digest('hex'), chartHashes[format]);
    t.diagnostic(format + ' ' + cells.length + ' cells: ' + openRates.join(', '));
  }
});

function distinctCards(cards) {
  assert.equal(new Set(cards).size, cards.length, 'duplicate among known cards: ' + cards);
  for (const card of cards) assert.ok(deck.includes(card), 'invalid card: ' + card);
}

test('seeded deal distribution over all 1,326 unordered hole-card combinations', t => {
  const app = loadTrainer({seed: SEED});
  const counts = new Map(pairs.map(([a, b]) => [[a, b].sort().join(), 0]));
  const expected = 50;
  const n = pairs.length * expected;
  for (let i = 0; i < n; i++) {
    const cards = [...app.drawCards()];
    const key = cards.sort().join();
    assert.ok(counts.has(key), 'invalid deal: ' + key);
    counts.set(key, counts.get(key) + 1);
  }
  const chiSquared = [...counts.values()].reduce((sum, count) => sum + (count - expected) ** 2 / expected, 0);
  t.diagnostic(n + ' extra ungraded deals, seed ' + SEED + ', Pearson chi-square=' + chiSquared.toFixed(2) +
    ', df=1325, 99.9% critical value=1489.795');
  assert.ok(chiSquared < 1489.795, 'deal frequencies depart from the uniform distribution');
});

// Independent ledger for each teaching spot. Dollar amounts derive from these
// BB amounts and the run's actual big blind. The order includes dead actors.
const flops = {
  'A♠7♦2♣': {pot: 6, actions: [['BB', 'check']], sizes: [25, 33]},
  '9♠8♠6♦': {pot: 7, actions: [['BB', 'check']], sizes: [66, 80]},
  'Q♥Q♦5♣': {pot: 9, actions: [['BB', 'check'], ['CO', 'check']], sizes: [25, 33]},
  'K♠Q♠J♦': {pot: 20, actions: [['BB', 'check']], sizes: [120]},
  'J♠T♠4♣': {pot: 9, actions: [['BB', 'bet', 6]]},
  '8♥5♥2♦': {pot: 12, actions: [['BB', 'bet', 8]]},
  'A♦9♣3♠': {pot: 12, actions: [['BB', 'bet', 8], ['UTG', 'fold'], ['MP', 'fold'], ['CO', 'call', 8]]},
  'T♣9♦2♠': {pot: 15, actions: [['BB', 'bet', 12]]}
};

function verifyFlop(app, seats, bb) {
  const {spot, cards, heroPos, stacks} = app.cur;
  const reference = flops[spot.board.join('')];
  assert.ok(reference, 'verify new teaching board: ' + spot.board);
  assert.equal(spot.street, 'フロップ');
  assert.equal(spot.board.length, 3);
  assert.equal(heroPos, 'BTN');
  assert.deepEqual([...cards], [...spot.hero]);
  const opponents = spot.showdown ? Object.values(spot.showdown.opponents).flat() : [];
  distinctCards([...cards, ...spot.board, ...opponents]);

  const ledger = Array.from(spot.streetActions, a => a.amountBB ? [a.pos, a.action, a.amountBB] : [a.pos, a.action]);
  assert.deepEqual(ledger, reference.actions, 'contributions/chronology for ' + spot.board);
  const live = reference.actions.filter(([, action]) => action !== 'fold').map(([seat]) => seat);
  assert.deepEqual([...app.flopStillIn(spot)], live);
  assert.equal(app.flopRemaining(spot), live.length + 1);
  assert.equal(Math.min(stacks[heroPos], ...live.map(seat => stacks[seat])), spot.stackBB);
  assert.deepEqual(Object.keys(stacks).sort(), [...seats].sort());

  const streetOrder = [...seats.slice(-2), ...seats.slice(0, -2)];
  let prev = -1;
  for (const [seat] of ledger) {
    const index = streetOrder.indexOf(seat);
    assert.ok(index > prev && index < streetOrder.indexOf(heroPos), 'out-of-order actor: ' + seat);
    prev = index;
  }
  for (const seat of seats.filter(seat => seat !== heroPos)) {
    assert.equal(app.seatState(seat).cls.includes('folded'), !live.includes(seat));
  }
  const payments = reference.actions.map(([, , amount = 0]) => amount * bb);
  const pot = reference.pot * bb + payments.reduce((sum, amount) => sum + amount, 0);
  const call = Math.max(...payments);
  const historyAmounts = Array.from(app.$('actionHistory').textContent.matchAll(/\$(\d+(?:\.\d+)?)/g), m => Number(m[1]));
  assert.deepEqual(historyAmounts, [reference.pot * bb, ...payments.filter(amount => amount > 0)]);
  assert.equal(app.flopCurrentPot(spot), pot);
  assert.equal(app.flopCallAmount(spot), call);
  assert.ok(app.$('potLine').textContent.includes('$' + pot));
  const spr = app.$('sitMeta').textContent.match(/SPR[^0-9]*(\d+(?:\.\d+)?)/);
  assert.ok(spr, 'missing displayed SPR');
  assert.equal(Number(spr[1]), Number((spot.stackBB / reference.pot).toFixed(1)));

  const metrics = app.flopCallMetrics(spot);
  if (reference.sizes) {
    assert.equal(spot.type, 'size');
    assert.deepEqual([...spot.acceptedSizes], reference.sizes);
    for (const size of sizes) assert.ok(size / 100 * pot <= stacks[heroPos] * bb, 'bet exceeds stack');
    assert.equal(metrics, null, 'a check has no call price');
    return reference;
  }
  assert.equal(spot.type, 'act');
  assert.ok(actionButton(app, 'call').textContent.includes('$' + call), 'displayed call price');
  assert.deepEqual(Object.keys(spot.showdown.opponents).sort(), [...live].sort());
  const {wins, ties2, ties3, runouts} = spot.showdown;
  const equity = (wins + ties2 / 2 + ties3 / 3) / runouts;
  const finalPot = pot + call;
  const ev = equity * finalPot - call;
  assert.equal(metrics.pot, pot);
  assert.equal(metrics.call, call);
  assert.equal(metrics.finalPot, finalPot);
  assert.ok(Math.abs(metrics.equity - equity) < 1e-12);
  assert.ok(Math.abs(metrics.required - call / finalPot) < 1e-12);
  assert.ok(Math.abs(metrics.ev - ev) < 1e-10);
  const raises = app.raiseOptions().opts;
  assert.ok(raises.some(o => o.v === 2 * call), 'minimum raise-to');
  assert.ok(raises.some(o => o.v === pot + 2 * call), 'pot raise-to must include callers');
  assert.ok(raises.every(o => o.v >= 2 * call && o.v <= stacks[heroPos] * bb));
  return {ev};
}

function select(app, id, attr, value) {
  const button = app.$(id).querySelectorAll('button').find(b => b.getAttribute(attr) === value);
  assert.ok(button, id + ' missing ' + value);
  button.onclick();
}

function setTable(app, format, mode, level) {
  select(app, 'segFormat', 'data-f', format);
  select(app, 'segStakes', 'data-s', level);
  select(app, 'segMode', 'data-m', mode);
}

function actionButton(app, action) {
  const button = app.$('actionRow').querySelectorAll('button').find(b => b.getAttribute('data-a') === action);
  assert.ok(button && !button.disabled, 'action unavailable: ' + action);
  return button;
}

function countVisit(counts, key) {
  const previous = counts.get(key) || 0;
  counts.set(key, previous + 1);
  return previous;
}

function submitRfi(app, seats, blinds, visit) {
  const {hk, heroPos, cards, stacks} = app.cur;
  const {format} = app.state;
  const {sb, bb} = blinds;
  distinctCards(cards);
  assert.equal(hk, handKey(...cards));
  const seatIndex = seats.indexOf(heroPos);
  assert.ok(seatIndex >= 0 && seatIndex < seats.length - 1, 'BB cannot open an unopened pot');
  assert.deepEqual(Object.keys(stacks).sort(), [...seats].sort());
  const renderedSeats = app.$('seatLayer').textContent;
  for (const [i, seat] of seats.entries()) {
    assert.equal(stacks[seat], 100);
    assert.equal(app.seatState(seat).cls === 'folded', i < seatIndex);
    const behind = 100 * bb - (seat === 'SB' ? sb : seat === 'BB' ? bb : 0);
    const label = seat + (seat === heroPos ? '（あなた）' : '') + Number((behind / bb).toFixed(2));
    assert.ok(renderedSeats.includes(label + 'BB ・ $' + behind), 'behind: ' + seat);
  }
  assert.ok(app.$('potLine').textContent.includes('$' + (sb + bb)));
  const chart = rfiFrequencies(format, heroPos, app.srcFreq(hk, heroPos));
  const buttons = app.$('actionRow').querySelectorAll('button');
  assert.deepEqual(buttons.map(b => b.getAttribute('data-a')).sort(), Object.keys(chart).sort());
  const index = visit % buttons.length;
  const action = buttons[index].getAttribute('data-a');
  let submit = buttons[index];
  if (action === 'raise') {
    const total = app.stats.total;
    submit.onclick();
    assert.equal(app.stats.total, total, 'choosing raise opens sizing without grading');
    const options = app.$('sizeRow').querySelectorAll('button');
    assert.deepEqual(options.map(b => parseFloat(b.textContent)), [2.5, 3, 4, 6]);
    submit = options[Math.floor(visit / buttons.length) % options.length];
    const raiseTo = parseFloat(submit.textContent) * bb;
    assert.ok(submit.textContent.includes('$' + raiseTo));
    submit.onclick();
    const risk = raiseTo - (heroPos === 'SB' ? sb : 0);
    assert.ok(app.$('explain').textContent.includes((100 * risk / (sb + bb + risk)).toFixed(1) + '%'),
      'incremental steal break-even for ' + heroPos + ' to $' + raiseTo);
  } else {
    submit.onclick();
  }
  submit.onclick(); // even a second invocation of the handler cannot score twice
  return chart[action] > 0;
}

function submitFlop(app, seats, bb, visit) {
  const expected = verifyFlop(app, seats, bb);
  if (expected.sizes) {
    const buttons = app.$('sizeRow').querySelectorAll('button');
    assert.deepEqual(buttons.map(b => parseInt(b.textContent, 10)), sizes);
    const i = visit % sizes.length;
    buttons[i].onclick();
    buttons[i].onclick();
    return expected.sizes.includes(sizes[i]);
  }
  if (visit === 0) {
    const question = app.cur;
    const total = app.stats.total;
    actionButton(app, 'raise').onclick();
    app.$('sizeRow').querySelectorAll('button')[0].onclick();
    assert.equal(app.answered, false, 'exploring a raise consumed the question');
    assert.equal(app.stats.total, total);
    actionButton(app, 'allin').onclick();
    assert.equal(app.answered, false, 'exploring a jam consumed the question');
    assert.equal(app.stats.total, total);
    assert.equal(app.cur, question);
  }
  const action = visit % 2 ? 'fold' : 'call';
  const submit = actionButton(app, action);
  submit.onclick();
  submit.onclick();
  return action === 'call' ? expected.ev >= 0 : expected.ev <= 0;
}

let scenarioSeed = SEED;
for (const [format, seats] of Object.entries(formats)) {
  for (const [level, blinds] of Object.entries(stakes)) {
    for (const mode of ['rfi', 'flop']) {
      const seed = scenarioSeed++;
      test([format, mode, '$' + blinds.sb + '/$' + blinds.bb, ROUNDS + ' scored', 'seed ' + seed].join(' '), t => {
        const app = loadTrainer({seed});
        setTable(app, format, mode, level);
        const counts = new Map();
        const holdings = new Set();
        let correct = 0;
        let streak = 0;
        let best = 0;
        for (let i = 0; i < ROUNDS; i++) {
          if (i) app.$('nextBtn').onclick();
          assert.equal(app.cur.mode, mode);
          const key = mode === 'rfi' ? app.cur.heroPos : app.cur.spot.board.join('');
          const visit = countVisit(counts, key);
          holdings.add([...app.cur.cards].sort().join());
          const ok = mode === 'rfi' ? submitRfi(app, seats, blinds, visit) : submitFlop(app, seats, blinds.bb, visit);
          correct += Number(ok);
          streak = ok ? streak + 1 : 0;
          best = Math.max(best, streak);
          assert.equal(app.answered, true, 'did not grade round ' + (i + 1));
          assert.equal(app.stats.total, i + 1, 'must score exactly once');
          assert.equal(app.stats.correct, correct, 'mismatched grade at round ' + (i + 1));
          assert.equal(app.stats.streak, streak);
          assert.equal(app.stats.best, best);
          assert.doesNotMatch(app.$('sitMeta').textContent + app.$('qText').textContent +
            app.$('freqList').textContent + app.$('explain').textContent, /NaN|Infinity|undefined/);
        }
        const groups = mode === 'rfi' ? seats.slice(0, -1) : Object.keys(flops);
        assert.deepEqual([...counts.keys()].sort(), [...groups].sort());
        // Four visits per action x four RFI raise sizes, or five flop size options.
        for (const count of counts.values()) assert.ok(count >= (mode === 'rfi' ? 16 : sizes.length));
        const mean = ROUNDS / groups.length;
        const chiSquared = groups.reduce((sum, group) => sum + (counts.get(group) - mean) ** 2 / mean, 0);
        assert.ok(chiSquared < (groups.length === 5 ? 18.467 : 24.322), 'non-uniform seat/template draw');
        t.diagnostic((mode === 'rfi' ? 'opening seats' : 'fixed flop templates') + ' ' +
          groups.map(group => group + '=' + counts.get(group)).join(', ') + '; ' + holdings.size +
          ' distinct hero holdings; group chi-square=' + chiSquared.toFixed(2) + ' (df=' + (groups.length - 1) + ')');
      });
    }
  }
}

test('miss review restores the original format, stakes and cards across table changes', () => {
  const app = loadTrainer();
  const missed = [];
  for (const [format, level, seat] of [['9max', '25', 'UTG+1'], ['6max', '13', 'BTN']]) {
    setTable(app, format, 'rfi', level);
    for (let n = 0; n < 100 && app.cur.heroPos !== seat; n++) app.newQuestion();
    assert.equal(app.cur.heroPos, seat);
    const key = [format, seat, app.cur.hk].join('|');
    app.custom[key] = 0.5;
    const expected = {format, level, seat, hk: app.cur.hk, cards: [...app.cur.cards]};
    actionButton(app, 'allin').onclick();
    assert.equal(app.stats.misses[0].raiseFreq, 0.5);
    app.custom[key] = 1;
    missed.unshift(expected);
  }
  app.renderStats();
  assert.equal((app.$('missList').textContent.match(/50%/g) || []).length, 2, 'historical chart values');
  setTable(app, '9max', 'flop', '25');
  app.$('reviewBtn').onclick();
  for (const [i, item] of missed.entries()) {
    if (i) app.$('nextBtn').onclick();
    assert.equal(app.state.format, item.format);
    assert.equal(app.state.stakes, item.level);
    assert.equal(app.cur.mode, 'rfi');
    assert.equal(app.cur.heroPos, item.seat);
    assert.equal(app.cur.hk, item.hk);
    assert.deepEqual([...app.cur.cards], item.cards);
    for (const [id, attr, value] of [['segFormat', 'data-f', item.format], ['segStakes', 'data-s', item.level]]) {
      const selected = app.$(id).querySelectorAll('button').filter(b => b.getAttribute('aria-pressed') === 'true');
      assert.deepEqual(selected.map(b => b.getAttribute(attr)), [value]);
    }
    actionButton(app, 'raise').onclick();
    app.$('sizeRow').querySelectorAll('button')[0].onclick();
  }
  assert.equal(app.stats.total, 4);
  assert.equal(app.stats.correct, 2);
});
