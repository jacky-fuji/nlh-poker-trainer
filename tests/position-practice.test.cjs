'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {loadTrainer} = require('./load-trainer.cjs');

const nodes = {
  bbOpen:        {seat: 'BB',  actions: ['check', 'jam'], mirror: 'btnAfterCheck'},
  btnAfterCheck: {seat: 'BTN', actions: ['check', 'jam'], mirror: 'bbOpen'},
  btnVsJam:      {seat: 'BTN', actions: ['fold', 'call'], mirror: 'bbVsJam'},
  bbVsJam:       {seat: 'BB',  actions: ['fold', 'call'], mirror: 'btnVsJam'}
};
const hints = [
  ['hintOdds', 'oddsHint', 'oddsValue'],
  ['hintEquity', 'equityHint', 'equityValue'],
  ['hintEv', 'evHint', 'evValue']
];
const hand = cards => [...cards].sort().join('');
const positionKey = q => [q.solutionId, q.spr, q.node, q.handIndex].join('/');

function click(button) {
  assert.ok(button && !button.disabled, 'expected an enabled button');
  assert.equal(typeof button.onclick, 'function');
  button.onclick();
}

function select(app, id, attribute, value) {
  const button = app.$(id).querySelectorAll('button').find(b => b.getAttribute(attribute) === value);
  click(button);
}

function enter(app, format = '6max', theme = 'position') {
  select(app, 'segFormat', 'data-f', format);
  select(app, 'segMode', 'data-m', 'compare');
  if (app.cur.theme !== theme) select(app, 'compareThemes', 'data-theme', theme);
  assert.equal(app.cur.mode, 'compare');
  assert.equal(app.cur.theme, theme);
  assert.equal(app.$('comparisonPanel').hidden, false);
}

function positionBank(app) {
  const bank = new Map();
  for (const solution of app.POSITION_SOLUTIONS) {
    for (const model of solution.models) {
      for (const [node, {seat}] of Object.entries(nodes)) {
        model.policy[node].forEach((row, handIndex) => {
          if (row.reach <= 1e-8 || !row.ev || !row.ev.every(Number.isFinite)) return;
          const key = positionKey({solutionId: solution.id, spr: model.spr, node, handIndex});
          const cards = solution.ranges[seat][handIndex].cards;
          bank.set(key, {cards, row, solution, model});
        });
      }
    }
  }
  return bank;
}

function answer(app, id, right) {
  const before = {total: app.stats.total, correct: app.stats.correct};
  const buttons = app.$('compareActions').querySelectorAll('button');
  const choice = buttons.find(b => b.getAttribute('data-choice') === id);
  click(choice);
  assert.equal(app.answered, true);
  assert.equal(app.$('compareFeedback').hidden, false);
  const classes = app.$('compareVerdict').className.split(/\s+/);
  assert.ok(classes.includes(right ? 'good' : 'bad'), 'unexpected verdict for ' + id);
  choice.onclick(); // prevent duplicate scoring even if a callback was already queued
  assert.equal(app.stats.correct, before.correct + Number(right));
  assert.equal(app.stats.total, before.total + 1);
}

function pictured(app, id, cards) {
  const contents = app.$(id).textContent.replace(/\s/g, '');
  for (const card of cards) assert.ok(contents.includes(card), 'missing ' + card + ' in ' + id);
}

function checkEvAmounts(element, expectedBB) {
  const text = element.textContent;
  assert.doesNotMatch(text, /[$＄¥￥]/);
  const values = Array.from(text.matchAll(/([+−-]?\d+(?:\.\d+)?)\s*BB/g), m => Number(m[1].replace('−', '-')));
  assert.equal(values.length, expectedBB.length, text);
  for (const [index, value] of values.entries()) {
    assert.ok(Math.abs(value - expectedBB[index]) <= 0.005001, 'displayed EV in BB: ' + text);
  }
}

let seed = 20261129;
for (const format of ['6max', '9max']) {
  const caseSeed = seed++;
  test(format + ': all reachable position decisions and stack choices through quiz controls', t => {
    const app = loadTrainer({seed: caseSeed});
    const position = positionBank(app);
    const stack = new Map(Array.from(app.STACK_DRILLS, drill => [drill.id, drill]));
    assert.ok(position.size > 0 && stack.size > 0);
    enter(app, format);
    const maxStackChoices = Math.max(...Array.from(stack.values(), d => d.choices.length));
    for (const [theme, count, passes] of [['position', position.size, 2], ['stack', stack.size, maxStackChoices]]) {
      if (app.cur.theme !== theme) select(app, 'compareThemes', 'data-theme', theme);
      for (let pass = 0; pass < passes; pass++) {
        const seen = new Set();
        for (let i = 0; i < count; i++) {
          if (i || pass) click(app.$('compareNext'));
          const q = app.cur;
          assert.equal(q.theme, theme);
          assert.equal(app.answered, false);
          assert.equal(app.$('compareFeedback').hidden, true);
          const key = theme === 'position' ? positionKey(q) : q.drillId;
          assert.ok(!seen.has(key), 'repeated before end of cycle ' + key);
          seen.add(key);
          const buttons = app.$('compareActions').querySelectorAll('button');
          const actions = buttons.map(b => b.getAttribute('data-choice'));
          if (theme === 'position') {
            const entry = position.get(key);
            assert.ok(entry, 'unreachable or unknown position ' + key);
            assert.equal(q.heroPos, nodes[q.node].seat);
            assert.equal(hand(q.cards), hand(entry.cards));
            assert.equal(new Set([...entry.solution.board, ...q.cards]).size, 5);
            pictured(app, 'compareBoard', entry.solution.board);
            pictured(app, 'compareHand', q.cards);
            assert.deepEqual([...actions].sort(), [...nodes[q.node].actions].sort());
            assert.ok(app.$('compareHistory').textContent && app.$('compareRangesText').textContent);
            const action = nodes[q.node].actions[pass];
            const right = Math.max(...entry.row.ev) - entry.row.ev[pass] <= 1e-6;
            answer(app, action, right);
            // The solver's utility is in units of a whole 12BB starting pot.
            const evBB = Array.from(entry.row.ev, value => value * 12);
            const gapBB = Math.max(...evBB) - evBB[pass];
            if (q.node.endsWith('VsJam')) {
              checkEvAmounts(app.$('evValue'), [evBB[1]]);
              checkEvAmounts(app.$('compareActionEv'), [gapBB]);
            } else {
              checkEvAmounts(app.$('compareActionEv'), [...evBB, gapBB]);
            }
          } else {
            const drill = stack.get(key);
            assert.ok(drill, 'unknown stack drill ' + key);
            assert.equal(q.heroPos, drill.spot.heroPos);
            assert.deepEqual([...actions].sort(), Array.from(drill.choices, c => c.id).sort());
            const choice = drill.choices[pass % actions.length].id;
            answer(app, choice, choice === drill.correctId);
          }
          assert.doesNotMatch(app.$('compareQuestion').textContent + app.$('compareHistory').textContent +
            app.$('compareMeta').textContent + app.$('compareVerdict').textContent, /NaN|undefined|Infinity|[$＄¥￥]/);
        }
        assert.equal(seen.size, count);
      }
    }
    assert.equal(app.stats.total, 2 * position.size + maxStackChoices * stack.size);
    t.diagnostic(position.size + ' reachable position states (both actions), ' + stack.size +
      ' stack questions (each available choice), ' + app.stats.total + ' scores, seed ' + caseSeed);
  });
}

function setTiming(app, id, timing) {
  const select = app.$(id);
  select.value = timing;
  select.onchange();
}

test('switch the seat and then the depth while retaining J♦T♦ on A♠7♦2♣', () => {
  const app = loadTrainer();
  enter(app);
  const bank = positionBank(app);
  function isExample() {
    const q = app.cur;
    return q.solutionId === 'ace-high' && q.spr === 1 && q.node === 'bbOpen' && hand(q.cards) === hand(['J♦', 'T♦']);
  }
  // Reach the named example through the normal question cycle.
  for (let i = 0; i < bank.size && !isExample(); i++) click(app.$('compareNext'));
  assert.ok(isExample());
  answer(app, 'check', true);
  click(app.$('compareOtherSeat'));
  assert.equal(app.cur.node, 'btnAfterCheck');
  assert.equal(hand(app.cur.cards), hand(['J♦', 'T♦']));
  assert.equal(app.cur.spr, 1);
  answer(app, 'jam', true);
  click(app.$('compareSameSeatDepth'));
  assert.equal(app.cur.spr, 4);
  assert.equal(app.cur.node, 'btnAfterCheck');
  assert.equal(hand(app.cur.cards), hand(['J♦', 'T♦']));
  answer(app, 'check', true);
  const id = positionKey(app.cur);
  click(app.$('compareRepeat'));
  assert.equal(positionKey(app.cur), id);
  assert.equal(app.answered, false);
  assert.equal(app.stats.total, 3);
});

test('unreachable jam histories stay disabled and stale buttons cannot score a different hand', () => {
  const app = loadTrainer();
  enter(app);
  assert.equal(app.cur.solutionId, 'ace-high');
  click(app.$('compareSameSeatDepth'));
  assert.equal(app.cur.node, 'bbOpen');
  assert.equal(app.cur.spr, 4); // BB never open-jams any hand in this model
  const prev = positionKey(app.cur);
  const oldAction = app.$('compareActions').querySelectorAll('button')[0];
  const selectNode = app.$('compareNode');
  const unreachable = selectNode.innerHTML.match(/<option\b[^>]*value="btnVsJam"[^>]*>/);
  assert.ok(unreachable && /\bdisabled\b/.test(unreachable[0]));
  selectNode.value = 'btnVsJam';
  selectNode.onchange();
  assert.equal(selectNode.value, 'bbOpen');
  assert.equal(positionKey(app.cur), prev);
  assert.ok(app.$('compareSelectionNote').textContent);
  // The reachable mirror has exactly the same private cards at this depth.
  selectNode.value = 'btnAfterCheck';
  selectNode.onchange();
  assert.equal(app.cur.node, 'btnAfterCheck');
  assert.equal(hand(app.cur.cards), hand(['J♦', 'T♦']));
  oldAction.onclick();
  assert.equal(app.stats.total, 0);
  assert.equal(app.answered, false);
});

test('all stack comparisons change the named stack and return to the same question without consuming a draw', () => {
  const app = loadTrainer();
  enter(app, '9max', 'stack');
  const seen = new Set();
  for (let i = 0; i < app.STACK_DRILLS.length; i++) {
    if (i) click(app.$('compareNext'));
    const from = app.cur.drill;
    assert.ok(!seen.has(from.id));
    seen.add(from.id);
    click(app.$('comparePair'));
    const to = app.cur.drill;
    assert.equal(to.pairId, from.pairId);
    assert.equal(to.spot.startPotBB, from.spot.startPotBB);
    assert.equal(to.spot.heroPos, from.spot.heroPos);
    assert.notEqual(to.answerValue, from.answerValue);
    const changed = Object.keys(from.spot.stacksBB).filter(p => from.spot.stacksBB[p] !== to.spot.stacksBB[p]);
    assert.deepEqual(changed, [from.changedSeat]);
    assert.ok(app.$('compareHistory').textContent.includes(to.depthBB + 'BB'));
    assert.ok(app.$('compareRanges').hidden && app.$('compareDeal').hidden);
    click(app.$('comparePair'));
    assert.equal(app.cur.drillId, from.id);
    assert.equal(app.stats.total, 0);
  }
});

test('action EV timing applies to opening check/jam decisions before and after answering', () => {
  const app = loadTrainer();
  enter(app);
  assert.equal(app.cur.node, 'bbOpen');
  for (const timing of ['always', 'after', 'never']) {
    click(app.$('compareRepeat'));
    setTiming(app, 'hintEv', timing);
    const ev = app.$('compareActionEv');
    const before = timing === 'always';
    assert.equal(ev.hidden, !before);
    assert.equal(!!ev.textContent, before);
    if (before) {
      assert.match(ev.textContent, /チェック/);
      assert.match(ev.textContent, /オールイン/);
      assert.doesNotMatch(ev.textContent, /差|最も|正解/);
    }
    answer(app, 'check', true);
    assert.equal(ev.hidden, timing === 'never');
    assert.equal(!!ev.textContent, timing !== 'never');
    assert.equal(app.$('compareFeedback').hidden, false);
  }
});

test('hint timing and table settings preserve the current comparison and score', () => {
  const app = loadTrainer();
  enter(app);
  const bank = positionBank(app);
  for (let i = 0; i < bank.size && !app.cur.node.endsWith('VsJam'); i++) click(app.$('compareNext'));
  assert.ok(app.cur.node.endsWith('VsJam'));
  const key = positionKey(app.cur);
  const entry = bank.get(key);
  for (const [control, row, value] of hints) {
    setTiming(app, control, 'never');
    assert.equal(app.$(row).hidden, true);
    assert.equal(app.$(value).textContent, '');
  }
  setTiming(app, 'hintEquity', 'always');
  setTiming(app, 'hintOdds', 'after');
  assert.equal(app.$('equityHint').hidden, false);
  assert.equal(app.$('oddsHint').hidden, true);
  const required = app.cur.spr / (1 + 2 * app.cur.spr);
  assert.ok(Math.abs(parseFloat(app.$('equityValue').textContent) / 100 - entry.row.eq) < 0.001);
  const best = entry.row.ev[0] >= entry.row.ev[1] ? 'fold' : 'call';
  answer(app, best, true);
  assert.equal(app.$('oddsHint').hidden, false);
  assert.ok(app.$('oddsCalc').textContent.includes((100 * required).toFixed(1) + '%'));
  assert.equal(app.$('evValue').textContent, '');
  select(app, 'segFormat', 'data-f', '9max');
  assert.equal(positionKey(app.cur), key);
  assert.match(app.$('compareMeta').textContent, /12\s*BB/);
  assert.doesNotMatch(app.$('compareMeta').textContent, /[$＄¥￥]/);
  assert.equal(app.stats.total, 1);
  assert.equal(app.answered, true);
  setTiming(app, 'hintEv', 'always');
  assert.equal(app.$('evHint').hidden, false);
  assert.ok(app.$('evValue').textContent);
  select(app, 'compareThemes', 'data-theme', 'stack');
  for (const [, row, value] of hints) {
    assert.equal(app.$(row).hidden, true);
    assert.equal(app.$(value).textContent, '');
  }
  const drill = app.STACK_DRILLS.find(d => d.id === app.cur.drillId);
  click(app.$('comparePair'));
  const paired = app.STACK_DRILLS.find(d => d.id === app.cur.drillId);
  assert.equal(drill.pairId, paired.pairId);
  assert.notEqual(drill.id, paired.id);
  assert.equal(app.stats.total, 1);
  select(app, 'segMode', 'data-m', 'rfi');
  assert.equal(app.$('comparisonPanel').hidden, true);
  assert.equal(app.$('equityValue').textContent, '');
});
