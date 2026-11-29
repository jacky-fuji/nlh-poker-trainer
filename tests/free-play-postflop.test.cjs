'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const engine = require('../free-play-engine.js');
const postflop = require('../free-play-postflop.js');
const {loadTrainer} = require('./load-trainer.cjs');

const chart = loadTrainer().FREQ_TABLE['6max'].BTN;
const freq = key => chart[key] || 0;
const close = (actual, expected, epsilon = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= epsilon, actual + ' vs ' + expected);

function afterRiverCheck(seed = 10, btnStack = 200, bbStack = 200) {
  const stacks = [btnStack, 200, bbStack, 200, 200, 200];
  const game = engine.newHand({button: 0, seed, stacks});
  while (game.street === 'preflop') {
    const pos = game.seats[game.actor].pos;
    engine.act(game, pos === 'BTN' ? {type: 'raise', to: 5} :
      pos === 'BB' ? {type: 'call'} : {type: 'fold'});
  }
  while (game.street !== 'river') engine.act(game, {type: 'check'});
  engine.act(game, {type: 'check'});
  return game;
}

// Independent bilinear game traversal over every compatible physical deal.
// No rank buckets, sorted projection, CFR or local calculations from the model.
function denseAudit(solved) {
  const {hands} = solved.model;
  const make = () => new Float64Array(hands.length);
  const btn0 = make(), btn1 = make(), bb1 = make();
  const btnMass = make(), bbBetMass = make(), bbShare = make();
  let deals = 0, total = 0;
  for (let i = 0; i < hands.length; i++) {
    const ip = hands[i];
    if (!ip.btn) continue;
    for (let j = 0; j < hands.length; j++) {
      const oop = hands[j];
      if (!oop.bb || ip.a === oop.a || ip.a === oop.b || ip.b === oop.a || ip.b === oop.b) continue;
      const w = ip.btn * oop.bb;
      const q = ip.score === oop.score ? 0.5 : Number(ip.score > oop.score);
      const called = q * (1 + 2 * solved.ratio) - solved.ratio;
      deals++;
      total += w;
      btnMass[i] += w;
      btn0[i] += w * q;
      btn1[i] += w * ((1 - solved.call[j]) + solved.call[j] * called);
      const reach = w * solved.bet[i];
      bbBetMass[j] += reach;
      bbShare[j] += reach * (1 - q);
      bb1[j] += reach * (1 - called);
    }
  }
  let improvement = 0;
  for (let i = 0; i < hands.length; i++) {
    const actual = (1 - solved.bet[i]) * btn0[i] + solved.bet[i] * btn1[i];
    improvement += Math.max(btn0[i], btn1[i]) - actual;
    improvement += Math.max(0, bb1[i]) - solved.call[i] * bb1[i];
  }
  const gap = improvement / total;
  close(total, solved.model.dealWeight, 1e-6);
  close(solved.gap, gap);
  return {deals, btn0, btn1, bb1, btnMass, bbBetMass, bbShare, gap};
}

function indexOfActual(model, cards) {
  const deck = Array.from('23456789TJQKA').flatMap(face => Array.from('♠♥♦♣', suit => face + suit));
  const [a,b] = cards.map(card => deck.indexOf(card)).sort((x,y) => x-y);
  return model.hands.findIndex(hand => hand.a === a && hand.b === b);
}

test('actual river deal, both seats, exact best-response and local EV from direct compatible pairs', () => {
  const hand = afterRiverCheck();
  const ipView = engine.view(hand, hand.actor);
  assert.deepEqual(ipView.board, ['4♣','2♥','7♦','3♣','9♥']);
  assert.equal(ipView.pot, 11); // half-BB units
  const target = Math.round(ipView.pot / 2);
  const first = postflop.lookup(ipView, freq);
  const sol = postflop.solveRiver(ipView.board, target / ipView.pot, freq);
  const audit = denseAudit(sol);
  assert.ok(audit.deals > 100000 && audit.gap < 0.0001);
  const i = indexOfActual(sol.model, ipView.seats[ipView.actor].cards);
  close(first.evBB.check, 5.5 * audit.btn0[i] / audit.btnMass[i]);
  close(first.evBB.raise, 5.5 * audit.btn1[i] / audit.btnMass[i]);
  close(first.equity, audit.btn0[i] / audit.btnMass[i]);
  assert.equal(first.raiseToBB, 3);
  assert.equal(first.grading, 'directional');
  assert.deepEqual(first.preferred, ['raise']);

  engine.act(hand, {type:'raise', to:target});
  const bbView = engine.view(hand, hand.actor), second = postflop.lookup(bbView, freq);
  const j = indexOfActual(sol.model, bbView.seats[bbView.actor].cards);
  close(second.evBB.call, 5.5 * audit.bb1[j] / audit.bbBetMass[j]);
  close(second.equity, audit.bbShare[j] / audit.bbBetMass[j]);
  close(first.gapBB, 5.5 * audit.gap);
  close(second.gapBB, first.gapBB);
  assert.equal(second.evBB.fold, 0);
  assert.equal(second.grading, 'directional');
  assert.deepEqual(second.preferred, ['call']);

  for (const view of [ipView, bbView]) {
    for (const player of view.seats) {
      if (player.index !== view.actor) {
        Object.defineProperty(player, 'cards', {get() { throw new Error('Private opponent cards accessed'); }});
      }
    }
    assert.ok(postflop.lookup(view, freq));
  }
});

test('a board straight flush splits every pot; unmatched covering chips have zero equity weight', () => {
  const hand = afterRiverCheck(10, 200, 11);
  engine.act(hand, {type:'raise', to:195}); // BB has just 6 half-BB left
  const view = engine.view(hand, hand.actor);
  assert.equal(view.legal.call, 6);
  view.board = ['A♠','K♠','Q♠','J♠','T♠'];
  view.seats[view.actor].cards = ['9♥','9♣'];
  const result = postflop.lookup(view, freq);
  close(result.equity, 0.5);
  close(result.evBB.call, 2.75);
  assert.deepEqual(result.preferred, ['call']);
  // An ordinary matched wager must have the same EV as the covering one.
  const normal = afterRiverCheck();
  engine.act(normal, {type:'raise', to:6});
  const counterpart = engine.view(normal, normal.actor);
  counterpart.board = view.board.slice();
  counterpart.seats[counterpart.actor].cards = ['9♥','9♣'];
  close(postflop.lookup(counterpart, freq).evBB.call, result.evBB.call);
});

test('unsupported private ranges, table actions and incomplete information are omitted', () => {
  const game = afterRiverCheck();
  const fresh = () => engine.view(game, game.actor);
  const out = fresh();
  out.seats[out.actor].cards = ['2♦','8♥']; // BTN 82o is not in the source chart
  assert.equal(postflop.lookupSpecificRiver(out, freq), null);
  const duplicate = fresh();
  duplicate.seats[duplicate.actor].cards = [duplicate.board[0],'A♣'];
  assert.equal(postflop.lookupSpecificRiver(duplicate, freq), null);
  const wrongLine = fresh();
  wrongLine.history.unshift({type:'call',street:'preflop',seat:5});
  assert.equal(postflop.lookupSpecificRiver(wrongLine, freq), null);
  const multiway = fresh();
  multiway.seats[3].folded = false;
  assert.equal(postflop.lookupSpecificRiver(multiway, freq), null);
  const wrongStreet = fresh();
  wrongStreet.street = 'turn';
  assert.equal(postflop.lookupSpecificRiver(wrongStreet, freq), null);
  const wrongActor = fresh();
  wrongActor.history.pop();
  assert.equal(postflop.lookupSpecificRiver(wrongActor, freq), null);
  assert.equal(postflop.lookupSpecificRiver(fresh(), null), null);
});
