'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const engine = require('../free-play-engine.js');
const reference = require('../free-play-flop-reference.js');
const packed = require('../free-play-flop-data.js');
const {loadTrainer} = require('./load-trainer.cjs');
const {enumerateShowdown} = require('../scripts/verify-equity.cjs');

const faces = '23456789TJQKA', suits = '♠♥♦♣';
const deck = Array.from(faces).flatMap(face => Array.from(suits, suit => face + suit));
const chart = loadTrainer().FREQ_TABLE['6max'].BTN;
const triples = ['A72','K94','Q83','J74','T62','987','AK5','QJ4','T95','876','654','K83'];
const patterns = ['♠♥♦','♠♥♠','♠♠♥','♠♥♥','♠♠♠'];
const close = (actual, expected, tol = 0.000051) =>
  assert.ok(Math.abs(actual - expected) <= tol, actual + ' vs ' + expected);

function handClass(a, b) {
  const hi = faces[a >> 2], lo = faces[b >> 2];
  if (hi === lo) return hi + lo;
  return lo + hi + (a % 4 === b % 4 ? 's' : 'o'); // a < b
}

// Public BB scenario range, independently specified by its rank boundaries.
function flat(key) {
  const hi = faces.indexOf(key[0]) + 2, lo = faces.indexOf(key[1]) + 2;
  if (hi === lo) return hi <= 11;
  if (hi === 14) return lo <= 12 && (key[2] === 's' || lo >= 8);
  const from = key[2] === 's' ? {13:5,12:7,11:7,10:7,9:7,8:6,7:5,6:4,5:4} :
    {13:10,12:10,11:10,10:9,9:8};
  return lo >= from[hi];
}
function legalPairs(known) {
  const held = new Set(known);
  const out = [];
  for (let a = 0; a < 51; a++) {
    if (held.has(deck[a])) continue;
    for (let b = a + 1; b < 52; b++) {
      if (!held.has(deck[b])) out.push({a, b, key:handClass(a,b), id:a * 52 + b});
    }
  }
  return out;
}

function actualFlop(button = 0) {
  const game = engine.newHand({button, seed:21});
  while (game.street === 'preflop') {
    const seat = game.seats[game.actor];
    engine.act(game, seat.pos === 'BTN' ? {type:'raise', to:5} : seat.pos === 'BB' ? {type:'call'} : {type:'fold'});
  }
  engine.act(game, {type:'check'});
  const btn = engine.view(game, game.actor);
  engine.act(game, {type:'raise', to:4});
  return {BTN:btn, BB:engine.view(game, game.actor)};
}

function permutations(values) {
  if (values.length === 0) return [[]];
  return values.flatMap((value, i) =>
    permutations(values.filter((_, j) => i !== j)).map(tail => [value, ...tail]));
}

test('all sixty tables contain the exact legal source combos and bounded best-response regret', t => {
  const keys = triples.flatMap(triple => patterns.map(pattern => Array.from(triple, (r,i) => r + pattern[i]).join('')));
  assert.deepEqual(new Set(Object.keys(packed)), new Set(keys));
  let rows = 0, mixes = 0, largestRegret = 0, maxGlobal = 0;
  for (const key of keys) {
    const board = key.match(/../gu);
    const legal = legalPairs(board);
    const entries = packed[key];
    const btn = legal.filter(pair => chart[pair.key] > 0);
    const bb = legal.filter(pair => flat(pair.key));
    const map = Object.fromEntries(Object.entries(entries).map(([seat, table]) =>
      [seat, new Map(table.map(row => [row[0], row]))]));
    assert.deepEqual([...map.BTN.keys()], btn.map(pair => pair.id));
    for (const seat of ['BTN','BB']) {
      assert.equal(map[seat].size, entries[seat].length);
      for (const row of entries[seat]) {
        assert.ok(row.every(Number.isSafeInteger));
        assert.ok(row[1] >= 0 && row[1] <= 10000);
        assert.ok(row[2] >= 0 && row[2] <= 55000);
        if (seat === 'BB') assert.equal(row[2], 0);
        assert.ok(row[3] >= -20000 && row[3] <= 75000);
        const p = row[1] / 10000;
        const regret = (Math.max(row[2], row[3]) - ((1-p)*row[2] + p*row[3])) / 10000;
        largestRegret = Math.max(largestRegret, regret);
        assert.ok(regret < 0.00111);
        rows++;
        if (p > 0 && p < 1) mixes++;
      }
    }
    let gain = 0, total = 0;
    const bbReach = new Map(bb.map(hand => [hand.id, 0]));
    function regret(row) {
      const p = row[1] / 10000;
      return (Math.max(row[2], row[3]) - (1-p)*row[2] - p*row[3]) / 10000;
    }
    for (const hero of btn) {
      const row = map.BTN.get(hero.id), w = chart[hero.key];
      let compatible = 0;
      for (const opponent of bb) {
        if (hero.a === opponent.a || hero.a === opponent.b || hero.b === opponent.a || hero.b === opponent.b) continue;
        bbReach.set(opponent.id, bbReach.get(opponent.id) + w * row[1] / 10000);
        compatible++;
      }
      total += w * compatible;
      gain += w * compatible * regret(row);
    }
    const reachableBB = bb.filter(hand => bbReach.get(hand.id) > 1e-7);
    assert.deepEqual([...map.BB.keys()], reachableBB.map(pair => pair.id));
    for (const hand of reachableBB) gain += bbReach.get(hand.id) * regret(map.BB.get(hand.id));
    maxGlobal = Math.max(maxGlobal, gain / total);
    // Stored action EVs themselves have up to half of a 0.0001 BB unit of rounding.
    assert.ok(gain / total < 0.0002);
  }
  t.diagnostic(rows + ' hand/seat rows, ' + mixes + ' mixes; max per-hand rounded regret ' +
    largestRegret.toExponential(3) + ' BB, max rounded global BR improvement ' + maxGlobal.toExponential(3) + ' BB.');
});

test('actual hero-0 plays on both sides of the verified 2BB flop bet', () => {
  const {BTN} = actualFlop(0), {BB} = actualFlop(4);
  assert.equal(BTN.actor, 0);
  assert.equal(BB.actor, 0);
  assert.deepEqual(BTN.board, ['5♦','4♦','6♠']);
  assert.deepEqual(BB.board, BTN.board);
  assert.equal(BTN.pot, 11);
  assert.equal(BB.pot, 15);
  assert.equal(BB.legal.call, 4);
  for (const view of [BTN, BB]) {
    for (const player of view.seats) {
      if (player.index !== view.actor) {
        Object.defineProperty(player, 'cards', {get() { throw new Error('Read unknown cards'); }});
      }
    }
  }
  const first = reference.lookup(BTN), second = reference.lookup(BB);
  assert.equal(first.raiseToBB, 2);
  assert.equal(second.raiseToBB, null);
  assert.deepEqual(first.preferred, ['check']);
  assert.deepEqual(second.preferred, ['call']);
  assert.ok(first.evBB.check > first.evBB.raise && second.evBB.call > 0);
});

test('every physical suit pattern and all six card orders map to the right role and private combo', t => {
  const templates = actualFlop();
  const suitPerms = permutations(Array.from(suits)), orders = permutations([0,1,2]);
  let checked = 0, physicalBoards = 0;
  for (const [key, seats] of Object.entries(packed)) {
    const canonical = key.match(/../gu), done = new Set();
    for (const rename of suitPerms) {
      const physical = canonical.map(card => card[0] + rename[suits.indexOf(card[1])]);
      if (done.has(physical.join(''))) continue;
      done.add(physical.join(''));
      physicalBoards++;
      // Canonical labels of unused suits follow public spade/heart/diamond/club
      // order. Their ordering must never depend on which private holding was dealt.
      const suitOrder = [...new Set([...physical.map(card => card[1]), ...suits])];
      for (const pos of ['BTN','BB']) {
        const table = seats[pos], row = table.find(r => r[1] > 0 && r[1] < 10000) || table[0];
        const cards = [Math.floor(row[0]/52), row[0]%52].map(id => faces[id>>2] + suitOrder[id%4]);
        const view = templates[pos];
        view.seats[view.actor].cards = cards;
        const [a,b] = pos === 'BTN' ? ['check','raise'] : ['fold','call'];
        for (const order of orders) {
          view.board = order.map(index => physical[index]);
          const result = reference.lookup(view);
          assert.ok(result, key + ' ' + cards);
          close(result.frequencies[b], row[1]/10000, 1e-13);
          close(result.evBB[a], row[2]/10000, 1e-13);
          close(result.evBB[b], row[3]/10000, 1e-13);
          checked++;
        }
      }
    }
  }
  assert.equal(physicalBoards, 768);
  assert.equal(checked, 9216);
  t.diagnostic(physicalBoards + ' physically distinct flops, ' + checked + ' seat/order lookups.');
});

test('nonmatching game, price, hole cards, starting stack and preflop paths are outside the reference', () => {
  function absent(role, modify) {
    const view = actualFlop()[role];
    modify(view);
    assert.equal(reference.lookup(view), null);
  }
  absent('BTN', v => { v.done = true; });
  absent('BTN', v => { v.street = 'river'; });
  absent('BTN', v => { v.seats[2].start = 190; });
  absent('BTN', v => { v.seats[3].sittingOut = true; });
  absent('BTN', v => { v.seats[3].folded = false; });
  absent('BTN', v => { v.board = ['K♥','K♠','4♦']; });
  absent('BTN', v => { v.board = ['5?','4?','6♠']; });
  absent('BTN', v => { v.seats[v.actor].cards = [v.board[0],'A♥']; });
  absent('BTN', v => { v.seats[v.actor].cards = ['A♥','A♥']; });
  absent('BTN', v => { v.seats[v.actor].cards = ['A?','K♦']; });
  absent('BTN', v => { v.seats[v.actor].cards = ['8♥','2♠']; });
  absent('BTN', v => { v.history.find(e=>e.type==='raise'&&e.street==='preflop').to=6; });
  absent('BTN', v => { v.history = v.history.filter(e=>e.type!=='check'); });
  absent('BB', v => { v.pot = 17; });
  absent('BB', v => { v.legal.call=3; });
  absent('BB', v => { v.history.at(-1).to=3; });
  absent('BB', v => { v.seats[v.actor].cards=['A♥','A♦']; }); // BB flat prior excludes AA
});

test('mixed T♠9♠ on A♠7♥2♦ has correct check/bet and fold/call EV via a separate five-card evaluator', t => {
  const key='A♠7♥2♦', board=['A♠','7♥','2♦'], hero=['T♠','9♠'];
  const table=packed[key], policies = Object.fromEntries(Object.entries(table).map(([pos, rows]) =>
    [pos,new Map(rows.map(r => [r[0], r[1] / 10000]))]));
  let opponents=0, runouts=0, ties=0, check=0, bet=0, call=0, bbWeight=0, betReach=0;
  for (const pair of legalPairs([...board,...hero])) {
    const source=chart[pair.key]||0, flatBB=flat(pair.key);
    if (!source && !flatBB) continue;
    const outcome=enumerateShowdown(hero, board, {opponent:[deck[pair.a],deck[pair.b]]});
    assert.equal(outcome.runouts,990);
    const equity=(outcome.wins+outcome.ties2/2)/outcome.runouts;
    const called=9.5*equity-2; // Both put in another 2BB, current pot was 5.5BB.
    if (flatBB) {
      const y=policies.BB.get(pair.id);
      assert.ok(y !== undefined, 'BB can face this bet');
      bbWeight++;
      check+=5.5*equity;
      bet+=(1-y)*5.5+y*called;
    }
    if (source) {
      const weight=source*policies.BTN.get(pair.id);
      betReach+=weight;
      call+=weight*called; // Hero now has the same T9s holding in the BB seat.
    }
    opponents++;
    runouts+=outcome.runouts;
    ties+=outcome.ties2;
  }
  const views=actualFlop();
  for(const view of Object.values(views)){view.board=board;view.seats[view.actor].cards=hero;}
  const btn=reference.lookup(views.BTN), bb=reference.lookup(views.BB);
  close(btn.evBB.check,check/bbWeight);
  close(btn.evBB.raise,bet/bbWeight);
  close(bb.evBB.call,call/betReach);
  assert.equal(bb.evBB.fold,0);
  assert.ok(btn.frequencies.raise > 0 && btn.frequencies.raise < 1);
  assert.equal(btn.grading,'mixed');
  assert.deepEqual(bb.preferred,['call']);
  t.diagnostic(opponents+' distinct opponent holdings, '+runouts+' legal runouts incl '+ties+
    ' ties. BTN check/bet '+(check/bbWeight).toFixed(6)+'/'+(bet/bbWeight).toFixed(6)+
    ' BB, BB call '+(call/betReach).toFixed(6)+' BB.');
});
