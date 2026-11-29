'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const engine = require('../free-play-engine.js');
const OpenRange = require('../open-range.js');

const fold = {type:'fold'}, check = {type:'check'}, call = {type:'call'};
const raise = to => ({type:'raise', to});
const rfiTable = {UTG:{AA:1}, MP:{}, CO:{}, BTN:{}, SB:{}};

function buttonFor(pos) {
  for (let button = 0; button < 6; button++) {
    if (engine.newHand({button, seed:1}).seats[0].pos === pos) return button;
  }
  throw new Error('no button seats the hero at ' + pos);
}

function playOut(h, heroAction) {
  // Everyone folds until the hero's first decision, the hero takes
  // heroAction, then the hand is finished with folds/checks.
  while (!h.done && h.actor !== 0) engine.act(h, engine.legal(h).fold ? fold : check);
  if (!h.done) engine.act(h, heroAction);
  while (!h.done) engine.act(h, engine.legal(h).check ? check : fold);
  return {initial:h.initial, actions:h.actions};
}

function recordFor(pos, seed, heroAction, stacks) {
  const h = engine.newHand({button:buttonFor(pos), seed, ...(stacks ? {stacks} : {})});
  assert.equal(h.seats[0].pos, pos);
  return playOut(h, heroAction);
}

test('a first-in fold is counted at the hero position and hand class', () => {
  const record = recordFor('UTG', 11, fold);
  const hk = OpenRange.handClass(engine.newHand(record.initial).seats[0].cards);
  const result = OpenRange.analyze([record], {rfiTable});
  assert.equal(result.counted, 1);
  assert.equal(result.positions.UTG.opportunities, 1);
  assert.equal(result.positions.UTG.folds, 1);
  assert.deepEqual(result.positions.UTG.cells[hk], {n:1, raise:0, call:0, fold:1});
});

test('a first-in raise on the button is counted, with chart expectation', () => {
  const record = recordFor('BTN', 12, raise(6));
  const hk = OpenRange.handClass(engine.newHand(record.initial).seats[0].cards);
  const table = {BTN:{[hk]:0.5}};
  const result = OpenRange.analyze([record], {rfiTable:table});
  assert.equal(result.positions.BTN.raises, 1);
  assert.equal(result.positions.BTN.cells[hk].raise, 1);
  assert.equal(result.positions.BTN.expected, 0.5);
});

test('a limp before the hero excludes the hand, whatever the hero does', () => {
  const h = engine.newHand({button:buttonFor('CO'), seed:13});
  while (h.actor !== 5 && !h.done) engine.act(h, fold); // fold UTG..? no: act until UTG limps
  // Simpler: first actor (UTG) limps, everyone else folds to the hero.
  const h2 = engine.newHand({button:buttonFor('CO'), seed:13});
  engine.act(h2, call); // UTG limp
  while (!h2.done && h2.actor !== 0) engine.act(h2, engine.legal(h2).fold ? fold : check);
  engine.act(h2, raise(8));
  while (!h2.done) engine.act(h2, engine.legal(h2).check ? check : fold);
  const result = OpenRange.analyze([{initial:h2.initial, actions:h2.actions}], {rfiTable});
  assert.equal(result.counted, 0);
  assert.equal(result.notFirstIn, 1);
  assert.equal(h.seats[0].pos, 'CO');
});

test('a raise before the hero also excludes the hand', () => {
  const h = engine.newHand({button:buttonFor('BTN'), seed:14});
  engine.act(h, raise(6)); // UTG opens
  while (!h.done && h.actor !== 0) engine.act(h, fold);
  engine.act(h, raise(18)); // hero 3-bets: not a first-in spot
  while (!h.done) engine.act(h, engine.legal(h).check ? check : fold);
  const result = OpenRange.analyze([{initial:h.initial, actions:h.actions}], {rfiTable});
  assert.equal(result.counted, 0);
  assert.equal(result.notFirstIn, 1);
});

test('the small blind completing counts as a call in a first-in spot', () => {
  const record = recordFor('SB', 15, call);
  const result = OpenRange.analyze([record], {rfiTable});
  assert.equal(result.positions.SB.opportunities, 1);
  assert.equal(result.positions.SB.calls, 1);
});

test('a big-blind walk has no hero decision and is not counted', () => {
  const h = engine.newHand({button:buttonFor('BB'), seed:16});
  while (!h.done) engine.act(h, engine.legal(h).fold ? fold : check);
  const result = OpenRange.analyze([{initial:h.initial, actions:h.actions}], {rfiTable});
  assert.equal(result.counted, 0);
  assert.equal(result.noSpot, 1);
});

test('drifted stacks are still counted (scope: all first-in spots)', () => {
  const record = recordFor('CO', 17, raise(6), [150, 220, 90, 200, 200, 200]);
  const result = OpenRange.analyze([record], {rfiTable});
  assert.equal(result.counted, 1);
  assert.equal(result.positions.CO.raises, 1);
});

test('malformed records are skipped, never thrown', () => {
  const result = OpenRange.analyze([null, {}, {initial:null, actions:[]}, {initial:{version:9}, actions:[]}], {rfiTable});
  assert.equal(result.totalHands, 4);
  assert.equal(result.counted, 0);
  assert.equal(result.noSpot, 4);
});
