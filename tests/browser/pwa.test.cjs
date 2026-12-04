const {test, before, after} = require('node:test');
const assert = require('node:assert/strict');
const {createServer} = require('node:http');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {chromium} = require('playwright');
const root = join(__dirname, '../..');
const html = readFileSync(join(root, 'index.html'), 'utf8');
const worker = readFileSync(join(root, 'service-worker.js'), 'utf8');
// The actual v5.6.8 lifecycle, used before sibling caches are seeded.
const legacyWorker = `const CACHE_NAME="rabic-gongsu-pro-v5-6-8";
const APP_FILES=["./","./index.html","./manifest.webmanifest","./version.json","./favicon.ico","./favicon-32.png","./icon-180.png","./icon-192.png","./icon-512.png","./icon-maskable-512.png"];
self.addEventListener("install",e=>{e.waitUntil(caches.open(CACHE_NAME).then(c=>c.addAll(APP_FILES)));self.skipWaiting()});
self.addEventListener("activate",e=>{e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k!==CACHE_NAME).map(k=>caches.delete(k)))));self.clients.claim()});
self.addEventListener("fetch",e=>{if(e.request.method!=="GET")return;e.respondWith(fetch(e.request).then(r=>{const copy=r.clone();caches.open(CACHE_NAME).then(c=>c.put(e.request,copy));return r}).catch(()=>caches.match(e.request).then(r=>r||caches.match("./index.html"))))});`;
let browser, server, origin;
let release = '5.6.11';
let legacy = false;
let failAsset = false;
let latest = '5.6.11';

before(async () => {
  browser = await chromium.launch({
    headless: true,
    ...(process.env.PWA_CHROMIUM_PATH ? {executablePath: process.env.PWA_CHROMIUM_PATH} : {}),
    args: ['--no-sandbox', '--disable-dev-shm-usage']
  });
  server = createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    res.setHeader('Cache-Control', 'no-store');
    if (url.pathname === '/setup') return res.end('<h1>Test setup</h1>');
    for (const [path, name] of [['spwn-note', 'spawn-note-v1.7.11'], ['other-app', 'other-app-v3']]) {
      if (url.pathname === '/' + path + '/sw.js') {
        res.setHeader('Content-Type', 'application/javascript');
        return res.end(`const CACHE=${JSON.stringify(name)};
          self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(['./','./index.html'])).then(()=>self.skipWaiting())));
          self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
          self.addEventListener('fetch',e=>e.respondWith(fetch(e.request).catch(()=>caches.open(CACHE).then(c=>c.match(e.request)))));`);
      }
      if (url.pathname === '/' + path + '/' || url.pathname === '/' + path + '/index.html') {
        res.setHeader('Content-Type', 'text/html');
        return res.end('<h1>' + path + ' offline sentinel</h1>');
      }
    }
    if (!url.pathname.startsWith('/daily-pay-app/')) {res.statusCode = 404; return res.end();}
    const file = url.pathname.slice('/daily-pay-app/'.length) || 'index.html';
    if (failAsset && file === 'icon-512.png') {res.statusCode = 503; return res.end('unavailable');}
    if (file === 'service-worker.js') {
      res.setHeader('Content-Type', 'application/javascript');
      return res.end(legacy ? legacyWorker : worker.replaceAll('5.6.11', release));
    }
    if (file === 'sw.js') {
      res.setHeader('Content-Type', 'application/javascript');
      return res.end(readFileSync(join(root, file)));
    }
    if (file === 'version.json') {
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({version: latest, message: 'Regression release'}));
    }
    if (file === 'index.html') {
      res.setHeader('Content-Type', 'text/html');
      return res.end(html.replaceAll('5.6.11', release));
    }
    if (!['manifest.webmanifest', 'favicon.ico', 'favicon-32.png', 'icon-180.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png'].includes(file)) {
      res.statusCode = 404; return res.end();
    }
    res.setHeader('Content-Type', file.endsWith('.png') ? 'image/png' : file.endsWith('.ico') ? 'image/x-icon' : 'application/manifest+json');
    res.end(readFileSync(join(root, file)));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = 'http://127.0.0.1:' + server.address().port;
});

after(async () => {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
});

async function register(page, path) {
  await page.evaluate(async path => {
    const reg = await navigator.serviceWorker.register(path, {updateViaCache: 'none'});
    const worker = reg.installing || reg.waiting || reg.active;
    if (worker.state !== 'activated') await new Promise((resolve, reject) => {
      worker.addEventListener('statechange', () => {
        if (worker.state === 'activated') resolve();
        if (worker.state === 'redundant') reject(new Error('worker install failed'));
      });
    });
  }, path);
}

async function seedUserData(page) {
  return page.evaluate(async () => {
    const ledger = JSON.stringify({version: 5,
      companies: [{id: 'default', name: '회귀검사 업체', rate: 200000, tax: 3.3, fixed: 0, color: '#2d6fbb'}],
      entries: {'2026-10-28': {companyId: 'default', units: 1.5, rate: 200000, type: '공사', memo: '보존할 공수', expenses: [{id: 'expense', type: 'fuel', amount: 50000, memo: '영수증', receiptIds: ['receipt-test']}]}},
      payments: {'2026-10|default': {amount: 100000, memo: '보존할 정산'}}, settings: {theme: 'navy', custom: '보존할 설정'}});
    localStorage.setItem('work-ledger-pro-v1', ledger);
    localStorage.setItem('user-setting-sentinel', 'settings survive');
    await new Promise((resolve, reject) => {
      const req = indexedDB.open('rabic-receipts-v1', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('receipts', {keyPath: 'id'});
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('receipts', 'readwrite');
        tx.objectStore('receipts').put({id: 'receipt-test', blob: new Blob(['receipt survives'], {type: 'text/plain'})});
        tx.oncomplete = () => {db.close(); resolve();};
        tx.onerror = () => reject(tx.error);
      };
    });
    return ledger;
  });
}

async function assertUserData(page, ledger) {
  const result = await page.evaluate(async () => {
    const receipt = await new Promise((resolve, reject) => {
      const req = indexedDB.open('rabic-receipts-v1', 1);
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const get = db.transaction('receipts').objectStore('receipts').get('receipt-test');
        get.onsuccess = () => {db.close(); resolve(get.result);};
      };
    });
    return {ledger: localStorage.getItem('work-ledger-pro-v1'), setting: localStorage.getItem('user-setting-sentinel'), receipt: await receipt.blob.text()};
  });
  assert.deepEqual(result, {ledger, setting: 'settings survive', receipt: 'receipt survives'});
}

async function waitForRelease(page, version) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const ready = await page.evaluate(async version => {
      const reg = await navigator.serviceWorker.getRegistration('./');
      const key = 'rabic-gongsu-pro:' + encodeURIComponent(new URL('./', location.href).href) + ':v' + version;
      const keys = await caches.keys();
      return reg?.active?.state === 'activated' && !reg.installing && keys.includes(key) && !keys.includes('rabic-gongsu-pro-v5-6-8');
    }, version);
    if (ready) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.fail('release did not activate: ' + version);
}

test('real v5.6.8 migration preserves sibling registrations/caches and user data; all apps work offline', {timeout: 60000}, async () => {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin + '/setup');
    legacy = true; release = '5.6.8'; latest = '5.6.8';
    await register(page, '/daily-pay-app/service-worker.js');
    await register(page, '/spwn-note/sw.js');
    await register(page, '/other-app/sw.js');
    const ledger = await seedUserData(page);
    const siblingScopes = await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).filter(r => !r.scope.endsWith('/daily-pay-app/')).map(r => r.scope).sort());
    legacy = false; release = latest = '5.6.11';
    await page.goto(origin + '/daily-pay-app/');
    await waitForRelease(page, release);
    assert.equal(await page.locator('.brand em').textContent(), 'v5.6.11');
    await assertUserData(page, ledger);
    const preserved = await page.evaluate(async () => ({keys: await caches.keys(), scopes: (await navigator.serviceWorker.getRegistrations()).filter(r => !r.scope.endsWith('/daily-pay-app/')).map(r => r.scope).sort()}));
    assert.ok(preserved.keys.includes('spawn-note-v1.7.11'));
    assert.ok(preserved.keys.includes('other-app-v3'));
    assert.deepEqual(preserved.scopes, siblingScopes);
    await context.setOffline(true);
    await page.goto(origin + '/daily-pay-app/?v=5.6.11&t=98765');
    assert.equal(await page.locator('.brand em').textContent(), 'v5.6.11');
    await assertUserData(page, ledger);
    const sibling = await context.newPage();
    for (const name of ['spwn-note', 'other-app']) {
      await sibling.goto(origin + '/' + name + '/');
      assert.equal(await sibling.locator('h1').textContent(), name + ' offline sentinel');
    }
    assert.deepEqual(errors, []);
    assert.ok(!(await page.locator('body').innerText()).includes('앱 실행 오류:'));
  } finally {legacy = false; release = latest = '5.6.11'; await context.close();}
});

test('update button installs the next release before reload; offline and failed updates preserve working cache', {timeout: 60000}, async () => {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(origin + '/setup');
    await register(page, '/spwn-note/sw.js');
    const ledger = await seedUserData(page);
    // Announce a future release while serving the installed release.
    latest = '5.6.12'; release = '5.6.11';
    await page.goto(origin + '/daily-pay-app/');
    await waitForRelease(page, release);
    await page.locator('#updateBanner.show').waitFor();
    const beforeKeys = await page.evaluate(() => caches.keys());
    await context.setOffline(true);
    await page.locator('#updateNow').click();
    await page.waitForFunction(() => document.querySelector('#updateMessage').textContent.includes('기존 기록'));
    assert.deepEqual(await page.evaluate(() => caches.keys()), beforeKeys);
    await assertUserData(page, ledger);
    await context.setOffline(false);
    release = '5.6.12'; failAsset = true;
    await page.locator('#updateNow').click();
    await page.waitForFunction(() => !document.querySelector('#updateNow').disabled);
    assert.equal(await page.locator('.brand em').textContent(), 'v5.6.11');
    assert.ok((await page.evaluate(() => caches.keys())).includes(beforeKeys.find(k => k.endsWith(':v5.6.11'))));
    await assertUserData(page, ledger);
    await context.setOffline(true);
    await page.reload();
    assert.equal(await page.locator('.brand em').textContent(), 'v5.6.11');
    await assertUserData(page, ledger);
    await context.setOffline(false);
    await page.locator('#updateBanner.show').waitFor();
    failAsset = false;
    await page.locator('#updateNow').click();
    await page.waitForURL(/v=5.6.12/);
    await waitForRelease(page, release);
    assert.equal(await page.locator('.brand em').textContent(), 'v5.6.12');
    const keys = await page.evaluate(() => caches.keys());
    assert.ok(!keys.some(k => k.endsWith(':v5.6.11')));
    assert.ok(keys.includes('spawn-note-v1.7.11'));
    await assertUserData(page, ledger);
    await context.setOffline(true);
    await page.reload();
    assert.equal(await page.locator('.brand em').textContent(), 'v5.6.12');
    await assertUserData(page, ledger);
  } finally {failAsset = false; release = latest = '5.6.11'; await context.close();}
});

test('legacy sw.js registration uses the same isolated offline cache', {timeout: 30000}, async () => {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(origin + '/setup');
    await register(page, '/spwn-note/sw.js');
    await register(page, '/daily-pay-app/sw.js');
    assert.ok((await page.evaluate(() => caches.keys())).includes('spawn-note-v1.7.11'));
    await context.setOffline(true);
    await page.goto(origin + '/daily-pay-app/?v=5.6.11');
    assert.equal(await page.locator('.brand em').textContent(), 'v5.6.11');
  } finally {await context.close();}
});

test('monthly settlement PNG shows each day’s labor and expenses, including expense-only days', {timeout: 30000}, async () => {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.addInitScript(() => {
      window.__reportCanvasText = [];
      const fillText = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (value, x, y, ...args) {
        window.__reportCanvasText.push({text: String(value), x, y});
        return fillText.call(this, value, x, y, ...args);
      };
    });
    await page.goto(origin + '/setup');
    await page.evaluate(() => {
      localStorage.setItem('work-ledger-pro-v1', JSON.stringify({
        version: 5,
        companies: [{id: 'default', name: '테스트 업체', rate: 200000, tax: 3.3, fixed: 0}],
        entries: {
          '2026-12-01': {
            companyId: 'default', units: 1.5, rate: 200000,
            expenses: [{id: 'fuel', type: 'fuel', amount: 50000, memo: '주유 영수증'}]
          },
          '2026-12-02': {
            companyId: 'default', units: 0, rate: 200000,
            expenses: [{id: 'meal', type: 'meal', amount: 7000, memo: '점심 영수증'}]
          },
          '2026-12-03': {
            companyId: 'default', units: 1, rate: 200000,
            expenses: [
              {id: 'fuel-2', type: 'fuel', amount: 20000, memo: '교통비'},
              {id: 'meal-2', type: 'meal', amount: 12000, memo: '식비'}
            ]
          }
        }
      }));
    });
    await page.goto(origin + '/daily-pay-app/');
    await page.locator('#monthJump').fill('2026-12');
    await page.locator('#monthJump').dispatchEvent('change');
    await page.locator('.nav[data-page="records"]').click();
    await page.locator('#savePng').click();
    await page.locator('#pngPreviewLayer').waitFor();
    const cells = await page.evaluate(() => {
      const calls = window.__reportCanvasText;
      const start = calls.findIndex(call => call.text === '출근 달력');
      const end = calls.findIndex((call, index) => index > start && call.text === '경비 내역');
      if (start < 0) return null;
      const calendar = calls.slice(start, end < 0 ? undefined : end);
      const first = calendar.find(call => call.text === '1');
      const second = calendar.find(call => call.text === '2');
      const third = calendar.find(call => call.text === '3');
      const nextWeek = calendar.find(call => call.text === '8');
      if (!first || !second || !third || !nextWeek) return null;
      const width = second.x - first.x;
      const height = nextWeek.y - first.y;
      const inCell = (call, day) =>
        call.x >= day.x - 17 && call.x < day.x - 17 + width &&
        call.y >= day.y - 27 && call.y < day.y - 27 + height;
      return {
        day1: calendar.filter(call => inCell(call, first)),
        day2: calendar.filter(call => inCell(call, second)),
        day3: calendar.filter(call => inCell(call, third))
      };
    });
    assert.ok(cells, 'calendar and both date cells should be drawn');
    const labor = cells.day1.find(call => call.text.includes('300,000원'));
    const expense = cells.day1.find(call => call.text === '유류비 50,000원');
    assert.ok(labor, 'December 1 should show 1.5 × 200,000원');
    assert.ok(expense, 'December 1 should show its 50,000원 expense');
    assert.ok(labor.y < expense.y, 'labor and expense should occupy separate lines');
    assert.ok(cells.day1.some(call => call.text.includes('주유 영수증')), 'December 1 should show its expense memo in the calendar');
    assert.ok(cells.day2.some(call => call.text === '식비 7,000원'), 'expense-only day should show its expense');
    assert.ok(cells.day2.some(call => call.text.includes('점심 영수증')), 'expense-only day should show its memo in the calendar');
    assert.ok(!cells.day2.some(call => /^(노무비|일당|0원)/.test(call.text)), 'expense-only day should not show labor');
    assert.ok(cells.day3.some(call => call.text === '경비 2건 32,000원'), 'multiple expenses should be totaled on their date');
  } finally {await context.close();}
});

test('monthly settlement PNG includes every expense and the complete wrapped memo', {timeout: 30000}, async () => {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.addInitScript(() => {
      window.__reportCanvasText = [];
      const fillText = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (value, x, y, ...args) {
        window.__reportCanvasText.push({text: String(value), x, y});
        return fillText.call(this, value, x, y, ...args);
      };
    });
    await page.goto(origin + '/setup');
    const longMemo = '긴메모 시작 ' +
      '출장 장비 운반과 거래처 방문 과정에서 발생한 경비를 영수증과 대조하여 기록했습니다. '.repeat(3) +
      '긴메모 끝';
    await page.evaluate(longMemo => {
      const entries = {};
      for (let day = 1; day <= 14; day++) {
        const date = '2026-12-' + String(day).padStart(2, '0');
        entries[date] = {
          companyId: 'default', units: 1, rate: 200000,
          expenses: [{
            id: 'expense-' + day,
            type: day % 2 ? 'fuel' : 'meal',
            amount: 1000 + day,
            memo: day === 14 ? longMemo : '경비메모-' + String(day).padStart(2, '0')
          }]
        };
      }
      localStorage.setItem('work-ledger-pro-v1', JSON.stringify({
        version: 5,
        companies: [{id: 'default', name: '테스트 업체', rate: 200000, tax: 3.3, fixed: 0}],
        entries
      }));
    }, longMemo);
    await page.goto(origin + '/daily-pay-app/');
    await page.locator('#monthJump').fill('2026-12');
    await page.locator('#monthJump').dispatchEvent('change');
    await page.locator('.nav[data-page="records"]').click();
    await page.locator('#savePng').click();
    await page.locator('#pngPreviewLayer').waitFor();
    const detail = await page.evaluate(() => {
      const calls = window.__reportCanvasText;
      const start = calls.findIndex(call => call.text === '상세 내역');
      if (start < 0) return null;
      const end = calls.findIndex((call, index) => index > start && call.text.startsWith('라비c공수 Pro v'));
      const rows = calls.slice(start, end < 0 ? undefined : end);
      const memoHeader = rows.find(call => call.text === '메모');
      if (!memoHeader) return null;
      return {
        texts: rows.map(call => call.text),
        memos: rows.filter(call => Math.abs(call.x - memoHeader.x) < 2 && call.y > memoHeader.y).map(call => call.text)
      };
    });
    assert.ok(detail, 'the expense detail section should be drawn');
    const memoText = detail.memos.join('');
    for (let day = 1; day <= 13; day++) {
      assert.ok(memoText.includes('경비메모-' + String(day).padStart(2, '0')), 'expense ' + day + ' should appear in detail');
    }
    assert.ok(detail.memos.length > 14, 'the long memo should wrap into multiple visible lines');
    assert.ok(memoText.includes(longMemo), 'the complete long memo should appear without truncation');
    assert.ok(detail.texts.some(text => text.includes('12.14')), 'the 14th expense date should appear');
    assert.ok(detail.texts.includes('식비'), 'the 14th expense category should appear');
    assert.ok(detail.texts.includes('1,014원'), 'the 14th expense amount should appear');
    assert.ok(!detail.texts.some(text => text.includes('외 2건은 앱에서 확인')), 'the report should not defer expenses to the app');
  } finally {await context.close();}
});

