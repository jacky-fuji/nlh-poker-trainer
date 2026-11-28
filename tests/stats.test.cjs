'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {loadTrainer} = require('./load-trainer.cjs');

const key = 'nlh-poker-trainer.stats.v1';
const hintKey = 'nlh-poker-trainer.math-hints.v1';
const scoreIds = ['sbTotal', 'sbAcc', 'sbStreak', 'sbBest'];

function score(app) {
  return scoreIds.map(id => app.$(id).textContent);
}

function answerRfi(app, {format = '6max', pos = 'BTN', cards = ['A♠', 'A♥'], right = true} = {}) {
  const original = app.nextRfiQuestion;
  app.state.format = format;
  app.state.mode = 'rfi';
  app.state.review = false;
  app.nextRfiQuestion = () => ({
    mode: 'rfi', heroPos: pos, cards, hk: app.handKeyFromCards(...cards)
  });
  app.newQuestion();
  app.nextRfiQuestion = original;
  const action = right ? 'raise' : 'allin';
  app.$('actionRow').querySelectorAll('button').find(button => button.getAttribute('data-a') === action).onclick();
  if (right) app.$('sizeRow').querySelectorAll('button')[0].onclick();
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
  assert.equal(storage.has(key), false);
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
