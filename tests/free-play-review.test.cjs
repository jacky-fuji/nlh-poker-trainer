'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const engine = require('../free-play-engine.js');
const review = require('../free-play-review.js');
const {loadTrainer} = require('./load-trainer.cjs');

// Individual published entries selected for these seeded hands. Omitted cells
// in a present chart row are zero; a missing row must remain unassessed.
const rfiTable = {UTG:{AA:1}, MP:{AA:1}, CO:{AA:1}, BTN:{AA:1, '87o':0.22}, SB:{AA:1, '85s':0.16}};
const noModel = {lookup:() => null};
const fold = {type:'fold'}, check = {type:'check'}, call = {type:'call'};
const raise = to => ({type:'raise', to});
const hand = (button, seed, number = 1) => engine.newHand({button, seed, number});
const analyze = (h, options = {}) => review.hand(h, {rfiTable, postflop:noModel, ...options});

function foldTo(h, seat) {
  while (!h.done && h.actor !== seat) engine.act(h, engine.legal(h).fold ? fold : check);
  assert.equal(h.actor, seat);
}

function finish(h, policy) {
  while (!h.done) engine.act(h, engine.legal(h).check ? check : policy);
  return h;
}

function opened(button, seed, action, number) {
  const h = hand(button, seed, number);
  foldTo(h, 0);
  engine.act(h, action);
  return finish(h, fold);
}

function btnFlop(seed, number) {
  const h = hand(0, seed, number);
  foldTo(h, 0);
  engine.act(h, raise(5));
  foldTo(h, h.bb);
  engine.act(h, call);
  engine.act(h, check);
  assert.equal(h.street, 'flop');
  assert.equal(h.actor, 0);
  return h;
}

function fakeSolution(overrides = {}) {
  return {reference:'fixture', title:'テスト用の限定モデル', assumptions:['相手は指定レンジ。'],
    frequencies:{check:0, raise:1}, evBB:{check:0.5, raise:4}, preferred:['raise'],
    equity:0.6, gapBB:0.0001, toleranceBB:0.01, raiseToBB:2, grading:'directional', ...overrides};
}

test('pure and mixed RFI decisions use the selected original position row without claiming size or EV optimality', () => {
  for (const [action, status] of [[raise(5),'supported'], [fold,'deviation']]) {
    const report = analyze(opened(3, 40, action));
    const [decision] = report.decisions;
    assert.equal(report.position, 'UTG');
    assert.ok(report.cards.every(card => card[0] === 'A'));
    assert.equal(decision.status, status);
    assert.equal(decision.reference, 'sharkling-rfi');
    assert.equal(decision.lossBB, null);
    assert.equal(decision.options[0].frequency, 1);
    assert.equal(decision.options[1].frequency, 0);
    assert.ok(decision.options.every(option => option.evBB === null));
    assert.equal(report.coverage.rfi, 1);
    assert.equal(report.coverage.withEV, 0);
  }
  for (const action of [raise(5), raise(6), fold]) {
    const report = analyze(opened(0, 114, action));
    assert.equal(report.position, 'BTN');
    const [decision] = report.decisions;
    assert.equal(decision.status, 'mixed');
    assert.deepEqual(decision.options.map(x => x.frequency), [0.22, 0.78]);
    assert.equal(report.coverage.mixed, 1);
    assert.equal(report.coverage.deviations, 0);
  }
  assert.equal(analyze(opened(0, 134, raise(5))).decisions[0].cause, 'レンジ外のオープン');
  // The chart grades the raise decision, not the size: ordinary opens of
  // 2-6 BB are compared, while a jam-like open and an open limp stay outside.
  for (const action of [raise(4), raise(6), raise(12)]) {
    const [decision] = analyze(opened(0, 22, action)).decisions;
    assert.equal(decision.status, 'supported');
    assert.equal(decision.reference, 'sharkling-rfi');
    assert.equal(decision.lossBB, null);
    assert.equal(decision.options[0].frequency, 1);
  }
  for (const action of [raise(200), call]) {
    const [decision] = analyze(opened(0, 22, action)).decisions;
    assert.equal(decision.status, 'uncovered');
    assert.equal(decision.reference, 'sharkling-rfi');
    assert.equal(decision.lossBB, null);
    assert.equal(decision.options[0].frequency, 1);
  }
  const unknown = analyze(opened(3, 40, fold), {rfiTable:{}}).decisions[0];
  assert.equal(unknown.status, 'uncovered');
  assert.equal(unknown.reference, null);
  assert.deepEqual(unknown.options, []);
});

test('SB completes and folds compare only non-raise, at 100 BB in an unopened six-player pot', () => {
  for (const action of [call, fold, raise(6)]) {
    const [decision] = analyze(opened(5, 746, action)).decisions;
    assert.equal(decision.position, 'SB');
    assert.equal(decision.status, 'mixed');
    assert.deepEqual(decision.options.map(x => [x.action, x.frequency]), [['raise',0.16], ['nonraise',0.84]]);
    assert.equal(decision.choice, action.type === 'raise' ? 'raise' : 'nonraise');
    assert.match(decision.reason, /内訳は不明/);
  }
  const h = engine.newHand({button:3, stacks:[200,200,200,200,200,100], seed:40});
  assert.equal(analyze(finish(h, fold)).decisions[0].status, 'uncovered');
  const limped = hand(0, 22);
  engine.act(limped, call);
  foldTo(limped, 0);
  engine.act(limped, raise(5));
  const entry = analyze(finish(limped, fold)).decisions[0];
  assert.equal(entry.status, 'uncovered');
  assert.match(entry.scope, /リンプ/);
});

test('walks and covering open shoves use opportunities specific to each stat; blinds do not count as VPIP', () => {
  const walk = analyze(finish(hand(4, 173), fold));
  assert.equal(walk.position, 'BB');
  assert.deepEqual(walk.stats, {hands:1, netBB:0.5, vpip:{count:0, opportunities:0},
    pfr:{count:0, opportunities:0}, threeBet:{count:0, opportunities:0}});
  assert.equal(walk.decisions.length, 0);
  for (const action of [call, fold]) {
    const h = hand(4, 173);
    engine.act(h, raise(200));
    foldTo(h, 0);
    assert.equal(engine.legal(h).raise, false);
    engine.act(h, action);
    const result = analyze(h);
    assert.deepEqual(result.stats.vpip, {count:action.type === 'call' ? 1 : 0, opportunities:1});
    assert.deepEqual(result.stats.pfr, {count:0, opportunities:0});
    assert.deepEqual(result.stats.threeBet, {count:0, opportunities:0});
    if (action.type === 'fold') assert.equal(result.netBB, -1);
    assert.equal(result.netBB, (engine.view(h, 0).seats[0].stack - 200) / 2);
  }
  const limpedToBB = hand(4, 173);
  engine.act(limpedToBB, call);
  foldTo(limpedToBB, 0);
  const result = analyze(finish(limpedToBB, call));
  assert.deepEqual(result.stats.vpip, {count:0, opportunities:1});
  assert.deepEqual(result.stats.pfr, {count:0, opportunities:1});
  assert.deepEqual(result.stats.threeBet, {count:0, opportunities:0});
});

test('3-bet availability counts an open and callers once, can include a limp-reraise, and excludes a 4-bet', () => {
  for (const action of [raise(18), call, fold]) {
    const h = hand(4, 173);
    engine.act(h, raise(5));
    engine.act(h, fold);
    engine.act(h, call);
    foldTo(h, 0);
    engine.act(h, action);
    const {stats, decisions} = analyze(finish(h, fold));
    assert.deepEqual(stats.threeBet, {count:action.type === 'raise' ? 1 : 0, opportunities:1});
    assert.deepEqual(stats.vpip, {count:action.type === 'fold' ? 0 : 1, opportunities:1});
    assert.deepEqual(stats.pfr, {count:action.type === 'raise' ? 1 : 0, opportunities:1});
    assert.equal(decisions[0].status, 'uncovered');
  }
  const h = hand(3, 40);
  engine.act(h, call);
  engine.act(h, raise(8));
  foldTo(h, 0);
  engine.act(h, raise(20));
  const limpReraise = analyze(finish(h, fold));
  for (const key of ['vpip', 'pfr', 'threeBet']) assert.deepEqual(limpReraise.stats[key], {count:1, opportunities:1});
  assert.ok(limpReraise.decisions.every(d => d.status === 'uncovered'));
  const fourBet = hand(4, 173);
  engine.act(fourBet, raise(5)); engine.act(fourBet, raise(18));
  foldTo(fourBet, 0); engine.act(fourBet, raise(42));
  const result = analyze(finish(fourBet, fold));
  assert.deepEqual(result.stats.threeBet, {count:0, opportunities:0});
  assert.deepEqual(result.stats.pfr, {count:1, opportunities:1});
});

test('review and replay use the acting information set, raw half-BB to BB conversion, and a completed record only', () => {
  const h = btnFlop(22, 8), flopStep = h.actions.length;
  const seen = [];
  const spy = {lookup(view, btnFreq) {
    assert.equal(view.actor, 0);
    assert.ok(!('initial' in view) && !('seed' in view) && !('deck' in view));
    assert.ok(view.seats.every(seat => seat.index === 0 || seat.cards.length === 0));
    assert.equal(view.result, null);
    assert.equal(view.board.length, view.street === 'flop' ? 3 : 5);
    assert.equal(btnFreq('87o'), 0.22);
    assert.equal(btnFreq('72o'), 0);
    seen.push(view.street);
    return view.street === 'flop' ? fakeSolution() : null;
  }};
  assert.throws(() => analyze(h, {postflop:spy}), /完了/);
  assert.deepEqual(seen, []);
  engine.act(h, check);
  finish(h, call);
  const record = {initial:structuredClone(h.initial), actions:structuredClone(h.actions)};
  const original = JSON.stringify(record);
  const report = analyze(record, {postflop:spy});
  assert.equal(JSON.stringify(record), original);
  assert.deepEqual(seen, ['flop', 'river']);
  assert.deepEqual(report.decisions.map(d => d.board.length), [0,3,4,5]);
  const flop = report.decisions.find(d => d.street === 'flop');
  assert.equal(flop.actionIndex, flopStep);
  assert.equal(flop.lossBB, 3.5);
  assert.equal(flop.equity, 0.6);
  assert.equal(flop.model, 'postflop');
  assert.equal(flop.status, 'deviation');
  assert.equal(flop.toleranceBB, 0.01);
  assert.equal(flop.options[1].toBB, 2);
  const prior = review.replay(record, flopStep);
  assert.deepEqual(prior.board, flop.board);
  assert.equal(prior.actor, 0);
  assert.equal(prior.done, false);
  assert.ok(prior.seats.slice(1).every(seat => seat.cards.length === 0));
  const final = review.replay(record, record.actions.length);
  assert.equal(final.done, true);
  assert.equal(final.seats[final.bb].cards.length, 2);
  assert.ok(final.seats.filter(s => s.folded).every(s => !s.cards.length));
  assert.throws(() => review.replay(record, -1), RangeError);
  assert.throws(() => review.replay(record, record.actions.length + 1), RangeError);
});

test('uncertainty, alternative sizing and certified mixes do not appear among losses; summary sorts only measured BB', () => {
  function sample(number, action, model) {
    const h = btnFlop(22, number);
    engine.act(h, action);
    return analyze(finish(h, fold), {postflop:{lookup:v => v.street === 'flop' ? model : null}});
  }
  const check1 = sample(1, check, fakeSolution());
  const check2 = sample(2, check, fakeSolution({evBB:{check:-2, raise:4.5}}));
  const priced = sample(3, raise(4), fakeSolution());
  const otherSize = sample(4, raise(5), fakeSolution());
  const uncertain = sample(5, check, fakeSolution({grading:'uncertain', preferred:[], gapBB:0.2, toleranceBB:0.3}));
  const mixed = sample(6, check, fakeSolution({grading:'mixed', frequencies:{check:0.4,raise:0.6},
    evBB:{check:1.001, raise:1.002}, preferred:['check','raise']}));
  const atFlop = r => r.decisions.find(d => d.street === 'flop');
  assert.equal(atFlop(priced).status, 'supported');
  assert.deepEqual(atFlop(priced).action, {type:'raise', toBB:2});
  for (const report of [uncertain, otherSize]) {
    assert.equal(atFlop(report).status, 'uncovered');
    assert.equal(atFlop(report).lossBB, null);
    assert.equal(report.coverage.withEV, 0);
  }
  assert.equal(atFlop(mixed).status, 'mixed');
  assert.equal(atFlop(mixed).lossBB, 0);
  const rfiMiss = analyze(opened(3,40,fold,7));
  const reports = [check1, check2, priced, otherSize, uncertain, mixed, rfiMiss];
  const aggregate = review.summary(reports);
  assert.deepEqual(aggregate.losses.map(x => [x.number,x.lossBB]), [[2,6.5],[1,3.5]]);
  assert.equal(aggregate.stats.netBB, reports.reduce((n,r) => n + r.netBB, 0));
  assert.equal(aggregate.stats.hands, 7);
  assert.equal(aggregate.byPosition.BTN.hands, 6);
  assert.equal(aggregate.byPosition.UTG.hands, 1);
  assert.equal(aggregate.byPosition.BB.hands, 0);
  assert.equal(aggregate.coverage.compared + aggregate.coverage.uncovered, aggregate.coverage.total);
  assert.equal(aggregate.coverage.rfi + aggregate.coverage.postflop, aggregate.coverage.compared);
  assert.equal(aggregate.coverage.withEV, 4);
  assert.equal(aggregate.coverage.deviations, 3);
  assert.deepEqual(aggregate.causes.map(e => e.count), [2,1]);
  assert.equal(aggregate.reasons.reduce((n,r) => n + r.count, 0), aggregate.coverage.uncovered);
  assert.equal(JSON.parse(JSON.stringify(aggregate)).stats.netBB, aggregate.stats.netBB);
  assert.equal(review.summary([]).stats.hands, 0);
});

test('all 845 source hand/seat cells and both RFI branches round-trip through completed six-handed games', () => {
  const app = loadTrainer();
  app.state.format = '9max';
  app.custom['6max|BTN|87o'] = 1;
  const chart = app.FREQ_TABLE['6max'];
  let decisions = 0;
  for (const [button, pos] of [[3,'UTG'],[2,'MP'],[1,'CO'],[0,'BTN'],[5,'SB']]) {
    const observed = new Set();
    for (let seed = 0; seed < 10000 && observed.size < 169; seed++) {
      const original = hand(button, seed);
      const hk = app.handKeyFromCards(...original.seats[0].cards);
      if (observed.has(hk)) continue;
      observed.add(hk);
      const p = chart[pos][hk] ?? 0;
      for (const [action, expected] of [[raise(pos === 'SB' ? 6 : 5),p], [fold,1 - p]]) {
        const result = analyze(opened(button, seed, action), {rfiTable:chart});
        const [actual] = result.decisions;
        assert.equal(actual.options.find(o => o.action === actual.choice).frequency, expected, pos + ' ' + hk);
        assert.equal(actual.status, expected === 0 ? 'deviation' : expected === 1 ? 'supported' : 'mixed');
        assert.equal(actual.lossBB, null);
        decisions++;
      }
    }
    assert.equal(observed.size, 169);
  }
  assert.equal(decisions, 1690);
});

test('uniform-range river is a subset of postflop comparisons; uncertain or off-size choices retain provenance only', () => {
  const neutral = fakeSolution({reference:'river-neutral', title:'リバー・一様レンジの限定モデル',
    assumptions:['両者に一様レンジを仮定。'], raiseToBB:3});
  function sample(number, action, model) {
    const h = btnFlop(22, number);
    while (h.street !== 'river' || h.actor !== 0) engine.act(h, check);
    engine.act(h, action);
    // This independent river reference does not require a BTN opening chart.
    return analyze(finish(h, fold), {rfiTable:{}, postflop:{lookup(view, prior) {
      assert.equal(prior, undefined);
      return view.street === 'river' ? model : null;
    }}});
  }
  const exact = sample(1, check, neutral);
  const best = sample(2, raise(6), neutral);
  const outside = sample(3, raise(8), neutral);
  const close = sample(4, check, {...neutral, grading:'uncertain', preferred:[]});
  const strict = sample(5, check, {...neutral, reference:'river-model'});
  const none = sample(6, check, null);
  for (const [report, status, n] of [[exact,'deviation',1],[best,'supported',1],[outside,'uncovered',0],[close,'uncovered',0]]) {
    const d = report.decisions.at(-1);
    assert.equal(d.reference, 'river-neutral');
    assert.equal(d.status, status);
    assert.equal(report.coverage.neutralRiver, n);
    assert.equal(report.coverage.postflop, n);
    if (!n) assert.equal(d.lossBB, null);
  }
  assert.equal(strict.decisions.at(-1).reference, 'river-model');
  assert.equal(strict.coverage.neutralRiver, 0);
  assert.equal(none.decisions.at(-1).reference, null);
  assert.match(none.decisions.at(-1).reason, /一様レンジ/);
  const result = review.summary([exact, best, outside, close, strict, none]);
  assert.equal(result.coverage.postflop, 3);
  assert.equal(result.coverage.neutralRiver, 2);
  assert.equal(result.coverage.compared, result.coverage.rfi + result.coverage.postflop);
  assert.deepEqual(result.losses.map(loss => loss.reference), ['river-neutral','river-model']);
  const older = structuredClone(strict);
  delete older.coverage.neutralRiver;
  assert.equal(review.summary([older]).coverage.neutralRiver, 0);
});

test('the browser review API routes legal real flop and river decisions to the deployed restricted references', () => {
  const app = loadTrainer();
  const options = {rfiTable:app.FREQ_TABLE['6max']};
  const directional = btnFlop(49, 1);
  engine.act(directional, raise(4));
  const flop = app.FreePlayReview.hand(finish(directional, fold), options).decisions.find(d => d.street === 'flop');
  assert.deepEqual([...flop.board], ['7♣','2♠','A♦']);
  assert.equal(flop.status, 'deviation');
  assert.equal(flop.reference, 'flop-model');
  assert.equal(flop.options.find(o => o.action === 'raise').toBB, 2);
  const [checkOption, betOption] = flop.options;
  assert.ok(flop.lossBB > flop.toleranceBB);
  assert.equal(flop.lossBB, checkOption.evBB - betOption.evBB);
  const bothSupported = btnFlop(15840, 2);
  engine.act(bothSupported, raise(4));
  const mixed = app.FreePlayReview.hand(finish(bothSupported, fold),options).decisions.find(d => d.street === 'flop');
  assert.equal(mixed.status, 'mixed');
  assert.equal(mixed.lossBB, 0);
  assert.ok(mixed.options.every(o => o.frequency > 0 && o.frequency < 1));
  const h = btnFlop(10, 3);
  const river = app.FreePlayReview.hand(finish(h, call), options).decisions.find(d => d.street === 'river');
  assert.deepEqual([...river.board], ['4♣','2♥','7♦','3♣','9♥']);
  assert.equal(river.status, 'deviation');
  assert.equal(river.reference, 'river-model');
  assert.ok(river.lossBB > 1.20 && river.lossBB < 1.28);
  assert.ok(river.lossBB > river.toleranceBB);
  const limped = hand(0,10,4);
  foldTo(limped, 0);
  engine.act(limped, call);
  foldTo(limped, limped.bb);
  engine.act(limped, check);
  const alternative = app.FreePlayReview.hand(finish(limped, call), {});
  const blindVersusLimp = alternative.decisions.at(-1);
  assert.equal(blindVersusLimp.street, 'river');
  assert.equal(blindVersusLimp.reference, 'river-neutral');
  assert.ok(blindVersusLimp.options.every(o => Number.isFinite(o.frequency) && Number.isFinite(o.evBB)));
  assert.equal(alternative.coverage.neutralRiver, Number(blindVersusLimp.status !== 'uncovered'));
});
