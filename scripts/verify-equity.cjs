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

function checkEvaluator() {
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
  for (const [higher, lower] of rankChecks) {
    assert.ok(scoreFive(knownCards(higher.split(" "))) > scoreFive(knownCards(lower.split(" "))));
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

function checkAppModels() {
  const app = loadTrainer();
  const spots = app.FLOP_SPOTS.filter(spot => spot.type === "act");
  assert.ok(spots.length > 0);
  for (const spot of spots) {
    const { showdown } = spot;
    const label = spot.hero.join(" ") + " on " + spot.board.join(" ");
    assert.ok(showdown, label + ": missing showdown model");
    const activeSeats = new Set();
    for (const action of spot.streetActions) {
      if (action.action === "fold") activeSeats.delete(action.pos);
      else activeSeats.add(action.pos);
    }
    assert.deepEqual(Object.keys(showdown.opponents).sort(), [...activeSeats].sort(), label + ": active opponents");

    const counts = enumerateShowdown(spot.hero, spot.board, showdown.opponents);
    for (const [key, count] of Object.entries(counts)) assert.equal(showdown[key], count, label + ": " + key);
    const equity = (counts.wins + counts.ties2 / 2 + counts.ties3 / 3) / counts.runouts;
    const matchups = Object.entries(showdown.opponents).map(([pos, hand]) => pos + " " + hand.join(" ")).join(", ");
    console.log(label + " vs " + matchups + " — " + counts.wins + " wins, " + counts.ties2 + " two-way chops, " +
      counts.ties3 + " three-way chops in " + counts.runouts + " runouts; EQT " + (equity * 100).toFixed(2) + "%");
  }
}

checkEvaluator();
checkAppModels();
