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
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === '/') p = '/index.html';
  const file = path.join(ROOT, p);
  if (!file.startsWith(ROOT) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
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
await page.route('**/js/backend.js', (r) => r.fulfill({ path: path.join(ROOT, 'tests/e2e/mockBackend.js'), contentType: 'text/javascript' }));
await page.route('**/config.js', (r) => r.fulfill({ body: 'window.APP_CONFIG={}', contentType: 'text/javascript' }));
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
async function fillRecord({ price, volume, quantity, c1, c2, event, image }) {
  if (price !== undefined) await page.fill('[name=regularPrice]', String(price));
  if (volume !== undefined) await page.fill('[name=volume]', String(volume));
  if (quantity !== undefined) await page.fill('[name=quantity]', String(quantity));
  if (c1) { await page.selectOption('[name=coupon1Type]', c1[0]); await page.fill('[name=coupon1Value]', String(c1[1])); }
  if (c2) { await page.selectOption('[name=coupon2Type]', c2[0]); await page.fill('[name=coupon2Value]', String(c2[1])); }
  if (event) await page.fill('[name=eventName]', event);
  if (image) {
    await page.setInputFiles('[name=image]', image);
    await page.waitForSelector('.photo-picker.has-new');
  }
}
const save = async () => { await page.click('button[type=submit]'); };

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
    await page.locator('.store-row', { hasText: '通販C' }).locator('[data-move="-1"]').click();
    await page.waitForFunction(() => [...document.querySelectorAll('.store-row .item-title')].map((e) => e.textContent).join() === 'ドラッグA,通販C,スーパーB');
    await page.locator('.store-row', { hasText: 'スーパーB' }).locator('[data-edit]').click();
    await page.fill('.edit-store [name=name]', 'スーパーB 本店');
    await page.click('.edit-store button[type=submit]');
    await page.waitForSelector('.store-row:has-text("スーパーB 本店")');
    await noHScroll();
    await shot('02-stores');
  });
  await step('商品登録（必須チェック含む）', async () => {
    await page.goto(base + '/#/products/new');
    await page.click('button[type=submit]');
    assert.match(await page.textContent('[data-error-for=name]'), /商品名/);
    await page.fill('[name=name]', 'ボディソープ 詰め替え');
    await page.selectOption('[name=unitPreset]', 'mL');
    await page.click('button[type=submit]');
    await page.waitForURL(/#\/products\/[^/]+$/);
    productId = page.url().split('/').pop();
    await page.waitForSelector('.store-card');
    const names = await page.locator('.store-card h3').allTextContents();
    assert.deepEqual(names, ['ドラッグA', '通販C', 'スーパーB 本店'], 'store order');
    assert.equal(await page.locator('.unregistered').count(), 3);
  });
  await step('価格登録: 入力検証', async () => {
    await storeCard('ドラッグA').locator('text=新しい価格を記録').click();
    await page.waitForSelector('.record-form');
    assert.equal(await page.inputValue('[name=yearMonth]'), new Date().toISOString().slice(0, 7), '当月が初期値');
    await page.fill('[name=volume]', '0');
    await save();
    assert.match(await page.textContent('[data-error-for=regularPrice]'), /通常価格/);
    assert.match(await page.textContent('[data-error-for=volume]'), /0より大きい/);
    await fillRecord({ price: 1980, volume: 400, quantity: 3, c1: ['yen', 1980] });
    await save();
    assert.match(await page.textContent('[data-error-for=coupon1Value]'), /0円以下/);
  });
  await step('価格登録1件目（クーポン2種・画像）', async () => {
    await fillRecord({ c1: ['percent', 15], c2: ['yen', 500], event: '5のつく日', image: await makeImage(3000, 2000, 'red') });
    assert.equal(await page.isChecked('[name=couponsStacked]'), true, '新規記録はクーポン2つで併用が既定ON');
    assert.match(await page.textContent('.preview'), /①②併用 ¥1,683 → ¥1,183/);
    await page.uncheck('[name=couponsStacked]'); // このテストでは個別表示を確認する
    await page.selectOption('[name=coupon2Type]', 'percent');
    await page.selectOption('[name=coupon2Type]', 'yen');
    assert.equal(await page.isChecked('[name=couponsStacked]'), false, '利用者が外した選択は種別を変えても維持');
    assert.ok(!/併用/.test(await page.textContent('.preview')));
    const pv = await page.textContent('.preview');
    assert.match(pv, /¥1,683/);
    assert.match(pv, /1\.4円\/mL/);
    assert.match(pv, /¥1,480/);
    assert.match(await page.textContent('.image-status'), /1280×853px/);
    await noHScroll();
    await shot('03-record-form');
    await save();
    await page.waitForSelector('.store-card');
    const card = storeCard('ドラッグA');
    const txt = await card.textContent();
    assert.match(txt, /クーポン① 15%引き/);
    assert.match(txt, /1\.4円/);
    assert.match(txt, /クーポン② 500円引き/);
    assert.match(txt, /1\.23円/);
    assert.match(txt, /通常 ¥1,980（400mL×3）/);
    assert.match(txt, /1\.65円/);
    assert.match(txt, /前回記録なし/);
    assert.equal(await card.locator('.rec.latest img').count(), 1);
    assert.equal(await storeCard('通販C').locator('.unregistered').count(), 1);
    const img = await mock(() => [...window.__mock.db.storage.values()][0]);
    assert.equal(img.type, 'image/jpeg');
  });
  await step('写真を先に選び、あとから店舗を切り替えても写真は残る／別店舗は独立', async () => {
    await storeCard('スーパーB 本店').locator('text=新しい価格を記録').click();
    await page.waitForSelector('.record-form');
    const firstField = await page.evaluate(() => document.querySelector('.record-form [name]').name);
    assert.equal(firstField, 'image', '写真欄が先頭');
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
    assert.equal(await storeCard('スーパーB 本店').locator('.unregistered').count(), 1);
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
    assert.equal(await card.locator('img').count(), 2);
    await shot('04-detail-compare');
  });
  await step('3件目: 最古の記録と画像が削除される', async () => {
    img2 = await mock((pid) => window.__mock.db.records.find((r) => r.product_id === pid && r.regular_price === 2100).image_path, productId);
    await storeCard('ドラッグA').locator('text=新しい価格を記録').click();
    await page.waitForSelector('.record-form');
    await fillRecord({ price: 2200 });
    await save();
    await page.waitForSelector('.store-card');
    const state = await mock(([pid, img1, img2]) => ({
      count: window.__mock.db.records.filter((r) => r.product_id === pid).length,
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
    assert.equal(await page.isDisabled('[name=store]'), true);
    await page.fill('[name=regularPrice]', '2150');
    await fillRecord({ c1: ['percent', 10], image: await makeImage(600, 600, 'green') });
    await save();
    await page.waitForSelector('.store-card');
    const card = storeCard('ドラッグA');
    assert.match(await card.locator('.rec.latest').textContent(), /¥2,150/);
    assert.match(await card.locator('.rec.latest').textContent(), /適用後 ¥1,935/);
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
    assert.match(await card.locator('.rec.previous').textContent(), /¥2,090[\s\S]*/);
    assert.match(await card.locator('.rec.previous').textContent(), /修正テスト/);
    assert.match(await card.locator('.rec.latest').textContent(), /¥2,150/);
    assert.equal(await card.locator('.rec.previous img').count(), 1, 'previous image kept');
  });
  await step('クーポン併用（10%引き→100円引き）', async () => {
    await storeCard('通販C').locator('text=最新を修正').click();
    await page.waitForSelector('.record-form');
    assert.equal(await page.isDisabled('[name=couponsStacked]'), true, 'クーポン2つまで併用不可');
    await fillRecord({ c1: ['percent', 10] });
    assert.equal(await page.isDisabled('[name=couponsStacked]'), true);
    await fillRecord({ c2: ['yen', 100] });
    await page.check('[name=couponsStacked]');
    await page.fill('[name=coupon2Value]', '100'); // プレビュー更新
    const pv = await page.textContent('.preview');
    assert.match(pv, /①②併用 ¥1,620 → ¥1,520/);
    assert.match(pv, /1\.27円\/mL/);
    await shot('03c-stacked');
    await save();
    await page.waitForSelector('.store-card');
    const txt = await storeCard('通販C').locator('.rec.latest').textContent();
    assert.match(txt, /クーポン併用 10%引き＋100円引き/);
    assert.match(txt, /適用後 ¥1,520/);
    assert.ok(!/クーポン①/.test(txt), '併用時は個別の行を出さない');
    // 併用後0円以下はエラー
    await storeCard('通販C').locator('text=最新を修正').click();
    await page.waitForSelector('.record-form');
    assert.equal(await page.isChecked('[name=couponsStacked]'), true, '併用フラグを編集画面に復元');
    await page.fill('[name=coupon2Value]', '1700');
    await save();
    assert.match(await page.textContent('[data-error-for=couponsStacked]'), /併用後の価格が0円以下/);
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
    await page.waitForSelector('.store-card');
    assert.match(await page.textContent('.product-head'), /ロール/);
    await page.goto(`${base}/#/`);
    await page.waitForSelector('.product-grid a');
    assert.equal(await page.locator('.product-grid a').count(), 2);
    await page.fill('.search', 'ぼでぃ');
    assert.equal(await page.locator('.product-grid a').count(), 1);
    const cardTxt = await page.textContent('.product-grid');
    assert.match(cardTxt, /ドラッグA\s*クーポン¥1,937\s*1\.61円\/mL/);
    assert.match(cardTxt, /通販C\s*クーポン¥1,520\s*1\.27円\/mL/);
    assert.ok(cardTxt.indexOf('ドラッグA') < cardTxt.indexOf('通販C'), '店舗の固定順');
    assert.ok(!/スーパーB/.test(cardTxt), '未登録店舗は出さない');
    assert.equal(await page.locator('.product-card img.pc-thumb').count(), 1, 'thumbnail');
    await page.fill('.search', '');
    assert.match(await page.locator('.product-card', { hasText: 'トイレット' }).textContent(), /価格未登録/);
    await page.fill('.search', 'ぼでぃ');
    await shot('05-list');
    await page.fill('.search', 'xyz');
    assert.match(await page.textContent('.product-grid'), /該当する商品がありません/);
    await page.fill('.search', '');
  });
  await step('記録のある店舗の削除: 確認ダイアログ・記録と画像も削除', async () => {
    await page.goto(`${base}/#/stores`);
    await page.waitForSelector('.store-row');
    const paths = await mock(() => { const a = window.__mock.db.stores.find((s) => s.name === 'ドラッグA'); return window.__mock.db.records.filter((r) => r.store_id === a.id && r.image_path).map((r) => r.image_path); });
    dialogs.length = 0;
    await page.locator('.store-row', { hasText: 'ドラッグA' }).locator('[data-delete]').click();
    await page.waitForFunction(() => !document.body.textContent.includes('ドラッグA'));
    assert.match(dialogs[0], /価格記録が 2 件（画像 1 枚）/);
    const left = await mock((paths) => ({ recs: window.__mock.db.records.length, imgs: paths.filter((p) => window.__mock.db.storage.has(p)).length }), paths);
    assert.equal(left.recs, 1);
    assert.equal(left.imgs, 0);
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
