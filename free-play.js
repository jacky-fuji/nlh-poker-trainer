// An accepted decision, subsequent CPU actions and any resulting payout are
// committed together. The screen is updated only after IndexedDB commits.
const FreePlay = (() => {
  'use strict';
  const analysisVersion = 2;
  const dbName = 'nlh-free-play-v1';
  let database, channel, initialized = false, pendingRefresh = false;
  let busy = false, error = '', screen = 'lobby', selected = null, active = null;
  let reviewTask = null;
  let archives = [], table = null, tableFrames = [], rows = [], reports = [], summary = null, detail = null, progress = null, rangesData = null;

  function connect() {
    if (!database) database = new Promise((resolve, reject) => {
      const opening = indexedDB.open(dbName, 1);
      opening.onupgradeneeded = () => {
        const db = opening.result;
        db.createObjectStore('meta');
        db.createObjectStore('sessions', {keyPath:'id'});
        for (const name of ['hands', 'reports']) {
          const store = db.createObjectStore(name, {keyPath:['sessionId', 'number']});
          store.createIndex('sessionId', 'sessionId');
        }
      };
      opening.onerror = () => reject(opening.error);
      opening.onsuccess = () => {
        const db = opening.result;
        db.onversionchange = () => { db.close(); database = null; };
        resolve(db);
      };
    }).catch(cause => { database = null; throw cause; });
    return database;
  }

  async function transaction(names, mode, work) {
    const db = await connect();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(names, mode);
      let failure;
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(failure || tx.error || new Error('保存が中断されました。'));
      function abort(cause) { failure = cause; tx.abort(); }
      try { work(tx, abort); } catch (cause) { abort(cause); }
    });
  }

  const conflict = () => new Error('別の画面で対局が更新されました。最新の局面を確認してください。');

  function applySteps(hand) {
    while (!hand.done && hand.actor !== 0) {
      const seat = hand.actor;
      const view = FreeEngine.view(hand, seat);
      const player = view.seats[seat];
      const chart = FREQ_TABLE['6max'][player.pos];
      const frequency = chart ? chart[handKeyFromCards(...player.cards)] || 0 : undefined;
      const action = FreePlayBots.decide(view, FreePlayBots.profiles[seat - 1].id, Math.random, frequency);
      FreeEngine.act(hand, action);
    }
    return hand;
  }

  function nextDeal(number, button, stacks) {
    const seed = crypto.getRandomValues(new Uint32Array(1))[0];
    // Cash-game table: stacks carry over between hands. A CPU who can no
    // longer post the big blind reloads to 100 BB, as a player rebuying
    // at the table would; the hero reloads explicitly (top-up / rebuy).
    const start = (stacks || [200,200,200,200,200,200]).slice();
    for (let i = 1; i < start.length; i++) if (start[i] < 2) start[i] = 200;
    return applySteps(FreeEngine.newHand({number, button, seed, stacks:start}));
  }

  function capture(session, hand) {
    session.live = {initial:hand.initial, actions:hand.actions};
    if (!hand.done) return null;
    const finished = FreeEngine.view(hand, 0);
    const hero = finished.seats[0];
    const record = {sessionId:session.id, number:session.number, net:hero.stack - hero.start,
      position:hero.pos, cards:hero.cards, starred:session.starred,
      // The recorded pot is the contested pot (result.pot), matching the
      // table display. Uncalled refunds were never part of a pot.
      pot:finished.result.pot, ...session.live};
    session.net += record.net;
    session.completed++;
    return record;
  }

  function showSession(session) {
    if (!session) { selected = table = null; tableFrames = []; return; }
    selected = session;
    // Build every intermediate frame so the UI can show the action one step
    // at a time instead of jumping straight to the hero's next decision.
    const hand = FreeEngine.newHand(session.live.initial);
    tableFrames = [FreeEngine.view(hand, 0)];
    for (const action of session.live.actions) {
      FreeEngine.act(hand, action);
      tableFrames.push(FreeEngine.view(hand, 0));
    }
    table = tableFrames[tableFrames.length - 1];
  }

  function clearReview() {
    rows = []; reports = []; summary = detail = progress = null;
  }

  function publicSession(session) {
    if (!session) return null;
    const {id,status,startedAt,endedAt,number,completed,net,starred} = session;
    return {id,status,startedAt,endedAt,number,completed,net,starred};
  }

  function render() {
    const session = screen === 'lobby' ? active : selected;
    FreePlayUI.render({
      screen, busy, loading:!initialized && busy, error, progress, session:publicSession(session), table,
      frames:screen === 'table' ? tableFrames : null,
      profiles:[null, ...FreePlayBots.profiles], sessions:archives, hands:rows.map(row => ({
        number:row.number, net:row.net, position:row.position, cards:row.cards, pot:row.pot, starred:row.starred
      })), summary, detail, ranges:screen === 'ranges' ? rangesData : null
    }, controls);
  }

  async function refresh() {
    let sessions, activeId;
    await transaction(['meta','sessions'], 'readonly', tx => {
      const all = tx.objectStore('sessions').getAll(), current = tx.objectStore('meta').get('active');
      all.onsuccess = () => { sessions = all.result; };
      current.onsuccess = () => { activeId = current.result; };
    });
    active = sessions.find(s => s.id === activeId) || null;
    archives = sessions.filter(s => s.status === 'ended').sort((a,b) => b.endedAt-a.endedAt).map(publicSession);
    if (selected) {
      const latest = sessions.find(s => s.id === selected.id);
      if (latest && latest.revision !== selected.revision) {
        clearReview();
        if (screen !== 'lobby') screen = latest.status === 'playing' ? 'table' : 'lobby';
      }
      showSession(latest);
    }
    initialized = true;
  }

  async function operation(work) {
    if (busy) return;
    busy = true;
    error = '';
    try {
      render();
      await work();
    } catch (cause) {
      if (cause.name === 'QuotaExceededError') error = '端末の空き容量が足りず、今回の変更を保存できませんでした。';
      else if (cause.name === 'SecurityError' || typeof indexedDB === 'undefined') error = '対局にはこの端末のブラウザーでのデータ保存を許可してください。';
      else error = cause.message || '対局を読み込めませんでした。';
      try { await refresh(); } catch { /* Keep the last committed screen available for retry. */ }
    } finally {
      progress = null;
      busy = false;
      render();
      if (pendingRefresh) {
        pendingRefresh = false;
        await operation(refresh);
      }
    }
  }

  // Compare the persisted session revision in the same transaction as its
  // replacements, so two tabs cannot advance or pay out the same hand twice.
  async function save(session, previous, {completed = null, toggle = null} = {}) {
    session.revision = previous ? previous.revision + 1 : 1;
    await transaction(['sessions','meta','hands'], 'readwrite', (tx, abort) => {
      const sessions = tx.objectStore('sessions'), meta = tx.objectStore('meta'), hands = tx.objectStore('hands');
      const check = previous ? sessions.get(session.id) : meta.get('active');
      check.onsuccess = () => {
        if (previous ? check.result?.revision !== previous.revision : check.result) return abort(conflict());
        sessions.put(session);
        if (!previous) meta.put(session.id, 'active');
        if (session.status === 'ended' && previous?.status !== 'ended') meta.delete('active');
        for (const record of [completed].flat()) if (record) hands.add(record);
        if (toggle !== null) {
          const request = hands.get([session.id, toggle]);
          request.onsuccess = () => {
            if (!request.result) return abort(new Error('ハンド履歴が見つかりません。'));
            hands.put({...request.result, starred:!request.result.starred});
          };
        }
      };
    });
    selected = session;
    if (session.status !== 'ended') active = session;
    showSession(session);
    if (session.status === 'ended' && previous?.status !== 'ended') await refresh();
    channel?.postMessage({id:session.id, revision:session.revision});
  }

  async function open() {
    if (typeof FreePlayBots === 'undefined' || typeof FreeEngine === 'undefined' ||
        typeof FreePlayUI === 'undefined' || typeof FreePlayReview === 'undefined' || typeof FreePlayPostflop === 'undefined' ||
        typeof FreePlayFlopReference === 'undefined' || typeof FreePlayFlopData === 'undefined' ||
        typeof FreePlayRiverReference === 'undefined') {
      document.getElementById('freePlayPanel').textContent = '対局用ファイルの読み込みが完了していません。接続後に再読み込みしてください。';
      return;
    }
    if (!channel && typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel(dbName);
      channel.onmessage = () => {
        if (busy) pendingRefresh = true;
        else operation(refresh);
      };
    }
    return operation(async () => {
      await refresh();
      if (!selected && active && active.status === 'playing') {
        showSession(active);
        screen = 'table';
      }
    });
  }

  async function start() {
    if (active) throw conflict();
    const session = {id:crypto.randomUUID(), startedAt:Date.now(), endedAt:null, status:'playing',
      number:1, completed:0, net:0, starred:false};
    const hand = nextDeal(1, Math.floor(Math.random()*6));
    await save(session, null, {completed:capture(session, hand)});
    screen = 'table';
    clearReview();
  }

  function playing() {
    if (!selected || selected.id !== active?.id || selected.status !== 'playing') throw conflict();
    return selected;
  }

  async function act(action) {
    const previous = playing(), session = {...previous};
    const hand = FreeEngine.replay(previous.live.initial, previous.live.actions);
    if (hand.done || hand.actor !== 0) throw conflict();
    FreeEngine.act(hand, action);
    applySteps(hand);
    const record = capture(session, hand);
    // A fold is an ordinary action: the hand plays out to the end (the
    // remaining CPUs finish it and the result is shown), and the player
    // advances with Next. Settling a folded hand instantly and dealing
    // the next one hid the rest of the hand and made the table's chip
    // movement impossible to follow.
    await save(session, previous, {completed:record});
  }

  async function dealNext(adjust) {
    const previous = playing();
    if (!table.done) throw new Error('現在のハンドを最後までプレイしてください。');
    const session = {...previous, number:previous.number + 1, starred:false};
    let stacks = table.seats.map(s => s.stack);
    if (adjust === 'topup') stacks[0] = Math.max(stacks[0], 200);
    else if (adjust === 'reset') stacks = stacks.map(() => 200);
    else if (stacks[0] < 2) throw new Error('チップが不足しています。リバイして次のハンドへ進んでください。');
    const hand = nextDeal(session.number, (table.button + 1) % 6, stacks);
    await save(session, previous, {completed:capture(session, hand)});
  }

  async function next() { return dealNext(); }

  async function resume() {
    if (!active) { screen = 'lobby'; return; }
    if (active.status === 'paused') await save({...active, status:'playing'}, active);
    else showSession(active);
    screen = 'table';
    clearReview();
  }

  async function showRanges() {
    let records = [];
    await transaction(['hands'], 'readonly', tx => {
      const all = tx.objectStore('hands').getAll();
      all.onsuccess = () => { records = all.result; };
    });
    rangesData = {...OpenRange.analyze(records, {rfiTable:FREQ_TABLE['6max']}), chart:FREQ_TABLE['6max']};
    screen = 'ranges';
  }

  async function pause() {
    if (selected?.status === 'playing') await save({...selected, status:'paused'}, selected);
  }

  async function end() {
    if (!selected || selected.status === 'ended' || !table.done) throw new Error('ハンドが終わった時点で対局を終了できます。');
    await save({...selected, status:'ended', endedAt:Date.now()}, selected);
    await review(selected.id);
  }

  async function readSession(id) {
    if (id === active?.id) return active;
    let found;
    await transaction(['sessions'],'readonly',tx => {
      const record = tx.objectStore('sessions').get(id);
      record.onsuccess = () => { found = record.result; };
    });
    if (!found) throw new Error('この対局の履歴が見つかりません。');
    return found;
  }

  // The worker replays each hand once to obtain decision-time inputs. Persist
  // reports independently from bookmarks so future visits need no solving.
  function requestReports(worker, batch, signal) {
    return new Promise((resolve, reject) => {
      const cancel = () => reject(signal.reason);
      if (signal.aborted) return cancel();
      signal.addEventListener('abort', cancel, {once:true});
      worker.onerror = () => {
        signal.removeEventListener('abort', cancel);
        reject(new Error('分析を読み込めませんでした。オフライン準備の状態を確認してください。'));
      };
      worker.onmessage = ({data}) => {
        signal.removeEventListener('abort', cancel);
        if (data.error) reject(new Error(data.error));
        else resolve(data.reports);
      };
      worker.postMessage({hands:batch.map(({initial,actions}) => ({initial,actions})), rfiTable:FREQ_TABLE['6max']});
    });
  }

  async function review(id) {
    const session = await readSession(id || selected?.id || active?.id);
    showSession(session);
    await pause();
    screen = 'review';
    clearReview();
    let cached;
    await transaction(['hands','reports'],'readonly', tx => {
      const history = tx.objectStore('hands').index('sessionId').getAll(session.id);
      const analysis = tx.objectStore('reports').index('sessionId').getAll(session.id);
      history.onsuccess = () => { rows = history.result.sort((a,b) => a.number-b.number); };
      analysis.onsuccess = () => { cached = analysis.result; };
    });
    const byNumber = new Map(cached.filter(r => r.version === analysisVersion).map(r => [r.number,r.analysis]));
    const missing = rows.filter(r => !byNumber.has(r.number));
    if (missing.length) {
      const worker = new Worker('free-play-review-worker.js');
      reviewTask = new AbortController();
      try {
        for (let i=0; i<missing.length; i+=20) {
          progress = {done:rows.length-missing.length+i, total:rows.length};
          render();
          const batch = await requestReports(worker, missing.slice(i,i+20), reviewTask.signal);
          await transaction(['reports'],'readwrite',tx => {
            const store = tx.objectStore('reports');
            for (const analysis of batch) {
              byNumber.set(analysis.number, analysis);
              store.put({sessionId:session.id, number:analysis.number, version:analysisVersion, analysis});
            }
          });
        }
        if (reviewTask.signal.aborted) throw reviewTask.signal.reason;
      } catch (cause) {
        if (!reviewTask.signal.aborted) throw cause;
        screen = 'lobby';
        clearReview();
        return;
      } finally {
        worker.terminate();
        reviewTask = null;
      }
    }
    reports = rows.map(row => byNumber.get(row.number));
    summary = FreePlayReview.summary(reports);
  }

  function inspect(number) {
    detail = null;
    if (number == null) return;
    const row = rows.find(r => r.number === number);
    if (!row) throw new Error('このハンドは完了後に振り返れます。');
    const hand = FreeEngine.newHand(row.initial);
    const frames = [FreeEngine.view(hand, 0)];
    for (const action of row.actions) {
      FreeEngine.act(hand, action);
      frames.push(FreeEngine.view(hand, 0));
    }
    // A hand history is for study: reveal every seat's dealt cards in the
    // replay, including players who folded. Live play still hides them.
    const dealt = hand.seats.map(s => s.cards.slice());
    for (const frame of frames) frame.seats.forEach((seat, i) => { seat.cards = dealt[i].slice(); });
    detail = {number, frames, analysis:reports.find(r => r.number === number), starred:row.starred};
  }

  async function star(number = selected.number) {
    const previous = selected;
    if (!previous) throw conflict();
    const current = number === previous.number;
    const session = {...previous, starred:current ? !previous.starred : previous.starred};
    const settled = number <= session.completed;
    if (!current && !settled) throw new Error('このハンドは見つかりません。');
    await save(session, previous, {toggle:settled ? number : null});
    const row = rows.find(r => r.number === number);
    if (row) row.starred = !row.starred;
    if (detail?.number === number) detail.starred = row.starred;
  }

  const controls = {
    start:() => operation(start), act:action => operation(() => act(action)), next:() => operation(next),
    topup:() => operation(() => dealNext('topup')), resetTable:() => operation(() => dealNext('reset')),
    pause:() => operation(() => review(selected.id)), resume:() => operation(resume), end:() => operation(end),
    cancelReview:() => reviewTask?.abort(),
    review:id => operation(() => review(id)), table:() => operation(async () => {
      if (selected?.status === 'ended') { screen = 'lobby'; clearReview(); }
      else await resume();
    }),
    detail:number => operation(() => inspect(number)), star:number => operation(() => star(number)),
    ranges:() => operation(showRanges),
    lobby:() => operation(async () => { await pause(); screen = 'lobby'; clearReview(); }),
    retry:() => screen === 'review' && selected ? operation(() => review(selected.id)) : open()
  };
  return {open};
})();
