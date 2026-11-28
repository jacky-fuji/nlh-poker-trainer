// Regenerate the offline question bank with node scripts/generate-flop-matchups.cjs.
// Pass --check to verify that the checked-in browser asset is reproducible.
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const seed = 0x464c4f50; // "FLOP" in ASCII. The seed only selects examples.
const faces = "23456789TJQKA";
const deck = Array.from(faces).flatMap((face, index) =>
  Array.from("♠♥♦♣", (suit, suitIndex) => ({
    name: face + suit, face, rank: index + 2, suit: suitIndex, bit: 1 << index
  }))
);
const textures = ["rainbow", "two-tone", "monotone", "paired"];

// Reserve the rank triples of the four original matchups and twenty authored
// sizing boards. All generated boards also have different unordered triples.
const authoredRanks = [
  "JT4", "852", "A93", "T92", "A72", "986", "QQ5", "KQJ",
  "AT4", "QJ9", "862", "JJ7", "KT3", "765", "A94", "T72",
  "44K", "983", "AA6", "K95", "Q84", "TT3", "J87", "652"
];
const rankKey = faces => Array.from(faces).sort().join("");

function randomIndexFrom(seed) {
  // xorshift32, fixed unsigned conversion and no dependency on Math.random().
  let state = seed;
  return function randomIndex(length) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return Math.floor((state >>> 0) / 0x100000000 * length);
  };
}

function shufflePrefix(values, count, randomIndex) {
  for (let i = 0; i < count; i++) {
    const other = i + randomIndex(values.length - i);
    [values[i], values[other]] = [values[other], values[i]];
  }
}

function buildBoardCatalog() {
  const boards = new Map(textures.map(texture => [texture, []]));
  const reserved = new Set(authoredRanks.map(rankKey));
  for (let i = 0; i < deck.length - 2; i++) {
    for (let j = i + 1; j < deck.length - 1; j++) {
      for (let k = j + 1; k < deck.length; k++) {
        const cards = [deck[i], deck[j], deck[k]];
        const ranks = cards.map(card => card.face);
        const key = rankKey(ranks);
        const distinctRanks = new Set(ranks).size;
        if (reserved.has(key) || distinctRanks === 1) continue;
        const suits = new Set(cards.map(card => card.suit)).size;
        const texture = distinctRanks === 2 ? "paired" : ["monotone", "two-tone", "rainbow"][suits - 1];
        boards.get(texture).push({ cards, key });
      }
    }
  }
  return boards;
}

// Each 13-bit mask identifies a set of ranks (deuce in bit 0). The tables
// list high cards in order and the highest straight available, including A2345.
const ranksByMask = [];
const straightByMask = [];
for (let mask = 0; mask < 1 << 13; mask++) {
  const ranks = [];
  let run = 0;
  let straight = 0;
  for (let rank = 2; rank <= 14; rank++) {
    if (mask & (1 << (rank - 2))) {
      ranks.push(rank);
      run++;
      if (run >= 5) straight = rank;
    } else {
      run = 0;
    }
  }
  ranksByMask.push(ranks.reverse());
  const wheel = 0x100f; // ace and all ranks from deuce to five
  straightByMask.push(straight || ((mask & wheel) === wheel ? 5 : 0));
}

function pack(category, first = 0, second = 0, third = 0, fourth = 0, fifth = 0) {
  // A higher category wins, then the five ranks in order. Suits never break ties.
  return category * 16 ** 5 + first * 16 ** 4 + second * 16 ** 3 +
    third * 16 ** 2 + fourth * 16 + fifth;
}
function withoutRank(mask, rank) { return mask & ~(1 << (rank - 2)); }

// Direct seven-card evaluator; scripts/verify-equity.cjs independently uses
// all 21 five-card subsets to validate each stored count.
function scoreSeven(cards) {
  const suitMasks = [0, 0, 0, 0];
  let seen = 0, pairs = 0, trips = 0, quads = 0;
  for (const card of cards) {
    // A rank's fourth occurrence was already present in the trips mask, etc.
    quads |= trips & card.bit;
    trips |= pairs & card.bit;
    pairs |= seen & card.bit;
    seen |= card.bit;
    suitMasks[card.suit] |= card.bit;
  }
  const flush = suitMasks.find(mask => ranksByMask[mask].length >= 5);
  if (flush && straightByMask[flush]) return pack(8, straightByMask[flush]);
  if (quads) {
    const rank = ranksByMask[quads][0];
    return pack(7, rank, ranksByMask[withoutRank(seen, rank)][0]);
  }
  const trip = ranksByMask[trips][0];
  if (trip) {
    const otherPairs = withoutRank(pairs, trip);
    if (otherPairs) return pack(6, trip, ranksByMask[otherPairs][0]);
  }
  if (flush) {
    const ranks = ranksByMask[flush];
    return pack(5, ranks[0], ranks[1], ranks[2], ranks[3], ranks[4]);
  }
  if (straightByMask[seen]) return pack(4, straightByMask[seen]);
  if (trip) {
    const kickers = ranksByMask[withoutRank(seen, trip)];
    return pack(3, trip, kickers[0], kickers[1]);
  }
  const pairRanks = ranksByMask[pairs];
  if (pairRanks.length >= 2) {
    const kickers = ranksByMask[withoutRank(withoutRank(seen, pairRanks[0]), pairRanks[1])];
    return pack(2, pairRanks[0], pairRanks[1], kickers[0]);
  }
  if (pairs) {
    const kickers = ranksByMask[withoutRank(seen, pairRanks[0])];
    return pack(1, pairRanks[0], kickers[0], kickers[1], kickers[2]);
  }
  const ranks = ranksByMask[seen];
  return pack(0, ranks[0], ranks[1], ranks[2], ranks[3], ranks[4]);
}

function enumerate(board, hands, unseen) {
  const counts = { wins: 0, ties2: 0, ties3: 0, runouts: 0 };
  const holdings = hands.map(hand => board.concat(hand, [null, null]));
  // An unordered turn/river pair represents two equally likely orderings.
  // Only the final showdown matters because there is no intervening betting.
  for (let turn = 0; turn < unseen.length - 1; turn++) {
    for (const holding of holdings) holding[5] = unseen[turn];
    for (let river = turn + 1; river < unseen.length; river++) {
      for (const holding of holdings) holding[6] = unseen[river];
      const hero = scoreSeven(holdings[0]);
      let winners = 1;
      for (let seat = 1; seat < holdings.length; seat++) {
        const other = scoreSeven(holdings[seat]);
        if (other > hero) {
          winners = 0;
          break;
        }
        if (other === hero) winners++;
      }
      counts.runouts++;
      if (winners === 1) counts.wins++;
      else if (winners === 2) counts.ties2++;
      else if (winners === 3) counts.ties3++;
    }
  }
  return counts;
}

function deal(cards, players, randomIndex) {
  const remaining = deck.filter(card => !cards.includes(card));
  const dealt = 2 * players;
  shufflePrefix(remaining, dealt, randomIndex);
  const hands = [];
  for (let i = 0; i < dealt; i += 2) hands.push(remaining.slice(i, i + 2));
  const counts = enumerate(cards, hands, remaining.slice(dealt));
  const names = cards => cards.slice().sort((a, b) => b.rank - a.rank).map(card => card.name);
  return { board: names(cards), hero: names(hands[0]), opponents: hands.slice(1).map(names), ...counts };
}

function equitySlot(match, players) {
  const bands = [[0, 10], [10, 14], [18, 22], players === 2 ? [30, 36] : [23, 27], [40, 60], [60, 100]];
  // Work in sixths of a pot to avoid rounding at any of the cutoffs.
  const shares = 6 * match.wins + 3 * match.ties2 + 2 * match.ties3;
  const total = 6 * match.runouts;
  const scaled = shares * 100;
  for (let i = 0; i < bands.length; i++) {
    const [lower, upper] = bands[i];
    if (scaled < lower * total || (upper < 100 && scaled >= upper * total)) continue;
    // Sample each third of each band once, including nearer both price boundaries.
    const third = Math.floor(3 * (scaled - lower * total) / ((upper - lower) * total));
    return i * 3 + Math.min(third, 2);
  }
  return -1;
}

function generate() {
  const randomIndex = randomIndexFrom(seed);
  const catalog = buildBoardCatalog();
  const used = new Set();
  const result = [];
  for (const texture of textures) {
    const candidates = catalog.get(texture);
    for (const players of [2, 3]) {
      const slots = new Set();
      for (let attempts = 0; slots.size < 18; attempts++) {
        assert.ok(attempts < 100000, "Could not fill " + texture + " / " + players + " players");
        const board = candidates[randomIndex(candidates.length)];
        if (used.has(board.key)) continue;
        const match = deal(board.cards, players, randomIndex);
        const slot = equitySlot(match, players);
        if (slot < 0 || slots.has(slot)) continue;
        used.add(board.key);
        slots.add(slot);
        result.push(match);
      }
    }
  }
  shufflePrefix(result, result.length, randomIndex);
  return result;
}

const check = process.argv[2] === "--check";
assert.ok(process.argv.length === (check ? 3 : 2), "Usage: node scripts/generate-flop-matchups.cjs [--check]");
const matches = generate();
const lines = matches.map(match => "  " + JSON.stringify(match, null, 1).replace(/\n\s*/g, " "));
const output = "// Generated by scripts/generate-flop-matchups.cjs (seed 0x464c4f50).\n" +
  "var FLOP_MATCHUPS = [\n" + lines.join(",\n") + "\n];\n";
const asset = path.join(__dirname, "..", "flop-matchups.js");
if (check) assert.ok(output === fs.readFileSync(asset, "utf8"), "Run the generator to refresh flop-matchups.js");
else fs.writeFileSync(asset, output);
console.log((check ? "Verified" : "Generated") + " " + matches.length + " matchups, " +
  matches.reduce((sum, match) => sum + match.runouts, 0) + " unordered runouts.");
