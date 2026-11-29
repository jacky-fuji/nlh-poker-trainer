"use strict";

// Chips are integers. One chip is the small blind, two chips are one BB.
var FreeEngine = (function () {
  const BB = 2, N = 6;
  const streets = ["preflop", "flop", "turn", "river"];
  const deck = [];
  const cardsByName = new Map();
  for (const [i, face] of Array.from("23456789TJQKA").entries()) {
    for (const [suit, mark] of Array.from("♠♥♦♣").entries()) {
      const name = face + mark;
      deck.push(name);
      cardsByName.set(name, {suit, bit: 1 << i});
    }
  }

  const straights = new Uint8Array(1 << 13);
  for (let mask = 0; mask < straights.length; mask++) {
    const runs = mask & (mask >> 1) & (mask >> 2) & (mask >> 3) & (mask >> 4);
    straights[mask] = runs ? 37 - Math.clz32(runs) : (mask & 0x100f) === 0x100f ? 5 : 0;
  }
  const high = mask => 33 - Math.clz32(mask);
  const without = (mask, rank) => mask & ~(1 << (rank - 2));

  function score(category, main, kickers = 0, count = 0) {
    let value = category << 20;
    let shift = 16;
    for (const rank of main) {
      value |= rank << shift;
      shift -= 4;
    }
    for (let i = 0; i < count; i++) {
      const rank = high(kickers);
      value |= rank << shift;
      shift -= 4;
      kickers = without(kickers, rank);
    }
    return value;
  }

  // Rank the best five cards. Categories 0..8 and kickers occupy successive
  // hexadecimal digits, so ordinary numeric comparison also handles ties.
  function rank(cards) {
    if (!Array.isArray(cards) || cards.length < 5 || cards.length > 7) throw RangeError("Expected 5–7 cards");
    const suits = [0, 0, 0, 0], suitCounts = [0, 0, 0, 0];
    let seen = 0, pairs = 0, trips = 0, quads = 0;
    for (const name of cards) {
      const card = cardsByName.get(name);
      if (!card || (suits[card.suit] & card.bit)) throw RangeError("Unknown or duplicate card");
      const {bit, suit} = card;
      quads |= trips & bit;
      trips |= pairs & bit;
      pairs |= seen & bit;
      seen |= bit;
      suits[suit] |= bit;
      suitCounts[suit]++;
    }
    const flushSuit = suitCounts.findIndex(n => n >= 5);
    const flush = flushSuit < 0 ? 0 : suits[flushSuit];
    if (straights[flush]) return score(8, [straights[flush]]);
    if (quads) return score(7, [high(quads)], seen ^ quads, 1);
    const trip = trips && high(trips);
    const otherPairs = trip && without(pairs, trip);
    if (otherPairs) return score(6, [trip, high(otherPairs)]);
    if (flush) return score(5, [], flush, 5);
    if (straights[seen]) return score(4, [straights[seen]]);
    if (trip) return score(3, [trip], without(seen, trip), 2);
    if (pairs) {
      const first = high(pairs);
      const second = without(pairs, first);
      if (second) return score(2, [first, high(second)], without(without(seen, first), high(second)), 1);
      return score(1, [first], without(seen, first), 3);
    }
    return score(0, [], seen, 5);
  }

  function shuffle(seed) {
    const cards = deck.slice();
    let state = seed;
    function next() {
      state = (state + 0x6d2b79f5) >>> 0;
      let n = Math.imul(state ^ state >>> 15, state | 1);
      n ^= n + Math.imul(n ^ n >>> 7, n | 61);
      return (n ^ n >>> 14) >>> 0;
    }
    for (let i = cards.length - 1; i > 0; i--) {
      const size = i + 1;
      const limit = 0x100000000 - 0x100000000 % size;
      let draw;
      do { draw = next(); } while (draw >= limit);
      const j = draw % size;
      [cards[i], cards[j]] = [cards[j], cards[i]];
    }
    return cards;
  }

  const six = () => Array(N).fill(0);
  const inHand = seat => !seat.folded && !seat.sittingOut;
  const canAct = seat => inHand(seat) && seat.stack > 0;
  function clockwise(after) {
    return Array.from({length: N}, (_, i) => (after + 1 + i) % N);
  }

  function pay(hand, seat, amount) {
    seat.stack -= amount;
    seat.streetBet += amount;
    seat.total += amount;
    seat.allIn = seat.stack === 0;
    hand.pot += amount;
  }

  // Archives rebuild the shoe and all automatic actions from this versioned
  // initial state. Keep the v1 shuffle, deal order, blinds and odd-chip rules stable.
  function newHand({button = 0, stacks = Array(N).fill(200), seed = Math.floor(Math.random() * 0x100000000),
                    number = 1, version = 1} = {}) {
    if (version !== 1 || !Number.isSafeInteger(number) || number < 1 || !Number.isInteger(button) || button < 0 || button >= N ||
        !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw RangeError("Invalid hand options");
    if (!Array.isArray(stacks) || stacks.length !== N ||
        !Array.from(stacks).every(n => Number.isSafeInteger(n) && n >= 0) ||
        !Number.isSafeInteger(stacks.reduce((a, b) => a + b, 0))) throw RangeError("Invalid six-seat stacks");
    const initial = {version, number, button, seed, stacks: stacks.slice()};
    const order = clockwise((button + N - 1) % N).filter(i => stacks[i] > 0);
    if (order.length < 2) throw RangeError("At least two funded seats are required");
    button = order[0];
    const positions = order.length === 2 ? ["BTN", "BB"] : ["BTN", "SB", "BB", ...["UTG", "MP", "CO"].slice(6 - order.length)];
    const sb = order.length === 2 ? button : order[1];
    const bb = order.length === 2 ? order[1] : order[2];
    const seats = stacks.map((stack, index) => ({
      index, pos: positions[order.indexOf(index)] || null, start: stack, stack,
      streetBet: 0, total: 0, folded: false, allIn: false, sittingOut: stack === 0, cards: []
    }));
    const hand = {initial, number, button, sb, bb, seats, deck: shuffle(seed), cursor: 0, board: [],
      street: "preflop", pot: 0, currentBet: BB, minRaise: BB, actedAt: Array(N).fill(null),
      actor: -1, done: false, actions: [], history: [], result: null};
    const dealOrder = clockwise(button).filter(i => !seats[i].sittingOut);
    for (let round = 0; round < 2; round++) {
      for (const i of dealOrder) seats[i].cards.push(hand.deck[hand.cursor++]);
    }
    for (const [i, blind, size] of [[sb, "SB", 1], [bb, "BB", BB]]) {
      const seat = seats[i], amount = Math.min(size, seat.stack);
      pay(hand, seat, amount);
      hand.history.push({type: "blind", blind, street: hand.street, seat: i, amount, to: seat.streetBet, allIn: seat.allIn});
    }
    advance(hand, bb);
    return hand;
  }

  function legal(hand) {
    if (hand.done) return {fold: false, check: false, call: 0, minTo: 0, maxTo: 0, raise: false};
    const seat = hand.seats[hand.actor];
    const others = hand.seats.filter(other => other.index !== seat.index && inHand(other));
    const otherActive = others.some(canAct);
    // A nominal full blind applies while two stacks can still bet. Against
    // only all-ins, the sole remaining player need only match actual chips.
    const price = otherActive ? hand.currentBet : Math.max(...others.map(other => other.streetBet));
    const call = Math.min(Math.max(0, price - seat.streetBet), seat.stack);
    const last = hand.actedAt[seat.index];
    const reopened = last === null || hand.currentBet - last >= hand.minRaise;
    const maxTo = seat.streetBet + seat.stack;
    const canCallMore = others.some(other => canAct(other) && other.streetBet + other.stack > hand.currentBet);
    const raise = canCallMore && reopened && maxTo > hand.currentBet;
    const minTo = raise ? Math.min(maxTo, hand.currentBet + hand.minRaise) : 0;
    return {fold: call > 0, check: call === 0, call, minTo, maxTo: raise ? maxTo : 0, raise};
  }

  function act(hand, action) {
    if (hand.done || !action || typeof action !== "object") throw RangeError("No legal action");
    const options = legal(hand), {type, to} = action;
    if (type === "raise") {
      if (!options.raise || !Number.isSafeInteger(to) || to < options.minTo || to > options.maxTo) {
        throw RangeError("Illegal raise-to amount");
      }
    } else if (!["fold", "check", "call"].includes(type) || !options[type] || to !== undefined) {
      throw RangeError("Illegal action");
    }
    const i = hand.actor, seat = hand.seats[i];
    const amount = type === "raise" ? to - seat.streetBet : type === "call" ? options.call : 0;
    const entry = {type, street: hand.street, seat: i, amount};
    if (type === "fold") seat.folded = true;
    if (amount) pay(hand, seat, amount);
    if (type === "raise") {
      entry.opening = hand.currentBet === 0;
      const increase = to - hand.currentBet;
      if (increase >= hand.minRaise) hand.minRaise = increase;
      hand.currentBet = to;
    }
    hand.actedAt[i] = hand.currentBet;
    hand.actions.push(type === "raise" ? {type, to} : {type});
    hand.history.push({...entry, to: seat.streetBet, allIn: seat.allIn});
    advance(hand, i);
    return hand;
  }

  function dealStreet(hand) {
    hand.street = streets[streets.indexOf(hand.street) + 1];
    hand.cursor++; // Burn a card before every community street.
    const count = hand.street === "flop" ? 3 : 1;
    const cards = hand.deck.slice(hand.cursor, hand.cursor + count);
    hand.cursor += count;
    hand.board.push(...cards);
    hand.history.push({type: "street", street: hand.street, seat: null, cards});
    for (const seat of hand.seats) seat.streetBet = 0;
    hand.actedAt.fill(null);
    hand.currentBet = 0;
    hand.minRaise = BB;
  }

  function advance(hand, after) {
    const live = hand.seats.filter(inHand);
    if (live.length === 1) return settle(hand, "fold");
    const active = live.filter(canAct);
    if (active.length >= 2) {
      const pending = clockwise(after).find(i => canAct(hand.seats[i]) &&
        (hand.actedAt[i] === null || hand.seats[i].streetBet < hand.currentBet));
      if (pending !== undefined) { hand.actor = pending; return; }
    } else if (active.length === 1 && live.some(seat => seat.streetBet > active[0].streetBet)) {
      hand.actor = active[0].index;
      return;
    }
    if (hand.street === "river") return settle(hand, "showdown");
    dealStreet(hand);
    advance(hand, hand.button);
  }

  function settle(hand, reason) {
    const {seats} = hand;
    const levels = [...new Set(seats.map(s => s.total))].filter(n => n > 0).sort((a, b) => a - b);
    const payouts = six(), refunds = six(), pots = [];
    let previous = 0;
    for (const level of levels) {
      const paid = seats.filter(s => s.total >= level);
      const amount = (level - previous) * paid.length;
      previous = level;
      if (paid.length === 1) {
        refunds[paid[0].index] += amount;
        continue;
      }
      const eligible = paid.filter(inHand).map(seat => seat.index);
      // Folded contributions can create extra levels with identical eligible
      // winners. Combine them before splitting to award odd chips only once.
      const last = pots.at(-1);
      if (last && last.eligible.length === eligible.length) last.amount += amount;
      else pots.push({amount, eligible});
    }
    const ranks = seats.map(s => reason === "showdown" && inHand(s) ? rank(s.cards.concat(hand.board)) : 0);
    const leftOfButton = clockwise(hand.button);
    for (const pot of pots) {
      const best = Math.max(...pot.eligible.map(i => ranks[i]));
      pot.winners = leftOfButton.filter(i => pot.eligible.includes(i) && ranks[i] === best);
      if (!pot.winners.length) throw Error("Pot has no eligible winner");
      pot.awards = six();
      const share = Math.floor(pot.amount / pot.winners.length);
      const odd = pot.amount % pot.winners.length;
      pot.winners.forEach((i, order) => {
        pot.awards[i] = share + Number(order < odd);
        payouts[i] += pot.awards[i];
      });
    }
    for (const [type, amounts] of [["refund", refunds], ["award", payouts]]) {
      for (const seat of seats) {
        const amount = amounts[seat.index];
        if (amount) {
          seat.stack += amount;
          hand.history.push({type, street: hand.street, seat: seat.index, amount});
        }
      }
    }
    for (const seat of seats) seat.allIn = inHand(seat) && seat.stack === 0;
    hand.result = {reason, pot: pots.reduce((sum, pot) => sum + pot.amount, 0), pots, payouts, refunds};
    hand.actor = -1;
    hand.pot = 0;
    hand.done = true;
  }

  function view(hand, viewer = 0) {
    if (!Number.isInteger(viewer) || viewer < 0 || viewer >= N) throw RangeError("Invalid viewer");
    const {number, button, sb, bb, actor, street, done, pot, currentBet, minRaise, result} = hand;
    const showdown = done && result.reason === "showdown";
    const seats = hand.seats.map(seat => ({...seat,
      cards: seat.index === viewer || (showdown && inHand(seat)) ? seat.cards.slice() : []}));
    return {number, button, sb, bb, actor, street, done, pot, currentBet, minRaise,
      board: hand.board.slice(), seats, legal: legal(hand),
      history: hand.history.map(event => event.cards ? {...event, cards: event.cards.slice()} : {...event}),
      result: result && {...result, payouts: result.payouts.slice(), refunds: result.refunds.slice(),
        pots: result.pots.map(p => ({amount: p.amount, eligible: p.eligible.slice(),
          winners: p.winners.slice(), awards: p.awards.slice()}))}};
  }

  function replay(initial, actions = []) {
    if (!initial || !Number.isInteger(initial.seed)) throw RangeError("Replay requires the original deal seed");
    if (!Array.isArray(actions)) throw TypeError("Expected an action list");
    const hand = newHand(initial);
    for (const action of actions) act(hand, action);
    return hand;
  }

  return {newHand, legal, act, view, replay, rank};
})();

if (typeof module !== "undefined" && module.exports) module.exports = FreeEngine;
