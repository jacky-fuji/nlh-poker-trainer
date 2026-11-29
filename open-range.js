'use strict';

/* Open-range aggregation for free play. Every recorded hand keeps its
 * initial deal (button, seed, stacks) and its full action list, so the
 * hero's first preflop decision can be reconstructed exactly. This module
 * keeps only the first-in spots: hands where nobody had voluntarily
 * entered the pot before the hero's first decision. Stack sizes are NOT
 * filtered (the user chose breadth over the review's 100 BB scope), so
 * the Sharkling 6-max RFI chart — a 100 BB reference — is overlaid as a
 * reference, never as a grade. */
var OpenRange = (function () {
  const POSITIONS = ['UTG', 'MP', 'CO', 'BTN', 'SB'];
  const hero = 0;

  function engineFor(options) {
    return options.engine || (typeof FreeEngine !== 'undefined' ? FreeEngine : require('./free-play-engine.js'));
  }

  function handClass(cards) {
    const order = 'AKQJT98765432';
    const [first, second] = cards;
    const a = first[0], b = second[0];
    if (a === b) return a + b;
    return (order.indexOf(a) < order.indexOf(b) ? a + b : b + a) + (first.slice(1) === second.slice(1) ? 's' : 'o');
  }

  function chartFrequency(row, hk) {
    if (!row) return null;
    const frequency = Object.hasOwn(row, hk) ? row[hk] : 0;
    return Number.isFinite(frequency) && frequency >= 0 && frequency <= 1 ? frequency : null;
  }

  function emptyPosition() {
    return {opportunities:0, raises:0, calls:0, folds:0, expected:0, cells:{}};
  }

  /* Returns {position, handClass, action} for a first-in spot, {notFirstIn}
   * when someone entered the pot before the hero, or null when the hero
   * never faced a first preflop decision (BB walk, sitting out, bad data). */
  function firstInSpot(engine, record) {
    if (!record || !record.initial || !Array.isArray(record.actions)) return null;
    const current = engine.newHand(record.initial);
    const me = current.seats[hero];
    if (!me || me.sittingOut || !me.pos || !Array.isArray(me.cards) || me.cards.length !== 2) return null;
    let voluntary = false;
    for (const action of record.actions) {
      if (current.street !== 'preflop') return null;
      if (current.actor === hero) {
        if (voluntary) return {notFirstIn:true};
        return {position:me.pos, handClass:handClass(me.cards), action:action.type};
      }
      if (action.type === 'call' || action.type === 'raise') voluntary = true;
      engine.act(current, action);
    }
    return null;
  }

  function analyze(records, options = {}) {
    const engine = engineFor(options);
    const table = options.rfiTable || {};
    const positions = {};
    for (const pos of POSITIONS) positions[pos] = emptyPosition();
    const result = {positions, totalHands:0, counted:0, notFirstIn:0, noSpot:0};
    for (const record of records || []) {
      result.totalHands++;
      let spot = null;
      try { spot = firstInSpot(engine, record); } catch { spot = null; }
      if (!spot) { result.noSpot++; continue; }
      if (spot.notFirstIn) { result.notFirstIn++; continue; }
      const agg = positions[spot.position];
      if (!agg) { result.noSpot++; continue; }
      const cell = agg.cells[spot.handClass] || (agg.cells[spot.handClass] = {n:0, raise:0, call:0, fold:0});
      cell.n++;
      agg.opportunities++;
      if (spot.action === 'raise') { cell.raise++; agg.raises++; }
      else if (spot.action === 'call') { cell.call++; agg.calls++; }
      else { cell.fold++; agg.folds++; }
      const freq = chartFrequency(table[spot.position], spot.handClass);
      if (freq !== null) agg.expected += freq;
      result.counted++;
    }
    return result;
  }

  return {analyze, handClass, POSITIONS};
})();

if (typeof module !== 'undefined' && module.exports) module.exports = OpenRange;
