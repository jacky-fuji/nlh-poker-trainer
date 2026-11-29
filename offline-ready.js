/* Only the active service worker can confirm that this release's complete
   practice bank is on this device. navigator.onLine cannot tell us that. */
(function () {
  'use strict';
  const RELEASE = 11;
  const status = document.getElementById('offlineStatus');
  const retry = document.getElementById('offlineRetry');
  const messages = {
    preparing: 'オフライン用の問題を準備しています…',
    ready: 'オフライン準備完了',
    reload: '全ドリルを保存しました。再読み込みすると、この画面でも全問を使えます。',
    error: 'オフライン用の保存が完了していません。接続と端末の空き容量を確認してください。',
    unsupported: 'このブラウザーではオフライン保存を利用できません。'
  };
  function show(state) {
    status.setAttribute('data-state', state);
    status.textContent = messages[state];
    retry.hidden = state !== 'error' && state !== 'reload';
    retry.textContent = state === 'reload' ? '保存した版で開く' : '再試行';
  }
  if (!('serviceWorker' in navigator)) {
    show('unsupported');
    return;
  }

  const workers = navigator.serviceWorker;
  let registration;
  let latestCheck = 0;
  let repairRequested = false;

  function activated(worker) {
    return new Promise((resolve, reject) => {
      function changed() {
        if (worker.state !== 'activated' && worker.state !== 'redundant') return;
        worker.removeEventListener('statechange', changed);
        if (worker.state === 'activated') resolve();
        else reject(new Error('Installation did not complete'));
      }
      worker.addEventListener('statechange', changed);
      changed();
    });
  }

  function checkCache(worker, repair) {
    return new Promise((resolve, reject) => {
      const channel = new MessageChannel();
      // Older workers do not understand this request.
      const timer = setTimeout(() => {
        channel.port1.close();
        reject(new Error('No offline status from the worker'));
      }, repair ? 30000 : 5000);
      channel.port1.onmessage = event => {
        clearTimeout(timer);
        channel.port1.close();
        resolve(event.data?.release === RELEASE && event.data.ready === true);
      };
      worker.postMessage({type: 'nlh-offline-status', release: RELEASE, repair}, [channel.port2]);
    });
  }

  async function check() {
    const ticket = ++latestCheck;
    try {
      const candidate = registration.installing || registration.waiting || registration.active;
      if (!candidate) throw new Error('No active installation');
      if (candidate.state !== 'activated') {
        show('preparing');
        await activated(candidate);
      }
      const ready = await checkCache(candidate, repairRequested);
      if (ticket !== latestCheck) return;
      // Some browsers still attach an empty CSSStyleSheet after a failed request.
      const sheets = Array.from(document.styleSheets);
      const stylesReady = ['stats-analysis.css', 'free-play.css'].every(file => {
        const url = new URL(file, document.baseURI).href;
        return sheets.some(sheet => sheet.href === url && sheet.cssRules.length > 0);
      });
      const completePage = typeof FLOP_MATCHUPS !== 'undefined' && typeof POSITION_SOLUTIONS !== 'undefined'
        && typeof STACK_DRILLS !== 'undefined' && typeof ComparisonPractice !== 'undefined'
        && typeof PracticeAnalysis !== 'undefined' && typeof PracticeAnalysisUI !== 'undefined'
        && typeof FreeEngine !== 'undefined' && typeof FreePlayBots !== 'undefined'
        && typeof FreePlayReview !== 'undefined' && typeof FreePlayPostflop !== 'undefined'
        && typeof FreePlayFlopData !== 'undefined' && typeof FreePlayFlopReference !== 'undefined'
        && typeof FreePlayRiverReference !== 'undefined'
        && typeof FreePlayUI !== 'undefined' && typeof FreePlay !== 'undefined' && stylesReady;
      if (ready && !completePage) {
        // A script on this open page may have failed before the worker
        // cached a complete copy. Preserve feedback and edits on this page.
        const hasWork = window.statsChangedThisPage || Object.keys(window.custom || {}).length
          || document.querySelector('#view-play.active #fpTable, #view-play.active #fpReplay');
        if (repairRequested && workers.controller && !hasWork) {
          repairRequested = false;
          location.reload();
        } else show('reload');
      } else {
        repairRequested = false;
        show(ready ? 'ready' : 'error');
      }
    } catch {
      if (ticket === latestCheck) show('error');
    }
  }

  async function prepare(repair = false) {
    repairRequested = repair;
    show('preparing');
    try {
      let reg;
      try {
        reg = await workers.register('sw.js', {updateViaCache: 'none'});
      } catch (error) {
        reg = await workers.getRegistration();
        if (!reg) throw error;
      }
      if (reg !== registration) {
        registration = reg;
        reg.addEventListener('updatefound', () => check());
      }
      if (repair && !reg.installing) {
        // A complete installed release can still answer while disconnected.
        try { await reg.update(); } catch {}
      }
      await check();
    } catch {
      show('error');
    }
  }

  retry.onclick = () => {
    if (status.getAttribute('data-state') === 'reload') location.reload();
    else prepare(true);
  };
  workers.addEventListener('controllerchange', () => { if (registration) check(); });
  prepare();
})();
