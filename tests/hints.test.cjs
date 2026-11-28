'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {loadTrainer} = require('./load-trainer.cjs');

const hints = [
  {control: 'hintOdds', row: 'oddsHint', value: 'oddsValue'},
  {control: 'hintEquity', row: 'equityHint', value: 'equityValue'},
  {control: 'hintEv', row: 'evHint', value: 'evValue'}
];
const timings = ['after', 'always', 'never'];

function setTiming(app, control, value) {
  const select = app.$(control);
  select.value = value;
  select.onchange();
}

function dealFlop(app, findSpot) {
  const index = app.FLOP_SPOTS.findIndex(findSpot);
  assert.ok(index >= 0, 'test spot exists');
  const random = app.Math.random;
  // Select a known template for the next question, then resume seeded draws.
  app.Math.random = () => {
    app.Math.random = random;
    return (index + 0.5) / app.FLOP_SPOTS.length;
  };
  app.state.mode = 'flop';
  app.newQuestion();
  assert.equal(app.cur.spot, app.FLOP_SPOTS[index]);
}

const multiway = spot => spot.hero.join(' ') === 'K♦ Q♦';

function checkVisibility(app, choices, answered) {
  for (const [i, hint] of hints.entries()) {
    const visible = choices[i] === 'always' || (choices[i] === 'after' && answered);
    assert.equal(app.$(hint.row).hidden, !visible, hint.control);
    assert.equal(app.$(hint.value).textContent.length > 0, visible, hint.value);
  }
  assert.equal(app.$('mathHints').parentNode, app.$(answered ? 'feedbackHints' : 'questionHints'));
}

test('all 27 timing combinations are independent before and after a decision', () => {
  const app = loadTrainer();
  let completed = 0;
  for (const odds of timings) {
    for (const equity of timings) {
      for (const ev of timings) {
        dealFlop(app, multiway);
        const question = app.cur;
        const choices = [odds, equity, ev];
        hints.forEach((hint, i) => setTiming(app, hint.control, choices[i]));
        checkVisibility(app, choices, false);
        assert.equal(app.cur, question);
        assert.equal(app.stats.total, completed);
        app.answer('fold');
        checkVisibility(app, choices, true);
        assert.equal(app.stats.correct, ++completed);
        for (const hint of hints) setTiming(app, hint.control, 'never');
        checkVisibility(app, ['never', 'never', 'never'], true);
        assert.equal(app.cur, question);
        assert.equal(app.stats.total, completed);
      }
    }
  }
});

test('preferences survive reloads and the RFI / sizing paths clear prior values', () => {
  const storage = new Map();
  const first = loadTrainer({storage});
  setTiming(first, 'hintOdds', 'always');
  setTiming(first, 'hintEv', 'never');
  const app = loadTrainer({storage});
  assert.deepEqual(hints.map(hint => app.$(hint.control).value), ['always', 'after', 'never']);
  dealFlop(app, multiway);
  app.answer('fold');
  assert.match(app.$('oddsValue').textContent, /3\.50/);
  assert.match(app.$('oddsCalc').textContent, /22\.2%/);
  assert.match(app.$('equityValue').textContent, /7\.4%/);
  setTiming(app, 'hintEv', 'always');
  assert.match(app.$('evValue').textContent, /15\.99/);
  app.state.stakes = '25';
  dealFlop(app, multiway);
  assert.match(app.$('evValue').textContent, /26\.64/);
  dealFlop(app, spot => spot.type === 'size');
  checkVisibility(app, ['never', 'never', 'never'], false);
  assert.ok(app.$('hintContext').textContent);
  app.state.mode = 'rfi';
  app.newQuestion();
  checkVisibility(app, ['never', 'never', 'never'], false);
  assert.match(app.$('hintContext').textContent, /RFI/);
  assert.equal(app.stats.total, 1);
});

test('unreadable preferences and unavailable storage still allow practice', () => {
  const storage = new Map();
  const first = loadTrainer({storage});
  setTiming(first, 'hintOdds', 'always');
  const [key] = storage.keys();
  const blocked = {
    get() { throw new Error('Storage access is blocked'); },
    set() { throw new Error('Storage access is blocked'); }
  };
  for (const backend of [new Map([[key, '{bad json']]), blocked]) {
    const app = loadTrainer({storage: backend});
    assert.deepEqual(hints.map(hint => app.$(hint.control).value), ['after', 'after', 'after']);
    dealFlop(app, multiway);
    setTiming(app, 'hintEquity', 'always');
    assert.equal(app.$('equityValue').textContent, '7.4%');
    app.answer('fold');
    assert.equal(app.stats.correct, 1);
  }
});
