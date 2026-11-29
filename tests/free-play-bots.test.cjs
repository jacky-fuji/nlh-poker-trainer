'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const engine = require('../free-play-engine.js');
const bots = require('../free-play-bots.js');
const {loadTrainer} = require('./load-trainer.cjs');

function random(seed) {
  return function () {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let n = Math.imul(seed ^ seed >>> 15, seed | 1);
    n ^= n + Math.imul(n ^ n >>> 7, n | 61);
    return ((n ^ n >>> 14) >>> 0) / 0x100000000;
  };
}

function take(hand, type, to) {
  engine.act(hand, to === undefined ? {type} : {type, to});
}

function snapshot(hand, cards, board) {
  const view = engine.view(hand, hand.actor);
  view.seats[view.actor].cards = cards;
  if (board) {
    view.board = board;
    let dealt = 0;
    for (const event of view.history) {
      if (event.type !== 'street') continue;
      event.cards = board.slice(dealt, dealt + event.cards.length);
      dealt += event.cards.length;
    }
  }
  return view;
}

function preflop(cards, {facing = 0, bigBlind = false, stack = 200} = {}) {
  const hand = engine.newHand({seed: 71, stacks: Array(6).fill(stack)});
  if (facing) take(hand, 'raise', facing);
  else take(hand, 'fold');
  take(hand, 'fold');
  take(hand, 'fold');
  if (bigBlind) {
    take(hand, 'call');
    take(hand, 'fold');
  }
  return snapshot(hand, cards);
}

// Exercise the real HU blind/position and street changes. Only the visible
// board and actor's cards are substituted to isolate a single decision.
function postflop(cards, board, action = 'first', bet = 14) {
  const hand = engine.newHand({seed: 44, stacks: [200, 200, 0, 0, 0, 0]});
  take(hand, 'raise', 10);
  take(hand, 'call');
  while (hand.board.length < board.length) {
    take(hand, 'check');
    take(hand, 'check');
  }
  if (action === 'checkRaise') take(hand, 'check');
  if (action !== 'first') take(hand, 'raise', bet);
  return snapshot(hand, cards, board);
}

function assertLegal(view, action) {
  const legal = view.legal;
  if (action.type === 'raise') {
    assert.ok(legal.raise && Number.isInteger(action.to));
    assert.ok(action.to >= legal.minTo && action.to <= legal.maxTo, JSON.stringify({legal, action}));
  } else {
    assert.ok(['check', 'fold', 'call'].includes(action.type) && legal[action.type]);
    assert.equal(action.to, undefined);
  }
}

function count(view, profile, frequency, seed = 4934, samples = 400) {
  const rng = random(seed);
  const result = {fold: 0, call: 0, check: 0, raise: 0};
  for (let i = 0; i < samples; i++) {
    const action = bots.decide(view, profile, rng, frequency);
    assertLegal(view, action);
    result[action.type]++;
  }
  return result;
}

test('published first-in frequency and profile influence are distinct from limped and raised pots', t => {
  assert.deepEqual(bots.profiles.map(p => p.id), ['regular', 'tight', 'station', 'lag', 'trapper']);
  assert.equal(new Set(bots.profiles.map(p => p.label)).size, 5);

  const btn = preflop(['8♦', '7♦']);
  assert.equal(count(btn, 'regular', 0).fold, 400);
  assert.equal(count(btn, 'regular', 1).fold, 0);
  const mixed = count(btn, 'regular', 0.5);
  assert.ok(mixed.fold >= 165 && mixed.fold <= 235);
  const station = count(btn, 'station', 1);
  const lag = count(btn, 'lag', 1);
  const tightOutsideChart = count(btn, 'tight', 0);
  const lagOutsideChart = count(btn, 'lag', 0);
  assert.ok(station.call > lag.call + 180);
  assert.ok(lagOutsideChart.raise > tightOutsideChart.raise + 60);

  const weakBB = preflop(['7♥', '2♣'], {bigBlind: true});
  const strongBB = preflop(['A♥', 'A♣'], {bigBlind: true});
  const weak = count(weakBB, 'regular', 1), strong = count(strongBB, 'regular', 0);
  assert.ok(weak.check > 360 && strong.raise > 320);
  assert.deepEqual(count(weakBB, 'regular', 0), weak);
  const marginal = preflop(['9♦', '8♦'], {facing: 6});
  const tightDefense = count(marginal, 'tight', 1);
  const stationDefense = count(marginal, 'station', 0);
  assert.ok(stationDefense.call > tightDefense.call + 160);
  assert.deepEqual(count(marginal, 'tight', 0), tightDefense);
  const deepBet = count(preflop(['9♦', '8♦'], {facing: 160}), 'regular');
  assert.ok(deepBet.fold > count(marginal, 'regular').fold + 100);
  t.diagnostic(`400 BTN 87s decisions at chart frequency 1: station limped ${station.call}, LAG limped ${lag.call}. BB checked 72o ${weak.check} times and raised AA ${strong.raise} times against one limper.`);
});

test('made hands, draws, pot price, bluffs and check-raises change observed postflop action frequencies', t => {
  const setBoard = ['K♥', '8♠', '2♦'];
  const pair = ['8♣', '8♦'];
  const setFacing = count(postflop(pair, setBoard, 'facing'), 'regular');
  const underFacing = count(postflop(pair, ['A♠', 'K♥', 'Q♦'], 'facing'), 'regular');
  assert.ok(setFacing.raise > underFacing.raise + 140);
  assert.ok(underFacing.fold > setFacing.fold + 60);

  const bottom = postflop(['4♣', '2♥'], ['Q♠', '7♦', '2♣'], 'facing', 26);
  const station = count(bottom, 'station'), tight = count(bottom, 'tight');
  assert.ok(station.call > tight.call + 100);
  const cheap = count(postflop(['4♣', '2♥'], ['Q♠', '7♦', '2♣'], 'facing', 4), 'tight');
  assert.ok(tight.fold > cheap.fold + 45);
  const draw = count(postflop(['6♥', '5♥'], ['4♥', '3♥', 'Q♣'], 'facing'), 'lag');
  const air = count(postflop(['6♥', '5♥'], ['K♦', 'J♣', '8♠'], 'facing'), 'lag');
  assert.ok(air.fold > draw.fold + 90);

  const riverAir = postflop(['3♦', '2♣'], ['A♠', 'Q♥', 'J♣', '8♦', '6♠']);
  const lagBluff = count(riverAir, 'lag'), stationBluff = count(riverAir, 'station');
  assert.ok(lagBluff.raise > stationBluff.raise + 55);
  const first = postflop(pair, setBoard);
  const trapFirst = count(first, 'trapper'), regularFirst = count(first, 'regular');
  assert.ok(trapFirst.check > regularFirst.check + 125);
  const betAfterCheck = postflop(pair, setBoard, 'checkRaise');
  const checkRaise = count(betAfterCheck, 'trapper'), stationRaise = count(betAfterCheck, 'station');
  assert.ok(checkRaise.raise > stationRaise.raise + 100);
  t.diagnostic(`400 per spot: regular raised a set ${setFacing.raise} vs underpair ${underFacing.raise}; bottom-pair calls station ${station.call} vs tight ${tight.call}; river air bets LAG ${lagBluff.raise} vs station ${stationBluff.raise}; set checks trapper ${trapFirst.check} vs regular ${regularFirst.check}.`);
});

test('six-way river bluffs occur less often than heads-up bluffs with the same air', () => {
  const hand = engine.newHand({seed: 153});
  while (hand.street !== 'river') take(hand, engine.legal(hand).check ? 'check' : 'call');
  const cards = ['3♦', '2♣'], board = ['A♠', 'Q♥', 'J♣', '8♦', '6♠'];
  const multiway = snapshot(hand, cards, board);
  assert.equal(multiway.seats.filter(s => !s.folded && !s.sittingOut).length, 6);
  assert.ok(count(postflop(cards, board), 'lag').raise > count(multiway, 'lag').raise + 40);
});

test('a short all-in cannot contest a deep side pot: same own cards, price and pot, different decision', () => {
  function threeWay(openTo, bbStack) {
    const stacks = [openTo + 150, openTo + 150, bbStack, 0, 0, 0];
    const hand = engine.newHand({seed: 144, stacks});
    take(hand, 'raise', openTo);
    take(hand, 'call');
    take(hand, 'call'); // BB is all-in.
    take(hand, 'raise', 30);
    return snapshot(hand, ['8♣', '8♦'], ['A♠', 'K♥', 'Q♦']);
  }
  // After a call the 75BB total comprises either a 15BB main / 60BB
  // side pot or a 45BB main / 30BB side pot. BTN and SB contest both.
  const short = threeWay(40, 10), deep = threeWay(30, 30);
  for (const view of [short, deep]) {
    assert.equal(view.pot, 120);
    assert.equal(view.legal.call, 30);
    assert.equal(view.seats[view.actor].stack, 150);
    assert.equal(view.seats[2].allIn, true);
  }
  assert.ok(count(deep, 'tight', undefined, 56923).fold > count(short, 'tight', undefined, 56923).fold + 70);
});

test('seeded decisions use only the acting seat cards and public state', () => {
  const views = [
    preflop(['Q♣', 'J♥']),
    postflop(['Q♣', 'J♥'], ['4♦', '8♣', 'J♦'], 'facing'),
    postflop(['Q♣', 'J♥'], ['4♦', '8♣', 'J♦', '7♣'], 'facing'),
    postflop(['Q♣', 'J♥'], ['4♦', '8♣', 'J♦', '7♣', '3♥'], 'facing')
  ];
  const reject = () => { throw Error('Read hidden state'); };
  for (const view of views) {
    const original = structuredClone(view);
    for (const seat of view.seats) {
      if (seat.index !== view.actor) Object.defineProperty(seat, 'cards', {get: reject});
    }
    for (const field of ['deck', 'cursor', 'initial', 'result']) Object.defineProperty(view, field, {get: reject});
    for (const {id} of bots.profiles) {
      const left = random(357), right = random(357);
      for (let i = 0; i < 20; i++) {
        assert.deepEqual(bots.decide(view, id, left, 0.63), bots.decide(original, id, right, 0.63));
      }
    }
  }
  const masked = engine.view(engine.newHand({seed: 17}), 0);
  assert.throws(() => bots.decide(masked, 'lag'), /acting seat/);
});

test('guaranteed river chops continue against a jam; raise bounds include short all-ins and effective stacks', () => {
  // No opposing hand can beat either board. Share the guaranteed pot
  // even with a deep jam and two low hole cards.
  for (const board of [['A♠', 'K♠', 'Q♠', 'J♠', 'T♠'], ['9♦', '9♠', '9♣', '9♥', 'A♥']]) {
    for (const {id} of bots.profiles) {
      for (const [action, expected] of [['first', 'check'], ['facing', 'call']]) {
        assert.deepEqual(bots.decide(postflop(['3♠', '2♣'], board, action, 190), id, random(88)), {type: expected});
      }
    }
  }
  const underraise = preflop(['A♣', 'A♥'], {stack: 9, facing: 6});
  assert.equal(underraise.legal.minTo, 9);
  assert.equal(underraise.legal.maxTo, 9);
  const rng = random(987);
  const moves = Array.from({length: 40}, () => bots.decide(underraise, 'lag', rng));
  assert.ok(moves.some(a => a.type === 'raise'));
  for (const move of moves) assertLegal(underraise, move);

  const onlyShort = engine.newHand({stacks: [200, 3, 0, 0, 0, 0], seed: 9});
  take(onlyShort, 'call');
  take(onlyShort, 'check');
  take(onlyShort, 'check');
  const capped = snapshot(onlyShort, ['8♥', '8♣'], ['8♦', 'K♠', '2♥']);
  assert.equal(capped.legal.minTo, 2); // BB has 1 chip; any full bet refunds its excess.
  const cappedMoves = Array.from({length: 40}, () => bots.decide(capped, 'lag', rng));
  assert.ok(cappedMoves.some(a => a.type === 'raise'));
  for (const move of cappedMoves) if (move.type === 'raise') assert.equal(move.to, 2);
});

test('320 seeded six-seat games with real chart frequencies and mixed depths finish with legal moves and conserved chips', t => {
  const app = loadTrainer(), chart = app.FREQ_TABLE['6max'];
  const rng = random(450902);
  const encountered = new Set(), moves = new Set();
  const counts = {actions: 0, showdowns: 0, jams: 0};
  const byStyle = Object.fromEntries(bots.profiles.map(p => [p.id, {hands: 0, vpip: 0, pfr: 0}]));
  for (let i = 0; i < 320; i++) {
    const stacks = i % 2 ? [13, 170, 61, 9, 260, 73] : Array(6).fill(200);
    const hand = engine.newHand({button: i % 6, number: i + 1, seed: 30001 + i, stacks});
    const players = hand.seats.map(s => ({id: bots.profiles[(s.index + i) % 5].id, vpip: false, pfr: false}));
    let decisions = 0;
    while (!hand.done) {
      assert.ok(++decisions <= 160, 'hand will terminate');
      const view = engine.view(hand, hand.actor), seat = view.seats[view.actor];
      const frequency = chart[seat.pos]?.[app.handKeyFromCards(...seat.cards)] ?? 0;
      const player = players[view.actor];
      const action = bots.decide(view, player.id, rng, frequency);
      assertLegal(view, action);
      if (view.street === 'preflop' && (action.type === 'call' || action.type === 'raise')) {
        player.vpip = true;
        if (action.type === 'raise') player.pfr = true;
      }
      if ((action.type === 'raise' && action.to === view.legal.maxTo) ||
          (action.type === 'call' && view.legal.call === seat.stack)) counts.jams++;
      moves.add(action.type);
      encountered.add(view.street);
      engine.act(hand, action);
    }
    counts.actions += decisions;
    if (hand.result.reason === 'showdown') counts.showdowns++;
    assert.equal(hand.seats.reduce((sum, s) => sum + s.stack, 0), stacks.reduce((a, b) => a + b));
    for (const player of players) {
      const style = byStyle[player.id];
      style.hands++;
      style.vpip += Number(player.vpip);
      style.pfr += Number(player.pfr);
    }
  }
  assert.deepEqual([...moves].sort(), ['call', 'check', 'fold', 'raise']);
  assert.deepEqual([...encountered].sort(), ['flop', 'preflop', 'river', 'turn']);
  assert.ok(counts.showdowns > 20 && counts.jams > 50);
  t.diagnostic(`${counts.actions} decisions, ${counts.showdowns} showdowns, ${counts.jams} all-in actions.`);
  const rate = (id, stat) => byStyle[id][stat] / byStyle[id].hands;
  assert.ok(rate('station', 'vpip') > rate('tight', 'vpip') + 0.1);
  assert.ok(rate('lag', 'pfr') > rate('station', 'pfr') + 0.08);
  t.diagnostic(Object.keys(byStyle).map(id =>
    `${id} VPIP ${(rate(id, 'vpip') * 100).toFixed(1)}%, PFR ${(rate(id, 'pfr') * 100).toFixed(1)}%`
  ).join(' / '));
});
