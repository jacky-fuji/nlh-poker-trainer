'use strict';

const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const app = vm.createContext({});
const filename = require.resolve('../stack-drills.js');
vm.runInContext(readFileSync(filename, 'utf8'), app, {filename});

// These answers follow from the printed seats and contributions. Each entry
// lists the shallow and deep member; EV is incremental from the decision.
const cases = {
  'hu-jam-ev':       ['callEV',          1,  -17],
  'hu-short-price':  ['requiredEquity', 25,   40],
  'hu-refund':       ['refund',         60,   25],
  'hu-start-spr':    ['startSPR',        3,    6],
  'hu-turn-spr':     ['nextSPR',       0.75,   2],
  'player-behind':   ['eligiblePot',    42,   78],
  'side-pot':        ['sidePot',        72,   48],
  'layered-ev':      ['callEV',          2,   -6],
  'folded-chips':    ['eligiblePot',    84,  120],
  'three-way-refund':['refund',         32,   16],
  'pair-effective': ['effective',      45,   75],
  'raised-price':    ['requiredEquity', 25, 37.5]
};

const seatKey = seats => [...seats].sort().join('/');

function add(map, key, amount) {
  map.set(key, (map.get(key) || 0) + amount);
}

function sum(values) {
  return [...values].reduce((a, b) => a + b, 0);
}

// Independent chip-by-chip oracle. Every BB height is contested by exactly
// the players who reached it. A single contributor gets the excess back.
// Existing flop-start chips are a matched pot shared by all live seats.
function countChips(startPot, bets, folds) {
  const seats = Object.keys(bets);
  const tiers = new Map();
  const returned = new Map();
  if (startPot) add(tiers, seatKey(seats.filter(s => !folds.has(s))), startPot);
  for (let chip = 1; chip <= Math.max(...Object.values(bets)); chip++) {
    const contributed = seats.filter(s => bets[s] >= chip);
    if (contributed.length === 1) {
      add(returned, contributed[0], 1);
    } else {
      const eligible = contributed.filter(s => !folds.has(s));
      assert.ok(eligible.length, 'the fixture must have a live claimant');
      add(tiers, seatKey(eligible), contributed.length);
    }
  }
  return {tiers, returned};
}

function verifySettlement(app, startPot, bets, folds) {
  const expected = countChips(startPot, bets, folds);
  const result = app.settleStackPots(startPot, bets, [...folds]);
  const tiers = new Map();
  for (const {amountBB, eligible} of result.pots) {
    assert.ok(amountBB > 0);
    assert.equal(new Set(eligible).size, eligible.length);
    for (const seat of eligible) assert.ok(!folds.has(seat));
    add(tiers, seatKey(eligible), amountBB);
  }
  const returned = new Map(Object.entries(result.refundsBB).filter(([, amount]) => amount > 0));
  assert.deepEqual(tiers, expected.tiers);
  assert.deepEqual(returned, expected.returned);
  assert.equal(sum(tiers.values()) + sum(returned.values()), startPot + sum(Object.values(bets)));
  return expected;
}

test('integer chip accounting across stack order, shared caps and dead money', () => {
  // Include an unmatched largest wager, tied largest wagers, zero committed
  // from a live seat, and several folded chip levels below the largest.
  for (let sb = 0; sb <= 6; sb++) {
    for (let bb = 0; bb <= 6; bb++) {
      for (let btn = 0; btn <= 6; btn++) {
        const most = Math.max(sb, bb, btn);
        for (let dead = 0; dead <= most; dead++) {
          verifySettlement(app, 12, {SB: sb, BB: bb, BTN: btn, CO: dead}, new Set(['CO']));
        }
      }
    }
  }
});

function traceStreet(app, spot) {
  const seats = Object.keys(spot.stacksBB);
  const bets = Object.fromEntries(seats.map(seat => [seat, 0]));
  const folds = new Set();
  let addedByHero = 0;
  let minimumRaise = 1;
  const consume = (action, afterHeroDecision) => {
    const seat = action.pos;
    assert.ok(seats.includes(seat) && !folds.has(seat), 'ineligible actor ' + seat);
    const before = bets[seat];
    const price = Math.max(...Object.values(bets));
    const amount = action.amountBB || 0;
    assert.ok(Number.isInteger(amount) && amount >= 0);
    assert.ok(before < spot.stacksBB[seat], 'no chips behind for ' + seat);
    assert.ok(before + amount <= spot.stacksBB[seat], 'overstack contribution for ' + seat);
    switch (action.action) {
      case 'fold':
        assert.equal(amount, 0);
        folds.add(seat);
        break;
      case 'check':
        assert.equal(amount, 0);
        assert.equal(before, price, 'a check cannot face a price');
        break;
      case 'bet':
        assert.equal(price, 0);
        assert.ok(amount > 0);
        minimumRaise = amount;
        break;
      case 'raise': {
        const increase = before + amount - price;
        assert.ok(increase > 0 && price > 0);
        assert.ok(increase >= minimumRaise || action.allIn, 'under-minimum full raise');
        if (increase >= minimumRaise) minimumRaise = increase;
        break;
      }
      case 'call':
        assert.ok(price > before);
        assert.equal(amount, Math.min(price - before, spot.stacksBB[seat] - before));
        break;
      default: assert.fail('unrecognized action ' + action.action);
    }
    bets[seat] += amount;
    assert.equal(Boolean(action.allIn), bets[seat] === spot.stacksBB[seat]);
    if (afterHeroDecision && seat === spot.heroPos) addedByHero += amount;
  };
  for (const action of spot.history) consume(action, false);
  const alreadyIn = bets[spot.heroPos];
  const highest = Math.max(...Object.values(bets));
  const cost = Math.min(highest - alreadyIn, spot.stacksBB[spot.heroPos] - alreadyIn);
  for (const action of spot.projection) consume(action, true);
  const {tiers, returned} = verifySettlement(app, spot.startPotBB, bets, folds);
  return {bets, folds, tiers, returned, cost, addedByHero};
}

function volumeFor(tiers, seat) {
  let amount = 0;
  for (const [eligible, value] of tiers) if (eligible.split('/').includes(seat)) amount += value;
  return amount;
}

test('all paired stack questions agree with their ledgers and independently worked answers', () => {
  const drills = [...app.STACK_DRILLS];
  assert.equal(drills.length, 24);
  assert.equal(new Set(drills.map(d => d.id)).size, 24);
  for (const [id, [kind, short, deep]] of Object.entries(cases)) {
    for (const [depth, gold] of [['short', short], ['deep', deep]]) {
      const drill = drills.find(d => d.id === id + '-' + depth);
      assert.ok(drill, id + '-' + depth);
      assert.equal(drill.pairId, id);
      assert.equal(drill.kind, kind, drill.id);
      const {spot} = drill;
      const {bets, tiers, returned, cost, addedByHero} = traceStreet(app, spot);
      let actual;
      switch (kind) {
        case 'callEV': {
          assert.equal(addedByHero, cost);
          let payout = 0;
          for (const [eligible, bb] of tiers) {
            if (!eligible.split('/').includes(spot.heroPos)) continue;
            const eq = spot.equities.find(e => seatKey(e.seats) === eligible);
            assert.ok(eq && eq.equity >= 0 && eq.equity <= 1, 'equity for ' + eligible);
            payout += eq.equity * bb;
          }
          actual = payout - cost;
          break;
        }
        case 'requiredEquity': actual = 100 * cost / volumeFor(tiers, spot.heroPos); break;
        case 'refund': actual = returned.get(spot.targetPos) || 0; break;
        case 'eligiblePot': actual = volumeFor(tiers, spot.targetPos); break;
        case 'sidePot': {
          const full = seatKey(Object.keys(bets));
          actual = sum(tiers.values()) - (tiers.get(full) || 0);
          break;
        }
        case 'effective':
        case 'startSPR': {
          const effective = Math.min(spot.stacksBB[spot.heroPos], spot.stacksBB[spot.opponentPos]);
          actual = kind === 'effective' ? effective : effective / spot.startPotBB;
          break;
        }
        case 'nextSPR': {
          const behind = Object.keys(bets).map(p => spot.stacksBB[p] - bets[p] + (returned.get(p) || 0));
          actual = Math.min(...behind) / sum(tiers.values());
          break;
        }
        default: assert.fail('unexpected kind ' + kind);
      }
      assert.ok(Math.abs(actual - gold) < 1e-9, drill.id + ': got ' + actual + ' expected ' + gold);
      assert.ok(Math.abs(drill.answerValue - gold) < 1e-9, drill.id);
      assert.equal(new Set(drill.choices.map(c => c.id)).size, drill.choices.length);
      assert.ok(drill.choices.some(c => c.id === drill.correctId));
    }
  }
});
