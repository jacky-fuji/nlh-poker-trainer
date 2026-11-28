'use strict';

const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const analysis = require('../stats-analysis.js');

const seats = {
  '6max': ['UTG', 'MP', 'CO', 'BTN', 'SB'],
  '9max': ['UTG', 'UTG+1', 'MP', 'MP+1', 'HJ', 'CO', 'BTN', 'SB']
};
const deals = ['random', 'cycle', 'review'];
const ranks = 'AKQJT98765432';
const handKeys = [];
for (let i = 0; i < ranks.length; i++) {
  handKeys.push(ranks[i] + ranks[i]);
  for (const low of ranks.slice(i + 1)) handKeys.push(ranks[i] + low + 's', ranks[i] + low + 'o');
}
const clone = data => JSON.parse(JSON.stringify(data));
const baseRfi = {kind: 'rfi', format: '6max', deal: 'random', pos: 'BTN', hk: '87s'};
const baseFlop = {kind: 'flop', format: '6max'};
const count = (records, predicate) => records.filter(predicate).length;
const sum = numbers => numbers.reduce((a, b) => a + b, 0);

function close(actual, expected) {
  const tolerance = 128 * Number.EPSILON * Math.max(1, Math.abs(expected));
  assert.ok(Math.abs(actual - expected) <= tolerance, actual + ' vs ' + expected);
}

function chartIndex(hk) {
  const high = ranks.indexOf(hk[0]);
  const low = ranks.indexOf(hk[1]);
  return hk.endsWith('o') ? low * 13 + high : high * 13 + low;
}

// Independent event-log oracle: a chart accepts every choice with positive
// frequency. Only unsupported choices have an error direction.
function errorCategory({action, raiseFreq}) {
  if (action === 'raise') return raiseFreq > 0 ? null : 'outside';
  if (action === 'fold' || action === 'nonraise') return raiseFreq < 1 ? null : 'missed';
  return 'other';
}

function rfiCounts(log) {
  const errors = log.map(errorCategory);
  const mixed = log.filter(e => !errorCategory(e) && e.raiseFreq !== 0 && e.raiseFreq !== 1);
  return {
    total: log.length, wrong: errors.filter(Boolean).length,
    outside: count(errors, s => s === 'outside'), missed: count(errors, s => s === 'missed'),
    other: count(errors, s => s === 'other'), never: count(log, e => e.raiseFreq === 0),
    always: count(log, e => e.raiseFreq === 1),
    mixed: {total: mixed.length, raises: count(mixed, e => e.action === 'raise'), expected: sum(mixed.map(e => e.raiseFreq))}
  };
}

function assertRfiCounts(actual, expected) {
  close(actual.mixed.expected, expected.mixed.expected);
  assert.deepEqual({...actual, mixed: {...actual.mixed, expected: 0}}, {...expected, mixed: {...expected.mixed, expected: 0}});
}

function groupBy(records, keyFor) {
  const groups = new Map();
  for (const entry of records) {
    const key = keyFor(entry);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
  }
  return groups;
}

function observedHands(log) {
  const byHand = groupBy(log, e => e.hk);
  return [...byHand].sort(([a], [b]) => chartIndex(a) - chartIndex(b)).map(([hk, records]) => {
    const {total, wrong, outside, missed, other} = rfiCounts(records);
    return {hk, total, wrong, outside, missed, other};
  });
}

function expectedReview(log, format, category) {
  const errors = log.filter(e => category === 'wrong' ? Boolean(errorCategory(e)) : errorCategory(e) === category);
  const groups = groupBy(errors, e => e.pos + '/' + e.hk);
  return [...groups.values()].sort((a, b) => b.length - a.length ||
    seats[format].indexOf(a[0].pos) - seats[format].indexOf(b[0].pos) || chartIndex(a[0].hk) - chartIndex(b[0].hk))
    .slice(0, 30).map(([{pos, hk}]) => ({format, pos, hk}));
}

function flopCounts(log) {
  const losses = log.map(e => {
    const chosen = e.action === 'call' ? e.callEV : 0;
    return {action: e.action, loss: Math.max(e.callEV, 0) - chosen};
  });
  const over = losses.filter(e => e.action === 'call' && e.loss > 0);
  const missed = losses.filter(e => e.action === 'fold' && e.loss > 0);
  return {
    total: log.length, wrong: over.length + missed.length, overcalls: over.length, missedCalls: missed.length,
    lossBB: sum(losses.map(e => e.loss)), overcallLossBB: sum(over.map(e => e.loss)),
    missedCallLossBB: sum(missed.map(e => e.loss))
  };
}

test('the browser global works without CommonJS and empty summaries have the actual opening positions', () => {
  const browser = vm.createContext({});
  const file = require.resolve('../stats-analysis.js');
  vm.runInContext(readFileSync(file, 'utf8'), browser, {filename: file});
  const api = browser.PracticeAnalysis;
  const state = api.empty();
  for (const [format, positions] of Object.entries(seats)) {
    for (const deal of deals) {
      const {positions: actual, ...totals} = clone(api.rfiSummary(state, format, deal));
      assert.deepEqual(actual.map(p => p.pos), positions);
      assert.deepEqual(totals, rfiCounts([]));
      for (const p of actual) assert.deepEqual(p, {pos: p.pos, ...rfiCounts([])});
      assert.deepEqual(clone(api.rfiHands(state, format, deal)), []);
      assert.deepEqual(clone(api.reviewItems(state, format, deal, 'BTN')), []);
    }
    assert.deepEqual(clone(api.flopSummary(state, format)), flopCounts([]));
  }
  assert.equal(api.record(state, {...baseRfi, action: 'raise', raiseFreq: 0.5}), true);
  assert.deepEqual(analysis.restore(state), clone(state));
});

test('chart edits for the same hand preserve the frequency actually graded, SB declines and unsupported actions', () => {
  const state = analysis.empty();
  const answers = [[0, 'raise'], [0, 'fold'], [0, 'call'], [1, 'raise'], [1, 'fold'], [1, 'allin'],
    [0.5, 'raise'], [0.5, 'fold'], [0.2, 'fold'], [1 / 3, 'call'], [0.00001, 'raise']];
  for (const [raiseFreq, action] of answers) analysis.record(state, {...baseRfi, raiseFreq, action});
  const summary = analysis.rfiSummary(state, '6max', 'random');
  assertRfiCounts(summary.positions.find(p => p.pos === 'BTN'), {
    pos: 'BTN', total: 11, wrong: 5, outside: 1, missed: 1, other: 3, never: 3, always: 3,
    mixed: {total: 4, raises: 2, expected: 1.20001}
  });
  for (const raiseFreq of [0, 1, 0.55]) {
    analysis.record(state, {...baseRfi, pos: 'SB', hk: 'AA', raiseFreq, action: 'nonraise'});
  }
  assertRfiCounts(analysis.rfiSummary(state, '6max', 'random').positions.at(-1), {
    pos: 'SB', total: 3, wrong: 1, outside: 0, missed: 1, other: 0, never: 1, always: 1,
    mixed: {total: 1, raises: 0, expected: 0.55}
  });
  assert.equal(analysis.rfiSummary(state, '6max', 'cycle').total, 0);
  assert.equal(analysis.rfiSummary(state, '6max', 'review').total, 0);
  assert.equal(analysis.rfiSummary(state, '9max', 'random').total, 0);
  for (const [hk, raiseFreq] of [['22', Number.MIN_VALUE], ['AA', 1 - Number.EPSILON / 2]]) {
    for (let i = 0; i < 257; i++) analysis.record(state, {...baseRfi, hk, raiseFreq, action: 'raise'});
  }
  assert.deepEqual(analysis.restore(clone(state)), state);
});

test('fold EV is zero, ties have zero loss and rounding never enters the calculation', () => {
  const state = analysis.empty();
  const log = [];
  for (const callEV of [-7 - 1 / 17, -1e-9, -0, 0, 1e-9, 3 + 1 / 19]) {
    for (const action of ['call', 'fold']) {
      const entry = {...baseFlop, action, callEV};
      assert.equal(analysis.record(state, entry), true);
      log.push(entry);
    }
  }
  assert.deepEqual(analysis.flopSummary(state, '6max'), flopCounts(log));
  assert.equal(analysis.flopSummary(state, '9max').total, 0);
  assert.deepEqual(analysis.flopSummary(analysis.restore(clone(state)), '6max'), analysis.flopSummary(state, '6max'));
});

test('10,023 seeded RFI answers and 1,202 flop decisions agree with filtering individual observations', t => {
  let seed = 202612;
  function next() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  }
  const pick = items => items[Math.floor(next() * items.length)];
  const frequencies = [0, 0, 0, 1, 1, 1, 0.005, 0.25, 0.4999, 0.5, 2 / 3, 0.99];
  let data = analysis.empty();
  const rfi = [];
  const flop = [];
  for (const [format, positions] of Object.entries(seats)) {
    for (const deal of deals) {
      for (const pos of positions) {
        const actions = format === '6max' && pos === 'SB' ? ['raise', 'nonraise'] : ['raise', 'fold', 'allin', 'call'];
        for (let i = 0; i < 257; i++) {
          const entry = {kind: 'rfi', format, deal, pos, hk: pick(handKeys), action: pick(actions), raiseFreq: pick(frequencies)};
          rfi.push(entry);
          assert.equal(analysis.record(data, entry), true);
        }
      }
      // Continue after a JSON serialization/reload partway through each format.
      data = analysis.restore(clone(data));
    }
    for (let i = 0; i < 601; i++) {
      const callEV = i % 7 ? (next() - 0.5) * 39.5 : 0;
      const entry = {kind: 'flop', format, action: pick(['fold', 'call']), callEV};
      flop.push(entry);
      assert.equal(analysis.record(data, entry), true);
    }
  }
  for (const [format, positions] of Object.entries(seats)) {
    for (const deal of deals) {
      const log = rfi.filter(e => e.format === format && e.deal === deal);
      const {positions: rows, ...totals} = analysis.rfiSummary(data, format, deal);
      assert.deepEqual(rows.map(p => p.pos), positions);
      assertRfiCounts(totals, rfiCounts(log));
      for (const pos of [null, ...positions]) {
        const selected = pos ? log.filter(e => e.pos === pos) : log;
        if (pos) assertRfiCounts(rows.find(p => p.pos === pos), {pos, ...rfiCounts(selected)});
        assert.deepEqual(analysis.rfiHands(data, format, deal, pos), observedHands(selected));
        for (const category of ['wrong', 'outside', 'missed', 'other']) {
          assert.deepEqual(analysis.reviewItems(data, format, deal, pos, category), expectedReview(selected, format, category));
        }
      }
    }
    const actual = analysis.flopSummary(data, format);
    const expected = flopCounts(flop.filter(e => e.format === format));
    for (const key of Object.keys(expected)) {
      if (key.endsWith('BB')) close(actual[key], expected[key]);
      else assert.equal(actual[key], expected[key]);
    }
  }
  assert.equal(rfi.length, 10023);
  assert.equal(flop.length, 1202);
  t.diagnostic('257 RFI responses per seat × deal, 601 flop responses per format. Both formats, all three dealing modes, full precision.');
});

test('review retains actual format, position and hand, ranking selected mistakes before applying the limit', () => {
  const data = analysis.empty();
  const log = [];
  function add(pos, hk, action, raiseFreq, n) {
    for (let i = 0; i < n; i++) {
      const entry = {...baseRfi, format: '9max', pos, hk, action, raiseFreq};
      log.push(entry);
      analysis.record(data, entry);
    }
  }
  for (const hk of handKeys.slice(0, 39)) add('UTG+1', hk, 'raise', 0, 1);
  add('UTG+1', 'AKs', 'fold', 1, 7);
  add('UTG+1', 'AKs', 'call', 0.5, 4);
  add('HJ', 'AKs', 'allin', 0, 15);
  add('BTN', '22', 'raise', 0, 4);
  add('BTN', 'QJo', 'raise', 1, 21);
  const totalReview = analysis.reviewItems(data, '9max', 'random', 'all', 'all');
  assert.equal(totalReview.length, 30);
  assert.deepEqual(totalReview, expectedReview(log, '9max', 'wrong'));
  assert.deepEqual(totalReview.slice(0, 3).map(e => e.pos), ['HJ', 'UTG+1', 'BTN']);
  assert.deepEqual(analysis.reviewItems(data, '9max', 'random', null, 'missed'), [{format: '9max', pos: 'UTG+1', hk: 'AKs'}]);
  assert.deepEqual(analysis.reviewItems(data, '9max', 'random', 'HJ', 'outside'), []);
  assert.ok(analysis.rfiHands(data, '9max', 'random', 'BTN').some(r => r.hk === 'QJo' && r.total === 21 && r.wrong === 0));
  assert.ok(!totalReview.some(item => item.hk === 'QJo'));
});

test('invalid events and ineligible modes never change analysis or create empty buckets', () => {
  const state = analysis.empty();
  const valid = {...baseRfi, action: 'raise', raiseFreq: 1};
  const malformed = [
    null, [], {}, {...valid, kind: 'compare'}, {...valid, format: 'heads-up'}, {...valid, format: '__proto__'},
    {...valid, format: {toString: null}}, {...valid, deal: 'all'}, {...valid, pos: 'BB'}, {...valid, pos: 'MP+1'},
    {...valid, deal: 'constructor'}, {...valid, pos: ['UTG']}, {...valid, action: 'check'}, {...valid, action: 'toString'},
    ...['AS', 'KAs', 'AAs', 'AK', '22o', 'AKs ', 'A10s', 'constructor', null].map(hk => ({...valid, hk})),
    ...[NaN, -Infinity, -0.01, 1.01, '0.5', null, undefined].map(raiseFreq => ({...valid, raiseFreq})),
    ...['raise', 'allin', 'size', ''].map(action => ({...baseFlop, action, callEV: -2})),
    ...[Infinity, NaN, '1', undefined, null].map(callEV => ({...baseFlop, action: 'fold', callEV}))
  ];
  for (const entry of malformed) assert.equal(analysis.record(state, entry), false);
  assert.deepEqual(state, analysis.empty());
  assert.equal(analysis.record(null, valid), false);
  assert.equal(analysis.record({}, valid), false);
  assert.equal(analysis.record(state, valid), true);
  for (const bad of ['BB', '__proto__', 'UTG+1', {}]) {
    assert.deepEqual(analysis.rfiHands(state, '6max', 'random', bad), []);
    assert.deepEqual(analysis.reviewItems(state, '6max', 'random', bad), []);
  }
  for (const format of ['all', 'length', '__proto__', {}]) {
    assert.equal(analysis.rfiSummary(state, format, 'random').total, 0);
    assert.deepEqual(analysis.flopSummary(state, format), flopCounts([]));
  }
  assert.deepEqual(analysis.reviewItems(state, '6max', 'random', 'BTN', 'total'), []);
});

test('restoration keeps healthy aggregates while dropping unknown, zero or internally impossible records', () => {
  const healthy = analysis.empty();
  analysis.record(healthy, {...baseRfi, hk: 'AA', action: 'raise', raiseFreq: 0});
  analysis.record(healthy, {...baseRfi, hk: 'AA', action: 'fold', raiseFreq: 0.5});
  analysis.record(healthy, {...baseFlop, action: 'call', callEV: -2 / 3});
  for (const malformed of [null, 0, false, 'old', [], {}, {rfi: [], flop: 'old'}]) {
    assert.deepEqual(analysis.restore(malformed), analysis.empty());
  }
  const key = '6max|random|BTN';
  const raw = clone(healthy);
  const group = raw.rfi[key];
  const good = group.AA;
  const invalid = [
    null, [], {total: 1}, {...good, mixed: []}, {...good, total: 0}, {...good, total: -1},
    {...good, total: Number.MAX_SAFE_INTEGER + 1}, {...good, missed: 0.5}, {...good, never: Infinity},
    {...good, total: '2'}, {...good, missed: 1}, {...good, outside: 2}, {...good, always: 2},
    {...good, other: 1}, {...good, total: 3}, {...good, mixed: {...good.mixed, raises: 2}},
    ...[-0.1, 0, 1, 1.1, NaN, '0.5'].map(expected => ({...good, mixed: {...good.mixed, expected}}))
  ];
  for (const [i, row] of invalid.entries()) group[handKeys[i + 1]] = row;
  group.BB = group.KAs = group.A2 = good;
  raw.rfi['6max|random|UTG+1'] = raw.rfi['9max|random|BB'] = raw.rfi['6max|fake|BTN'] = {AA: good};
  raw.flop.length = raw.flop['6max'];
  group.AA = {...good, junk: 'discard', wrong: 123, mixed: {...good.mixed, junk: 42}};
  raw.flop['6max'].history = ['discard'];
  const f = healthy.flop['6max'];
  for (const corrupt of [undefined, null, [], {}, {...f, total: 0}, {...f, total: -1}, {...f, overcalls: 2},
    {...f, missedCalls: 1}, {...f, missedCalls: '0'}, {...f, missedCallLossBB: 1}, {...f, overcallLossBB: 0},
    {...f, overcallLossBB: -1}, {...f, overcallLossBB: 1 / 0}, {...f, total: 3, missedCalls: 1,
      overcallLossBB: Number.MAX_VALUE, missedCallLossBB: Number.MAX_VALUE}]) {
    raw.flop['9max'] = corrupt;
    assert.deepEqual(analysis.restore(raw), healthy);
  }
  const recovered = analysis.restore(raw);
  raw.rfi[key].AA.mixed.expected = 0.1;
  raw.flop['6max'].total = 75;
  const snapshot = analysis.rfiSummary(recovered, '6max', 'random');
  snapshot.mixed.expected = snapshot.positions[3].mixed.expected = 999;
  analysis.rfiHands(recovered, '6max', 'random', 'BTN')[0].total = 999;
  analysis.flopSummary(recovered, '6max').total = 999;
  assert.deepEqual(recovered, healthy);
});

test('individually impossible counts are dropped and jointly impossible lifetime totals cannot be reported', () => {
  const healthy = analysis.empty();
  analysis.record(healthy, {...baseRfi, hk: 'AA', action: 'raise', raiseFreq: 0});
  analysis.record(healthy, {...baseFlop, action: 'call', callEV: -3});
  assert.deepEqual(analysis.restore(healthy, 2), healthy);
  assert.deepEqual(analysis.restore(healthy, 42), healthy); // Legacy scores and other modes need no analysis row.
  assert.deepEqual(analysis.restore(healthy, 1), analysis.empty());
  assert.deepEqual(analysis.restore(healthy, 0), analysis.empty());
  assert.deepEqual(analysis.restore(healthy, NaN), analysis.empty());
  assert.deepEqual(analysis.restore(Object.create(healthy)), analysis.empty());

  const raw = clone(healthy);
  const row = raw.rfi['6max|random|BTN'].AA;
  raw.rfi['6max|random|BTN'].KK = {...row, total: 5, never: 5};
  raw.flop['9max'] = {...raw.flop['6max'], total: 5};
  assert.deepEqual(analysis.restore(raw, 2), healthy);
  raw.rfi['6max|random|BTN'].KK = {...row, total: Number.MAX_SAFE_INTEGER, never: Number.MAX_SAFE_INTEGER};
  assert.deepEqual(analysis.restore(raw), analysis.empty());
});

test('all 6,591 valid RFI cells remain bounded when revisited across both formats and all sample types', () => {
  const data = analysis.empty();
  for (let visit = 0; visit < 2; visit++) {
    for (const [format, positions] of Object.entries(seats)) {
      for (const deal of deals) {
        for (const pos of positions) {
          for (const hk of handKeys) {
            analysis.record(data, {kind: 'rfi', format, deal, pos, hk, raiseFreq: 0.5, action: visit ? 'raise' : 'fold'});
          }
        }
      }
    }
  }
  const groups = Object.values(data.rfi);
  assert.equal(groups.length, 39);
  assert.ok(groups.every(group => Object.keys(group).length === 169));
  assert.equal(groups.flatMap(Object.values).length, 6591);
  for (const [format, positions] of Object.entries(seats)) {
    for (const deal of deals) {
      const s = analysis.rfiSummary(data, format, deal);
      const n = positions.length * 169;
      assert.equal(s.total, 2 * n);
      assert.equal(s.wrong, 0);
      assert.deepEqual(s.mixed, {total: 2 * n, raises: n, expected: n});
    }
  }
  assert.deepEqual(analysis.restore(clone(data)), data);
});
