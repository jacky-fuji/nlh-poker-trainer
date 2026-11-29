'use strict';

// Measure naturally occurring review coverage. All deals and all decisions
// use the production engine, chart and policies; no reference spot is forced.
const assert = require('node:assert/strict');
const engine = require('../free-play-engine.js');
const bots = require('../free-play-bots.js');
const postflop = require('../free-play-postflop.js');
const review = require('../free-play-review.js');
const flopData = require('../free-play-flop-data.js');
const {loadTrainer} = require('../tests/load-trainer.cjs');

const nHands = 4000;
const dealSeed = 20261129;
const actionSeed = 0x504f4c59;
function xorshift32(seed) {
  let state = seed;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return state >>> 0;
  };
}
const deals = xorshift32(dealSeed), choices = xorshift32(actionSeed);
const random = () => choices() / 2 ** 32;
const app = loadTrainer();
const table = app.FREQ_TABLE['6max'];
const profiles = ['regular', ...bots.profiles.map(p => p.id)];
const streets = ['preflop', 'flop', 'turn', 'river'];
const decisionTypes = new Set(['check', 'raise', 'fold', 'call']);
const byStreet = Object.fromEntries(streets.map(street => [street, {
  decisions: 0, reference: 0, compared: 0, supported: 0, mixed: 0, deviations: 0,
  precision: 0, outsideAction: 0, noReference: 0, numericEV: 0
}]));
const modelRows = Object.fromEntries(['flop-model', 'river-model', 'river-neutral'].map(name =>
  [name, {returned: 0, directional: 0, mixed: 0, uncertain: 0, compared: 0, precision: 0, outsideAction: 0}]));
const flopWindow = {lineMatches: 0, boardAlsoMatches: 0};
const heroPositions = {};
let decisions = 0, showdowns = 0, handsCompared = 0, handsWithEV = 0;
const originalChart = (pos, hk) => table[pos] ? table[pos][hk] || 0 : undefined;

// Count how often the natural deal reaches the game tree before looking at
// the board or private hand. This distinguishes a rare line from a missing board.
function countFlopWindow(view) {
  const relevant = view.history.filter(e => decisionTypes.has(e.type));
  const pre = relevant.filter(e => e.street === 'preflop' && e.type !== 'fold');
  if (pre.length !== 2 || pre[0].seat !== view.button || pre[0].type !== 'raise' || pre[0].to !== 5 ||
      pre[1].seat !== view.bb || pre[1].type !== 'call') return;
  const flop = relevant.filter(e => e.street === 'flop');
  if (flop[0]?.seat !== view.bb || flop[0].type !== 'check') return;
  const opening = flop.length === 1 && view.actor === view.button;
  const responding = flop.length === 2 && flop[1].seat === view.button && flop[1].type === 'raise' &&
    flop[1].to === 4 && view.actor === view.bb;
  if (!opening && !responding) return;
  flopWindow.lineMatches++;
  if (new Set(view.board.map(c => c[0])).size !== 3) return;
  const ranks = 'AKQJT98765432', marks = '♠♥♦♣';
  const sorted = view.board.slice().sort((a, b) => ranks.indexOf(a[0]) - ranks.indexOf(b[0]));
  const suits = [...new Set(sorted.map(c => c[1]))];
  const key = sorted.map(c => c[0] + marks[suits.indexOf(c[1])]).join('');
  if (Object.hasOwn(flopData, key)) flopWindow.boardAlsoMatches++;
}

for (let number = 1; number <= nHands; number++) {
  const hand = engine.newHand({number, button: (number - 1) % 6, stacks: Array(6).fill(200), seed: deals()});
  const hero = hand.seats[0].pos;
  heroPositions[hero] = (heroPositions[hero] || 0) + 1;
  let heroDecisions = 0;
  while (!hand.done) {
    const seat = hand.actor;
    const view = engine.view(hand, seat);
    const player = view.seats[seat];
    const frequency = originalChart(player.pos, app.handKeyFromCards(...player.cards));
    const action = bots.decide(view, profiles[seat], random, frequency);
    if (seat === 0) heroDecisions++;
    decisions++;
    engine.act(hand, action);
  }
  if (hand.result.reason === 'showdown') showdowns++;
  const rawRows = new Map();
  const report = review.hand(hand, {rfiTable: table, postflop: {
    lookup(view, range) {
      if (view.street === 'flop') countFlopWindow(view);
      const row = postflop.lookup(view, range);
      if (row) {
        const actionIndex = view.history.filter(event => decisionTypes.has(event.type)).length;
        rawRows.set(actionIndex, row);
        const model = modelRows[row.reference];
        assert.ok(model && ['directional', 'mixed', 'uncertain'].includes(row.grading));
        model.returned++;
        model[row.grading]++;
      }
      return row;
    }
  }});
  assert.equal(report.coverage.total, heroDecisions);
  assert.equal(report.decisions.length, heroDecisions);
  handsCompared += Number(report.coverage.compared > 0);
  handsWithEV += Number(report.coverage.withEV > 0);
  for (const d of report.decisions) {
    const counts = byStreet[d.street], raw = rawRows.get(d.actionIndex);
    counts.decisions++;
    if (d.model === 'rfi' || raw) counts.reference++;
    if (d.status !== 'uncovered') {
      counts.compared++;
      if (d.status === 'supported') counts.supported++;
      else if (d.status === 'mixed') counts.mixed++;
      else if (d.status === 'deviation') counts.deviations++;
      else assert.fail('Unexpected assessment ' + d.status);
      counts.numericEV += Number(d.lossBB !== null);
      if (raw) modelRows[raw.reference].compared++;
    } else if (!raw) {
      if (d.model === 'rfi') counts.outsideAction++;
      else counts.noReference++;
    } else {
      const inTree = Object.hasOwn(raw.frequencies, d.action.type) &&
        (d.action.type !== 'raise' || d.action.toBB === raw.raiseToBB);
      const outcome = inTree ? 'precision' : 'outsideAction';
      counts[outcome]++;
      modelRows[raw.reference][outcome]++;
    }
  }
}
for (const row of Object.values(byStreet)) {
  assert.equal(row.decisions, row.compared + row.precision + row.outsideAction + row.noReference);
  assert.equal(row.reference, row.compared + row.precision + row.outsideAction);
}
for (const row of Object.values(modelRows)) assert.equal(row.returned, row.compared + row.precision + row.outsideAction);
console.log(JSON.stringify({hands: nHands, dealSeed, actionSeed, flopBoards: Object.keys(flopData).length,
  profiles, decisions, showdowns, heroPositions, handsCompared, handsWithEV, byStreet, modelRows, flopWindow}, null, 2));
