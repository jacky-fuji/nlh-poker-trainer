'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const engine = require('../free-play-engine.js');
const neutral = require('../free-play-river-reference.js');
const combined = require('../free-play-postflop.js');
const {loadTrainer} = require('./load-trainer.cjs');

const source = loadTrainer().FREQ_TABLE['6max'].BTN;
const freq = key => source[key] || 0;
const close = (x,y,tolerance = 1e-8) => assert.ok(Math.abs(x-y) < tolerance, x + ' vs ' + y);
const deck = Array.from('23456789TJQKA').flatMap(rank => Array.from('♠♥♦♣', suit => rank + suit));

function river(seed = 3, opener = 'CO', bbStack = 200) {
  const hand = engine.newHand({seed, button:0, stacks:[200,200,bbStack,200,200,200]});
  while (hand.street === 'preflop') {
    const pos = hand.seats[hand.actor].pos;
    engine.act(hand, pos === opener ? {type:'raise',to:opener === 'BTN' ? 5 : 6} :
      pos === 'BB' ? {type:'call'} : {type:'fold'});
  }
  while (hand.street !== 'river') engine.act(hand,{type:'check'});
  return hand;
}
function after(hand, actions) {
  const h = engine.replay(hand.initial, hand.actions);
  for (const action of actions) engine.act(h,action);
  return engine.view(h,h.actor);
}
const empty = length => new Float64Array(length);

// Explicit terminal traversal for every possible ordered hand pair. This
// independently computes weighted values of all three OOP pure realization
// plans, both IP choices at either decision and unilateral deviations.
function enumerate(solution) {
  const {hands} = solution.model;
  const n = hands.length;
  const [open, cf, cc, oMass, oEquity, afterBet, afterShare,
    leads, leadShare, checkMass, checkShare, ipJam] = Array.from({length:12},() => empty(n));
  let deals = 0;
  for (let i = 0; i < n; i++) {
    const o = hands[i];
    assert.equal(o.btn,1); assert.equal(o.bb,1);
    for (let j = 0; j < n; j++) {
      const p = hands[j];
      if (o.a === p.a || o.a === p.b || o.b === p.a || o.b === p.b) continue;
      const q = o.score === p.score ? 0.5 : Number(o.score > p.score);
      const cLead = q*(1+2*solution.leadRatio) - solution.leadRatio;
      const cBet = q*(1+2*solution.betRatio) - solution.betRatio;
      const x = solution.lead[i], z = solution.checkCall[i];
      const b = solution.ipBet[j], c = solution.ipCall[j];
      open[i] += (1-c) + c*cLead;
      cf[i] += (1-b)*q;
      cc[i] += (1-b)*q + b*cBet;
      oMass[i]++; oEquity[i] += q; afterBet[i] += b; afterShare[i] += b*q;
      leads[j] += x; leadShare[j] += x*(1-q);
      checkMass[j] += 1-x; checkShare[j] += (1-x)*(1-q);
      ipJam[j] += (1-x-z) + z*(1-cBet);
      deals++;
    }
  }
  let gain = 0;
  for (let i = 0; i < n; i++) {
    const x = solution.lead[i], z = solution.checkCall[i];
    gain += Math.max(open[i],cf[i],cc[i]) - (x*open[i] + (1-x-z)*cf[i] + z*cc[i]);
    const ipCallEV = leadShare[i]*(1+2*solution.leadRatio) - leads[i]*solution.leadRatio;
    gain += Math.max(0,ipCallEV) - solution.ipCall[i]*ipCallEV;
    const ipBetGain = ipJam[i]-checkShare[i];
    gain += Math.max(0,ipBetGain) - solution.ipBet[i]*ipBetGain;
  }
  assert.equal(n,1081);
  assert.equal(deals,1081*990);
  close(gain/deals, solution.gap);
  return {open,cf,cc,oMass,oEquity,afterBet,afterShare,leads,leadShare,checkMass,checkShare,ipJam};
}

function privateIndex(solution, view) {
  const [a,b] = view.seats[view.actor].cards.map(card => deck.indexOf(card)).sort((x,y) => x-y);
  return solution.model.hands.findIndex(hand => hand.a === a && hand.b === b);
}

test('all four decisions agree with the full dense game tree for a real CO/BB river', t => {
  const h = river(), oop = after(h,[]), afterCheck = after(h,[{type:'check'}]);
  assert.equal(oop.pot,13);
  const lead = 7, bet = 7, pot = 13;
  const ipFacing = after(h,[{type:'raise',to:lead}]);
  const oopFacing = after(h,[{type:'check'},{type:'raise',to:bet}]);
  const solution = neutral.solve(h.board,lead/pot,bet/pot);
  const audit = enumerate(solution);
  assert.ok(solution.gap < 0.0005);
  for (const [node,view] of Object.entries({oop,afterCheck,ipFacing,oopFacing})) {
    const expected = combined.lookup(view,freq);
    assert.equal(expected.reference,'river-neutral');
    const i = privateIndex(solution,view);
    let pair, actions, share, p;
    if (node === 'oop') {
      actions = ['check','raise']; p = solution.lead[i];
      pair = [Math.max(audit.cf[i],audit.cc[i])/audit.oMass[i], audit.open[i]/audit.oMass[i]];
      share = audit.oEquity[i]/audit.oMass[i];
    } else if (node === 'afterCheck') {
      actions = ['check','raise']; p = solution.ipBet[i];
      share = audit.checkShare[i]/audit.checkMass[i];
      pair = [share, audit.ipJam[i]/audit.checkMass[i]];
    } else if (node === 'ipFacing') {
      actions = ['fold','call']; p = solution.ipCall[i];
      share = audit.leadShare[i]/audit.leads[i];
      pair = [0,share*(1+2*lead/pot)-lead/pot];
    } else {
      actions = ['fold','call']; p = solution.checkCall[i]/(1-solution.lead[i]);
      share = audit.afterShare[i]/audit.afterBet[i];
      pair = [0,share*(1+2*bet/pot)-bet/pot];
    }
    close(expected.equity,share);
    close(expected.evBB[actions[0]],pair[0]*pot/2);
    close(expected.evBB[actions[1]],pair[1]*pot/2);
    close(expected.frequencies[actions[1]],p);
    close(expected.gapBB,solution.gap*pot/2);
    if (expected.grading === 'directional') {
      assert.ok(Math.abs(pair[1]-pair[0])*pot/2 > expected.toleranceBB);
    }
    for (const seat of view.seats) {
      if (seat.index !== view.actor) Object.defineProperty(seat,'cards',{get(){throw Error('Opponent private cards accessed');}});
    }
    assert.deepEqual(neutral.lookup(view),expected);
  }
  t.diagnostic('1,070,190 compatible ordered deals; best-response improvement '+solution.gap.toExponential(5)+' pots.');
});

test('different lead and in-position wager sizes are solved in the same full tree', () => {
  const h = river(8);
  const sized = after(h,[{type:'raise',to:13}]);
  const solution = neutral.solve(h.board,1,7/13);
  const audit = enumerate(solution);
  const i = privateIndex(solution,sized), result = neutral.lookup(sized);
  const eq = audit.leadShare[i]/audit.leads[i];
  close(result.evBB.call,(3*eq-1)*6.5);
  close(result.equity,eq);

  const shortHand = river(8,'CO',12); // BB posted & called a total of 6 half-BB preflop.
  const short = after(shortHand,[{type:'check'},{type:'raise',to:194}]);
  assert.equal(short.legal.call,6);
  const matched = after(shortHand,[{type:'check'},{type:'raise',to:6}]);
  const answer = neutral.lookup(short), reasonable = neutral.lookup(matched);
  assert.ok(answer && reasonable);
  close(answer.evBB.call,reasonable.evBB.call);
  close(answer.equity,reasonable.equity);
});

test('an unbeatable board plays for every seat; openings really tie and calls strictly gain half a pot', () => {
  for (const board of [['A♠','K♠','Q♠','J♠','T♠'],['Q♠','Q♥','Q♦','Q♣','A♥']]) {
    const h = river(), actions = [[],[{type:'check'}],[{type:'raise',to:12}],[{type:'check'},{type:'raise',to:12}]];
    for (let i=0; i<actions.length; i++) {
      const view = after(h,actions[i]);
      view.board=board; view.seats[view.actor].cards=['9♥','8♣'];
      const out = neutral.lookup(view);
      close(out.equity,0.5); close(out.gapBB,0);
      if (i < 2) {
        assert.equal(out.grading,'mixed'); assert.deepEqual(out.preferred,['check','raise']);
        assert.deepEqual(out.frequencies,{check:0.5,raise:0.5});
        close(out.evBB.check,3.25); close(out.evBB.raise,3.25);
      } else {
        assert.equal(out.grading,'directional'); assert.deepEqual(out.preferred,['call']);
        close(out.evBB.call,3.25); close(out.evBB.fold,0);
      }
    }
  }
});

test('specific BTN chart reference takes priority; neutral omits off-tree or multiway public histories', () => {
  const h = river(10,'BTN');
  assert.equal(combined.lookup(after(h,[{type:'check'}]),freq).reference,'river-model');
  const clean = () => after(h,[]);
  for (const change of [
    v=>{v.seats[3].folded=false; v.seats[3].allIn=true;},
    v=>{v.history.push({type:'fold',street:'river',seat:4});},
    v=>{v.street='turn';}, v=>{v.done=true;}, v=>{v.board=v.board.slice(0,4);},
    v=>{v.seats[v.actor].cards=[v.board[0],'A♥'];}
  ]) {
    const v=clean();change(v);assert.equal(neutral.lookup(v),null);
  }
  const raised = after(h,[{type:'raise',to:4},{type:'raise',to:8}]);
  assert.equal(neutral.lookup(raised),null);
});
