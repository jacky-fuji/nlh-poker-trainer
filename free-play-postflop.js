// Heads-up river reference for the offline hand review. Values exclude past
// investment and use the pot before the river bet as the unit of payoff.
'use strict';
var FreePlayPostflop = (function () {
  const engine = typeof FreeEngine !== 'undefined' ? FreeEngine :
    (typeof require === 'function' ? require('./free-play-engine.js') : null);
  const faces = '23456789TJQKA';
  const deck = Array.from(faces).flatMap(face => Array.from('♠♥♦♣', suit => face + suit));
  const bbRange = '22–JJ, A2s–AQs, K5s+, Q7s+, J7s+, T7s+, 97s+, 86s+, 75s+, 64s+, 54s, A8o–AQo, KTo+, QTo+, JTo, T9o, 98o';
  const cache = new Map();
  const bettingActions = new Set(['fold', 'check', 'call', 'raise']);

  function handClass(a, b) {
    const high = Math.max(a >> 2, b >> 2), low = Math.min(a >> 2, b >> 2);
    return faces[high] + faces[low] + (high === low ? '' : (a % 4 === b % 4 ? 's' : 'o'));
  }

  function bbWeight(key) {
    const high = faces.indexOf(key[0]) + 2, low = faces.indexOf(key[1]) + 2;
    if (key.length === 2) return Number(high <= 11);
    if (key[2] === 's') {
      if (high === 14) return Number(low <= 12);
      const floor = {13: 5, 12: 7, 11: 7, 10: 7, 9: 7, 8: 6, 7: 5, 6: 4, 5: 4};
      return Number(low >= floor[high]);
    }
    if (high === 14) return Number(low >= 8 && low <= 12);
    const floor = {13: 10, 12: 10, 11: 10, 10: 9, 9: 8};
    return Number(low >= floor[high]);
  }

  function opportunity(view) {
    if (!view || view.done || view.street !== 'river' || view.board.length !== 5 ||
        view.seats.length !== 6 || view.seats.some(player => player.sittingOut)) return null;
    const hero = view.seats[view.actor], bb = view.seats[view.bb], btn = view.seats[view.button];
    if (!hero || !bb || !btn || hero.cards.length !== 2 || bb.folded || btn.folded ||
        view.seats.filter(seat => !seat.folded).length !== 2) return null;
    const entered = view.history.filter(event => event.street === 'preflop' && bettingActions.has(event.type) &&
      event.type !== 'fold');
    if (entered.length !== 2 || entered[0].seat !== btn.index || entered[0].type !== 'raise' ||
        entered[1].seat !== bb.index || entered[1].type !== 'call') return null;
    const river = view.history.filter(event => event.street === 'river' && bettingActions.has(event.type));
    if (!river.length || river[0].seat !== bb.index || river[0].type !== 'check') return null;

    if (hero.index === btn.index && river.length === 1 && view.legal.check && view.legal.raise) {
      const pot = view.pot;
      const target = Math.max(view.legal.minTo, Math.min(view.legal.maxTo, Math.round(pot / 2)));
      return {hero, pot, target, matched: Math.min(target, bb.stack), bettor: true};
    }
    if (hero.index === bb.index && river.length === 2 && river[1].seat === btn.index &&
        river[1].type === 'raise' && river[1].opening && view.legal.call > 0) {
      const wager = river[1].amount;
      // Unmatched chips from a covering shove are returned by the engine.
      return {hero, pot: view.pot - wager, target: wager, matched: view.legal.call, bettor: false};
    }
    return null;
  }

  function makeModel(board, btnPrior, bbPrior) {
    const blocked = new Set(board);
    const hands = [];
    for (let a = 0; a < 51; a++) {
      if (blocked.has(deck[a])) continue;
      for (let b = a + 1; b < 52; b++) {
        if (blocked.has(deck[b])) continue;
        const key = handClass(a, b);
        const btn = btnPrior(key), bb = bbPrior(key);
        if (btn > 0 || bb > 0) {
          hands.push({a, b, btn, bb, score: engine.rank(board.concat(deck[a], deck[b]))});
        }
      }
    }
    hands.sort((h, k) => h.score - k.score);
    const ends = [];
    for (let i = 1; i <= hands.length; i++) {
      if (i === hands.length || hands[i - 1].score !== hands[i].score) ends.push(i);
    }
    const model = {
      hands, ends, a: Int16Array.from(hands, hand => hand.a), b: Int16Array.from(hands, hand => hand.b),
      btn: Float64Array.from(hands, hand => hand.btn), bb: Float64Array.from(hands, hand => hand.bb)
    };
    model.baseBB = project(model, model.bb, projection(hands.length));
    model.baseBTN = project(model, model.btn, projection(hands.length));
    model.dealWeight = model.btn.reduce((sum, weight, i) => sum + weight * model.baseBB.mass[i], 0);
    return model;
  }

  function projection(length) {
    return {mass: new Float64Array(length), share: new Float64Array(length),
      totalCard: new Float64Array(52), lowerCard: new Float64Array(52), equalCard: new Float64Array(52)};
  }

  // For each private hand, obtain compatible mass and showdown share against
  // the weighted opposing distribution in linear time. Subtract each blocked
  // card; the identical two-card combo was subtracted twice and is added back.
  function project(model, weights, out) {
    const {a, b} = model, {totalCard, lowerCard, equalCard, mass, share} = out;
    totalCard.fill(0);
    lowerCard.fill(0);
    let total = 0;
    for (let i = 0; i < weights.length; i++) {
      const weight = weights[i];
      total += weight;
      totalCard[a[i]] += weight;
      totalCard[b[i]] += weight;
    }
    let start = 0, lower = 0;
    for (const end of model.ends) {
      equalCard.fill(0);
      let equal = 0;
      for (let i = start; i < end; i++) {
        const weight = weights[i];
        equal += weight;
        equalCard[a[i]] += weight;
        equalCard[b[i]] += weight;
      }
      for (let i = start; i < end; i++) {
        const left = a[i], right = b[i];
        mass[i] = total - totalCard[left] - totalCard[right] + weights[i];
        const tied = equal - equalCard[left] - equalCard[right] + weights[i];
        share[i] = lower - lowerCard[left] - lowerCard[right] + tied / 2;
      }
      for (let i = start; i < end; i++) {
        lowerCard[a[i]] += weights[i];
        lowerCard[b[i]] += weights[i];
      }
      lower += equal;
      start = end;
    }
    return out;
  }

  function player(length) {
    return {p: new Float64Array(length).fill(0.5), avg: new Float64Array(length),
      regret0: new Float64Array(length), regret1: new Float64Array(length)};
  }

  function improve(policy, i, advantage, averageStep) {
    const p = policy.p[i];
    const r0 = Math.max(0, policy.regret0[i] - p * advantage);
    const r1 = Math.max(0, policy.regret1[i] + (1 - p) * advantage);
    policy.regret0[i] = r0;
    policy.regret1[i] = r1;
    policy.p[i] = r0 + r1 > 0 ? r1 / (r0 + r1) : 0.5;
    policy.avg[i] += averageStep * (policy.p[i] - policy.avg[i]);
  }

  function product(out, prior, policy) {
    for (let i = 0; i < out.length; i++) out[i] = prior[i] * policy[i];
    return out;
  }

  function solveRiver(board, ratio, btnFreq) {
    if (!engine || !Array.isArray(board) || board.length !== 5 || new Set(board).size !== 5 ||
        board.some(c => !deck.includes(c)) || !Number.isFinite(ratio) || ratio <= 0 || typeof btnFreq !== 'function') return null;
    const ranges = new Map();
    for (let hi = 0; hi < 13; hi++) {
      for (let lo = 0; lo <= hi; lo++) {
        for (const suffix of hi === lo ? [''] : ['s', 'o']) {
          const key = faces[hi] + faces[lo] + suffix;
          const weight = Number(btnFreq(key));
          if (!Number.isFinite(weight) || weight < 0 || weight > 1) return null;
          ranges.set(key, weight);
        }
      }
    }
    const key = board.slice().sort().join('') + '/' + ratio + '/' + Array.from(ranges.values()).join(',');
    if (cache.has(key)) return cache.get(key);
    const model = makeModel(board, hand => ranges.get(hand), bbWeight);
    if (!model.dealWeight) return null;
    const length = model.hands.length, payoff = 1 + 2 * ratio;
    const ip = player(length), oop = player(length);
    const weighted = new Float64Array(length), bets = projection(length), calls = projection(length);
    function betAdvantage(i) {
      // Relative to checking. Bet/fold returns 1 pot; called bet returns
      // equity * (1 + 2 * wager) minus wager, including split pots.
      return model.baseBB.mass[i] - model.baseBB.share[i] + payoff * calls.share[i] - (1 + ratio) * calls.mass[i];
    }
    function callAdvantage(i) {
      return payoff * bets.share[i] - ratio * bets.mass[i];
    }
    let gap;
    let iterations = 0;
    // Alternating CFR+ with a linearly weighted average. Each player has one
    // decision per hand, so the average needs no own-action reach adjustment.
    for (let t = 1; t <= 2048; t++) {
      const step = 2 / (t + 1);
      project(model, product(weighted, model.bb, oop.p), calls);
      for (let i = 0; i < length; i++) {
        if (model.btn[i]) improve(ip, i, betAdvantage(i), step);
      }
      project(model, product(weighted, model.btn, ip.p), bets);
      for (let i = 0; i < length; i++) {
        if (model.bb[i]) improve(oop, i, callAdvantage(i), step);
      }
      if (t < 128 || (t & (t - 1)) !== 0) continue;
      project(model, product(weighted, model.bb, oop.avg), calls);
      project(model, product(weighted, model.btn, ip.avg), bets);
      // Exact best-response improvement against the published average. Each
      // type may deviate independently after observing only its own cards.
      let loss = 0;
      for (let i = 0; i < length; i++) {
        const bet = betAdvantage(i), call = callAdvantage(i);
        loss += model.btn[i] * (Math.max(0, bet) - ip.avg[i] * bet) +
          model.bb[i] * (Math.max(0, call) - oop.avg[i] * call);
      }
      gap = Math.max(0, loss / model.dealWeight);
      iterations = t;
      if (gap <= 0.00001) break;
    }
    const result = {model, bet: ip.avg, call: oop.avg, bets, calls, ratio, gap, iterations};
    if (cache.size >= 12) cache.delete(cache.keys().next().value);
    cache.set(key, result);
    return result;
  }

  function lookupSpecificRiver(view, btnFreq) {
    const spot = opportunity(view);
    if (!spot || spot.pot <= 0 || spot.matched <= 0) return null;
    const {hero, pot, matched, bettor} = spot;
    const a = deck.indexOf(hero.cards[0]), b = deck.indexOf(hero.cards[1]);
    if (a < 0 || b < 0 || a === b || view.board.some(card => hero.cards.includes(card))) return null;
    const key = handClass(a, b);
    if (typeof btnFreq !== 'function' || !(bettor ? btnFreq(key) : bbWeight(key))) return null;
    const solved = solveRiver(view.board, matched / pot, btnFreq);
    if (!solved) return null;
    const {model, bets, calls, gap, ratio} = solved;
    const i = model.hands.findIndex(hand => hand.a === Math.min(a, b) && hand.b === Math.max(a, b));
    if (i < 0) return null;
    const mass = bettor ? model.baseBB.mass[i] : bets.mass[i];
    const reach = (bettor ? model.btn[i] : model.bb[i]) * mass / model.dealWeight;
    if (reach <= 1e-10) return null;
    const potBB = pot / 2, share = bettor ? model.baseBB.share[i] : bets.share[i];
    const equity = Math.max(0, Math.min(1, share / mass));
    const value0 = bettor ? equity * potBB : 0;
    const value1 = potBB * (bettor ?
      1 + ((1 + 2 * ratio) * calls.share[i] - (1 + ratio) * calls.mass[i]) / mass :
      (1 + 2 * ratio) * equity - ratio);
    const [first, second] = bettor ? ['check', 'raise'] : ['fold', 'call'];
    const p = bettor ? solved.bet[i] : solved.call[i];
    // This is a conservative grading deadband vs this reference profile.
    // NashConv bounds total unilateral improvement, and dividing by this
    // information set's reach bounds its contribution per visit. It does
    // not imply uniqueness of an equilibrium or bound EVs vs other ranges.
    const gapBB = gap * potBB;
    const toleranceBB = Math.max(0.01, gapBB / reach);
    const directional = gap < 0.001 && Math.abs(value1 - value0) > toleranceBB;
    return {
      reference: 'river-model', title: 'BTN対BB・リバー1サイズモデル',
      assumptions: [
        '6-maxでBTNが最初にレイズしBBだけがコール。リバーでBBがチェックした局面を扱います。',
        'BTNは6-max RFI出典頻度、BBは次のコンボを等重みとした練習用レンジです。' + bbRange,
        'フロップ・ターンの履歴やリバーのチェックで事前レンジを更新せず、既知カードの重複は除外します。',
        'BTNはチェックか' + (spot.target / 2) + 'BBベット、BBはフォールドかコール。追加で争える額は各' +
          (matched / 2) + 'BB、レーキはゼロです。表示EVは近似均衡の相手戦略に対する値です。'
      ],
      preferred: directional ? [value1 > value0 ? second : first] : [],
      frequencies: {[first]: 1 - p, [second]: p}, evBB: {[first]: value0, [second]: value1},
      equity, gapBB, toleranceBB, grading: directional ? 'directional' : 'uncertain',
      raiseToBB: bettor ? spot.target / 2 : null
    };
  }
  function lookup(view, btnFreq) {
    if (view && view.street === 'flop') {
      const reference = typeof FreePlayFlopReference !== 'undefined' ? FreePlayFlopReference :
        (typeof require === 'function' ? require('./free-play-flop-reference.js') : null);
      return reference ? reference.lookup(view) : null;
    }
    if (!view || view.street !== 'river') return null;
    const specific = lookupSpecificRiver(view, btnFreq);
    if (specific) return specific;
    const neutral = typeof FreePlayRiverReference !== 'undefined' ? FreePlayRiverReference :
      (typeof require === 'function' ? require('./free-play-river-reference.js') : null);
    return neutral ? neutral.lookup(view) : null;
  }
  return {lookup, solveRiver, lookupSpecificRiver,
    riverMath: {makeModel, project, projection, player, improve, product}};
})();

if (typeof module !== 'undefined' && module.exports) module.exports = FreePlayPostflop;
