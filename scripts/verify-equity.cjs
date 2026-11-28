// Run from the repository root with node scripts/verify-equity.cjs.
// Independent reference evaluator. Only the hands and stored counts come from the app.
const assert = require("node:assert/strict");
const { loadTrainer } = require("../tests/load-trainer.cjs");

const ranks = "23456789TJQKA";
const deck = Array.from("♠♥♦♣").flatMap(suit =>
  Array.from(ranks, (face, index) => ({ name: face + suit, rank: index + 2, suit }))
);
const byName = new Map(deck.map(card => [card.name, card]));
const categoryUnit = 15 ** 5;

function* choose(items, count, start = 0, picked = []) {
  if (count === 0) {
    yield picked.slice();
    return;
  }
  for (let index = start; index <= items.length - count; index++) {
    picked.push(items[index]);
    yield* choose(items, count - 1, index + 1, picked);
    picked.pop();
  }
}

function scoreFive(cards) {
  const sorted = cards.map(card => card.rank).sort((a, b) => b - a);
  const groups = [];
  for (const rank of sorted) {
    const last = groups.at(-1);
    if (last && last.rank === rank) last.count++;
    else groups.push({ rank, count: 1 });
  }

  let straightHigh = 0;
  if (groups.length === 5) {
    if (sorted[0] - sorted[4] === 4) straightHigh = sorted[0];
    else if (sorted[0] === 14 && sorted[1] === 5) straightHigh = 5; // A-2-3-4-5
  }
  const flush = cards.every(card => card.suit === cards[0].suit);
  groups.sort((a, b) => b.count - a.count || b.rank - a.rank);
  const topCount = groups[0].count;
  const nextCount = groups[1].count;
  let category = 0;
  if (straightHigh && flush) category = 8;
  else if (topCount === 4) category = 7;
  else if (topCount === 3 && nextCount === 2) category = 6;
  else if (flush) category = 5;
  else if (straightHigh) category = 4;
  else if (topCount === 3) category = 3;
  else if (topCount === 2 && nextCount === 2) category = 2;
  else if (topCount === 2) category = 1;

  const kickers = straightHigh ? [straightHigh] : groups.map(group => group.rank);
  // Fixed-width base 15 keeps hand category, then every relevant kicker, in order.
  let score = category;
  for (let index = 0; index < 5; index++) score = score * 15 + (kickers[index] || 0);
  return score;
}

const fiveOfSeven = [...choose([0, 1, 2, 3, 4, 5, 6], 5)];
function bestFive(cards) {
  let best = 0;
  for (const indices of fiveOfSeven) {
    best = Math.max(best, scoreFive(indices.map(index => cards[index])));
  }
  return best;
}

function knownCards(names) {
  return Array.from(names, name => {
    assert.ok(byName.has(name), "Unknown card " + name);
    return byName.get(name);
  });
}

function enumerateShowdown(hero, board, opponents) {
  const hands = [hero, ...Object.values(opponents)].map(knownCards);
  assert.ok(hands.length === 2 || hands.length === 3);
  assert.ok(hands.every(hand => hand.length === 2));
  assert.ok(board.length >= 3 && board.length <= 5);
  const community = knownCards(board);
  const known = [...community, ...hands.flat()];
  const unavailable = new Set(known);
  assert.equal(unavailable.size, known.length, "Duplicate card");
  const remaining = deck.filter(card => !unavailable.has(card));
  const counts = { wins: 0, ties2: 0, ties3: 0, runouts: 0 };
  for (const runout of choose(remaining, 5 - board.length)) {
    const finalBoard = community.concat(runout);
    const scores = hands.map(hand => bestFive(finalBoard.concat(hand)));
    const best = Math.max(...scores);
    counts.runouts++;
    if (scores[0] !== best) continue;
    const winners = scores.filter(score => score === best).length;
    if (winners === 1) counts.wins++;
    else if (winners === 2) counts.ties2++;
    else counts.ties3++;
  }
  return counts;
}

function checkEvaluator(app) {
  // Counts and numbers of distinct ranks among all 52 choose 5 holdings,
  // ordered from high card through straight flush (including royal flushes).
  const expectedCounts = [1302540, 1098240, 123552, 54912, 10200, 5108, 3744, 624, 40];
  const expectedDistinct = [1277, 2860, 858, 858, 10, 1277, 156, 156, 10];
  const counts = Array(9).fill(0);
  const distinct = counts.map(() => new Set());
  for (const hand of choose(deck, 5)) {
    const score = scoreFive(hand);
    const category = Math.floor(score / categoryUnit);
    counts[category]++;
    distinct[category].add(score);
  }
  assert.deepEqual(counts, expectedCounts);
  assert.deepEqual(distinct.map(values => values.size), expectedDistinct);

  // Within-category ordering, including wheel straights, low kickers and
  // the three-of-a-kind rank that determines the stronger full house.
  const rankChecks = [
    ["A♦ K♥ J♣ 7♠ 4♦", "A♦ K♥ J♣ 7♠ 3♦"],
    ["9♦ 9♥ A♣ 8♠ 7♦", "9♦ 9♥ A♣ 8♠ 6♦"],
    ["8♦ 8♥ 3♣ 3♠ 5♦", "8♦ 8♥ 3♣ 3♠ 4♦"],
    ["8♦ 8♥ 8♣ 4♠ 3♦", "8♦ 8♥ 8♣ 4♠ 2♦"],
    ["6♦ 5♥ 4♣ 3♠ 2♦", "5♦ 4♥ 3♣ 2♠ A♦"],
    ["A♦ K♦ J♦ 7♦ 4♦", "A♠ K♠ J♠ 7♠ 3♠"],
    ["9♦ 9♥ 9♣ 2♠ 2♦", "8♦ 8♥ 8♣ A♠ A♦"],
    ["8♦ 8♥ 8♣ 8♠ 3♦", "8♦ 8♥ 8♣ 8♠ 2♦"],
    ["6♦ 5♦ 4♦ 3♦ 2♦", "5♥ 4♥ 3♥ 2♥ A♥"],
  ];
  for (const [category, [higher, lower]] of rankChecks.entries()) {
    assert.ok(scoreFive(knownCards(higher.split(" "))) > scoreFive(knownCards(lower.split(" "))));
    for (const holding of [higher, lower]) {
      const cards = holding.split(" ");
      assert.equal(app.flopHandCategory(cards.slice(0, 2), cards.slice(2)), category, holding);
    }
  }
  assert.deepEqual(
    enumerateShowdown(["2♣", "3♦"], ["A♣", "K♦", "Q♥", "J♠", "T♥"], { BB: ["4♣", "5♦"], CO: ["6♥", "7♠"] }),
    { wins: 0, ties2: 0, ties3: 1, runouts: 1 }
  );
  assert.deepEqual(
    enumerateShowdown(["A♣", "J♥"], ["2♣", "3♦", "4♥", "5♠", "K♦"], { BB: ["A♥", "T♣"], CO: ["K♠", "Q♣"] }),
    { wins: 0, ties2: 1, ties3: 0, runouts: 1 }
  );
  console.log("Evaluator verified on all 2,598,960 five-card hands, 7,462 distinct ranks, and split-pot fixtures.");
}

// Keep the original four exercises identifiable even if the table is reordered.
const originalMatchups = [
  {board: ["J♠", "T♠", "4♣"], hero: ["K♠", "Q♦"], opponents: [["Q♥", "J♥"]], potBB: 9, betBB: 6},
  {board: ["8♥", "5♥", "2♦"], hero: ["A♥", "9♥"], opponents: [["T♣", "T♠"]], potBB: 12, betBB: 8},
  {board: ["A♦", "9♣", "3♠"], hero: ["K♦", "Q♦"], opponents: [["A♥", "J♥"], ["9♠", "8♠"]], potBB: 12, betBB: 8},
  {board: ["T♣", "9♦", "2♠"], hero: ["J♣", "J♦"], opponents: [["A♣", "T♥"]], potBB: 15, betBB: 12},
];
const cardKey = cards => Array.from(cards).sort().join(" ");
const boardRanks = board => Array.from(board, name => byName.get(name).rank).sort((a, b) => a - b).join("-");
const countFields = ["wins", "ties2", "ties3", "runouts"];

function assertCounts(actual, expected, label) {
  for (const key of countFields) assert.equal(actual[key], expected[key], label + ": " + key);
}

function boardTexture(board) {
  const rankCount = new Set(board.map(card => byName.get(card).rank)).size;
  if (rankCount === 2) return "paired";
  assert.equal(rankCount, 3, "unexpected trips flop");
  const suits = new Set(board.map(card => byName.get(card).suit)).size;
  return ["monotone", "two-tone", "rainbow"][suits - 1];
}

function equityBand(shareUnits, totalUnits, players) {
  // Integer sixths account for both two- and three-way chops exactly.
  const bands = [[0, 10], [10, 14], [18, 22], players === 2 ? [30, 36] : [23, 27], [40, 60], [60, 101]];
  const band = bands.findIndex(([low, high]) =>
    100 * shareUnits >= low * totalUnits && 100 * shareUnits < high * totalUnits);
  assert.notEqual(band, -1, "equity outside planned sample bands");
  return band;
}

function evaluateMatchups(app) {
  assert.equal(app.FLOP_MATCHUPS.length, 144, "generated matchups");
  const byBoard = new Map();
  const usedRanks = new Set(app.FLOP_SPOTS.filter(spot => spot.type === "size").map(spot => boardRanks(spot.board)));
  const strata = new Map();
  const totals = { wins: 0, ties2: 0, ties3: 0, runouts: 0 };
  for (const [generated, models] of [[false, originalMatchups], [true, app.FLOP_MATCHUPS]]) {
    for (const model of models) {
      const board = cardKey(model.board), players = model.opponents.length + 1;
      assert.equal(model.board.length, 3, board);
      const counts = enumerateShowdown(model.hero, model.board, model.opponents);
      assert.equal(counts.runouts, players === 2 ? 990 : 903, board);
      for (const hole of [model.hero, ...model.opponents]) {
        const current = scoreFive(knownCards([...hole, ...model.board]));
        assert.equal(app.flopHandCategory(hole, model.board), Math.floor(current / categoryUnit), cardKey(hole) + " on " + board);
      }
      const shareUnits = 6 * counts.wins + 3 * counts.ties2 + 2 * counts.ties3;
      const totalUnits = 6 * counts.runouts;
      const rankKey = boardRanks(model.board);
      const entry = {model, generated, counts, shareUnits, totalUnits, prices: new Map()};
      if (generated) {
        assertCounts(model, counts, board + " source model");
        assert.ok(!usedRanks.has(rankKey), "repeated board ranks " + rankKey);
        entry.band = equityBand(shareUnits, totalUnits, players);
        const stratum = players + "p " + boardTexture(model.board);
        if (!strata.has(stratum)) strata.set(stratum, Array(6).fill(0));
        strata.get(stratum)[entry.band]++;
      }
      assert.ok(!byBoard.has(board), "duplicate showdown flop " + board);
      byBoard.set(board, entry);
      usedRanks.add(rankKey);
      for (const key of countFields) totals[key] += counts[key];
    }
  }
  assert.equal(strata.size, 8, "four textures by two player counts");
  for (const [stratum, counts] of strata) assert.deepEqual(counts, [3, 3, 3, 3, 3, 3], stratum);
  assert.equal(totals.runouts, 140169);
  return { byBoard, totals };
}

// Reconstruct the wager ledger and match the stored hole cards to the actors
// in street order. A permutation of opponents preserves equity but changes the
// hand displayed for the bettor or caller, so the seat binding matters.
function verifyHistory(spot, entry, label) {
  const model = entry.model;
  assert.equal(cardKey(spot.hero), cardKey(model.hero), label + " hero");
  assertCounts(spot.showdown, entry.counts, label + " price variant");
  const hero = spot.heroPos || "BTN";
  const order = ["SB", "BB", "UTG", "MP", "CO", "BTN"]; // common seats in both formats, in postflop order
  const actors = Array.from(spot.streetActions, action => action.pos);
  const indexes = [...actors, hero].map(seat => order.indexOf(seat));
  assert.ok(indexes.every((seat, i) => seat >= 0 && (i === 0 || indexes[i - 1] < seat)), label + " postflop seat order");
  const active = Array.from(spot.streetActions).filter(action => action.action !== "fold");
  assert.equal(active.length, model.opponents.length, label + " number of opponents");
  assert.deepEqual(Object.keys(spot.showdown.opponents).sort(), active.map(action => action.pos).sort(), label + " active seats");
  const bet = active[0].amountBB;
  assert.ok(bet > 0 && spot.potBB > 0, label + " positive price");
  for (const [index, action] of active.entries()) {
    assert.equal(action.action, index === 0 ? "bet" : "call", label);
    assert.equal(action.amountBB, bet, label + " price paid");
    assert.equal(cardKey(spot.showdown.opponents[action.pos]), cardKey(model.opponents[index]), label + " " + action.pos);
  }
  for (const action of spot.streetActions) {
    if (action.action === "fold") assert.equal(action.amountBB || 0, 0, label + " folded contribution");
  }
  if (entry.generated) {
    assert.ok(spot.potBB === 12 || spot.potBB === 24, label + " starting pot");
    const history = JSON.stringify([hero, spot.potBB, Array.from(spot.streetActions, a => [a.pos, a.action])]);
    if (entry.history === undefined) entry.history = history;
    else assert.equal(history, entry.history, label + " table context changed with price");
  } else {
    assert.equal(hero, "BTN", label + " original position");
    assert.deepEqual(active.map(action => action.pos), model.opponents.length === 1 ? ["BB"] : ["BB", "CO"]);
    assert.equal(spot.potBB, model.potBB, label + " original pot");
    assert.equal(bet, model.betBB, label + " original price");
  }
  return {pot: spot.potBB + active.length * bet, bet};
}

function verifyPrice(app, spot, entry, label) {
  const {pot, bet} = verifyHistory(spot, entry, label);
  const finalPot = pot + bet;
  const netUnits = entry.shareUnits * finalPot - entry.totalUnits * bet;
  const sign = Math.sign(netUnits);
  const price = bet / spot.potBB;
  assert.ok(!entry.prices.has(price), label + " duplicate price");
  entry.prices.set(price, sign);
  app.cur = {mode: "flop", spot, heroPos: spot.heroPos || "BTN", cards: spot.hero};
  app.answered = true;
  for (const [stakes, bb] of [["13", 3], ["25", 5]]) {
    app.state.stakes = stakes;
    const metrics = app.flopCallMetrics(spot);
    assert.equal(metrics.call, bet * bb, label + " call");
    assert.equal(metrics.pot, pot * bb, label + " current pot");
    assert.equal(metrics.finalPot, finalPot * bb, label + " final pot");
    assert.equal(metrics.required, bet / finalPot, label + " pot odds");
    assert.ok(Number.isFinite(metrics.equity) && Number.isFinite(metrics.ev), label + " missing math");
    assert.ok(Math.abs(metrics.equity - entry.shareUnits / entry.totalUnits) < 1e-12, label + " pot share");
    assert.ok(Math.abs(metrics.ev - netUnits * bb / entry.totalUnits) < 1e-10, label + " call EV");
    for (const action of ["call", "fold"]) {
      const previousCorrect = app.stats.correct, previousTotal = app.stats.total;
      const correct = sign === 0 || (action === "call" ? sign > 0 : sign < 0);
      app.flopAnswer(action);
      assert.equal(app.stats.total, previousTotal + 1, label + " scored answer");
      assert.equal(app.stats.correct - previousCorrect, Number(correct), label + " " + action);
    }
  }
}

function checkAppModels(app) {
  const {byBoard, totals} = evaluateMatchups(app);
  const spots = app.FLOP_SPOTS.filter(spot => spot.type === "act");
  assert.equal(spots.length, 436, "4 original spots and 144 matchups at 3 prices");
  app.state.mode = "flop";
  for (const spot of spots) {
    const key = cardKey(spot.board);
    const entry = byBoard.get(key);
    assert.ok(entry, "unknown price-variant board " + key);
    verifyPrice(app, spot, entry, key);
  }
  let priceSensitive = 0;
  for (const [key, entry] of byBoard) {
    if (!entry.generated) {
      assert.equal(entry.prices.size, 1, key + " original spot");
      continue;
    }
    const prices = [1 / 4, 2 / 3, 3 / 2];
    assert.deepEqual([...entry.prices.keys()].sort((a, b) => a - b), prices, key + " bet sizes");
    const signs = prices.map(price => entry.prices.get(price));
    const expected = [[-1, -1, -1], [-1, -1, -1], [1, -1, -1], [1, 1, -1], [1, 1, 1], [1, 1, 1]];
    assert.deepEqual(signs, expected[entry.band], key + " best action by price");
    if (new Set(signs).size > 1) priceSensitive++;
  }
  assert.equal(priceSensitive, 48);
  const losses = totals.runouts - totals.wins - totals.ties2 - totals.ties3;
  console.log(byBoard.size + " matchups, " + totals.runouts + " runouts: " + totals.wins +
    " hero wins, " + totals.ties2 + " two-way splits, " + totals.ties3 + " three-way splits, " + losses + " losses.");
  console.log("144 new rank-distinct flops: 18 per board texture and player-count combination, 3 per equity band.");
  console.log(spots.length + " priced action spots at both stakes, " + (spots.length * 4) +
    " graded call/fold responses. The best action changes with the price on " + priceSensitive + " new flops.");
}

module.exports = {enumerateShowdown};

if (require.main === module) {
  const app = loadTrainer();
  checkEvaluator(app);
  checkAppModels(app);
}
