"use strict";

var FreePlayBots = (function () {
  // range widens participation, curiosity widens calls, and traps are
  // checks with strong hands when an opponent can still bet behind.
  const styles = [
    {
      id: "regular",
      label: "レギュラー",
      description: "手と位置で参加を選び、強い手と一部のドローで攻めます。",
      range: 0,
      curiosity: 0,
      aggression: 0.62,
      limp: 0.1,
      bluff: 0.15,
      trap: 0.12
    },
    {
      id: "tight",
      label: "タイト型",
      description: "参加ハンドを絞り、弱い手は大きなベットに降りやすいタイプです。",
      range: -0.1,
      curiosity: -0.08,
      aggression: 0.53,
      limp: 0.04,
      bluff: 0.05,
      trap: 0.08
    },
    {
      id: "station",
      label: "コーリングステーション",
      description: "リンプやコールが多く、薄いペアでショーダウンを見にいきます。",
      range: 0.14,
      curiosity: 0.17,
      aggression: 0.24,
      limp: 0.66,
      bluff: 0.025,
      trap: 0.1
    },
    {
      id: "lag",
      label: "ルースアグレッシブ",
      description: "遅い位置から広く開き、ブラフやセミブラフでもポットを押し広げます。",
      range: 0.1,
      curiosity: 0.025,
      aggression: 0.92,
      limp: 0.04,
      bluff: 0.36,
      trap: 0.05
    },
    {
      id: "trapper",
      label: "トラッパー",
      description: "強い手で先にチェックし、相手が打ったところでレイズを返す傾向があります。",
      range: -0.025,
      curiosity: 0.035,
      aggression: 0.63,
      limp: 0.19,
      bluff: 0.09,
      trap: 0.78
    }
  ];
  const byId = new Map(styles.map((s) => [s.id, s]));
  const profiles = styles.map(({id, label, description}) => Object.freeze({id, label, description}));
  const ranks = "23456789TJQKA";
  const deck = [..."♠♥♦♣"].flatMap((suit) => [...ranks].map((rank) => rank + suit));
  const posEdge = {
    UTG: -0.055,
    "UTG+1": -0.045,
    MP: -0.02,
    "MP+1": 0,
    HJ: 0.015,
    CO: 0.045,
    BTN: 0.085,
    SB: 0.02,
    BB: 0
  };
  const clamp = (x, low = 0, high = 1) => Math.max(low, Math.min(high, x));
  const rankOf = Object.fromEntries(deck.map((c) => [c, ranks.indexOf(c[0]) + 2]));
  const strength = new Map();

  // A coarse playability index for limped/raised pots and for opponent
  // sampling. Published RFI frequencies can be supplied separately.
  function startingStrength(c1, c2) {
    const hi = Math.max(rankOf[c1], rankOf[c2]);
    const lo = Math.min(rankOf[c1], rankOf[c2]);
    if (hi === lo) return 0.52 + (0.46 * (hi - 2)) / 12;
    const suited = c1[1] === c2[1];
    const connectivity = Math.max(0, 0.095 - 0.025 * (hi - lo - 1));
    const wheel = suited && hi === 14 && lo <= 5 ? 0.045 : 0;
    return 0.055 + (0.41 * (hi - 2)) / 12 + (0.28 * (lo - 2)) / 12 + (suited ? 0.08 : 0) + connectivity + wheel;
  }
  for (const a of deck) {
    for (const b of deck) {
      if (a !== b) strength.set(a + b, startingStrength(a, b));
    }
  }

  // Total chips actor could win from the commitments already on the table.
  // A larger opposing all-in is capped at what actor can match.
  function eligibleBeforeCall(view, hero) {
    const cap = hero.total + view.legal.call;
    return view.seats.reduce((p, s) => p + Math.min(s.total, cap), 0);
  }
  function raiseTo(view, target) {
    const responders = view.seats.filter(
      (s) => s.index !== view.actor && !s.folded && !s.sittingOut && s.stack > 0
    );
    const covered = Math.max(...responders.map((s) => s.streetBet + s.stack));
    const maxTo = Math.max(view.legal.minTo, Math.min(covered, view.legal.maxTo));
    return {type: "raise", to: clamp(Math.round(target), view.legal.minTo, maxTo)};
  }
  function passive(view, continueChance, rng) {
    if (view.legal.check) return {type: "check"};
    return {type: rng() < continueChance ? "call" : "fold"};
  }
  function preflop(view, style, rng, openFreq) {
    const hero = view.seats[view.actor];
    const [a, b] = hero.cards;
    const hand = strength.get(a + b);
    const edge = posEdge[hero.pos] || 0;
    const history = view.history.filter((m) => m.street === "preflop");
    const raises = history.filter((m) => m.type === "raise");
    const limps = history.filter((m) => m.type === "call").length;
    const bigPair = rankOf[a] === rankOf[b] && rankOf[a] >= 13;
    if (!raises.length) {
      const isRfi = !limps && hero.pos !== "BB";
      let entry = clamp(0.4 + 3.7 * (hand + edge + style.range - 0.58));
      if (isRfi && Number.isFinite(openFreq)) {
        const base = clamp(openFreq);
        const fringe = clamp(0.55 + 3.2 * (hand + edge - 0.52));
        const wider = clamp(style.range * 3.4) * fringe;
        const tighter = clamp(-style.range * 3.4) * clamp((0.89 - hand) * 3);
        entry = base * (1 - tighter) + (1 - base) * wider;
      }
      if (rng() >= entry && !bigPair) return passive(view, 0, rng);
      // After a limp, BB can check for free. An isolation raise needs
      // more hand strength than opening an unraised, unlimped pot.
      const iso = clamp(0.18 + 3 * (hand + edge - 0.62) + 0.47 * style.aggression - 0.05 * (limps - 1));
      const slow = style.limp * (bigPair ? 0.3 : 1);
      const raiseChance = (1 - slow) * (isRfi ? 1 : iso);
      if (view.legal.raise && rng() < raiseChance) {
        const bbSize = 2.5 + limps + (style.aggression > 0.8 ? 0.5 : 0) + (rng() < 0.22 ? 0.5 : 0);
        return raiseTo(view, 2 * bbSize);
      }
      return passive(view, 1, rng);
    }
    const call = view.legal.call;
    const pressure = call / Math.max(1, hero.stack);
    const price = call / Math.max(1, eligibleBeforeCall(view, hero) + call);
    const threshold =
      0.58 + 0.065 * Math.min(raises.length - 1, 3) + 0.29 * pressure + 0.16 * (price - 0.25) - edge;
    const keep = bigPair ? 1 : clamp(0.49 + 3.7 * (hand - threshold + style.curiosity));
    if (rng() >= keep) return passive(view, 0, rng);
    const value = clamp((hand - 0.71 - 0.05 * (raises.length - 1)) * 4.5);
    const blocker = rankOf[a] === 14 || rankOf[b] === 14;
    const bluff = raises.length === 1 && blocker && pressure < 0.13 ? style.bluff * 0.35 : 0;
    const reRaise = clamp(
      (bigPair ? 0.92 : value) * (0.33 + 0.69 * style.aggression) * (1 - 0.36 * style.trap) + bluff
    );
    if (view.legal.raise && rng() < reRaise) {
      return raiseTo(view, view.currentBet * (2.6 + 0.6 * style.aggression + 0.4 * rng()));
    }
    return passive(view, 1, rng);
  }

  // Weight the main pot and the actor's side pots separately. A player
  // yet to act can contest a layer only if their remaining stack covers it.
  function contestablePots(view, hero, opponents) {
    const cap = hero.total + view.legal.call;
    const covers = opponents.map((s) => s.total + s.stack);
    const all = opponents.map((s, i) => i);
    if (covers.every((n) => n >= cap)) return [{eligible: all, weight: 1}];
    const paid = view.seats.map((s) => Math.min(cap, s.total + (s.index === view.actor ? view.legal.call : 0)));
    const total = paid.reduce((a, b) => a + b, 0);
    const layers = [];
    let previous = 0;
    for (const level of [...new Set(paid)].filter((n) => n > 0).sort((a, b) => a - b)) {
      const weight = ((level - previous) * paid.filter((n) => n >= level).length) / total;
      previous = level;
      const eligible = all.filter((i) => covers[i] >= level);
      const last = layers[layers.length - 1];
      if (last && last.eligible.length === eligible.length) last.weight += weight;
      else layers.push({eligible, weight});
    }
    return layers;
  }

  // Derive a loose range for each opponent from public betting. A large
  // bet favors top pair or better and draws on the board at the time of
  // the bet. Bluffs keep a nonzero sampling probability.
  function opponentReads(view, opponents, rank) {
    const reads = new Map(opponents.map((s) => [s.index, {preflopFloor: 0, bet: null}]));
    let pot = 0;
    for (const action of view.history) {
      if (!["blind", "call", "raise"].includes(action.type)) continue;
      const read = reads.get(action.seat);
      if (read && action.street === "preflop") {
        if (action.type === "raise" && action.to >= 16) read.preflopFloor = 0.73;
        else if (action.type === "raise" || (action.type === "call" && action.to >= 10)) {
          read.preflopFloor = Math.max(0.61, read.preflopFloor);
        }
      } else if (read && action.type === "raise") {
        const length = {flop: 3, turn: 4, river: 5}[action.street];
        const board = view.board.slice(0, length);
        const values = board.map((c) => rankOf[c]);
        const groups = values.map((v) => values.filter((w) => v === w).length).sort((a, b) => b - a);
        // FreeEngine.rank encodes its 0..8 hand category above the kickers.
        let category = 0;
        if (length === 5) category = rank(board) >>> 20;
        else if (groups[0] === 4) category = 7;
        else if (groups[0] === 3) category = 3;
        else if (groups[0] === 2) category = groups[2] === 2 ? 2 : 1;
        const pressure = clamp(0.35 + (0.36 * action.amount) / Math.max(1, pot), 0.35, 0.9);
        read.bet = {
          board,
          category,
          top: Math.max(...values),
          bias: pressure * (action.street === view.street ? 1 : 0.65)
        };
      }
      pot += action.amount;
    }
    return opponents.map((s) => reads.get(s.index));
  }
  function plausiblePair(a, b, read, rng, rank) {
    if (read.preflopFloor && strength.get(a + b) < read.preflopFloor && rng() >= 0.15) return false;
    const bet = read.bet;
    if (!bet || rng() >= bet.bias) return true;
    const x = rankOf[a];
    const y = rankOf[b];
    if (x === bet.top || y === bet.top || (x === y && x > bet.top)) return true;
    const category = rank(bet.board.concat(a, b)) >>> 20;
    if (category > Math.max(1, bet.category)) return true;
    return drawPotential([a, b], bet.board) > 0 && rng() < 0.65;
  }
  // Sample hypothetical unknown cards independently of the actual shoe.
  // The third candidate is always accepted, bounding time and keeping
  // even weak hands in a bettor's possible range.
  function sampledShare(view, opponents, pots, rng, rank) {
    const hero = view.seats[view.actor];
    const known = new Set([...hero.cards, ...view.board]);
    const unseen = deck.filter((c) => !known.has(c));
    const reads = opponentReads(view, opponents, rank);
    const samples = opponents.length > 3 ? 20 : 32;
    let share = 0;
    for (let sample = 0; sample < samples; sample++) {
      const pool = unseen.slice();
      const board = view.board.slice();
      function take(i) {
        const card = pool[i];
        pool[i] = pool[pool.length - 1];
        pool.pop();
        return card;
      }
      const holes = reads.map((read) => {
        let i, j;
        for (let attempt = 0; attempt < 3; attempt++) {
          i = Math.floor(rng() * pool.length);
          j = Math.floor(rng() * (pool.length - 1));
          if (j >= i) j++;
          if (attempt === 2 || plausiblePair(pool[i], pool[j], read, rng, rank)) break;
        }
        return [take(Math.max(i, j)), take(Math.min(i, j))];
      });
      while (board.length < 5) board.push(take(Math.floor(rng() * pool.length)));
      const mine = rank(board.concat(hero.cards));
      const opponentRanks = holes.map((cards) => rank(board.concat(cards)));
      for (const pot of pots) {
        let winners = 1;
        for (const i of pot.eligible) {
          if (opponentRanks[i] > mine) {
            winners = 0;
            break;
          }
          if (opponentRanks[i] === mine) winners++;
        }
        if (winners) share += pot.weight / winners;
      }
    }
    return share / samples;
  }
  function drawPotential(hole, board) {
    if (board.length === 5) return 0;
    const cards = hole.concat(board);
    const flush = hole.some((c) => cards.filter((k) => k[1] === c[1]).length === 4);
    const boardRanks = new Set(board.map((c) => rankOf[c]));
    const all = new Set(cards.map((c) => rankOf[c]));
    if (boardRanks.has(14)) boardRanks.add(1);
    if (all.has(14)) all.add(1);
    const missing = new Set();
    for (let high = 5; high <= 14; high++) {
      const window = [high - 4, high - 3, high - 2, high - 1, high];
      const absent = window.filter((r) => !all.has(r));
      if (absent.length === 1 && window.some((r) => all.has(r) && !boardRanks.has(r))) missing.add(absent[0]);
    }
    return Math.max(flush ? 1 : 0, Math.min(1, missing.size * 0.5));
  }
  function coordinated(board) {
    const ranksOnBoard = new Set(board.map((c) => rankOf[c]));
    if (ranksOnBoard.has(14)) ranksOnBoard.add(1);
    for (let high = 5; high <= 14; high++) {
      let near = 0;
      for (let value = high - 4; value <= high; value++) near += Number(ranksOnBoard.has(value));
      if (near >= 3) return true;
    }
    const flushCards = board.length === 3 ? 2 : 3;
    return board.some((c) => board.filter((k) => k[1] === c[1]).length >= flushCards);
  }
  function sharedNuts(board, hole, boardRank, rank) {
    // A river board can guarantee a split even without a royal flush.
    // Include every possible higher holding, accounting for our blockers.
    const known = new Set(board.concat(hole));
    const unseen = deck.filter((c) => !known.has(c));
    for (let i = 0; i < unseen.length; i++) {
      for (let j = 0; j < i; j++) {
        if (rank(board.concat(unseen[i], unseen[j])) > boardRank) return false;
      }
    }
    return true;
  }
  function postflop(view, style, rng, rank) {
    const hero = view.seats[view.actor];
    const opponents = view.seats.filter((s) => s.index !== view.actor && !s.folded && !s.sittingOut);
    const boardRank = view.street === "river" ? rank(view.board) : null;
    const boardPlays = boardRank !== null && boardRank === rank(view.board.concat(hero.cards));
    if (boardPlays && sharedNuts(view.board, hero.cards, boardRank, rank)) {
      return {type: view.legal.check ? "check" : "call"};
    }
    const pots = contestablePots(view, hero, opponents);
    const equity = sampledShare(view, opponents, pots, rng, rank);
    const call = view.legal.call;
    const pot = eligibleBeforeCall(view, hero);
    const price = call / (pot + call || 1);
    const street = view.history.filter((m) => m.street === view.street);
    const raises = street.filter((m) => m.type === "raise").length;
    const previousCheck = street.some((m) => m.seat === view.actor && m.type === "check");
    const behind = opponents.some((s) => s.stack > 0 && !street.some((m) => m.seat === s.index));
    const draw = drawPotential(hero.cards, view.board);
    const stake = call / Math.max(hero.stack, 1);
    const caution = 0.055 + 0.13 * stake + 0.055 * Math.max(0, raises - 1) + (view.street === "river" ? 0.015 : 0);
    const keep =
      equity > 0.88 ? 1 : clamp(0.52 + 4.1 * (equity - price - caution + style.curiosity) + draw * 0.08);
    if (call && rng() >= keep) return {type: "fold"};
    if (!view.legal.raise) return passive(view, 1, rng);

    const equalShare = pots.reduce((sum, p) => sum + p.weight / (p.eligible.length + 1), 0);
    const threshold = equalShare + (call ? 0.22 : 0.13);
    let value = boardPlays ? 0 : clamp((equity - threshold) * 3.8 + 0.12) * (0.36 + 0.63 * style.aggression);
    if (!call && behind) value *= 1 - style.trap;
    if (call && previousCheck) value = clamp(value * (1 + 0.9 * style.trap));
    const bluff = (style.bluff * (call ? 0.32 : 1) * (0.7 + draw)) / (1 + 0.65 * (opponents.length - 1));
    if (rng() >= value + (1 - value) * bluff) return passive(view, 1, rng);

    const fraction =
      (call ? 0.55 : 0.3) + (coordinated(view.board) ? 0.14 : 0) + 0.25 * style.aggression + 0.25 * rng();
    const target = hero.streetBet + call + (pot + call) * fraction;
    return raiseTo(view, target >= view.legal.maxTo * 0.9 ? view.legal.maxTo : target);
  }

  function decide(view, profileId, rng = Math.random, openFreq) {
    const hero = view.seats[view.actor];
    if (!hero || hero.cards.length !== 2) throw new Error("CPU decision needs the acting seat's view");
    const style = byId.get(profileId) || byId.get("regular");
    if (view.street === "preflop") return preflop(view, style, rng, openFreq);
    const engine = typeof FreeEngine !== "undefined" ? FreeEngine : require("./free-play-engine.js");
    return postflop(view, style, rng, engine.rank);
  }
  return Object.freeze({profiles: Object.freeze(profiles), decide});
})();

if (typeof module !== "undefined" && module.exports) module.exports = FreePlayBots;
