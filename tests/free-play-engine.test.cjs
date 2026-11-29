'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const vm = require('node:vm');
const engine = require('../free-play-engine.js');

const deck = Array.from('23456789TJQKA').flatMap(face => Array.from('♠♥♦♣', suit => face + suit));
const sum = values => values.reduce((a, b) => a + b, 0);
const filled = () => Array(6).fill(0);
const clone = data => JSON.parse(JSON.stringify(data));
const call = {type: 'call'}, fold = {type: 'fold'}, check = {type: 'check'};
const raise = to => ({type: 'raise', to});
const live = seat => !seat.folded && !seat.sittingOut;

// Independent evaluator: sort the ranks of exactly five cards by frequency
// and compare every five-card subset. Production ranks the entire holding directly.
function five(cards) {
  const values = cards.map(c => '23456789TJQKA'.indexOf(c[0]) + 2);
  const distinct = [...new Set(values)].sort((a, b) => b - a);
  const flush = cards.every(c => c[1] === cards[0][1]);
  let straight = 0;
  if (distinct.length === 5) {
    if (distinct[0] - distinct[4] === 4) straight = distinct[0];
    else if (distinct.join(',') === '14,5,4,3,2') straight = 5;
  }
  const groups = distinct.map(r => [values.filter(v => v === r).length, r]).sort((a, b) => b[0] - a[0] || b[1] - a[1]);
  const signature = groups.map(([n]) => n).join('');
  const category = flush && straight ? 8 : signature === '41' ? 7 : signature === '32' ? 6 :
    flush ? 5 : straight ? 4 : signature === '311' ? 3 : signature === '221' ? 2 : signature === '2111' ? 1 : 0;
  const kickers = straight ? [straight] : groups.map(([, r]) => r);
  while (kickers.length < 5) kickers.push(0);
  return kickers.reduce((n, r) => n * 16 + r, category);
}

function bestFive(cards) {
  let best = 0;
  for (let a = 0; a < cards.length - 4; a++)
    for (let b = a + 1; b < cards.length - 3; b++)
      for (let c = b + 1; c < cards.length - 2; c++)
        for (let d = c + 1; d < cards.length - 1; d++)
          for (let e = d + 1; e < cards.length; e++)
            best = Math.max(best, five([cards[a], cards[b], cards[c], cards[d], cards[e]]));
  return best;
}

function rng(seed) {
  let state = seed >>> 0;
  return count => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor(state / 0x100000000 * count);
  };
}

function untilStreetEnds(hand) {
  const street = hand.street;
  while (!hand.done && hand.street === street) engine.act(hand, engine.legal(hand).check ? check : call);
}

test('public API, six seat rotations, heads-up blinds, first-to-act and the big blind option', () => {
  const browser = vm.createContext({});
  const file = require.resolve('../free-play-engine.js');
  vm.runInContext(readFileSync(file, 'utf8'), browser, {filename: file});
  assert.deepEqual(clone(browser.FreeEngine.newHand({seed: 0})), engine.newHand({seed: 0}));
  for (let button = 0; button < 6; button++) {
    const h = engine.newHand({button, seed: button});
    const order = Array.from({length: 6}, (_, i) => (i + button) % 6);
    assert.deepEqual(order.map(i => h.seats[i].pos), ['BTN', 'SB', 'BB', 'UTG', 'MP', 'CO']);
    assert.equal(h.actor, order[3]);
    assert.equal(h.pot, 3);
    assert.deepEqual(engine.legal(h), {fold: true, check: false, call: 2, minTo: 4, maxTo: 200, raise: true});
    for (let i = 0; i < 5; i++) engine.act(h, call);
    assert.equal(h.actor, h.bb);
    assert.deepEqual(engine.legal(h), {fold: false, check: true, call: 0, minTo: 4, maxTo: 200, raise: true});
    engine.act(h, check);
    assert.equal(h.pot, 12);
    for (const [street, length] of [['flop', 3], ['turn', 4], ['river', 5]]) {
      assert.equal(h.street, street);
      assert.equal(h.board.length, length);
      assert.equal(h.actor, h.sb);
      assert.equal(engine.legal(h).minTo, 2);
      untilStreetEnds(h);
    }
    assert.equal(h.done, true);
    assert.equal(h.actor, -1);
    assert.equal(h.seats.reduce((total, s) => total + s.stack, 0), 1200);
    assert.equal(h.cursor, 12 + 3 + 5);
  }
  const headsUp = engine.newHand({button: 1, seed: 0, stacks: [0, 0, 100, 0, 100, 0]});
  assert.deepEqual([headsUp.button, headsUp.sb, headsUp.bb, headsUp.actor], [2, 2, 4, 2]);
  engine.act(headsUp, call);
  engine.act(headsUp, check);
  assert.equal(headsUp.actor, 4);
  assert.equal(headsUp.seats[0].sittingOut, true);
  assert.deepEqual(headsUp.seats[0].cards, []);
});

test('reject illegal instructions before touching the hand', () => {
  for (const opts of [{version: 2}, {button: -1}, {button: 6}, {seed: -1}, {seed: 2 ** 32}, {number: 0},
    {stacks: [1]}, {stacks: Array(6)}, {stacks: [0, 0, 0, 1, 0, 0]}, {stacks: [1, 2, 3, 4, 5, 1.5]},
    {stacks: [1, 2, 3, 4, 5, Number.MAX_SAFE_INTEGER]}]) assert.throws(() => engine.newHand(opts), RangeError);
  assert.throws(() => engine.replay({}, []), RangeError); // An incomplete archive cannot silently deal fresh cards.
  assert.throws(() => engine.replay({seed: 3}, Array(1)), RangeError);
  const h = engine.newHand({seed: 3});
  const before = clone(h);
  for (const move of [null, check, raise(-1), raise(3), raise(4.5), raise(201), raise(NaN),
    {type: 'call', to: 5}, {type: 'allin'}, {type: 'toString'}]) {
    assert.throws(() => engine.act(h, move), RangeError);
    assert.deepEqual(h, before);
  }
  while (!h.done) engine.act(h, fold);
  assert.equal(h.result.reason, 'fold');
  assert.deepEqual(h.board, []);
  assert.deepEqual(h.result.payouts, [0, 0, 2, 0, 0, 0]);
  assert.deepEqual(h.result.refunds, [0, 0, 1, 0, 0, 0]);
  const ended = clone(h);
  assert.throws(() => engine.act(h, call));
  assert.deepEqual(h, ended);
});

test('66,300 seeded free-play deals agree with the uniform two-card distribution', t => {
  const counts = new Map();
  for (let i = 0; i < 66300; i++) {
    const h = engine.newHand({seed: i + 1, button: i % 6});
    const key = h.seats[0].cards.slice().sort().join('/');
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  assert.equal(counts.size, 1326);
  const chiSquare = sum([...counts.values()].map(n => (n - 50) ** 2 / 50));
  assert.ok(chiSquare < 1489.795, 'exceeds the 99.9% upper chi-square cutoff, df=1325');
  t.diagnostic('X² = ' + chiSquare.toFixed(2) + ' with 1,325 df, 50 deals expected per unordered two-card holding.');
});

test('short all-ins reopen per player only when the additional price reaches a full raise', () => {
  const start = {seed: 2, stacks: [18, 200, 200, 200, 13, 200]};
  const h = engine.replay(start, [raise(10), raise(13)]);
  assert.equal(h.actor, 5);
  assert.equal(engine.legal(h).minTo, 21); // full raise remains 8; short all-in added only 3
  engine.act(h, call);
  assert.equal(engine.legal(h).minTo, 18);
  assert.equal(engine.legal(h).maxTo, 18); // BTN's only raise is its short all-in
  for (const move of [raise(18), fold, fold]) engine.act(h, move);
  assert.equal(h.actor, 3);
  assert.equal(engine.legal(h).minTo, 26); // original UTG raiser faces +8
  engine.act(h, call);
  assert.equal(h.actor, 5);
  assert.equal(engine.legal(h).call, 5); // CO had already called 13
  assert.equal(engine.legal(h).raise, false);
  assert.throws(() => engine.act(h, raise(45)));

  const single = engine.replay({...start, stacks: [200, 200, 200, 200, 200, 13]},
    [raise(10), call, raise(13), fold, fold, fold]);
  assert.equal(single.actor, 3);
  assert.equal(engine.legal(single).raise, false);
  engine.act(single, call);
  assert.equal(engine.legal(single).raise, false);
});

test('short opening bets, short blinds and side pots with no possible additional caller', () => {
  const h = engine.newHand({seed: 5, stacks: [200, 200, 3, 200, 0, 0]});
  untilStreetEnds(h);
  engine.act(h, check);
  assert.equal(h.actor, h.bb);
  assert.deepEqual(engine.legal(h), {fold: false, check: true, call: 0, minTo: 1, maxTo: 1, raise: true});
  engine.act(h, raise(1));
  assert.equal(engine.legal(h).minTo, 3); // 1 + the minimum full opening wager of 2
  engine.act(h, call);
  engine.act(h, fold);
  assert.equal(h.actor, h.sb);
  assert.equal(engine.legal(h).raise, false); // previous check faces less than a full opening bet
  engine.act(h, call);
  assert.equal(h.street, 'turn');

  const shortBB = engine.newHand({seed: 8, stacks: [0, 200, 1, 200, 200, 0], button: 4});
  assert.equal(shortBB.bb, 2);
  assert.equal(engine.legal(shortBB).call, 2); // full bring-in even with a half-BB all-in blind
  assert.equal(engine.legal(shortBB).minTo, 4);
  for (const stacks of [[200, 1, 0, 0, 0, 0], [1, 200, 0, 0, 0, 0]]) {
    const forced = engine.newHand({seed: 0, stacks});
    assert.equal(forced.done, true);
    assert.equal(forced.actions.length, 0);
    assert.equal(forced.result.pot, 2);
    assert.equal(forced.board.length, 5);
    assert.equal(sum(forced.result.refunds), stacks[0] === 1 ? 1 : 0);
  }
  const noMore = engine.replay({seed: 8, stacks: [8, 11, 5, 100, 200, 30]}, [raise(100)]);
  assert.equal(noMore.actor, 4);
  assert.equal(engine.legal(noMore).call, 100);
  assert.equal(engine.legal(noMore).raise, false); // nobody can contest even one additional chip
});

test('distinct main/side winners, dead money, unmatched refund and a clockwise odd chip', () => {
  const deep = engine.replay({seed: 25, stacks: [100, 45, 75, 10, 30, 120]},
    [raise(10), raise(30), raise(120), fold, call, fold]);
  assert.deepEqual(deep.board, ['T♠', '9♥', 'K♥', 'T♥', '8♥']);
  assert.deepEqual(deep.result.pots.map(p => [p.amount, p.eligible, p.winners]),
    [[42, [1, 3, 4, 5], [3]], [60, [1, 4, 5], [4]], [30, [1, 5], [1]]]);
  assert.deepEqual(deep.result.payouts, [0, 30, 0, 42, 60, 0]);
  assert.deepEqual(deep.result.refunds, [0, 0, 0, 0, 0, 75]);
  assert.deepEqual(deep.history.filter(event => ['award', 'refund'].includes(event.type)).map(e => e.type),
    ['refund', 'award', 'award', 'award']);
  const split = engine.replay({seed: 37}, [fold, fold, call, fold, fold, check]);
  while (!split.done) engine.act(split, check);
  assert.deepEqual(split.result.pots[0], {amount: 5, eligible: [2, 5], winners: [2, 5], awards: [0, 0, 3, 0, 0, 2]});
});

test('public views, serialized/resumed decisions and same-seed replay protect hole cards and the future board', () => {
  const config = {number: 8, button: 0, seed: 25, stacks: [100, 45, 75, 10, 30, 120]};
  const path = [raise(10), raise(30), raise(120), fold, call, fold];
  const hand = engine.newHand(config);
  for (let i = 0; i <= path.length; i++) {
    const restored = engine.replay(clone(hand.initial), clone(hand.actions));
    assert.deepEqual(restored, hand);
    for (let seat = 0; seat < 6; seat++) {
      const view = engine.view(hand, seat);
      const visible = [...view.board, ...view.seats.flatMap(s => s.cards)];
      assert.equal(visible.length, new Set(visible).size);
      for (const key of ['initial', 'seed', 'deck', 'cursor', 'actions', 'actedAt']) assert.equal(Object.hasOwn(view, key), false);
      for (const s of view.seats) {
        const shown = s.index === seat || (hand.done && live(s));
        assert.deepEqual(s.cards, shown ? hand.seats[s.index].cards : []);
      }
      view.board.push('X');
      view.seats[seat].cards.length = 0;
      view.seats[seat].stack = -100;
      view.history[0].amount = 99;
      if (view.result) view.result.pots[0].awards.fill(1);
      assert.deepEqual(hand, restored);
    }
    if (i < path.length) engine.act(hand, path[i]);
  }
  const unshown = engine.replay({seed: 9}, Array(5).fill(fold));
  assert.equal(unshown.result.reason, 'fold');
  assert.deepEqual(engine.view(unshown, 0).seats[unshown.bb].cards, []);
  assert.deepEqual(unshown.board, []);
});

test('all 2,598,960 five-card deals match known category and distinct-rank counts; six/seven-card hands match best-five enumeration', () => {
  const counts = Array(9).fill(0), scores = Array.from({length: 9}, () => new Set());
  const cards = Array(5);
  for (let a = 0; a < 48; a++) {
    cards[0] = deck[a];
    for (let b = a + 1; b < 49; b++) {
      cards[1] = deck[b];
      for (let c = b + 1; c < 50; c++) {
        cards[2] = deck[c];
        for (let d = c + 1; d < 51; d++) {
          cards[3] = deck[d];
          for (let e = d + 1; e < 52; e++) {
            cards[4] = deck[e];
            const score = engine.rank(cards);
            const category = Math.floor(score / 16 ** 5);
            counts[category]++;
            scores[category].add(score);
          }
        }
      }
    }
  }
  assert.deepEqual(counts, [1302540, 1098240, 123552, 54912, 10200, 5108, 3744, 624, 40]);
  assert.deepEqual(scores.map(s => s.size), [1277, 2860, 858, 858, 10, 1277, 156, 156, 10]);
  const random = rng(20261201);
  for (let i = 0; i < 4000; i++) {
    const holding = new Set();
    while (holding.size < 7) holding.add(deck[random(52)]);
    const seven = [...holding];
    for (const n of [5, 6, 7]) assert.equal(engine.rank(seven.slice(0, n)), bestFive(seven.slice(0, n)));
  }
  for (const bad of [null, deck.slice(0, 4), deck.slice(0, 8), [...deck.slice(0, 4), deck[0]], [...deck.slice(0, 4), '10x']]) {
    assert.throws(() => engine.rank(bad), RangeError);
  }
});

// Rebuild street prices and outstanding actions from the public event ledger.
// Neither the production actedAt array nor its internal progression is used.
function checkDecision(h) {
  const totals = filled(), bets = filled(), lastPrice = Array(6).fill(null);
  let price = h.street === 'preflop' ? 2 : 0, lastFull = 2;
  let previousActor = h.street === 'preflop' ? h.bb : h.button;
  for (const event of h.history) {
    if (event.type === 'street') continue;
    totals[event.seat] += event.amount;
    if (event.street !== h.street) continue;
    bets[event.seat] += event.amount;
    assert.equal(bets[event.seat], event.to);
    if (event.type === 'blind') continue;
    if (event.type === 'raise') {
      const increase = event.to - price;
      assert.ok(increase >= lastFull || event.allIn);
      if (increase >= lastFull) lastFull = increase;
      price = event.to;
    }
    previousActor = event.seat;
    lastPrice[event.seat] = price;
  }
  assert.equal(sum(totals), h.pot);
  assert.equal(h.currentBet, price);
  assert.equal(h.minRaise, lastFull);
  assert.deepEqual(h.seats.map(s => s.total), totals);
  assert.deepEqual(h.seats.map(s => s.streetBet), bets);
  const active = h.seats.filter(s => live(s) && s.stack > 0);
  const waiting = active.filter(s => lastPrice[s.index] === null || bets[s.index] < price);
  const distance = i => (i - previousActor + 5) % 6;
  assert.equal(h.actor, waiting.sort((a, b) => distance(a.index) - distance(b.index))[0].index);
  const actor = h.seats[h.actor];
  const opponents = h.seats.filter(s => s.index !== h.actor && live(s));
  const actualPrice = active.length === 1 ? Math.max(...opponents.map(s => bets[s.index])) : price;
  const increment = Math.min(actor.stack, Math.max(0, actualPrice - bets[h.actor]));
  const canReopen = lastPrice[h.actor] === null || price - lastPrice[h.actor] >= lastFull;
  const cap = actor.stack + bets[h.actor];
  const raisePossible = cap > price && canReopen && opponents.some(s => s.stack > 0 && s.stack + bets[s.index] > price);
  const legal = engine.legal(h);
  assert.deepEqual(legal, {fold: increment > 0, check: increment === 0, call: increment, raise: raisePossible,
    maxTo: raisePossible ? cap : 0, minTo: raisePossible ? Math.min(cap, price + lastFull) : 0});
  for (const s of h.seats) assert.equal(s.stack + s.total, s.start);
  return legal;
}

// Independently allocate one physical chip layer at a time. Only contributors
// still live can win a matched layer; a solitary contribution is refunded.
function checkResult(h) {
  const {result, seats} = h;
  const refunds = filled(), payouts = filled(), groups = new Map();
  const paid = filled();
  for (const e of h.history) {
    if (['blind', 'raise', 'call'].includes(e.type)) paid[e.seat] += e.amount;
  }
  assert.deepEqual(paid, seats.map(s => s.total));
  for (let chip = 1; chip <= Math.max(...paid); chip++) {
    const contributors = seats.filter(s => paid[s.index] >= chip);
    if (contributors.length === 1) refunds[contributors[0].index]++;
    else {
      const key = contributors.filter(live).map(s => s.index).join('/');
      assert.notEqual(key, '');
      groups.set(key, (groups.get(key) || 0) + contributors.length);
    }
  }
  const liveSeats = seats.filter(live);
  assert.equal(result.reason, liveSeats.length === 1 ? 'fold' : 'showdown');
  if (result.reason === 'showdown') assert.equal(h.board.length, 5);
  const ranks = seats.map(s => live(s) && h.board.length === 5 ? bestFive(s.cards.concat(h.board)) : 0);
  const expected = [];
  for (const [key, amount] of groups) {
    const eligible = key.split('/').map(Number);
    const best = Math.max(...eligible.map(i => ranks[i]));
    const winners = eligible.filter(i => ranks[i] === best)
      .sort((a, b) => (a - h.button + 5) % 6 - (b - h.button + 5) % 6);
    const awards = filled();
    for (let chip = 0; chip < amount; chip++) awards[winners[chip % winners.length]]++;
    for (const i of winners) payouts[i] += awards[i];
    expected.push({amount, eligible, winners, awards});
  }
  assert.deepEqual(result.pots, expected);
  assert.deepEqual(result.payouts, payouts);
  assert.deepEqual(result.refunds, refunds);
  assert.equal(result.pot, sum(paid) - sum(refunds));
  assert.equal(h.pot, 0);
  assert.equal(sum(payouts) + sum(refunds), sum(paid));
  assert.deepEqual(seats.map(s => s.stack), h.initial.stacks.map((n, i) => n - paid[i] + payouts[i] + refunds[i]));
  assert.equal(sum(seats.map(s => s.stack)), sum(h.initial.stacks));
}

test('10,000 seeded complete hands maintain legal actions, exact pots, independent showdown winners and replay', t => {
  const random = rng(20261202);
  let decisions = 0, showdowns = 0, sides = 0, splits = 0, refunds = 0;
  const seenStreet = new Set();
  for (let i = 0; i < 10000; i++) {
    const stacks = Array.from({length: 6}, (_, seat) => {
      if (i % 5 === 0) return 200;
      if (i % 3 === 0 && seat >= 2 && random(3) === 0) return 0;
      return 1 + random(90);
    });
    const config = {number: i + 1, button: i % 6, stacks, seed: random(2 ** 32)};
    const h = engine.newHand(config);
    while (!h.done) {
      const options = checkDecision(h);
      const pick = random(100);
      let action;
      if (options.raise && pick < 23) {
        const size = random(4);
        const to = size === 0 ? options.maxTo : size === 1 ? options.minTo + random(options.maxTo - options.minTo + 1) : options.minTo;
        action = raise(to);
      } else if (options.fold && pick < 49) action = fold;
      else action = options.call ? call : check;
      seenStreet.add(h.street);
      engine.act(h, action);
      decisions++;
      assert.ok(h.actions.length <= 500, 'stalled game ' + i);
    }
    const allCards = h.board.concat(h.seats.flatMap(s => s.cards));
    assert.equal(new Set(allCards).size, allCards.length);
    checkResult(h);
    assert.deepEqual(engine.replay(clone(h.initial), clone(h.actions)), h);
    showdowns += Number(h.result.reason === 'showdown');
    sides += Number(h.result.pots.length > 1);
    splits += Number(h.result.pots.some(p => p.winners.length > 1));
    refunds += Number(sum(h.result.refunds) > 0);
  }
  assert.equal(seenStreet.size, 4);
  assert.ok(decisions >= 60000 && showdowns > 3000 && sides > 1000 && splits > 100 && refunds > 1000);
  t.diagnostic([decisions + ' decisions', showdowns + ' showdowns', sides + ' hands with side pots',
    splits + ' hands with split pots', refunds + ' hands with refunds'].join(', '));
});
