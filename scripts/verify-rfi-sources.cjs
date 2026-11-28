'use strict';

const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {setGlobalProxyFromEnv} = require('node:http');
const {loadTrainer} = require('../tests/load-trainer.cjs');

const sharkling = 'https://sharkling.io/preflop-poker-charts/';
const madman = 'https://pokermadman.com/poker-starting-hands-chart';
const sixSeats = ['UTG', 'MP', 'CO', 'BTN', 'SB'];
const nineSeats = {UTG: 'UTG', 'UTG+1': 'UTG+1', 'UTG+2': 'MP', LJ: 'MP+1', HJ: 'HJ', CO: 'CO', BTN: 'BTN', SB: 'SB'};
const ranks = 'AKQJT98765432';
const hands = [...ranks].flatMap((a, i) =>
  [...ranks].map((b, j) => i === j ? a + b : i < j ? a + b + 's' : b + a + 'o')
).sort();
const handSet = new Set(hands);

async function readPage(url) {
  try {
    const response = await fetch(url, {redirect: 'error', signal: AbortSignal.timeout(20000)});
    assert.equal(response.status, 200, 'HTTP ' + response.status);
    assert.match(response.headers.get('content-type') || '', /text\/html/i);
    return await response.text();
  } catch (error) {
    throw new Error(url + ': ' + error.message);
  }
}

// Each accessibility label is the publisher's rendered raise percentage.
function sharklingRow(html, seat) {
  const row = new Map();
  const rendered = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
  for (const [tag] of rendered.matchAll(/<[^<>]*\brole="gridcell"[^<>]*>/g)) {
    const match = /\baria-label="(\w+), (not selected|\d+%)"/.exec(tag);
    assert.ok(match, seat + ': unrecognized Sharkling grid cell');
    const [, hand, label] = match;
    assert.ok(handSet.has(hand) && !row.has(hand), seat + ': invalid or duplicate hand ' + hand);
    const pct = label === 'not selected' ? 0 : Number.parseInt(label, 10);
    assert.ok(pct <= 100, seat + ' ' + hand + ': invalid percentage ' + pct);
    row.set(hand, pct);
  }
  assert.equal(row.size, 169, seat + ': expected 169 Sharkling grid cells');
  return row;
}

// Read only the JSON that drives the public hand checker. The publisher has
// already expanded its '+'/'-' notation into these hands, independently of us.
function madmanRows(html) {
  const match = /\bvar\s+SH\s*=\s*(\{[\s\S]*?\})\s*,\s*TB\s*=\s*(\{[\s\S]*?\})\s*;/.exec(html);
  assert.ok(match, 'PokerMadman: hand checker data missing');
  const ranges = JSON.parse(match[1]);
  const seats = JSON.parse(match[2])['9'];
  assert.deepEqual(seats.map(([seat]) => seat), Object.keys(nineSeats), 'PokerMadman: unexpected 9-max seats');
  return seats.map(([seat, key]) => {
    const range = ranges[key];
    assert.ok(Array.isArray(range) && range.length, 'PokerMadman: missing range for ' + seat);
    const open = new Set(range);
    assert.ok(open.size === range.length && range.every(hand => handSet.has(hand)), 'PokerMadman: invalid range for ' + seat);
    return [nineSeats[seat], new Map(hands.map(hand => [hand, open.has(hand) ? 100 : 0]))];
  });
}

function compare(app, format, rows, expectedCells) {
  app.state.format = format;
  const bytes = [], differences = [];
  assert.deepEqual(Array.from(app.FORMATS[format].positions).filter(seat => seat !== 'BB'), rows.map(([seat]) => seat));
  for (const [seat, row] of rows) {
    for (const hand of hands) {
      const pct = row.get(hand);
      const actual = app.srcFreq(hand, seat);
      if (actual !== pct / 100) differences.push(`${format} ${seat} ${hand}: source ${pct}%, app ${actual * 100}%`);
      bytes.push(pct);
    }
  }
  assert.equal(bytes.length, expectedCells);
  const digest = createHash('sha256').update(Buffer.from(bytes)).digest('hex');
  console.log(`${format}: ${bytes.length} cells, ${differences.length} differences; source sha256 ${digest}`);
  return differences;
}

async function main() {
  setGlobalProxyFromEnv?.();
  const app = loadTrainer();
  assert.equal(handSet.size, 169);
  assert.deepEqual(Array.from(app.ALL_HANDS).sort(), hands);
  const [six, nine] = await Promise.all([
    Promise.all(sixSeats.map(async seat => [seat, sharklingRow(await readPage(sharkling + seat.toLowerCase()), seat)])),
    readPage(madman).then(madmanRows)
  ]);
  const differences = [...compare(app, '6max', six, 845), ...compare(app, '9max', nine, 1352)];
  if (differences.length) throw new Error(differences.join('\n'));
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
