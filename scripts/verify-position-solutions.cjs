// Independent audit of the two-player flop check/jam tree. No solver code is imported.
// Run with node scripts/verify-position-solutions.cjs from a checkout with the model asset.
'use strict';

const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {enumerateShowdown} = require('./verify-equity.cjs');

const potBB = 12;
const eligibleReach = 1e-8;
const gradeTolerance = 1e-6; // EV in starting pots
const solverTolerance = 1e-8;
const tree = {
  bbOpen: {seat: 'BB', path: [], next: ['btnAfterCheck', 'btnVsJam']},
  btnAfterCheck: {seat: 'BTN', path: [['bbOpen', 0]], next: ['checkdown', 'bbVsJam']},
  btnVsJam: {seat: 'BTN', path: [['bbOpen', 1]], next: ['BB', 'called']},
  bbVsJam: {seat: 'BB', path: [['bbOpen', 0], ['btnAfterCheck', 1]], next: ['BTN', 'called']}
};

function close(actual, expected, tolerance, label) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
    label + ': expected ' + expected + ', got ' + actual);
}

function productPrior(bbWeights, btnWeights, shares) {
  const deals = [];
  let total = 0;
  for (const [BB, row] of shares.entries()) {
    for (const [BTN, eqBB] of row.entries()) {
      if (eqBB === null) continue;
      const mass = bbWeights[BB] * btnWeights[BTN];
      deals.push({BB, BTN, eqBB, mass});
      total += mass;
    }
  }
  assert.ok(total > 0, 'no compatible private hands');
  for (const deal of deals) deal.mass /= total;
  return deals;
}

function cardKey(cards) { return Array.from(cards).sort().join(' '); }

function enumerateBoard(board, report) {
  assert.equal(board.board.length, 3);
  assert.equal(new Set(board.board).size, 3);
  for (const seat of ['BB', 'BTN']) {
    const seen = new Set();
    for (const {cards, weight} of board.ranges[seat]) {
      assert.equal(cards.length, 2);
      assert.equal(new Set([...board.board, ...cards]).size, 5, board.id + ' public card collision');
      assert.ok([...cards, ...board.board].every(c => /^[2-9TJQKA][♠♥♦♣]$/u.test(c)));
      assert.ok(Number.isSafeInteger(weight) && weight > 0);
      const key = cardKey(cards);
      assert.ok(!seen.has(key), board.id + ' duplicate combo ' + key);
      seen.add(key);
    }
    assert.ok(seen.size > 1, board.id + ' ' + seat + ' needs a range');
  }
  const {BB, BTN} = board.ranges;
  assert.equal(board.bbHalfPots.length, BB.length);
  const shares = BB.map((bb, i) => {
    const stored = board.bbHalfPots[i];
    assert.equal(stored.length, BTN.length);
    return BTN.map((btn, j) => {
      const label = board.id + ' BB ' + cardKey(bb.cards) + ' vs BTN ' + cardKey(btn.cards);
      if (bb.cards.some(card => btn.cards.includes(card))) {
        assert.equal(stored[j], null, 'blocked matchup ' + label);
        report.blocked++;
        return null;
      }
      const {wins, ties2, ties3, runouts} = enumerateShowdown(bb.cards, board.board, [btn.cards]);
      assert.equal(runouts, 990, label);
      assert.equal(ties3, 0);
      const halfPots = 2 * wins + ties2;
      assert.equal(stored[j], halfPots, 'showdown counts ' + label);
      report.pairs++;
      report.runouts += runouts;
      report.splitRunouts += ties2;
      return halfPots / (2 * runouts);
    });
  });
  return productPrior(BB.map(hand => hand.weight), BTN.map(hand => hand.weight), shares);
}

function equity(deal, seat) { return seat === 'BB' ? deal.eqBB : 1 - deal.eqBB; }

// Branch by an observed action. A given hand can choose that action at a
// different rate from its neighbors, changing the posterior at the next node.
function observe(deals, policy, name, action) {
  const {seat} = tree[name];
  return deals.map(deal => {
    const p = policy[name][deal[seat]].p;
    return {...deal, mass: deal.mass * (action === 1 ? p : 1 - p)};
  }).filter(deal => deal.mass > 0);
}

// Deals at entry all have the SAME focal hand. The optimal choice is made
// after summing across possible opponents, retaining only public observations.
function value(deals, policy, spr, focal, name, optimal) {
  if (deals.length === 0) return 0;
  const node = tree[name];
  if (!node) {
    let total = 0;
    for (const deal of deals) {
      let amount;
      if (name === 'checkdown') amount = equity(deal, focal);
      else if (name === 'called') amount = (1 + 2 * spr) * equity(deal, focal) - spr;
      else amount = Number(name === focal); // unsurpassed jam wins the existing pot
      total += deal.mass * amount;
    }
    return total;
  }
  if (node.seat !== focal) {
    return node.next.reduce((sum, child, action) =>
      sum + value(observe(deals, policy, name, action), policy, spr, focal, child, optimal), 0);
  }
  const [first, second] = node.next.map(child => value(deals, policy, spr, focal, child, optimal));
  if (optimal) return Math.max(first, second);
  const p = policy[name][deals[0][focal]].p;
  return (1 - p) * first + p * second;
}

function informationSet(prior, policy, spr, name, hand) {
  const node = tree[name];
  let deals = prior.filter(deal => deal[node.seat] === hand);
  for (const [parent, action] of node.path) deals = observe(deals, policy, parent, action);
  const reach = deals.reduce((sum, deal) => sum + deal.mass, 0);
  if (reach === 0) return {reach, eq: null, ev: null};
  const eq = deals.reduce((sum, deal) => sum + deal.mass * equity(deal, node.seat), 0) / reach;
  // When comparing BB's initial check with a jam, BB can still best-respond
  // if BTN jams later, including after an otherwise off-path initial check.
  const ev = node.next.map(child => value(deals, policy, spr, node.seat, child, true) / reach);
  return {reach, eq, ev};
}

function rootValue(prior, policy, spr, seat, optimal) {
  const individual = new Map();
  for (const deal of prior) {
    if (!individual.has(deal[seat])) individual.set(deal[seat], []);
    individual.get(deal[seat]).push(deal);
  }
  let total = 0;
  for (const deals of individual.values()) total += value(deals, policy, spr, seat, 'bbOpen', optimal);
  return total;
}

function checkAnalyticGames() {
  const p = (...rates) => rates.map(p => ({p}));
  // The first BB type blocks BTN type 0. Legal product weights are 1,6,2.
  const prior = productPrior([1, 2], [3, 1], [[null, 0.5], [1, 0]]);
  const policy = {bbOpen: p(0.5, 0.25), btnAfterCheck: p(0, 1), btnVsJam: p(0, 1), bbVsJam: p(0, 1)};
  const response = informationSet(prior, policy, 1, 'btnVsJam', 1);
  close(response.reach, 1 / 9, 1e-12, 'blocker-adjusted jam reach');
  close(response.eq, 0.75, 1e-12, 'equally likely BB types after this jam');
  close(response.ev[1], 1.25, 1e-12, 'conditional value of calling');
  close(rootValue(prior, policy, 1, 'BB', false), 17 / 36, 1e-12, 'profile BB');
  close(rootValue(prior, policy, 1, 'BB', true), 13 / 18, 1e-12, 'best response BB');
  close(rootValue(prior, policy, 1, 'BTN', true), 19 / 36, 1e-12, 'best response BTN');
  // Opponents with 0% and 100% equity both jam. Hero cannot condition
  // their response on which one the opponent holds. Calling is worth 0.5.
  const hidden = productPrior([1], [1, 1], [[0, 1]]);
  const bothJam = {bbOpen: p(0), btnAfterCheck: p(1, 1), btnVsJam: p(1, 1), bbVsJam: p(0)};
  const root = informationSet(hidden, bothJam, 1, 'bbOpen', 0);
  close(root.ev[0], 0.5, 1e-12, 'best hidden-information continuation');
  close(root.ev[1], 0.5, 1e-12, 'equal initial actions');
  assert.equal(informationSet(hidden, bothJam, 1, 'btnVsJam', 0).ev, null);
}

function checkModel(board, prior, model, report) {
  const {policy, spr} = model;
  const label = board.id + ' SPR ' + spr;
  for (const [name, node] of Object.entries(tree)) {
    assert.equal(policy[name].length, board.ranges[node.seat].length, label + ' policy length');
    for (const row of policy[name]) assert.ok(Number.isFinite(row.p) && row.p >= 0 && row.p <= 1, label + ' probability');
  }
  const mass = name => policy[name].reduce((sum, row) => sum + row.reach, 0);
  close(mass('bbOpen'), 1, 1e-10, label + ' initial private types');
  close(mass('btnAfterCheck') + mass('btnVsJam'), 1, 1e-10, label + ' first public action');
  close(mass('bbVsJam'), policy.btnAfterCheck.reduce((sum, row) => sum + row.reach * row.p, 0),
    1e-10, label + ' response after BTN jams');
  const values = {}, improvements = {};
  for (const seat of ['BB', 'BTN']) {
    const profile = rootValue(prior, policy, spr, seat, false);
    const response = rootValue(prior, policy, spr, seat, true);
    values[seat] = profile;
    improvements[seat] = response - profile;
    assert.ok(improvements[seat] >= -1e-12, label + ' best response must include the profile');
  }
  close(values.BB + values.BTN, 1, 1e-12, label + ' constant-sum payoff');
  close(model.valueBB, values.BB, solverTolerance, label + ' BB profile value');
  const gap = improvements.BB + improvements.BTN;
  assert.ok(gap < solverTolerance, label + ' best-response gap ' + gap);
  report.maxGap = Math.max(report.maxGap, gap);
  for (const seat of ['BB', 'BTN']) report.maxGain[seat] = Math.max(report.maxGain[seat], improvements[seat]);

  for (const [name, node] of Object.entries(tree)) {
    for (const [hand, row] of policy[name].entries()) {
      const {reach, eq, ev} = informationSet(prior, policy, spr, name, hand);
      const cards = cardKey(board.ranges[node.seat][hand].cards);
      const where = label + ' ' + name + ' ' + cards;
      close(row.reach, reach, 1e-10, where + ' joint reach');
      report.maxReachError = Math.max(report.maxReachError, Math.abs(row.reach - reach));
      report.rows++;
      if (reach <= 1e-12) {
        assert.equal(row.eq, null, where + ' off-path equity');
        assert.equal(row.ev, null, where + ' off-path value');
        if (reach === 0) report.offPath++;
        continue;
      }
      report.minReach = Math.min(report.minReach, reach);
      close(row.eq, eq, solverTolerance, where + ' posterior equity');
      report.maxEquityError = Math.max(report.maxEquityError, Math.abs(row.eq - eq));
      assert.equal(row.ev.length, 2, where + ' action values');
      for (const [i, expected] of ev.entries()) {
        close(row.ev[i], expected, solverTolerance, where + ' action ' + i);
        report.maxEvError = Math.max(report.maxEvError, Math.abs(row.ev[i] - expected));
      }
      if (reach <= eligibleReach) continue;
      report.eligible++;
      const best = Math.max(...ev);
      const accepted = ev.map(v => best - v <= gradeTolerance);
      assert.deepEqual(Array.from(row.ev, v => Math.max(...row.ev) - v <= gradeTolerance), accepted, where + ' grading margin');
      const played = [1 - row.p, row.p];
      for (const [i, weight] of played.entries()) {
        if (weight > 1e-8) {
          const regret = best - ev[i];
          report.maxLocalRegret = Math.max(report.maxLocalRegret, regret);
          assert.ok(regret < solverTolerance, where + ' positive-probability action loses ' + regret);
        }
      }
      if (accepted[0] && accepted[1]) {
        report.ties++;
        if (played.every(p => p > 1e-8)) report.mixed++;
      } else {
        const action = Number(accepted[1]);
        const byDepth = board.id + '/' + name + '/' + cards;
        if (!report.depth.has(byDepth)) report.depth.set(byDepth, new Set());
        report.depth.get(byDepth).add(action);
        const family = name === 'bbOpen' || name === 'btnAfterCheck' ? 'open' : 'vsJam';
        const byRole = board.id + '/' + spr + '/' + family + '/' + cards;
        if (!report.role.has(byRole)) report.role.set(byRole, {});
        report.role.get(byRole)[node.seat] = action;
      }
    }
  }
}

function main() {
  checkAnalyticGames();
  const file = path.join(__dirname, '..', 'position-solutions.js');
  const data = {};
  vm.runInNewContext(readFileSync(file, 'utf8'), data, {filename: file});
  const boards = data.POSITION_SOLUTIONS;
  assert.ok(Array.isArray(boards) && boards.length >= 6, 'position solution boards');
  assert.equal(new Set(boards.map(b => cardKey(b.board))).size, boards.length, 'unique boards');
  assert.equal(new Set(boards.map(b => b.id)).size, boards.length, 'unique board IDs');
  const report = {
    pairs: 0, blocked: 0, runouts: 0, splitRunouts: 0, maxGap: 0, maxGain: {BB: 0, BTN: 0}, minReach: 1,
    maxReachError: 0, maxEquityError: 0, maxEvError: 0,
    maxLocalRegret: 0, rows: 0, eligible: 0, offPath: 0, ties: 0, mixed: 0, depth: new Map(), role: new Map()
  };
  for (const board of boards) {
    const prior = enumerateBoard(board, report);
    assert.deepEqual(Array.from(board.models, m => m.spr).sort((a, b) => a - b), [1, 4, 8]);
    for (const model of board.models) checkModel(board, prior, model, report);
  }
  const depthChanges = [...report.depth.values()].filter(actions => actions.size > 1).length;
  const roleChanges = [...report.role.values()].filter(({BB, BTN}) => BB !== undefined && BTN !== undefined && BB !== BTN).length;
  assert.ok(report.blocked > 0 && report.splitRunouts > 0 && report.offPath > 0 && report.mixed > 0);
  assert.ok(depthChanges > 0, 'no strict depth-dependent decision for a matched hand and node');
  assert.ok(roleChanges > 0, 'no strict role-dependent decision for a matched hand, board and SPR');
  console.log(boards.length + ' boards at SPR 1/4/8: ' + report.pairs + ' compatible private pairs, ' +
    report.blocked + ' blocked, ' + report.runouts + ' legal runouts including ' + report.splitRunouts + ' split pots.');
  const filtered = report.rows - report.eligible - report.offPath;
  console.log(report.rows + ' private/public decisions: ' + report.eligible + ' eligible, ' + report.offPath +
    ' unreachable, ' + filtered + ' further filtered. Minimum positive modeled joint reach ' + report.minReach.toExponential(4) + '.');
  console.log('Maximum absolute errors: joint reach ' + report.maxReachError.toExponential(4) + ', posterior equity ' +
    report.maxEquityError.toExponential(4) + ', conditional action EV ' + report.maxEvError.toExponential(4) + ' starting pots.');
  console.log(report.ties + ' EV ties within grading tolerance, including ' + report.mixed + ' genuinely mixed decisions. ' +
    depthChanges + ' matched hand/nodes change strict best action with depth; ' + roleChanges + ' matched role contexts differ.');
  console.log('Maximum improvement by one seat (BB units): BB ' + (potBB * report.maxGain.BB).toExponential(4) +
    ', BTN ' + (potBB * report.maxGain.BTN).toExponential(4) + '. Worst sum of best-response gains ' +
    report.maxGap.toExponential(4) + ' starting pots = ' + (potBB * report.maxGap).toExponential(4) + ' BB.');
  console.log('Maximum loss among played actions at eligible decisions ' + report.maxLocalRegret.toExponential(4) +
    ' starting pots. All comparisons address this restricted flop tree.');
}

main();
