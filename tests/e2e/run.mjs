// E2E: iPhone サイズの Chromium で主要フローを通しで操作する（backend はモックに差し替え）
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SHOTS = process.env.SHOTS_DIR || path.join(ROOT, 'tests/e2e/screenshots');
fs.mkdirSync(SHOTS, { recursive: true });

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
// SITE_DIR を指定すると、公開用にビルドしたディレクトリ（版スタンプ済み）を対象にする
const SITE = path.resolve(process.env.SITE_DIR || ROOT);
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === '/') p = '/index.html';
  const file = path.join(SITE, p);
  if (!file.startsWith(SITE) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1,
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
});
const page = await context.newPage();
await page.route(/\/js\/backend\.js(\?.*)?$/, (r) => r.fulfill({ path: path.join(ROOT, 'tests/e2e/mockBackend.js'), contentType: 'text/javascript' }));
await page.route(/\/config\.js(\?.*)?$/, (r) => r.fulfill({ body: 'window.APP_CONFIG={}', contentType: 'text/javascript' }));
const consoleErrors = [];
page.on('pageerror', (e) => consoleErrors.push(e.message));
page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));
const dialogs = [];
page.on('dialog', async (d) => { dialogs.push(d.message()); await d.accept(); });

const step = async (name, fn) => {
  try { await fn(); console.log('  ✓', name); }
  catch (e) { console.log('  ✗', name); throw e; }
};
const shot = (name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
const noHScroll = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'horizontal scroll');
const makeImage = (w, h, color) => page.evaluate(([w, h, color]) => {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d'); ctx.fillStyle = color; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#fff'; ctx.font = `${h / 4}px sans-serif`; ctx.fillText(color, 20, h / 2);
  return c.toDataURL('image/png').split(',')[1];
}, [w, h, color]).then((b64) => ({ name: `${color}.png`, mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') }));
const mock = (fn, arg) => page.evaluate(fn, arg);
const storeCard = (name) => page.locator('.store-card', { has: page.locator('h3', { hasText: name }) });
async function addDiscount(type, value, applied = true) {
  await page.click('[data-add-discount]');
  const row = page.locator('.discount-row').last();
  assert.equal(await row.locator('[data-f=value]').inputValue(), '', '追加した割引欄は空欄（0が入らない）');
  assert.equal(await row.locator('[data-f=type]').inputValue(), 'percent', '追加した割引は％引きが初期値');
  await row.locator('[data-f=type]').selectOption(type);
  const r = page.locator('.discount-row').last(); // 種類変更で行が描き直される
  await r.locator('[data-f=value]').fill(String(value));
  await r.locator('[data-f=applied]').setChecked(applied);
}
async function fillRecord({ price, volume, quantity, discounts, event, image }) {
  if (price !== undefined) await page.fill('[name=regularPrice]', String(price));
  if (volume !== undefined) await page.fill('[name=volume]', String(volume));
  if (quantity !== undefined) await page.fill('[name=quantity]', String(quantity));
  for (const d of discounts || []) await addDiscount(...d);
  if (event) await page.fill('[name=eventName]', event);
  if (image) {
    await page.setInputFiles('[name=image]', image);
    await page.waitForSelector('.photo-picker.has-new');
  }
}
const save = async () => { await page.click('button[type=submit]'); };
/** 指で「≡」をつかんで dy ピクセル動かす（CDP のタッチ入力。iPhone と同じくタッチで操作する） */
async function touchDrag(locator, dy) {
  const box = await locator.boundingBox();
  const x = box.x + box.width / 2;
  const y0 = box.y + box.height / 2;
  const cdp = await context.newCDPSession(page);
  const touch = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  await touch('touchStart', y0);
  for (let i = 1; i <= 10; i++) await touch('touchMove', y0 + (dy * i) / 10);
  await shot('02a-store-dragging');
  await touch('touchEnd', y0 + dy);
  await cdp.detach();
}
const storeOrder = () => page.evaluate(() => [...document.querySelectorAll('.store-row .item-title')].map((e) => e.textContent.replace(/\s*›$/, '')).join());
const storeIdOf = (name) => mock((n) => window.__mock.db.stores.find((s) => s.name === n).id, name);
const cardNames = () => page.locator('.store-card h3').allTextContents();

let productId;
try {
  await step('未ログインはログイン画面へリダイレクト', async () => {
    await page.goto(base + '/');
    await page.waitForURL(/#\/login$/);
    await page.fill('[name=email]', 'user1@example.com');
    await page.fill('[name=password]', 'wrong');
    await page.click('button[type=submit]');
    await page.waitForSelector('.form-error:not([hidden])');
    assert.match(await page.textContent('.form-error'), /正しくありません/);
    await shot('01-login');
  });
  await step('ログイン → 商品一覧', async () => {
    await page.fill('[name=password]', 'password123');
    await page.click('button[type=submit]');
    await page.waitForSelector('.product-grid .empty');
    assert.equal(await page.isVisible('#logout'), true);
  });
  await step('店舗の登録・表示順変更・編集', async () => {
    await page.click('text=店舗管理');
    await page.click('.add-store button');
    assert.match(await page.textContent('[data-error-for=name]'), /入力/);
    for (const [n, k] of [['ドラッグA', 'store'], ['スーパーB', 'store'], ['通販C', 'ec']]) {
      await page.fill('.add-store [name=name]', n);
      await page.selectOption('.add-store [name=kind]', k);
      await page.click('.add-store button');
      await page.waitForSelector(`.store-row:has-text("${n}")`);
    }
    // 「≡」を指でつかんで1つ上へ（行の高さ＋すき間ぶんより少し多めに動かす）
    const rowH = await page.locator('.store-row').first().evaluate((r) => r.offsetHeight + 8);
    await touchDrag(page.locator('.store-row', { hasText: '通販C' }).locator('.drag-handle'), -rowH * 0.8);
    await page.waitForFunction(() => [...document.querySelectorAll('.store-row .item-title')].map((e) => e.textContent.replace(/\s*›$/, '')).join() === 'ドラッグA,通販C,スーパーB');
    await page.waitForSelector('.store-row:not(.dragging)');
    assert.deepEqual(await mock(() => [...window.__mock.db.stores].sort((a, b) => a.sort_order - b.sort_order).map((s) => s.name)), ['ドラッグA', '通販C', 'スーパーB'], '並び順が保存される');
    // 少しだけ動かして離したら順番は変わらない
    await touchDrag(page.locator('.store-row', { hasText: 'ドラッグA' }).locator('.drag-handle'), 10);
    assert.equal(await storeOrder(), 'ドラッグA,通販C,スーパーB');
    // 先頭を一番下へ
    await touchDrag(page.locator('.store-row', { hasText: 'ドラッグA' }).locator('.drag-handle'), rowH * 2);
    await page.waitForFunction(() => [...document.querySelectorAll('.store-row .item-title')].map((e) => e.textContent.replace(/\s*›$/, '')).join() === '通販C,スーパーB,ドラッグA');
    await touchDrag(page.locator('.store-row', { hasText: 'ドラッグA' }).locator('.drag-handle'), -rowH * 2);
    await page.waitForFunction(() => [...document.querySelectorAll('.store-row .item-title')].map((e) => e.textContent.replace(/\s*›$/, '')).join() === 'ドラッグA,通販C,スーパーB');
    assert.equal(await page.evaluate(() => window.scrollY), 0, 'つかんで動かしても画面はスクロールしない');
    await page.locator('.store-row', { hasText: 'スーパーB' }).locator('[data-edit]').click();
    await page.fill('.edit-store [name=name]', 'スーパーB 本店');
    await page.click('.edit-store button[type=submit]');
    await page.waitForSelector('.store-row:has-text("スーパーB 本店")');
    await noHScroll();
    await shot('02-stores');
  });
  await step('商品登録（必須チェック・取扱店舗の選択）', async () => {
    await page.goto(base + '/#/products/new');
    await page.waitForSelector('.links-field');
    await page.click('button[type=submit]');
    assert.match(await page.textContent('[data-error-for=name]'), /商品名/);
    await page.fill('[name=name]', 'ボディソープ 詰め替え');
    await page.selectOption('[name=unitPreset]', 'mL');
    for (const n of ['ドラッグA', '通販C']) await page.locator('.check-item', { hasText: n }).locator('input').check();
    await shot('02b-product-form');
    await page.click('button[type=submit]');
    await page.waitForURL(/#\/products\/[^/]+$/);
    productId = page.url().split('/').pop();
    await page.waitForSelector('.store-card');
    assert.deepEqual(await cardNames(), ['ドラッグA', '通販C'], '取扱店舗だけを固定順で表示');
    assert.equal(await page.locator('.unregistered').count(), 2);
  });
  await step('価格登録: 入力検証', async () => {
    await storeCard('ドラッグA').locator('text=新しい価格を記録').click();
    await page.waitForSelector('.record-form');
    assert.equal(await page.inputValue('[name=yearMonth]'), new Date().toISOString().slice(0, 7), '当月が初期値');
    assert.equal(await page.locator('.discount-row').count(), 0, '新規記録の割引は空');
    await page.fill('[name=volume]', '0');
    await save();
    assert.match(await page.textContent('[data-error-for=regularPrice]'), /通常価格/);
    assert.match(await page.textContent('[data-error-for=volume]'), /0より大きい/);
    await fillRecord({ price: 1980, volume: 400, quantity: 3, discounts: [['yen', 1980]] });
    await save();
    assert.match(await page.textContent('[data-error-for=discounts]'), /0円以下/);
    await page.locator('.discount-row [data-act=remove]').click();
    assert.equal(await page.locator('.discount-row').count(), 0);
  });
  await step('価格登録1件目（割引を並べ替えて適用順を決める・未適用の割引・画像）', async () => {
    await fillRecord({ discounts: [['yen', 500], ['percent', 15], ['yen', 100, false]], event: '5のつく日', image: await makeImage(3000, 2000, 'red') });
    assert.match(await page.textContent('.preview'), /¥1,980 → 500円引き ¥1,480 → 15%引き ¥1,258/);
    await page.locator('.discount-row').nth(1).locator('[data-act=up]').click(); // ％引きを先に
    const types = await page.locator('.discount-row [data-f=type]').evaluateAll((els) => els.map((e) => e.value));
    assert.deepEqual(types, ['percent', 'yen', 'yen']);
    const pv = await page.textContent('.preview');
    assert.match(pv, /¥1,980 → 15%引き ¥1,683 → 500円引き ¥1,183/);
    assert.match(pv, /割引後 ¥1,183\s*0\.986円\/mL/);
    assert.ok(!/100円引き/.test(pv), '未適用は計算に入らない');
    assert.match(await page.textContent('.image-status'), /1280×853px/);
    await noHScroll();
    await shot('03-record-form');
    await save();
    await page.waitForSelector('.store-card');
    const card = storeCard('ドラッグA');
    const txt = await card.textContent();
    assert.match(txt, /割引後（15%引き → 500円引き）/);
    assert.match(txt, /0\.986円/);
    assert.match(txt, /¥1,183/);
    assert.match(txt, /未適用の割引: 100円引き/);
    assert.match(txt, /通常 ¥1,980（400mL×3）/);
    assert.match(txt, /1\.65円/);
    assert.match(txt, /前回記録なし/);
    assert.equal(await card.locator('.rec.latest img').count(), 1);
    assert.equal(await storeCard('通販C').locator('.unregistered').count(), 1);
    const img = await mock(() => [...window.__mock.db.storage.values()][0]);
    assert.equal(img.type, 'image/jpeg');
  });
  await step('写真を先に選び、あとから店舗を切り替えても写真は残る／取扱外の店舗は出さない', async () => {
    const superB = await storeIdOf('スーパーB 本店');
    await page.goto(`${base}/#/products/${productId}/record?mode=new&store=${superB}`);
    await page.waitForSelector('.record-form');
    const firstField = await page.evaluate(() => document.querySelector('.record-form [name]').name);
    assert.equal(firstField, 'image', '写真欄が先頭');
    const groups = await page.locator('[name=store] optgroup').evaluateAll((els) => els.map((g) => g.label + ':' + [...g.children].map((o) => o.textContent).join('/')));
    assert.deepEqual(groups, ['取扱店舗:ドラッグA（実店舗）/通販C（ECサイト）', 'その他の店舗（保存すると取扱店舗に追加）:スーパーB 本店（実店舗）']);
    const box = await page.locator('.photo-picker').boundingBox();
    assert.ok(box.height >= 160 && box.width >= 300, 'photo picker is large: ' + JSON.stringify(box));
    await fillRecord({ image: await makeImage(1000, 1000, 'orange') });
    await page.selectOption('[name=store]', { label: '通販C（ECサイト）' });
    await page.waitForFunction(() => !document.querySelector('[name=store]').disabled);
    assert.equal(await page.locator('.photo-picker.has-new .photo-img').isVisible(), true, 'photo kept');
    assert.match(page.url(), /mode=new/);
    await fillRecord({ price: 1800, volume: 1200, quantity: 1 });
    await shot('03b-photo-first');
    await save();
    await page.waitForSelector('.store-card');
    const txt = await storeCard('通販C').textContent();
    assert.match(txt, /通常価格\s*1\.5円/);
    assert.equal(await storeCard('通販C').locator('.rec.latest img').count(), 1);
    assert.deepEqual(await cardNames(), ['ドラッグA', '通販C']);
    assert.match(await storeCard('ドラッグA').textContent(), /¥1,980/);
  });
  let img1, img2;
  await step('2件目: 最新が前回へ移動', async () => {
    img1 = await mock((pid) => window.__mock.db.records.find((r) => r.product_id === pid && r.regular_price === 1980).image_path, productId);
    await storeCard('ドラッグA').locator('text=新しい価格を記録').click();
    await page.waitForSelector('.record-form');
    assert.equal(await page.inputValue('[name=volume]'), '400', '容量は前回値を引継ぎ');
    assert.equal(await page.inputValue('[name=regularPrice]'), '');
    await fillRecord({ price: 2100, image: await makeImage(800, 1200, 'blue') });
    await save();
    await page.waitForSelector('.store-card');
    const card = storeCard('ドラッグA');
    assert.match(await card.locator('.rec.latest').textContent(), /¥2,100/);
    assert.match(await card.locator('.rec.previous').textContent(), /¥1,980/);
    assert.match(await card.locator('.rec.previous').textContent(), /割引後（15%引き → 500円引き）/);
    assert.equal(await card.locator('img').count(), 2);
    await shot('04-detail-compare');
    // 一覧のサムネイルは単価がいちばん安い記録の写真（ドラッグA 1.75円 より 通販C 1.5円）
    const cheapUrl = await mock(() => { const c = window.__mock.db.stores.find((s) => s.name === '通販C'); const r = window.__mock.db.records.find((x) => x.store_id === c.id && x.slot === 'latest'); return window.__mock.db.storage.get(r.image_path).url; });
    await page.goto(`${base}/#/`);
    await page.waitForSelector('.product-card img.pc-thumb');
    assert.equal(await page.getAttribute('.product-card img.pc-thumb', 'src'), cheapUrl, 'cheapest thumbnail');
    await page.goto(`${base}/#/products/${productId}`);
    await page.waitForSelector('.store-card');
  });
  await step('3件目: 最古の記録と画像が削除される', async () => {
    img2 = await mock((pid) => window.__mock.db.records.find((r) => r.product_id === pid && r.regular_price === 2100).image_path, productId);
    await storeCard('ドラッグA').locator('text=新しい価格を記録').click();
    await page.waitForSelector('.record-form');
    await fillRecord({ price: 2200 });
    await save();
    await page.waitForSelector('.store-card');
    const state = await mock(([pid, img1, img2]) => ({
      prices: window.__mock.db.records.filter((r) => r.product_id === pid).map((r) => `${r.regular_price}:${r.slot}`).sort(),
      img1Exists: window.__mock.db.storage.has(img1),
      img2Exists: window.__mock.db.storage.has(img2),
    }), [productId, img1, img2]);
    assert.deepEqual(state.prices, ['1800:latest', '2100:previous', '2200:latest']);
    assert.equal(state.img1Exists, false, 'oldest image deleted');
    assert.equal(state.img2Exists, true);
    const card = storeCard('ドラッグA');
    assert.match(await card.locator('.rec.previous').textContent(), /¥2,100/);
  });
  await step('最新の修正: 前回は変わらない', async () => {
    await storeCard('ドラッグA').locator('text=最新を修正').click();
    await page.waitForSelector('.record-form');
    assert.equal(await page.inputValue('[name=regularPrice]'), '2200');
    assert.equal(await page.isDisabled('[name=store]'), false, '修正時も店舗を選び直せる（記録の移動）');
    await page.fill('[name=regularPrice]', '2150');
    await fillRecord({ discounts: [['percent', 10]], image: await makeImage(600, 600, 'green') });
    await save();
    await page.waitForSelector('.store-card');
    const card = storeCard('ドラッグA');
    assert.match(await card.locator('.rec.latest').textContent(), /割引後（10%引き）[\s\S]*¥1,935/);
    assert.match(await card.locator('.rec.latest').textContent(), /通常 ¥2,150/);
    assert.match(await card.locator('.rec.previous').textContent(), /¥2,100/);
    assert.equal(await mock((img2) => window.__mock.db.storage.has(img2), img2), true, 'previous image intact');
  });
  await step('前回の記録を修正: 最新は変わらない', async () => {
    await storeCard('ドラッグA').locator('text=前回を修正').click();
    await page.waitForSelector('.record-form');
    assert.match(await page.textContent('#page-title'), /前回の記録を修正/);
    assert.equal(await page.inputValue('[name=regularPrice]'), '2100');
    await page.fill('[name=regularPrice]', '2090');
    await page.fill('[name=eventName]', '修正テスト');
    await save();
    await page.waitForSelector('.store-card');
    const card = storeCard('ドラッグA');
    assert.match(await card.locator('.rec.previous').textContent(), /¥2,090/);
    assert.match(await card.locator('.rec.previous').textContent(), /修正テスト/);
    assert.match(await card.locator('.rec.latest').textContent(), /¥2,150/);
    assert.equal(await card.locator('.rec.previous img').count(), 1, 'previous image kept');
  });
  await step('割引の適用順（円引き→％引き と ％引き→円引き）', async () => {
    await storeCard('通販C').locator('text=最新を修正').click();
    await page.waitForSelector('.record-form');
    await fillRecord({ discounts: [['yen', 100], ['percent', 10]] });
    assert.match(await page.textContent('.preview'), /¥1,800 → 100円引き ¥1,700 → 10%引き ¥1,530/);
    await page.locator('.discount-row').first().locator('[data-act=down]').click();
    const pv = await page.textContent('.preview');
    assert.match(pv, /¥1,800 → 10%引き ¥1,620 → 100円引き ¥1,520/);
    assert.match(pv, /1\.27円\/mL/);
    await page.locator('.discount-row').nth(1).locator('[data-f=applied]').uncheck();
    assert.match(await page.textContent('.preview'), /割引後 ¥1,620/);
    await page.locator('.discount-row').nth(1).locator('[data-f=applied]').check();
    await noHScroll();
    await shot('03c-discount-order');
    await save();
    await page.waitForSelector('.store-card');
    const txt = await storeCard('通販C').locator('.rec.latest').textContent();
    assert.match(txt, /割引後（10%引き → 100円引き）/);
    assert.match(txt, /¥1,520/);
    // 編集画面に順序と適用状態を復元、0円以下はエラー
    await storeCard('通販C').locator('text=最新を修正').click();
    await page.waitForSelector('.record-form');
    const rows = await page.locator('.discount-row').evaluateAll((els) => els.map((r) => `${r.querySelector('[data-f=type]').value}:${r.querySelector('[data-f=value]').value}:${r.querySelector('[data-f=applied]').checked}`));
    assert.deepEqual(rows, ['percent:10:true', 'yen:100:true']);
    await page.locator('.discount-row').nth(1).locator('[data-f=value]').fill('1700');
    await save();
    assert.match(await page.textContent('[data-error-for=discounts]'), /割引後の価格が0円以下/);
    await page.goto(`${base}/#/products/${productId}`);
    await page.waitForSelector('.store-card');
  });
  await step('古い画像の削除に失敗しても記録は保存され、警告が出る', async () => {
    await storeCard('ドラッグA').locator('text=最新を修正').click();
    await page.waitForSelector('.record-form');
    await page.check('[name=removeImage]');
    await mock(() => (window.__mock.failNextImageRemoval = true));
    await save();
    await page.waitForSelector('.store-card');
    assert.match(await page.textContent('#toast'), /古い画像ファイルの削除に失敗/);
    assert.equal(await storeCard('ドラッグA').locator('.rec.latest img').count(), 0);
  });
  await step('競合検知: 修正中に他端末で更新', async () => {
    await storeCard('ドラッグA').locator('text=最新を修正').click();
    await page.waitForSelector('.record-form');
    await page.fill('[name=regularPrice]', '9999');
    await mock((pid) => { const s = window.__mock.db.stores.find((x) => x.name === 'ドラッグA'); window.__mock.touchLatest(pid, s.id); }, productId);
    dialogs.length = 0;
    await save();
    await page.waitForFunction(() => document.querySelector('[name=regularPrice]')?.value === '2151');
    assert.match(dialogs[0], /他の端末で更新されています/);
  });
  await step('競合検知: 新規記録中に他端末で更新', async () => {
    await page.goto(`${base}/#/products/${productId}`);
    await storeCard('ドラッグA').locator('text=新しい価格を記録').click();
    await page.waitForSelector('.record-form');
    await fillRecord({ price: 3000 });
    await mock((pid) => { const s = window.__mock.db.stores.find((x) => x.name === 'ドラッグA'); window.__mock.touchLatest(pid, s.id); }, productId);
    dialogs.length = 0;
    await save();
    await page.waitForFunction(() => document.querySelector('[name=regularPrice]')?.value === '');
    assert.match(dialogs[0], /他の端末で更新されています/);
    const prices = await mock((pid) => window.__mock.db.records.filter((r) => r.product_id === pid).map((r) => r.regular_price).sort(), productId);
    assert.ok(!prices.includes(3000), 'not saved');
  });
  await step('商品名検索（ひらがな/カタカナ同一視）', async () => {
    await page.goto(`${base}/#/products/new`);
    await page.fill('[name=name]', 'トイレットペーパー');
    await page.selectOption('[name=unitPreset]', '__custom');
    await page.fill('[name=unit]', 'ロール');
    await page.click('button[type=submit]');
    await page.waitForSelector('.product-head');
    assert.match(await page.textContent('.product-head'), /ロール/);
    assert.equal(await page.locator('.store-card').count(), 0);
    assert.match(await page.textContent('#app'), /取扱店舗が登録されていません/);
    await page.goto(`${base}/#/`);
    await page.waitForSelector('.product-grid a');
    assert.equal(await page.locator('.product-grid a').count(), 2);
    await page.fill('.search', 'ぼでぃ');
    assert.equal(await page.locator('.product-grid a').count(), 1);
    const cardTxt = await page.textContent('.product-grid');
    // 一覧には単価がいちばん安い店舗（通販C 1.27円/mL < ドラッグA 1.61円/mL）だけを出す
    assert.match(cardTxt, /通販C\s*割引後¥1,520\s*1\.27円\/mL/);
    assert.ok(!/ドラッグA|スーパーB|ほか/.test(cardTxt), 'ほかの店舗は出さない');
    assert.equal(await page.locator('.product-card .pc-best').count(), 1);
    assert.equal(await page.locator('.product-card img.pc-thumb').count(), 1, 'thumbnail');
    await page.fill('.search', '');
    assert.match(await page.locator('.product-card', { hasText: 'トイレット' }).textContent(), /価格未登録/);
    await page.fill('.search', 'ぼでぃ');
    await shot('05-list');
    await page.fill('.search', 'xyz');
    assert.match(await page.textContent('.product-grid'), /該当する商品がありません/);
    await page.fill('.search', '');
  });
  await step('検索欄: ×で一括クリア・検索履歴', async () => {
    await page.evaluate(() => localStorage.removeItem('priceZukan.searchHistory'));
    await page.goto(`${base}/#/stores`);
    await page.waitForSelector('.store-row');
    await page.goto(`${base}/#/`);
    await page.waitForSelector('.product-grid a');
    assert.equal(await page.isVisible('.search-clear'), false, '空のときは×を出さない');
    await page.click('.search');
    assert.equal(await page.isVisible('.search-history'), false, '履歴が無いときは出さない');
    await page.fill('.search', 'ぼでぃ');
    await page.press('.search', 'Enter');
    assert.equal(await page.isVisible('.search-clear'), true);
    await page.tap('.search-clear');
    assert.equal(await page.inputValue('.search'), '');
    assert.equal(await page.locator('.product-grid a').count(), 2, 'クリアすると全件に戻る');
    // ×の後は検索欄にフォーカスが残り、履歴が出る
    await page.waitForSelector('.search-history:not([hidden])');
    assert.deepEqual(await page.locator('.sh-item').allTextContents(), ['🕘 ぼでぃ']);
    // 検索結果から商品を開いたら、その語も履歴に残る（新しい順）
    await page.fill('.search', 'トイレ');
    await page.click('.product-grid a');
    await page.waitForSelector('.product-head');
    await page.goBack();
    await page.waitForSelector('.product-grid a');
    await page.tap('.search-clear');
    await page.waitForSelector('.search-history:not([hidden])');
    assert.deepEqual(await page.locator('.sh-item').allTextContents(), ['🕘 トイレ', '🕘 ぼでぃ']);
    await shot('05b-search-history');
    // 履歴をタップするとその語で検索
    await page.locator('.sh-item', { hasText: 'ぼでぃ' }).tap();
    assert.equal(await page.inputValue('.search'), 'ぼでぃ');
    assert.equal(await page.locator('.product-grid a').count(), 1);
    assert.equal(await page.isVisible('.search-history'), false);
    // 1件ずつ消す・全部消す
    await page.tap('.search-clear');
    await page.waitForSelector('.search-history:not([hidden])');
    await page.locator('.search-history li', { hasText: 'トイレ' }).locator('.sh-del').tap();
    assert.deepEqual(await page.locator('.sh-item').allTextContents(), ['🕘 ぼでぃ']);
    await page.tap('.sh-clear-all');
    assert.equal(await page.isVisible('.search-history'), false);
    assert.equal(await page.evaluate(() => localStorage.getItem('priceZukan.searchHistory')), '[]');
    await page.evaluate(() => document.activeElement.blur());
  });
  await step('ピン留め: 一覧ではよく買う商品、商品画面ではよく買う店舗を上に固定', async () => {
    const names = () => page.locator('.product-grid .pc-name').allTextContents();
    assert.deepEqual(await names(), ['トイレットペーパー', 'ボディソープ 詰め替え']);
    const before = await mock((id) => window.__mock.db.products.find((p) => p.id === id).updated_at, productId);
    await page.locator('.product-item', { hasText: 'ボディソープ' }).locator('[data-pin]').tap();
    await page.waitForFunction(() => document.querySelector('.product-grid .pc-name').textContent.startsWith('ボディソープ'));
    assert.equal(await page.locator('.product-item.pinned [data-pin]').getAttribute('aria-pressed'), 'true');
    const saved = await mock((id) => window.__mock.db.products.find((p) => p.id === id), productId);
    assert.equal(saved.pinned, true);
    assert.equal(saved.updated_at, before, 'ピンだけでは更新日時を変えない（編集中の相手と競合しない）');
    assert.equal(page.url().endsWith('#/'), true, 'ピンを押しても商品画面へは移らない');
    // 検索中もピン留めが上
    await page.fill('.search', 'ー');
    assert.deepEqual(await names(), ['ボディソープ 詰め替え', 'トイレットペーパー']);
    await page.tap('.search-clear');
    await page.evaluate(() => document.activeElement.blur());
    await page.screenshot({ path: path.join(SHOTS, '05d-list-pinned.png') });
    // 商品画面: 店舗のピン留め
    await page.locator('.product-item', { hasText: 'ボディソープ' }).locator('a').click();
    await page.waitForSelector('.store-card');
    assert.deepEqual(await cardNames(), ['ドラッグA', '通販C']);
    await storeCard('通販C').locator('[data-pin]').tap();
    assert.deepEqual(await cardNames(), ['通販C', 'ドラッグA'], 'ピン留めした店舗が上');
    assert.equal(await mock((id) => window.__mock.db.links.find((l) => l.product_id === id && l.pinned)?.store_id, productId), await storeIdOf('通販C'));
    await page.goto(`${base}/#/`);
    await page.waitForSelector('.product-grid a');
    await page.goto(`${base}/#/products/${productId}`);
    await page.waitForSelector('.store-card');
    assert.deepEqual(await cardNames(), ['通販C', 'ドラッグA'], '開き直してもピン留めが残る');
    await shot('04b-detail-pinned');
    // ほかの商品には影響しない（トイレットペーパーは通販Cを扱っていないので確認は件数のみ）
    assert.equal(await mock(() => window.__mock.db.links.filter((l) => l.pinned).length), 1);
    // 外す
    await storeCard('通販C').locator('[data-pin]').tap();
    assert.deepEqual(await cardNames(), ['ドラッグA', '通販C']);
    await page.goto(`${base}/#/`);
    await page.waitForSelector('.product-grid a');
    await page.locator('.product-item', { hasText: 'ボディソープ' }).locator('[data-pin]').tap();
    await page.waitForFunction(() => document.querySelector('.product-grid .pc-name').textContent.startsWith('トイレット'));
    assert.equal(await mock(() => window.__mock.db.products.some((p) => p.pinned) || window.__mock.db.links.some((l) => l.pinned)), false);
  });
  await step('一覧の上部（検索・商品追加・店舗管理）はスクロールしても固定', async () => {
    // 行を増やしてスクロールできるようにする
    await mock(() => {
      for (let i = 1; i <= 15; i++) window.__mock.db.products.push({ id: `dummy-${i}`, name: `ダミー商品${String(i).padStart(2, '0')}`, unit: '個', updated_at: '2026-12-01T00:00:00.000Z' });
      // 長い商品名でも画面幅からはみ出さない（実機で横にずれた不具合の再発防止）
      window.__mock.db.products.push({ id: 'dummy-long', name: 'とても長い商品名の詰め替え用ボディソープ 大容量 2000mL お得パック', unit: '個', updated_at: '2026-12-01T00:00:00.000Z' });
    });
    await page.goto(`${base}/#/stores`);
    await page.waitForSelector('.store-row');
    await page.goto(`${base}/#/`);
    await page.waitForSelector('.product-grid a');
    await noHScroll();
    const listW = await page.evaluate(() => [...document.querySelectorAll('.product-card, .pin-badge')].every((e) => e.getBoundingClientRect().right <= window.innerWidth));
    assert.ok(listW, '一覧の行が画面幅に収まる');
    const rowH = await page.locator('.product-card').first().evaluate((e) => e.offsetHeight);
    assert.ok(rowH <= 80, `一覧の行は低い横長（${rowH}px）`);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForFunction(() => window.scrollY > 300);
    const top = await page.locator('.list-top').boundingBox();
    const header = await page.locator('.app-header').boundingBox();
    assert.ok(Math.abs(top.y - (header.y + header.height)) <= 1, `ヘッダーのすぐ下に固定（${top.y}）`);
    for (const sel of ['.search', 'text=＋ 商品を追加', 'text=店舗管理']) assert.equal(await page.isVisible(sel), true, sel);
    await page.screenshot({ path: path.join(SHOTS, '05c-list-scrolled.png') });
    await page.click('.list-top >> text=店舗管理');
    await page.waitForSelector('.store-row');
    await mock(() => { window.__mock.db.products = window.__mock.db.products.filter((p) => !p.id.startsWith('dummy-')); });
  });
  await step('店舗詳細: 取扱商品の一覧と、店舗側からの取扱登録', async () => {
    await page.goto(`${base}/#/stores`);
    await page.locator('.store-row', { hasText: 'ドラッグA' }).locator('.item-title').click();
    await page.waitForSelector('.store-products');
    assert.match(await page.textContent('.store-products'), /ボディソープ 詰め替え\s*割引後¥1,937/);
    assert.equal(await page.locator('.store-product').count(), 1);
    await shot('07-store-detail');
    await page.goto(`${base}/#/stores`);
    await page.locator('.store-row', { hasText: 'スーパーB 本店' }).locator('.item-title').click();
    await page.waitForSelector('text=取扱商品がまだありません');
    await page.click('text=取扱商品を編集');
    await page.waitForSelector('.links-form');
    await page.locator('.check-item', { hasText: 'トイレットペーパー' }).locator('input').check();
    await shot('07b-store-links');
    await page.click('.links-form button[type=submit]');
    await page.waitForSelector('.store-product');
    assert.match(await page.textContent('.store-products'), /トイレットペーパー\s*価格未登録/);
    await page.click('.store-product');
    await page.waitForSelector('.store-card');
    assert.deepEqual(await cardNames(), ['スーパーB 本店']);
  });
  await step('商品から取扱店舗を外す: 確認ダイアログ・その店舗の記録と画像も削除', async () => {
    const cImgs = await mock(() => { const c = window.__mock.db.stores.find((s) => s.name === '通販C'); return window.__mock.db.records.filter((r) => r.store_id === c.id).map((r) => r.image_path); });
    assert.equal(cImgs.length, 1);
    await page.goto(`${base}/#/products/${productId}`);
    await page.click('text=取扱店舗を編集');
    await page.waitForSelector('.links-field');
    await page.locator('.check-item', { hasText: '通販C' }).locator('input').uncheck();
    dialogs.length = 0;
    await save();
    await page.waitForURL(new RegExp(`#/products/${productId}$`));
    await page.waitForSelector('.store-card');
    assert.match(dialogs[0], /「通販C」の価格記録 1 件/);
    assert.deepEqual(await cardNames(), ['ドラッグA']);
    const left = await mock((p) => ({ recs: window.__mock.db.records.filter((r) => r.store_id === window.__mock.db.stores.find((s) => s.name === '通販C').id).length, img: window.__mock.db.storage.has(p) }), cImgs[0]);
    assert.deepEqual(left, { recs: 0, img: false });
  });
  await step('記録のある店舗の削除: 確認ダイアログ・記録と画像も削除', async () => {
    await page.goto(`${base}/#/stores`);
    await page.waitForSelector('.store-row');
    const paths = await mock(() => { const a = window.__mock.db.stores.find((s) => s.name === 'ドラッグA'); return window.__mock.db.records.filter((r) => r.store_id === a.id && r.image_path).map((r) => r.image_path); });
    dialogs.length = 0;
    await page.locator('.store-row', { hasText: 'ドラッグA' }).locator('[data-delete]').click();
    await page.waitForFunction(() => !document.body.textContent.includes('ドラッグA'));
    assert.match(dialogs[0], /価格記録が 2 件（画像 1 枚）/);
    const left = await mock((paths) => ({ recs: window.__mock.db.records.length, imgs: paths.filter((p) => window.__mock.db.storage.has(p)).length, links: window.__mock.db.links.length }), paths);
    assert.equal(left.recs, 0);
    assert.equal(left.imgs, 0);
    assert.equal(left.links, 1, 'スーパーB×トイレットペーパーだけ残る');
  });
  await step('サイズ違い（通常・大容量）を同じ店舗で記録し、一覧には最安だけを出す', async () => {
    const tp = await mock(() => window.__mock.db.products.find((p) => p.name === 'トイレットペーパー').id);
    const superB = await storeIdOf('スーパーB 本店');
    await page.goto(`${base}/#/products/${tp}/record?store=${superB}&mode=new`);
    await page.waitForSelector('[name=size]');
    assert.deepEqual(await page.locator('[name=size] option').allTextContents(), ['通常', '＋ 新しいサイズを追加']);
    await fillRecord({ price: 398, volume: 12, quantity: 1 });
    await save();
    await page.waitForSelector('.store-card .rec-compare');
    assert.equal(await page.locator('.size-block').count(), 0, 'サイズが1つなら見出しを出さない');
    // 記録画面で新しいサイズを追加して記録（容量は自動で入れた値なので空になる）
    await page.goto(`${base}/#/products/${tp}/record?store=${superB}&mode=new`);
    await page.waitForSelector('[name=size]');
    assert.equal(await page.inputValue('[name=volume]'), '12');
    await page.selectOption('[name=size]', '__new');
    await page.waitForFunction(() => !document.querySelector('[name=size]').disabled);
    assert.equal(await page.inputValue('[name=volume]'), '');
    assert.equal(await page.isVisible('[data-replace-note]'), false);
    await fillRecord({ price: 698, volume: 24 });
    await save();
    assert.match(await page.textContent('[data-error-for=newSize]'), /サイズ名を入力/);
    await page.fill('[name=newSize]', '通常');
    await save();
    assert.match(await page.textContent('[data-error-for=newSize]'), /登録済み/);
    await page.fill('[name=newSize]', '大容量');
    await save();
    await page.waitForSelector('.size-block');
    assert.deepEqual(await page.locator('.size-name').allTextContents(), ['通常', '大容量']);
    assert.match(await page.textContent('.sizes-line'), /通常・大容量/);
    const big = page.locator('.size-block').nth(1);
    assert.match(await big.textContent(), /¥698/);
    assert.match(await big.textContent(), /29\.08円/);
    await shot('08-sizes-detail');
    // 大容量の「新しい価格を記録」: 大容量の最新の容量が入り、通常に切り替えると通常の容量になる
    await big.locator('text=大容量の新しい価格を記録').click();
    await page.waitForSelector('[name=size]');
    assert.equal(await page.locator('[name=size] option:checked').textContent(), '大容量');
    assert.equal(await page.inputValue('[name=volume]'), '24');
    assert.equal(await page.isVisible('[data-replace-note]'), true);
    await page.locator('[name=size]').selectOption({ label: '通常' });
    await page.waitForFunction(() => document.querySelector('[name=volume]').value === '12');
    await fillRecord({ price: 380 });
    await save();
    await page.waitForSelector('.size-block');
    const normal = page.locator('.size-block').nth(0);
    assert.match(await normal.locator('.rec.latest').textContent(), /¥380|380/);
    assert.match(await normal.locator('.rec.previous').textContent(), /398/);
    assert.match(await big.locator('.rec-empty').textContent(), /記録なし/, '大容量の履歴は別');
    // 一覧: 単価がいちばん安い 大容量（29.08円）だけ
    await page.goto(`${base}/#/`);
    await page.waitForSelector('.product-grid a');
    const card = page.locator('.product-card', { hasText: 'トイレット' });
    assert.match(await card.textContent(), /スーパーB 本店\s*大容量\s*¥698\s*29\.08円\/ロール/);
    assert.equal(await card.locator('.pc-best').count(), 1);
    await shot('09-list-cheapest');
    // 店舗詳細: サイズごとの最新価格
    await page.goto(`${base}/#/stores/${superB}`);
    await page.waitForSelector('.store-product');
    assert.match(await page.textContent('.store-products'), /通常\s*¥380[\s\S]*大容量\s*¥698/);
    // 商品編集: 名前の変更とサイズの削除（記録も削除）
    await page.goto(`${base}/#/products/${tp}/edit`);
    await page.waitForSelector('.size-row');
    assert.deepEqual(await page.locator('.size-row input').evaluateAll((els) => els.map((e) => e.value)), ['通常', '大容量']);
    await page.click('[data-add-size]');
    await page.locator('.size-row input').last().fill('大容量');
    await save();
    assert.match(await page.textContent('[data-error-for=sizes]'), /登録済み/);
    await page.locator('.size-row').last().locator('[data-remove-size]').click();
    await page.locator('.size-row input').first().fill('12ロール');
    await shot('10-sizes-edit');
    await page.locator('.size-row', { has: page.locator('input[value="大容量"]') }).locator('[data-remove-size]').click();
    assert.equal(await page.locator('[data-remove-size]').isDisabled(), true, '最後の1つは消せない');
    dialogs.length = 0;
    await save();
    await page.waitForURL(new RegExp(`#/products/${tp}$`));
    await page.waitForSelector('.store-card .rec-compare');
    assert.match(dialogs[0], /サイズ「大容量」と、その価格記録 1 件/);
    assert.equal(await page.locator('.size-block').count(), 0);
    const left = await mock((pid) => ({ sizes: window.__mock.db.sizes.filter((z) => z.product_id === pid).map((z) => z.name), recs: window.__mock.db.records.filter((r) => r.product_id === pid).length }), tp);
    assert.deepEqual(left, { sizes: ['12ロール'], recs: 2 });
  });
  await step('店舗を間違えた記録を、修正画面で別の店舗へ移す', async () => {
    const tp = await mock(() => window.__mock.db.products.find((p) => p.name === 'トイレットペーパー').id);
    const superB = await storeIdOf('スーパーB 本店');
    await page.goto(`${base}/#/products/${tp}`);
    await page.waitForSelector('.store-card .rec-compare');
    await page.locator('.store-card', { hasText: 'スーパーB 本店' }).locator('text=最新を修正').click();
    await page.waitForSelector('[name=store]');
    assert.equal(await page.isVisible('.move-note'), false);
    await page.selectOption('[name=store]', { label: '通販C（ECサイト）' });
    await page.waitForSelector('.move-note:not([hidden])');
    const note = await page.textContent('.move-note');
    assert.match(note, /「通販C」の最新に移します/);
    assert.match(note, /元の店舗では前回の記録が最新に戻ります/);
    assert.ok(!/削除/.test(note), '移動先に記録が無ければ削除はない');
    await shot('11-move-record');
    // 元に戻すと注意書きが消える
    await page.selectOption('[name=store]', { label: 'スーパーB 本店（実店舗）' });
    await page.waitForSelector('.move-note[hidden]', { state: 'attached' });
    await page.selectOption('[name=store]', { label: '通販C（ECサイト）' });
    await page.waitForSelector('.move-note:not([hidden])');
    await page.fill('[name=eventName]', '移動テスト');
    await save();
    await page.waitForURL(new RegExp(`#/products/${tp}$`));
    await page.waitForSelector('.store-card .rec-compare');
    assert.deepEqual(await cardNames(), ['通販C', 'スーパーB 本店'], '移動先が取扱店舗に加わる');
    const c = storeCard('通販C');
    assert.match(await c.locator('.rec.latest').textContent(), /移動テスト/);
    assert.match(await c.locator('.rec.latest').textContent(), /380/);
    const b = storeCard('スーパーB 本店');
    assert.match(await b.locator('.rec.latest').textContent(), /398/, '前回が最新に戻る');
    assert.match(await b.locator('.rec-empty').textContent(), /記録なし/);
    const n = await mock((args) => window.__mock.db.records.filter((r) => r.product_id === args.tp && r.store_id === args.superB).length, { tp, superB });
    assert.equal(n, 1);
  });
  await step('ログアウト', async () => {
    dialogs.length = 0;
    await page.click('#logout');
    await page.waitForURL(/#\/login$/);
  });
  await step('PC幅でも崩れない', async () => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.fill('[name=email]', 'user1@example.com');
    await page.fill('[name=password]', 'password123');
    await page.click('button[type=submit]');
    await page.waitForSelector('.product-grid a');
    await page.click('.product-grid a >> nth=0');
    await page.waitForSelector('.store-card');
    await noHScroll();
    await shot('06-desktop-detail');
  });
  assert.deepEqual(consoleErrors, [], 'console errors');
  console.log('E2E passed');
} catch (e) {
  await shot('zz-failure').catch(() => {});
  console.error(e);
  console.error('console errors:', consoleErrors);
  process.exitCode = 1;
} finally {
  await browser.close();
  server.close();
}
