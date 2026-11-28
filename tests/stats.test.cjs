'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {loadTrainer} = require('./load-trainer.cjs');

const oldKey = 'nlh-poker-trainer.stats.v1';
const key = 'nlh-poker-trainer.stats.v2';
const hintKey = 'nlh-poker-trainer.math-hints.v1';
const scoreIds = ['sbTotal', 'sbAcc', 'sbStreak', 'sbBest'];

function score(app) {
  return scoreIds.map(id => app.$(id).textContent);
}

function answerRfi(app, {
  format = '6max', pos = 'BTN', cards = ['A♠', 'A♥'], deal = 'random',
  right = true, action = right ? 'raise' : 'allin'
} = {}) {
  const original = app.nextRfiQuestion;
  app.state.format = format;
  app.state.mode = 'rfi';
  app.state.review = false;
  app.nextRfiQuestion = () => ({
    mode: 'rfi', deal, heroPos: pos, cards, hk: app.handKeyFromCards(...cards)
  });
  app.newQuestion();
  app.nextRfiQuestion = original;
  clickAction(app, action);
}

function clickAction(app, action) {
  const button = app.$('actionRow').querySelectorAll('button').find(button => button.getAttribute('data-a') === action);
  assert.ok(button, action + ' should be offered');
  button.onclick();
  if (action === 'raise' && app.cur.mode === 'rfi') app.$('sizeRow').querySelectorAll('button')[0].onclick();
}

function rfi(app, format = '6max', deal = 'random') {
  return app.PracticeAnalysis.rfiSummary(app.stats.analysis, format, deal);
}

test('score, streak, position breakdown and RFI review survive reopening', () => {
  const storage = new Map();
  const app = loadTrainer({storage});
  answerRfi(app);
  answerRfi(app, {pos: 'CO', cards: ['K♦', 'K♣']});
  answerRfi(app, {format: '9max', pos: 'UTG+1', cards: ['A♥', 'K♠'], right: false});
  app.state.mode = 'flop';
  const sizing = app.FLOP_SPOTS.find(spot => spot.type === 'size');
  app.drawFlopSpot = () => sizing;
  app.newQuestion();
  app.answerSize(sizing.acceptedSizes[0]);
  assert.deepEqual(score(app), ['4', '75%', '1', '2']);

  const restored = loadTrainer({storage});
  assert.deepEqual(score(restored), score(app));
  assert.equal(restored.$('posStats').innerHTML, app.$('posStats').innerHTML);
  assert.equal(restored.$('missList').innerHTML, app.$('missList').innerHTML);
  assert.match(restored.$('missList').textContent, /AKo.*9-max UTG\+1.*100%/);
  restored.$('reviewBtn').onclick();
  assert.equal(restored.state.format, '9max');
  assert.equal(restored.cur.heroPos, 'UTG+1');
  assert.deepEqual([...restored.cur.cards], ['A♥', 'K♠']);
  const raise = restored.$('actionRow').querySelectorAll('button').find(button => button.getAttribute('data-a') === 'raise');
  raise.onclick();
  restored.$('sizeRow').querySelectorAll('button')[0].onclick();
  assert.deepEqual(score(loadTrainer({storage})), ['5', '80%', '2', '2']);
});

test('canceling reset keeps the saved score and confirming clears only score data', () => {
  const storage = new Map([[hintKey, '{"ev":"never"}']]);
  let confirmReset = false;
  const app = loadTrainer({storage, confirm: () => confirmReset});
  answerRfi(app, {right: false});
  const beforeReset = storage.get(key);
  app.$('clearStats').onclick();
  assert.equal(storage.get(key), beforeReset);
  assert.equal(app.$('sbTotal').textContent, '1');

  confirmReset = true;
  app.$('clearStats').onclick();
  assert.deepEqual(JSON.parse(storage.get(key)).analysis, {rfi: {}, flop: {}});
  assert.equal(storage.has(oldKey), false);
  assert.deepEqual(score(app), ['0', '—', '0', '0']);
  const reopened = loadTrainer({storage});
  assert.deepEqual(score(reopened), score(app));
  assert.equal(reopened.$('reviewBtn').disabled, true);
  assert.match(reopened.$('posStats').textContent, /まだデータがありません/);
  assert.equal(reopened.$('hintEv').value, 'never');
});

test('corrupt saved data cannot block practice or restore invalid positions and hands', () => {
  const storage = new Map([[key, '{bad json']]);
  const app = loadTrainer({storage});
  assert.deepEqual(score(app), ['0', '—', '0', '0']);
  answerRfi(app, {right: false});
  const saved = JSON.parse(storage.get(key));
  saved.byPos['<b>unknown</b>'] = {t: 1, c: 0};
  saved.byPos.CO = {t: -1, c: 1};
  saved.misses.push(
    {...saved.misses[0], format: {toString: null}},
    {...saved.misses[0], pos: 'BB'},
    {...saved.misses[0], cards: ['A♠', 'A♠']},
    {...saved.misses[0], hk: '<b>unknown</b>'}
  );
  storage.set(key, JSON.stringify(saved));
  const restored = loadTrainer({storage});
  assert.deepEqual(score(restored), ['1', '0%', '0', '0']);
  assert.deepEqual(Object.keys(restored.stats.byPos), ['BTN']);
  assert.equal(restored.stats.misses.length, 1);
  assert.equal(restored.stats.misses[0].hk, 'AA');
});

test('blocked storage preserves in-memory scores and retries unsaved answers exactly once', () => {
  const disk = new Map();
  let blocked = true;
  const storage = {
    get(name) { if (blocked) throw Error('blocked'); return disk.get(name); },
    set(name, value) { if (blocked) throw Error('blocked'); return disk.set(name, value); },
    delete(name) { if (blocked) throw Error('blocked'); return disk.delete(name); }
  };
  const app = loadTrainer({storage});
  answerRfi(app, {right: false});
  answerRfi(app);
  assert.deepEqual(score(app), ['2', '50%', '1', '1']);
  assert.match(app.$('statsStorageNote').textContent, /成績を保存できません/);
  assert.equal(disk.has(key), false);

  blocked = false;
  answerRfi(app);
  const restored = loadTrainer({storage});
  assert.deepEqual(score(restored), ['3', '67%', '2', '2']);
  assert.equal(restored.stats.misses.length, 1);
  assert.match(app.$('statsStorageNote').textContent, /ブラウザーに保存されます/);
});

test('retrying a failed write keeps answers saved by another tab in the meantime', () => {
  const disk = new Map();
  let writable = true;
  const storage = {
    get: name => disk.get(name),
    set(name, value) {
      if (!writable) throw Error('quota exceeded');
      disk.set(name, value);
    }
  };
  const app = loadTrainer({storage});
  answerRfi(app);
  writable = false;
  answerRfi(app, {right: false});
  assert.deepEqual(score(app), ['2', '50%', '0', '1']);
  assert.equal(JSON.parse(disk.get(key)).total, 1);

  answerRfi(loadTrainer({storage: disk}));
  writable = true;
  answerRfi(app);
  assert.deepEqual(score(loadTrainer({storage})), ['4', '75%', '1', '2']);
  assert.equal(app.stats.misses.length, 1);
});

test('v6 scores are retained, with analysis beginning at the first new answer', () => {
  const miss = {hk: 'AKo', pos: 'UTG+1', cards: ['A♥', 'K♠'], mode: 'rfi', format: '9max', raiseFreq: 1};
  const legacy = {total: 3, correct: 2, streak: 1, best: 1, byPos: {'UTG+1': {t: 3, c: 2}}, misses: [miss]};
  const storage = new Map([[oldKey, JSON.stringify(legacy)]]);
  const app = loadTrainer({storage});
  assert.deepEqual(score(app), ['3', '67%', '1', '1']);
  assert.equal(rfi(app, '9max').total, 0);
  assert.match(app.$('missList').textContent, /AKo.*9-max UTG\+1/);
  answerRfi(app, {format: '9max', pos: 'UTG+1'});

  // A still-open v6 page can only write the old key.
  storage.set(oldKey, JSON.stringify({...legacy, total: 5, correct: 4}));
  const restored = loadTrainer({storage});
  assert.deepEqual(score(restored), ['4', '75%', '2', '2']);
  assert.equal(rfi(restored, '9max').total, 1);
  restored.$('reviewBtn').onclick();
  assert.deepEqual([...restored.cur.cards], miss.cards);

  restored.$('clearStats').onclick();
  assert.equal(storage.has(oldKey), false);
  storage.set(oldKey, JSON.stringify(legacy));
  assert.deepEqual(score(loadTrainer({storage})), ['0', '—', '0', '0']);
});

test('graded RFI decisions separate range misses, deal modes and targeted review', () => {
  const storage = new Map();
  const app = loadTrainer({storage});
  answerRfi(app, {cards: ['7♠', '2♥']});
  answerRfi(app, {pos: 'CO', action: 'fold'});
  answerRfi(app, {pos: 'SB', action: 'nonraise'});
  answerRfi(app, {cards: ['8♠', '7♥']});
  answerRfi(app, {cards: ['8♠', '7♥'], action: 'fold'});
  answerRfi(app, {format: '9max', pos: 'UTG+1', deal: 'cycle', action: 'allin'});
  const summary = rfi(app);
  assert.deepEqual([summary.total, summary.wrong, summary.outside, summary.missed, summary.other], [5, 3, 1, 2, 0]);
  assert.deepEqual([summary.mixed.total, summary.mixed.raises, summary.mixed.expected], [2, 1, 0.44]);
  assert.equal(rfi(app, '9max', 'cycle').other, 1);
  assert.equal(rfi(app, '9max').total, 0);

  const {PracticeAnalysis} = app;
  const items = PracticeAnalysis.reviewItems(app.stats.analysis, '6max', 'random', 'BTN', 'outside');
  assert.equal(items.length, 1);
  app.startRfiReview(items);
  assert.equal(app.cur.deal, 'review');
  assert.equal(app.state.format, '6max');
  assert.equal(app.cur.heroPos, 'BTN');
  assert.equal(app.handKeyFromCards(...app.cur.cards), '72o');
  clickAction(app, 'fold');
  assert.equal(rfi(app).total, 5);
  assert.equal(rfi(app, '6max', 'review').total, 1);
  assert.equal(rfi(app, '6max', 'review').wrong, 0);

  // Range edits are evaluated against the value at answer time.
  app.custom['6max|BTN|72o'] = 0.5;
  answerRfi(app, {cards: ['7♠', '2♥']});
  app.custom['6max|BTN|72o'] = 0;
  const restored = loadTrainer({storage});
  assert.equal(rfi(restored).mixed.expected, 0.94);
  assert.equal(rfi(restored).outside, 1);
  assert.equal(rfi(restored, '6max', 'review').total, 1);
});

test('flop opportunity cost comes from graded call/fold only', () => {
  const storage = new Map();
  const app = loadTrainer({storage});
  app.state.mode = 'flop';
  const losing = app.FLOP_SPOTS.find(spot => spot.type === 'act' && spot.board.join('') === 'A♦9♣3♠');
  const winning = app.FLOP_SPOTS.find(spot => spot.type === 'act' && spot.board.join('') === 'J♠T♠4♣');
  assert.ok(losing && winning, 'reference multiway and heads-up flops');
  app.drawFlopSpot = () => losing;
  app.newQuestion();
  clickAction(app, 'allin');
  assert.equal(app.PracticeAnalysis.flopSummary(app.stats.analysis, '6max').total, 0);
  clickAction(app, 'call');
  app.answer('fold');
  app.drawFlopSpot = () => winning;
  app.newQuestion();
  clickAction(app, 'fold');
  app.drawFlopSpot = () => app.FLOP_SPOTS.find(spot => spot.type === 'size');
  app.newQuestion();
  app.answerSize(app.cur.spot.acceptedSizes[0]);

  const restored = loadTrainer({storage});
  const flop = restored.PracticeAnalysis.flopSummary(restored.stats.analysis, '6max');
  const multiwayLoss = 8 - (67 / 903) * 36;
  const headsUpLoss = ((427 + 24 / 2) / 990) * 21 - 6;
  assert.deepEqual([restored.stats.total, flop.total, flop.wrong, flop.overcalls, flop.missedCalls], [3, 2, 2, 1, 1]);
  assert.ok(Math.abs(flop.overcallLossBB - multiwayLoss) < 1e-10);
  assert.ok(Math.abs(flop.missedCallLossBB - headsUpLoss) < 1e-10);
  assert.ok(Math.abs(flop.lossBB - (multiwayLoss + headsUpLoss)) < 1e-10);
});
