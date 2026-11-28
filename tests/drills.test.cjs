'use strict';

const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const test = require('node:test');
const {loadTrainer} = require('./load-trainer.cjs');

const SEED = 20261128;
const RFI_ROUNDS = 1000;
const ranks = '23456789TJQKA';
const deck = [...ranks].flatMap(rank => [...'♣♦♥♠'].map(suit => rank + suit));
const formats = {
  '6max': ['UTG', 'MP', 'CO', 'BTN', 'SB', 'BB'],
  '9max': ['UTG', 'UTG+1', 'MP', 'MP+1', 'HJ', 'CO', 'BTN', 'SB', 'BB']
};
const sizes = [25, 33, 66, 80, 120];

function displayedBB(element) {
  const text = element.innerHTML.replace(/<[^>]+>/g, ' ');
  assert.doesNotMatch(text, /[$＄¥￥]/);
  return Array.from(text.matchAll(/(\d+(?:\.\d+)?)\s*BB/g), match => Number(match[1]));
}

test('RFI starts from fixed 0.5/1 BB blinds without a stake selector', () => {
  const app = loadTrainer();
  assert.equal(app.$('segStakes'), null);
  assert.equal(Object.hasOwn(app.state, 'stakes'), false);
  assert.equal(app.postedBlind('SB'), 0.5);
  assert.equal(app.postedBlind('BB'), 1);
  assert.equal(app.postedBlind('BTN'), 0);
  assert.equal(app.blindPot(), 1.5);
});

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

// Goldens for the original eight spots, including the folds before BTN.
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

function sortedCards(cards) {
  return [...cards].sort().join('');
}

function matchupKey(board, hero, opponents) {
  return [sortedCards(board), sortedCards(hero), ...opponents.map(sortedCards).sort()].join('/');
}

function spotKey(spot) {
  const opponents = spot.showdown ? Object.values(spot.showdown.opponents) : [];
  return matchupKey(spot.board, spot.hero, opponents);
}

function price(spot) {
  return spot.streetActions.find(a => a.action === 'bet')?.amountBB || 0;
}

function questionKey(spot) {
  return spotKey(spot) + '@' + price(spot) + '/' + spot.potBB;
}

test('the expanded bank prices each of 144 different matchups three ways', t => {
  const app = loadTrainer();
  const actions = app.FLOP_SPOTS.filter(spot => spot.type === 'act');
  const sizing = app.FLOP_SPOTS.filter(spot => spot.type === 'size');
  assert.equal(actions.length, 436);
  assert.equal(sizing.length, 20);
  for (const board of Object.keys(flops)) {
    assert.equal(app.FLOP_SPOTS.filter(s => s.board.join('') === board).length, 1, 'original flop ' + board);
  }
  assert.deepEqual([...new Set(sizing.filter(s => s.goal).map(s => s.goal.kind))].sort(),
    ['bet', 'pot', 'price', 'spr', 'stack']);
  assert.equal(new Set(sizing.map(spot => sortedCards(spot.board))).size, 20);
  assert.equal(new Set(app.FLOP_SPOTS.map(questionKey)).size, 456);
  assert.equal(app.FLOP_MATCHUPS.length, 144);
  // Require broad board coverage even after ignoring suits and card order.
  const rankBoards = new Set(app.FLOP_SPOTS.map(spot => spot.board.map(card => card[0]).sort().join('')));
  assert.equal(rankBoards.size, 168);
  const outcomes = {call: 0, fold: 0, changes: 0};
  for (const model of app.FLOP_MATCHUPS) {
    const key = matchupKey(model.board, model.hero, model.opponents);
    const variants = actions.filter(spot => spotKey(spot) === key);
    assert.equal(variants.length, 3, key);
    const startPot = variants[0].potBB;
    assert.ok(startPot === 12 || startPot === 24);
    const bets = Array.from(variants, price).sort((a, b) => a - b);
    assert.deepEqual(bets, [startPot / 4, startPot * 2 / 3, startPot * 3 / 2]);
    const choices = new Set();
    for (const spot of variants) {
      assert.equal(spot.potBB, startPot);
      const bet = price(spot);
      const payers = spot.streetActions.filter(a => a.action === 'bet' || a.action === 'call');
      assert.equal(payers.length, model.opponents.length);
      assert.equal(payers[0].action, 'bet');
      for (const payer of payers.slice(1)) assert.equal(payer.action, 'call');
      for (const payer of payers) assert.equal(payer.amountBB, bet);
      const finalPot = startPot + (1 + payers.length) * bet;
      const equity = (model.wins + model.ties2 / 2 + model.ties3 / 3) / model.runouts;
      choices.add(equity * finalPot >= bet ? 'call' : 'fold');
      for (const field of ['wins', 'ties2', 'ties3', 'runouts']) {
        assert.equal(spot.showdown[field], model[field], key + ' ' + field);
      }
    }
    const result = choices.size > 1 ? 'changes' : [...choices][0];
    outcomes[result]++;
  }
  assert.deepEqual(outcomes, {call: 48, fold: 48, changes: 48});
  t.diagnostic('144 new matchups: decision changes with the price in ' + outcomes.changes +
    ', always call in ' + outcomes.call + ', always fold in ' + outcomes.fold);
});

function legalSizes(spot) {
  return sizes.filter(size => {
    const bet = spot.potBB * size / 100;
    return bet >= 1 && bet <= spot.stackBB;
  });
}

function acceptedSizes(spot, opponents) {
  const {min, max, kind} = spot.goal;
  return legalSizes(spot).filter(size => {
    const bet = spot.potBB * size / 100;
    const pot = spot.potBB + bet * (1 + opponents); // everyone check-calls
    const stack = spot.stackBB - bet;
    const values = {bet, pot, stack, price: 100 * bet / pot, spr: stack / pot};
    assert.ok(Object.hasOwn(values, kind), 'unrecognized sizing target ' + kind);
    return values[kind] >= min - 1e-10 && values[kind] <= max + 1e-10;
  });
}

function verifyFlop(app, seats) {
  const {spot, cards, heroPos, stacks} = app.cur;
  const reference = flops[spot.board.join('')];
  assert.equal(spot.street, 'フロップ');
  assert.equal(spot.board.length, 3);
  assert.equal(heroPos, spot.heroPos || 'BTN');
  assert.ok(seats.includes(heroPos));
  assert.deepEqual([...cards], [...spot.hero]);
  assert.equal(handKey(...cards), app.cur.hk);
  const opponents = spot.showdown ? Object.values(spot.showdown.opponents).flat() : [];
  distinctCards([...cards, ...spot.board, ...opponents]);

  const ledger = Array.from(spot.streetActions, a => a.amountBB ? [a.pos, a.action, a.amountBB] : [a.pos, a.action]);
  if (reference) {
    assert.deepEqual(ledger, reference.actions, 'contributions/chronology for ' + spot.board);
    assert.equal(spot.potBB, reference.pot);
  }
  const live = ledger.filter(([, action]) => action !== 'fold').map(([seat]) => seat);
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
  const payments = ledger.map(([, , amount = 0]) => amount);
  const pot = spot.potBB + payments.reduce((sum, amount) => sum + amount, 0);
  const call = Math.max(...payments);
  assert.deepEqual(displayedBB(app.$('actionHistory')), [spot.potBB, ...payments.filter(amount => amount > 0)]);
  assert.equal(app.flopCurrentPot(spot), pot);
  assert.equal(app.flopCallAmount(spot), call);
  assert.deepEqual(displayedBB(app.$('potLine')), call ? [pot, call] : [pot]);
  const spr = app.$('sitMeta').textContent.match(/SPR[^0-9]*(\d+(?:\.\d+)?)/);
  assert.ok(spr, 'missing displayed SPR');
  assert.equal(Number(spr[1]), Number((spot.stackBB / spot.potBB).toFixed(1)));

  const metrics = app.flopCallMetrics(spot);
  if (spot.type === 'size') {
    assert.equal(call, 0);
    for (const [, action] of ledger) assert.equal(action, 'check');
    const accepted = reference ? reference.sizes : acceptedSizes(spot, live.length);
    assert.deepEqual([...spot.acceptedSizes], accepted, 'size goal on ' + spot.board);
    assert.equal(metrics, null, 'a check has no call price');
    return {sizes: accepted};
  }
  assert.equal(spot.type, 'act');
  assert.deepEqual(displayedBB(actionButton(app, 'call')), [call], 'displayed call price');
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
  const behind = stacks[heroPos];
  const potRaise = pot + 2 * call;
  assert.equal(raises.some(o => o.v === 2 * call), 2 * call <= behind, 'minimum full raise-to');
  assert.equal(raises.some(o => o.v === potRaise && o.sub === 'ポットサイズ'), potRaise <= behind,
    'pot-sized raise-to must include money from callers and fit the stack');
  assert.ok(raises.every(o => o.v >= 2 * call && o.v <= behind));
  return {ev};
}

function select(app, id, attr, value) {
  const button = app.$(id).querySelectorAll('button').find(b => b.getAttribute(attr) === value);
  assert.ok(button, id + ' missing ' + value);
  button.onclick();
}

function setTable(app, format, mode) {
  select(app, 'segFormat', 'data-f', format);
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

function submitRfi(app, seats, visit) {
  const {hk, heroPos, cards, stacks} = app.cur;
  const {format} = app.state;
  distinctCards(cards);
  assert.equal(hk, handKey(...cards));
  const seatIndex = seats.indexOf(heroPos);
  assert.ok(seatIndex >= 0 && seatIndex < seats.length - 1, 'BB cannot open an unopened pot');
  assert.deepEqual(Object.keys(stacks).sort(), [...seats].sort());
  const balances = displayedBB(app.$('seatLayer'));
  assert.equal(balances.length, seats.length);
  for (const [i, seat] of seats.entries()) {
    assert.equal(stacks[seat], 100);
    assert.equal(app.seatState(seat).cls === 'folded', i < seatIndex);
    const behind = 100 - (seat === 'SB' ? 0.5 : seat === 'BB' ? 1 : 0);
    assert.equal(balances[i], behind, 'chips behind ' + seat);
  }
  assert.equal(displayedBB(app.$('potLine'))[0], 1.5);
  const chart = rfiFrequencies(format, heroPos, app.srcFreq(hk, heroPos));
  const buttons = app.$('actionRow').querySelectorAll('button');
  assert.deepEqual(buttons.map(b => b.getAttribute('data-a')).sort(), Object.keys(chart).sort());
  if (Object.hasOwn(chart, 'call')) {
    assert.deepEqual(displayedBB(actionButton(app, 'call')), [heroPos === 'SB' ? 0.5 : 1], 'limp completion');
  }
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
    const raiseTo = parseFloat(submit.textContent);
    assert.deepEqual(displayedBB(submit), [raiseTo]);
    submit.onclick();
    const risk = raiseTo - (heroPos === 'SB' ? 0.5 : 0);
    assert.ok(app.$('explain').textContent.includes((100 * risk / (1.5 + risk)).toFixed(1) + '%'),
      'incremental steal break-even for ' + heroPos + ' to ' + raiseTo + 'BB');
  } else {
    submit.onclick();
  }
  submit.onclick(); // even a second invocation of the handler cannot score twice
  return chart[action] > 0;
}

function submitFlop(app, seats, visit) {
  const expected = verifyFlop(app, seats);
  if (expected.sizes) {
    const buttons = app.$('sizeRow').querySelectorAll('button');
    const legal = legalSizes(app.cur.spot);
    assert.deepEqual(buttons.map(b => parseInt(b.textContent, 10)), legal);
    const i = visit % legal.length;
    buttons[i].onclick();
    buttons[i].onclick();
    return expected.sizes.includes(legal[i]);
  }
  if (visit === 0) {
    const question = app.cur;
    const total = app.stats.total;
    for (const [i, option] of app.raiseOptions().opts.entries()) {
      actionButton(app, 'raise').onclick();
      const button = app.$('sizeRow').querySelectorAll('button')[i];
      assert.ok(displayedBB(button).includes(option.v));
      button.onclick();
      assert.ok(displayedBB(app.$('raiseHint')).includes(option.v));
      assert.equal(app.answered, false, 'exploring a raise consumed the question');
      assert.equal(app.stats.total, total);
    }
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

function checkFlopSchedule(sequence, counts, t) {
  const boardKey = spot => sortedCards(spot.board);
  assert.equal(new Set(sequence.slice(0, 60).map(boardKey)).size, 60, 'first 60 flops are distinct');
  assert.equal(new Set(sequence.slice(0, 222).map(boardKey)).size, 168, 'all boards dealt by the 222nd draw');
  assert.equal(new Set(sequence.slice(0, 666).map(questionKey)).size, 456, 'all prices and sizing spots by draw 666');
  for (let i = 0; i < sequence.length; i += 3) {
    assert.equal(sequence.slice(i, i + 3).filter(s => s.type === 'act').length, 2, 'two actions per block');
  }
  for (let i = 1; i < sequence.length; i++) {
    assert.notEqual(sortedCards(sequence[i].board), sortedCards(sequence[i - 1].board), 'adjacent duplicate board');
  }
  for (const [type, cycle] of [['act', 148], ['size', 20]]) {
    const draws = sequence.filter(s => s.type === type);
    for (let i = 0; i < draws.length; i += cycle) {
      const block = draws.slice(i, i + cycle);
      assert.equal(new Set(block.map(spotKey)).size, block.length, 'repeated ' + type + ' matchup before covering pool');
      if (i) assert.notEqual(spotKey(draws[i - 1]), spotKey(block[0]), 'immediate repeat at shuffle boundary');
    }
    if (type === 'act') {
      assert.equal(draws.length, 6 * cycle);
      for (let i = 0; i < draws.length; i += 3 * cycle) {
        const threePasses = draws.slice(i, i + 3 * cycle);
        assert.equal(new Set(threePasses.map(questionKey)).size, 436, 'missing price in three matchup passes');
      }
      for (const s of draws) assert.ok(counts.get(questionKey(s)) >= 2, 'both fold and call for every price');
    } else {
      for (const s of draws) assert.ok(counts.get(questionKey(s)) >= legalSizes(s).length);
    }
  }
  assert.equal(counts.size, 456);
  t.diagnostic(sequence.length + ' graded flops: 888 calls/folds across 148 matchups and 436 matchup/price ' +
    'combinations, 444 sizing decisions across 20 boards; every graded option submitted');
}

test('table and mode switches preserve flop coverage within the session', () => {
  const app = loadTrainer();
  select(app, 'segMode', 'data-m', 'flop');
  const drawn = [app.cur.spot];
  // 222 flop questions comprise one full 148-matchup pass plus 74 size spots.
  for (let i = 1; i < 222; i++) {
    if (i % 2) {
      select(app, 'segFormat', 'data-f', app.state.format === '6max' ? '9max' : '6max');
    } else {
      select(app, 'segMode', 'data-m', 'rfi');
      select(app, 'segMode', 'data-m', 'flop');
    }
    drawn.push(app.cur.spot);
  }
  const actions = drawn.filter(s => s.type === 'act');
  assert.equal(actions.length, 148);
  assert.equal(new Set(actions.map(spotKey)).size, 148);
  assert.equal(app.stats.total, 0, 'changing a setting cannot score a hand');
});

let scenarioSeed = SEED;
for (const [format, seats] of Object.entries(formats)) {
  for (const mode of ['rfi', 'flop']) {
    const seed = scenarioSeed++;
    const rounds = mode === 'flop' ? 1332 : RFI_ROUNDS;
    test([format, mode, rounds + ' scored', 'seed ' + seed].join(' '), t => {
      const app = loadTrainer({seed});
      setTable(app, format, mode);
      const counts = new Map();
      const holdings = new Set();
      const sequence = [];
      let correct = 0;
      let streak = 0;
      let best = 0;
      for (let i = 0; i < rounds; i++) {
        if (i) app.$('nextBtn').onclick();
        assert.equal(app.cur.mode, mode);
        const key = mode === 'rfi' ? app.cur.heroPos : questionKey(app.cur.spot);
        const visit = countVisit(counts, key);
        if (mode === 'flop') sequence.push(app.cur.spot);
        holdings.add([...app.cur.cards].sort().join());
        const ok = mode === 'rfi' ? submitRfi(app, seats, visit) : submitFlop(app, seats, visit);
        correct += Number(ok);
        streak = ok ? streak + 1 : 0;
        best = Math.max(best, streak);
        assert.equal(app.answered, true, 'did not grade round ' + (i + 1));
        assert.equal(app.stats.total, i + 1, 'must score exactly once');
        assert.equal(app.stats.correct, correct, 'mismatched grade at round ' + (i + 1));
        assert.equal(app.stats.streak, streak);
        assert.equal(app.stats.best, best);
        assert.doesNotMatch(app.$('sitMeta').textContent + app.$('qText').textContent +
          app.$('freqList').textContent + app.$('explain').textContent, /NaN|Infinity|undefined|[$＄¥￥]/);
      }
      if (mode === 'flop') {
        checkFlopSchedule(sequence, counts, t);
        return;
      }
      const groups = seats.slice(0, -1);
      assert.deepEqual([...counts.keys()].sort(), [...groups].sort());
      for (const count of counts.values()) assert.ok(count >= 16); // four actions x four raise sizes
      const mean = rounds / groups.length;
      const chiSquared = groups.reduce((sum, group) => sum + (counts.get(group) - mean) ** 2 / mean, 0);
      assert.ok(chiSquared < (groups.length === 5 ? 18.467 : 24.322), 'non-uniform opening seat draw');
      t.diagnostic('opening seats ' +
        groups.map(group => group + '=' + counts.get(group)).join(', ') + '; ' + holdings.size +
        ' distinct hero holdings; group chi-square=' + chiSquared.toFixed(2) + ' (df=' + (groups.length - 1) + ')');
    });
  }
}

test('miss review restores the original format and cards across table changes', () => {
  const app = loadTrainer();
  const missed = [];
  for (const [format, seat] of [['9max', 'UTG+1'], ['6max', 'BTN']]) {
    setTable(app, format, 'rfi');
    for (let n = 0; n < 100 && app.cur.heroPos !== seat; n++) app.newQuestion();
    assert.equal(app.cur.heroPos, seat);
    const key = [format, seat, app.cur.hk].join('|');
    app.custom[key] = 0.5;
    const expected = {format, seat, hk: app.cur.hk, cards: [...app.cur.cards]};
    actionButton(app, 'allin').onclick();
    assert.equal(app.stats.misses[0].raiseFreq, 0.5);
    assert.equal(Object.hasOwn(app.stats.misses[0], 'stakes'), false);
    app.custom[key] = 1;
    missed.unshift(expected);
  }
  app.renderStats();
  assert.equal((app.$('missList').textContent.match(/50%/g) || []).length, 2, 'historical chart values');
  setTable(app, '9max', 'flop');
  app.$('reviewBtn').onclick();
  for (const [i, item] of missed.entries()) {
    if (i) app.$('nextBtn').onclick();
    assert.equal(app.state.format, item.format);
    assert.equal(app.cur.mode, 'rfi');
    assert.equal(app.cur.heroPos, item.seat);
    assert.equal(app.cur.hk, item.hk);
    assert.deepEqual([...app.cur.cards], item.cards);
    const selected = app.$('segFormat').querySelectorAll('button').filter(b => b.getAttribute('aria-pressed') === 'true');
    assert.deepEqual(selected.map(b => b.getAttribute('data-f')), [item.format]);
    actionButton(app, 'raise').onclick();
    app.$('sizeRow').querySelectorAll('button')[0].onclick();
  }
  assert.equal(app.stats.total, 4);
  assert.equal(app.stats.correct, 2);
  app.$('tab-stats').onclick();
  assert.equal(app.$('tab-stats').getAttribute('aria-selected'), 'true');
  assert.deepEqual(['sbTotal', 'sbAcc', 'sbStreak', 'sbBest'].map(id => app.$(id).textContent), ['4', '50%', '2', '2']);
});
