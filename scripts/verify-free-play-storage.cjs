// Exercise real IndexedDB compare-and-swap, atomic rollback and retry in two
// browser tabs. Disabling broadcasts keeps the second tab reproducibly stale.
'use strict';
const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {Site} = require('./verify-pwa.cjs');

async function snapshot(page) {
  return page.evaluate(async () => {
    const db = await new Promise((resolve,reject) => {
      const r = indexedDB.open('nlh-free-play-v1'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
    });
    const result = await new Promise((resolve,reject) => {
      const tx = db.transaction(['sessions','hands']);
      const sessions = tx.objectStore('sessions').getAll(), hands = tx.objectStore('hands').getAll();
      tx.oncomplete = () => resolve({sessions:sessions.result,hands:hands.result});
      tx.onabort = () => reject(tx.error);
    });
    db.close();
    return result;
  });
}
async function run() {
  const site = new Site({});
  await site.start();
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium',args:['--no-sandbox']});
  try {
    const context = await browser.newContext();
    await context.addInitScript(() => {
      delete window.BroadcastChannel;
      // Always seat the hero UTG on the first hand so fold pays out the table.
      const random = Math.random;
      Math.random = () => {
        if (!window.forceButton) return random();
        window.forceButton = false;
        return 0.5;
      };
    });
    const [one,two] = await Promise.all([context.newPage(),context.newPage()]);
    await Promise.all([one,two].map(async page => {
      await page.goto(site.url);
      await page.locator('#tab-play').click();
      await page.locator('#fpStart:enabled').waitFor();
      await page.evaluate(() => { window.forceButton = true; });
    }));
    await one.locator('#fpStart').click();
    await one.locator('#fpStar:enabled').waitFor();
    await two.locator('#fpStart').click();
    await two.getByRole('alert').filter({hasText:'別の画面'}).waitFor();
    assert.equal((await snapshot(one)).sessions.length,1);
    await two.locator('#fpResume').click();
    await two.locator('#fpStar:enabled').waitFor();
    await one.locator('#fpStar').click();
    await one.locator('#fpStar[aria-pressed="true"]:enabled').waitFor();
    await two.locator('#fpStar').click();
    await two.getByRole('alert').filter({hasText:'別の画面'}).waitFor();
    const before = await snapshot(one);
    assert.equal(before.sessions[0].starred,true);

    // Force a database failure after session.put but before its corresponding
    // history row can commit. A failed payout must keep the hand playable.
    await one.evaluate(() => {
      const add = IDBObjectStore.prototype.add;
      IDBObjectStore.prototype.add = function(...args) {
        if (this.name === 'hands') {
          IDBObjectStore.prototype.add = add;
          const result = add.apply(this,args);
          this.transaction.abort();
          return result;
        }
        return add.apply(this,args);
      };
    });
    const fold = one.locator('#fpActions [data-fp-action="fold"]');
    await fold.click();
    await one.getByRole('alert').waitFor();
    assert.deepEqual(await snapshot(one),before);
    await fold.click();
    // Folding plays the hand out: the CPUs finish it, the result is
    // shown, and the table stays on hand 1 until the player advances.
    await one.locator('#fpNext:enabled, #fpRebuy:enabled').first().waitFor();
    await one.locator('#fpStar:enabled').waitFor();
    const after = await snapshot(one);
    assert.equal(after.hands.length,1);
    assert.equal(after.hands[0].starred,true);
    assert.equal(after.sessions[0].completed,1);
    assert.equal(after.sessions[0].net,after.hands[0].net);
    assert.equal(after.sessions[0].revision,before.sessions[0].revision+1);
    // Hold only the first review job to exercise cancellation deterministically.
    // The subsequent request uses the unmodified worker and the committed hand.
    await one.evaluate(() => {
      const WorkerImpl = Worker;
      window.Worker = class extends WorkerImpl {
        postMessage() { window.Worker = WorkerImpl; }
      };
    });
    await one.locator('#fpPause').click();
    await one.locator('#fpCancelReview').click();
    await one.locator('#fpOpenReview').click();
    await one.locator('#fpSummary').getByText('1ハンド　収支', {exact:false}).waitFor();
    assert.equal((await snapshot(one)).hands.length,1);
    console.log('PASS cancelled an unfinished review and analyzed the same saved hand on resumption');
    console.log('PASS two concurrent session starts, stale bookmark, atomic payout rollback, retry and single history row');
  } finally {
    await browser.close();
    await site.stop();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
