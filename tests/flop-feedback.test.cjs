'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {loadTrainer} = require('./load-trainer.cjs');

function dealFlop(app, findSpot) {
  const spot = app.FLOP_SPOTS.find(findSpot);
  assert.ok(spot, 'test spot exists');
  const draw = app.drawFlopSpot;
  try {
    app.drawFlopSpot = () => spot;
    app.state.mode = 'flop';
    app.newQuestion();
    assert.equal(app.cur.spot, spot);
  } finally {
    app.drawFlopSpot = draw;
  }
  return spot;
}

// The bottom-pair + open-ended spot the owner asked about: hero 6♦5♥ on
// 8♠7♦5♣ against CO 9♠5♠. Independently enumerated: 258 wins, 136 ties,
// 596 losses over 990 runouts (share 32.9%).
const bottomPairOESD = spot => spot.type === 'act' && spot.showdown
  && spot.hero.join('') === '6♦5♥' && spot.board.join('') === '8♠7♦5♣'
  && spot.showdown.wins === 258 && (spot.showdown.ties2 || 0) === 136;
// The same matchup is priced at several bet sizes; pick the pricing where
// folding is the better play (as in the owner's screenshot).

test('flop feedback always shows the numeric basis of the verdict', () => {
  const app = loadTrainer();
  const spot = dealFlop(app, s => bottomPairOESD(s)
    && app.flopCallMetrics(s) && app.flopCallMetrics(s).ev < 0);
  const metrics = app.flopCallMetrics(spot);
  assert.ok(metrics && metrics.equity !== null);
  app.answer('call');
  const html = app.$('freqList').innerHTML;
  assert.match(html, /取り分（EQT）/);
  assert.ok(html.includes((metrics.equity * 100).toFixed(1) + '%'), html);
  assert.ok(html.includes((metrics.required * 100).toFixed(1) + '%'), html);
  const evText = (metrics.ev > 0 ? '+' : metrics.ev < 0 ? '−' : '') + Math.abs(metrics.ev).toFixed(2) + ' BB';
  assert.ok(html.includes('コールEV') && html.includes(evText), html);
  assert.ok(html.includes('全990通り：勝ち 258・引き分け 136・負け 596'), html);
  // The verdict itself must agree with the numbers: equity below required
  // means calling was the mistake.
  assert.equal(metrics.equity < metrics.required, true);
  assert.match(app.$('verdict').textContent, /ミス/);
});

test('the numeric summary also appears when the call is correct', () => {
  const app = loadTrainer();
  const spot = dealFlop(app, s => s.type === 'act' && s.showdown
    && app.flopCallMetrics(s) && app.flopCallMetrics(s).ev > 0.5);
  const metrics = app.flopCallMetrics(spot);
  app.answer('call');
  assert.match(app.$('verdict').textContent, /正解/);
  const html = app.$('freqList').innerHTML;
  assert.ok(html.includes((metrics.equity * 100).toFixed(1) + '%'), html);
  assert.ok(html.includes('全' + spot.showdown.runouts + '通り'), html);
});
