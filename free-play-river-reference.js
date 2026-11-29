// Neutral public ranges for a heads-up river subgame, starting before OOP acts.
// The one-bet game, unlike a full NL game, allows only fold/call facing a wager.
'use strict';
var FreePlayRiverReference = (function () {
  const faces = '23456789TJQKA', suits = '♠♥♦♣';
  const cache = new Map();
  const decisions = new Set(['check','call','raise','fold']);
  const uniform = () => 1;
  const id = card => typeof card === 'string' && card.length === 2 && faces.includes(card[0]) && suits.includes(card[1]) ?
    4 * faces.indexOf(card[0]) + suits.indexOf(card[1]) : -1;

  function riverSpot(view) {
    if (!view || view.street !== 'river' || view.done || !Array.isArray(view.board) ||
        view.board.length !== 5 || new Set(view.board).size !== 5 || view.board.some(c => id(c) < 0)) return null;
    const hero = view.seats[view.actor];
    if (!hero || hero.folded || hero.sittingOut || hero.allIn || hero.cards.length !== 2 ||
        hero.cards.some(c => id(c) < 0) || new Set(view.board.concat(hero.cards)).size !== 7) return null;
    const active = view.seats.filter(seat => !seat.folded && !seat.sittingOut);
    if (active.length !== 2) return null;
    // Position is the actual postflop seat order, including when BTN folded.
    const order = seat => (seat.index - view.button - 1 + view.seats.length) % view.seats.length;
    active.sort((a,b) => order(a) - order(b));
    const [oop, ip] = active;
    const history = view.history.filter(e => e.street === 'river' && decisions.has(e.type));
    const first = history[0], second = history[1];
    let node, lead = null, bet = null;
    if (!history.length && hero.index === oop.index && view.legal.check && view.legal.raise) node = 'oopOpen';
    else if (history.length === 1 && first.seat === oop.index && first.type === 'check' &&
             hero.index === ip.index && view.legal.check && view.legal.raise) node = 'ipAfterCheck';
    else if (history.length === 1 && first.seat === oop.index && first.type === 'raise' && first.opening &&
             hero.index === ip.index && view.legal.call > 0) {
      node = 'ipVsLead'; lead = first.amount;
    } else if (history.length === 2 && first.seat === oop.index && first.type === 'check' &&
               second.seat === ip.index && second.type === 'raise' && second.opening &&
               hero.index === oop.index && view.legal.call > 0) {
      node = 'oopVsBet'; bet = second.amount;
    } else return null;
    const pot = view.pot - (lead || bet || 0);
    const oopStart = oop.stack + oop.streetBet, ipStart = ip.stack + ip.streetBet;
    const effective = Math.min(oopStart, ipStart);
    if (pot <= 0 || effective <= 0) return null;
    // Units in the engine are half BB. Full minimum opening bet is 1 BB;
    // a player with fewer chips may put in all remaining chips.
    const halfPot = Math.max(2, Math.round(pot / 2));
    const leadTo = lead ?? Math.min(oopStart, halfPot);
    const betTo = bet ?? Math.min(ipStart, halfPot);
    return {node, hero, pot, leadTo, betTo, leadRisk:Math.min(effective, leadTo), betRisk:Math.min(effective, betTo)};
  }

  function solverMath() {
    const shared = typeof FreePlayPostflop !== 'undefined' ? FreePlayPostflop :
      (typeof require === 'function' ? require('./free-play-postflop.js') : null);
    return shared && shared.riverMath;
  }

  function solve(board, leadRatio, betRatio) {
    const math = solverMath();
    if (!math || !Array.isArray(board) || board.length !== 5 || new Set(board).size !== 5 ||
        board.some(c => id(c) < 0) || !Number.isFinite(leadRatio) || leadRatio <= 0 ||
        !Number.isFinite(betRatio) || betRatio <= 0) return null;
    const key = board.slice().sort().join('') + '/' + leadRatio + '/' + betRatio;
    if (cache.has(key)) return cache.get(key);
    const model = math.makeModel(board, uniform, uniform);
    const n = model.hands.length, base = model.baseBB, joint = model.dealWeight;
    const fills = value => new Float64Array(n).fill(value);
    // OOP realization plans are lead, check/fold, check/call. The middle
    // probability is the residual. IP has two independent behavioral decisions.
    const xLead = fills(1/3), xCheckCall = fills(1/3), avgLead = fills(0), avgCheckCall = fills(0);
    const rLead = fills(0), rCheckFold = fills(0), rCheckCall = fills(0);
    const ipCall = math.player(n), ipBet = math.player(n);
    const leads = math.projection(n), checkCalls = math.projection(n);
    const bets = math.projection(n), calls = math.projection(n);
    const leadPot = 1 + 2 * leadRatio, betPot = 1 + 2 * betRatio;
    const locked = model.ends.length === 1;
    let gap = 0, iterations = 0;

    if (locked) {
      // Every possible deal chops. Calling any bet earns half the starting
      // pot vs zero for folding. With both players calling, either opening
      // action is exactly indifferent. Use an explicit full-reach equilibrium.
      avgLead.fill(0.5); avgCheckCall.fill(0.5);
      ipBet.avg.fill(0.5); ipCall.avg.fill(1);
    } else {
      for (let t = 1; t <= 1024; t++) {
        const step = 2 / (t + 1);
        math.project(model, ipCall.p, calls);
        math.project(model, ipBet.p, bets);
        for (let i = 0; i < n; i++) {
          const a = base.mass[i] + leadPot * calls.share[i] - (1 + leadRatio) * calls.mass[i];
          const b = base.share[i] - bets.share[i];
          const c = b + betPot * bets.share[i] - betRatio * bets.mass[i];
          const current = b + xLead[i] * (a-b) + xCheckCall[i] * (c-b);
          rLead[i] = Math.max(0, rLead[i] + a - current);
          rCheckFold[i] = Math.max(0, rCheckFold[i] + b - current);
          rCheckCall[i] = Math.max(0, rCheckCall[i] + c - current);
          const sum = rLead[i] + rCheckFold[i] + rCheckCall[i];
          xLead[i] = sum > 0 ? rLead[i] / sum : 1/3;
          xCheckCall[i] = sum > 0 ? rCheckCall[i] / sum : 1/3;
          avgLead[i] += step * (xLead[i] - avgLead[i]);
          avgCheckCall[i] += step * (xCheckCall[i] - avgCheckCall[i]);
        }
        math.project(model, xLead, leads);
        math.project(model, xCheckCall, checkCalls);
        for (let i = 0; i < n; i++) {
          const call = leadPot * leads.share[i] - leadRatio * leads.mass[i];
          const ckMass = base.mass[i] - leads.mass[i];
          const ckShare = base.share[i] - leads.share[i];
          const advantage = ckMass - ckShare + betPot * checkCalls.share[i] - (1+betRatio) * checkCalls.mass[i];
          math.improve(ipCall, i, call, step);
          math.improve(ipBet, i, advantage, step);
        }
        if (t < 128 || (t & (t - 1)) !== 0) continue;
        math.project(model, ipCall.avg, calls);
        math.project(model, ipBet.avg, bets);
        math.project(model, avgLead, leads);
        math.project(model, avgCheckCall, checkCalls);
        let gain = 0;
        for (let i = 0; i < n; i++) {
          const a = base.mass[i] + leadPot * calls.share[i] - (1+leadRatio) * calls.mass[i];
          const b = base.share[i] - bets.share[i];
          const c = b + betPot * bets.share[i] - betRatio * bets.mass[i];
          const actual = b + avgLead[i]*(a-b) + avgCheckCall[i]*(c-b);
          const call = leadPot * leads.share[i] - leadRatio * leads.mass[i];
          const bet = base.mass[i] - leads.mass[i] - (base.share[i] - leads.share[i]) +
            betPot * checkCalls.share[i] - (1+betRatio) * checkCalls.mass[i];
          gain += Math.max(a,b,c) - actual + Math.max(0,call) - ipCall.avg[i]*call +
            Math.max(0,bet) - ipBet.avg[i]*bet;
        }
        gap = Math.max(0, gain / joint);
        iterations = t;
        if (gap <= 0.000025) break;
      }
    }
    // Also materialize the projections for the analytic board-locked profile.
    if (locked) {
      math.project(model, ipCall.avg, calls); math.project(model, ipBet.avg, bets);
      math.project(model, avgLead, leads); math.project(model, avgCheckCall, checkCalls);
    }
    const solution = {model, lead:avgLead, checkCall:avgCheckCall, ipBet:ipBet.avg, ipCall:ipCall.avg,
      leads, checkCalls, bets, calls, leadRatio, betRatio, gap, iterations, locked};
    if (cache.size >= 16) cache.delete(cache.keys().next().value);
    cache.set(key, solution);
    return solution;
  }

  function lookup(view) {
    const spot = riverSpot(view);
    if (!spot) return null;
    const {pot, node, leadRisk, betRisk} = spot;
    const sol = solve(view.board, leadRisk / pot, betRisk / pot);
    if (!sol) return null;
    const {model, leads, checkCalls, bets, calls, leadRatio, betRatio} = sol;
    const [a,b] = spot.hero.cards.map(id).sort((left,right) => left-right);
    const i = model.hands.findIndex(hand => hand.a === a && hand.b === b);
    const total = model.baseBB.mass[i], share = model.baseBB.share[i];
    const potBB = pot/2;
    let mass, reachWeight, equity, ev0, ev1, p;
    const opening = node === 'oopOpen' || node === 'ipAfterCheck';
    if (node === 'oopOpen') {
      mass = total; reachWeight = total; equity = share / total; p = sol.lead[i];
      const conditionalCall = (1+2*betRatio)*bets.share[i] - betRatio*bets.mass[i];
      ev0 = (share - bets.share[i] + Math.max(0, conditionalCall)) / mass;
      ev1 = 1 + ((1+2*leadRatio)*calls.share[i] - (1+leadRatio)*calls.mass[i]) / mass;
    } else if (node === 'ipAfterCheck') {
      mass = total - leads.mass[i]; reachWeight = mass;
      if (mass <= 1e-9) return null;
      equity = (share - leads.share[i]) / mass; p = sol.ipBet[i];
      ev0 = equity;
      ev1 = 1 + ((1+2*betRatio)*checkCalls.share[i] - (1+betRatio)*checkCalls.mass[i]) / mass;
    } else if (node === 'ipVsLead') {
      mass = leads.mass[i]; reachWeight = mass;
      if (mass <= 1e-9) return null;
      equity = leads.share[i]/mass; p = sol.ipCall[i]; ev0 = 0;
      ev1 = (1+2*leadRatio)*equity - leadRatio;
    } else {
      mass = bets.mass[i]; reachWeight = (1-sol.lead[i])*mass;
      if (mass <= 1e-9 || 1-sol.lead[i] <= 1e-12) return null;
      equity = bets.share[i]/mass; p = sol.checkCall[i]/(1-sol.lead[i]); ev0 = 0;
      ev1 = (1+2*betRatio)*equity - betRatio;
    }
    const reach = reachWeight / model.dealWeight;
    if (reach <= 1e-10) return null;
    const first = opening ? 'check' : 'fold', second = opening ? 'raise' : 'call';
    const v0 = ev0*potBB, v1 = ev1*potBB, gapBB = sol.gap*potBB;
    const toleranceBB = Math.max(0.01, gapBB/reach);
    const tied = opening && sol.locked;
    const directional = !tied && sol.gap < 0.001 && Math.abs(v1-v0) > toleranceBB;
    p = Math.max(0, Math.min(1,p));
    return {
      reference:'river-neutral', title:'リバー・両席均等レンジモデル',
      assumptions:[
        'リバー開始時の両席のレンジを、ボードと重ならない全2枚の等重みと仮定。実戦のプリフロップ〜ターンの行動はレンジに反映しません。',
        '先手はチェックか'+(spot.leadTo/2)+'BBベット。チェック後の後手はチェックか'+(spot.betTo/2)+'BBベット。ベットへの返答はフォールドかコールで、超過分は返却、レーキはゼロです。',
        tied ? 'すべての組み合わせがボードで引き分けます。両席がベットをコールする均衡では、チェックとベットの期待値は同じです。' :
          'カード重複を除き、リバーで観測した行動から相手のレンジを更新。この限定ゲームの相手戦略に対するEVです。'
      ],
      preferred:tied ? [first,second] : directional ? [v1>v0?second:first] : [],
      frequencies:{[first]:1-p, [second]:p}, evBB:{[first]:v0, [second]:v1},
      equity:Math.max(0, Math.min(1,equity)), gapBB, toleranceBB,
      grading:tied ? 'mixed' : directional ? 'directional' : 'uncertain',
      raiseToBB:opening ? (node==='oopOpen'?spot.leadTo:spot.betTo)/2 : null
    };
  }
  return {lookup, solve};
})();
if (typeof module !== 'undefined' && module.exports) module.exports = FreePlayRiverReference;
