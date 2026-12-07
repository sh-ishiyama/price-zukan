import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyCoupon,
  applyDiscounts,
  unitPrice,
  validateRecord,
  describeRecord,
  effectivePrice,
  formatUnitPrice,
  normalizeForSearch,
  currentYearMonth,
  pickThumbnail,
  sortSizes,
  sizeNameError,
  cheapestLatest,
} from '../js/calc.js';

test('％引きは割引額の円未満を切り捨てる', () => {
  assert.deepEqual(applyCoupon(1980, 'percent', 15), { ok: true, price: 1683, discount: 297 });
  assert.equal(applyCoupon(999, 'percent', 10).price, 900); // 99.9 → 99円引き
  assert.equal(applyCoupon(298, 'percent', 7.5).price, 276); // 22.35 → 22円引き
  assert.equal(applyCoupon(100, 'percent', 33.3).price, 67);
});

test('円引き', () => {
  assert.equal(applyCoupon(500, 'yen', 100).price, 400);
  assert.equal(applyCoupon(500, 'yen', 499).price, 1);
});

test('適用後0円以下・不正値はエラー', () => {
  assert.equal(applyCoupon(500, 'yen', 500).ok, false);
  assert.equal(applyCoupon(500, 'percent', 100).ok, false);
  assert.equal(applyCoupon(500, 'percent', 0).ok, false);
  assert.equal(applyCoupon(500, 'yen', 10.5).ok, false);
  assert.equal(applyCoupon(500, 'percent', 10.25).ok, false);
  assert.equal(applyCoupon(1, 'percent', 99.9).ok, true);
});

test('割引は「適用」にチェックしたものを並び順に適用する', () => {
  const yenThenPct = [
    { type: 'yen', value: 50, applied: true },
    { type: 'percent', value: 10, applied: true },
  ];
  const r = applyDiscounts(1746, yenThenPct);
  assert.equal(r.price, 1527); // 1746-50=1696 → 169円引き
  assert.deepEqual(r.steps.map((s) => s.after), [1696, 1527]);
  assert.equal(applyDiscounts(1746, [...yenThenPct].reverse()).price, 1522); // 1746→1572→1522
  // 未適用は無視
  assert.equal(applyDiscounts(1746, [{ type: 'yen', value: 50, applied: false }, { type: 'percent', value: 10, applied: true }]).price, 1572);
  // 3件以上も可
  assert.equal(applyDiscounts(1000, [
    { type: 'percent', value: 10, applied: true },
    { type: 'percent', value: 10, applied: true },
    { type: 'yen', value: 10, applied: true },
  ]).price, 800);
  // 適用なし → 通常価格
  assert.equal(applyDiscounts(1000, []).price, 1000);
  const ng = applyDiscounts(600, [{ type: 'percent', value: 50, applied: true }, { type: 'yen', value: 300, applied: true }]);
  assert.equal(ng.ok, false);
  assert.match(ng.error, /割引後の価格が0円以下/);
});

test('単価 = 価格 ÷ (容量 × 入数)', () => {
  assert.equal(unitPrice(1200, 400, 3), 1);
  assert.equal(unitPrice(698, 100, 1), 6.98);
  assert.equal(unitPrice(0, 1, 1), null);
});

test('validateRecord: 正常系と正規化', () => {
  const r = validateRecord({
    regularPrice: '１,９８０', volume: '400', quantity: '3', yearMonth: '2026-12', eventName: ' 5のつく日 ',
    discounts: [{ type: 'yen', value: '100', applied: true }, { type: '', value: '' }, { type: 'percent', value: '5', applied: false }],
  });
  assert.equal(r.ok, true);
  assert.equal(r.value.regular_price, 1980);
  assert.deepEqual(r.value.discounts, [{ type: 'yen', value: 100, applied: true }, { type: 'percent', value: 5, applied: false }]);
  assert.equal(r.value.event_name, '5のつく日');
});

test('validateRecord: 必須・数値・0以下', () => {
  const r = validateRecord({ regularPrice: '', volume: '0', quantity: '1.5', discounts: [{ type: 'percent', value: '' }], yearMonth: '2026-13' });
  assert.equal(r.ok, false);
  assert.ok(r.errors.regularPrice && r.errors.volume && r.errors.quantity && r.errors.yearMonth);
  assert.match(r.errors.discounts, /割引1: 割引値を入力/);
  const r2 = validateRecord({ regularPrice: '100', volume: '1', quantity: '1', discounts: [{ type: 'yen', value: '60', applied: true }, { type: 'yen', value: '40', applied: true }], yearMonth: '2026-01' });
  assert.match(r2.errors.discounts, /0円以下/);
  // 未適用なら計算に入らない
  const r3 = validateRecord({ regularPrice: '100', volume: '1', quantity: '1', discounts: [{ type: 'yen', value: '60', applied: true }, { type: 'yen', value: '40', applied: false }], yearMonth: '2026-01' });
  assert.equal(r3.ok, true);
  const many = validateRecord({ regularPrice: '100', volume: '1', quantity: '1', yearMonth: '2026-01', discounts: Array.from({ length: 6 }, () => ({ type: 'yen', value: '1', applied: false })) });
  assert.match(many.errors.discounts, /5件まで/);
});

test('describeRecord / effectivePrice', () => {
  const rec = {
    regular_price: 1746, volume: '1200.000', quantity: 1,
    discounts: [{ type: 'yen', value: 50, applied: true }, { type: 'percent', value: 10, applied: true }, { type: 'yen', value: 100, applied: false }],
  };
  const d = describeRecord(rec);
  assert.equal(d.final.price, 1527);
  assert.deepEqual(d.final.labels, ['50円引き', '10%引き']);
  assert.deepEqual(d.unapplied, ['100円引き']);
  assert.equal(effectivePrice(rec).discounted, true);
  const plain = describeRecord({ regular_price: 1000, volume: 500, quantity: 2, discounts: [] });
  assert.equal(plain.final, null);
  assert.equal(plain.regular.unit, 1);
  assert.equal(effectivePrice({ regular_price: 1000, volume: 500, quantity: 2 }).price, 1000);
});

test('表示・検索ヘルパー', () => {
  assert.equal(formatUnitPrice(0.123456), '0.123円');
  assert.equal(formatUnitPrice(12.3456), '12.35円');
  assert.equal(normalizeForSearch('シャンプー'), normalizeForSearch('しゃんぷー'));
  assert.equal(normalizeForSearch('ＡＢＣ'), 'abc');
  assert.equal(currentYearMonth(new Date(2026, 0, 5)), '2026-01');
});

test('サムネイルは最新記録のうち単価がいちばん安いものの画像', () => {
  const rec = (store, slot, price, volume, image_path, updated_at, discounts = []) =>
    ({ store_id: store, slot, regular_price: price, volume, quantity: 1, discounts, image_path, updated_at });
  const records = [
    rec('A', 'latest', 1000, 500, 'a.jpg', '2026-12-03'), // 2円
    rec('B', 'latest', 1200, 1000, 'b.jpg', '2026-12-01'), // 1.2円
    rec('C', 'latest', 1500, 1000, 'c.jpg', '2026-12-02', [{ type: 'percent', value: 50, applied: true }]), // 割引後 0.75円
    rec('D', 'latest', 100, 1000, null, '2026-12-04'), // 最安だが画像なし
    rec('B', 'previous', 10, 1000, 'old.jpg', '2026-11-01'), // 前回は対象外
  ];
  assert.equal(pickThumbnail(records), 'c.jpg');
  // 未適用の割引は考慮しない
  records[2].discounts[0].applied = false;
  assert.equal(pickThumbnail(records), 'b.jpg');
  // 同じ単価なら新しい方
  assert.equal(pickThumbnail([rec('A', 'latest', 100, 100, 'x.jpg', '2026-01-01'), rec('B', 'latest', 200, 200, 'y.jpg', '2026-02-01')]), 'y.jpg');
  // 最新に画像がなければ前回の画像
  assert.equal(pickThumbnail([rec('A', 'latest', 100, 1, null, '2026-02-01'), rec('A', 'previous', 100, 1, 'p.jpg', '2026-01-01')]), 'p.jpg');
  assert.equal(pickThumbnail([]), null);
});

test('サイズの並び順と名前の検証', () => {
  const sizes = [
    { id: 'b', sort_order: 2, created_at: '2026-01-01' },
    { id: 'c', sort_order: 1, created_at: '2026-02-01' },
    { id: 'a', sort_order: 1, created_at: '2026-01-01' },
  ];
  assert.deepEqual(sortSizes(sizes).map((z) => z.id), ['a', 'c', 'b']);
  assert.equal(sizes[0].id, 'b', '元の配列は変えない');
  assert.equal(sizeNameError(' 大容量 ', ['通常']), null);
  assert.match(sizeNameError('  ', []), /入力/);
  assert.match(sizeNameError('x'.repeat(31), []), /30文字/);
  assert.match(sizeNameError('通常 ', ['通常']), /登録済み/);
});

test('一覧に出すのは最新記録のうち単価がいちばん安い店舗・サイズ', () => {
  const stores = [{ id: 'A', name: 'A店' }, { id: 'B', name: 'B店' }];
  const sizes = [{ id: 'n', name: '通常' }, { id: 'L', name: '大容量' }];
  const rec = (store_id, size_id, slot, regular_price, volume, discounts = []) =>
    ({ store_id, size_id, slot, regular_price, volume, quantity: 1, discounts });
  const records = [
    rec('A', 'n', 'latest', 1097, 8), // 137.13円
    rec('B', 'n', 'latest', 1000, 8, [{ type: 'yen', value: 83, applied: true }]), // 割引後 917円 114.63円
    rec('B', 'n', 'previous', 100, 8), // 前回は対象外
    rec('A', 'L', 'latest', 2000, 16, [{ type: 'percent', value: 50, applied: false }]), // 125円（未適用は計算に入れない）
  ];
  const c = cheapestLatest(records, stores, sizes);
  assert.equal(c.store.name, 'B店');
  assert.equal(c.size.name, '通常');
  assert.equal(effectivePrice(c.record).price, 917);
  // 同じ単価なら店舗の表示順が先
  assert.equal(cheapestLatest([rec('B', 'n', 'latest', 100, 1), rec('A', 'L', 'latest', 200, 2)], stores, sizes).store.id, 'A');
  assert.equal(cheapestLatest([rec('A', 'n', 'previous', 100, 1)], stores, sizes), null);
});

test('検索履歴: 新しい順・重複（表記ゆれ含む）はまとめる・上限', async () => {
  const { addSearchHistory } = await import('../js/calc.js');
  assert.deepEqual(addSearchHistory([], ' シャンプー '), ['シャンプー']);
  assert.deepEqual(addSearchHistory(['しゃんぷー', '洗剤'], 'シャンプー'), ['シャンプー', '洗剤']);
  assert.deepEqual(addSearchHistory(['洗剤'], '   '), ['洗剤']);
  assert.deepEqual(addSearchHistory(null, 'a'), ['a']);
  assert.deepEqual(addSearchHistory(['b', 'c', 'd'], 'a', 3), ['a', 'b', 'c']);
  assert.deepEqual(addSearchHistory(['x', 1, '', 'y'], 'z'), ['z', 'x', 'y']);
});

test('並べ替え: from 番目を to 番目へ移す', async () => {
  const { moveItem } = await import('../js/calc.js');
  assert.deepEqual(moveItem(['a', 'b', 'c', 'd'], 3, 0), ['d', 'a', 'b', 'c']);
  assert.deepEqual(moveItem(['a', 'b', 'c', 'd'], 0, 2), ['b', 'c', 'a', 'd']);
  assert.deepEqual(moveItem(['a', 'b'], 1, 9), ['a', 'b']);
  assert.deepEqual(moveItem(['a', 'b'], 5, 0), ['a', 'b']);
});

test('ピン留めを先頭に（順番は保つ）', async () => {
  const { pinnedFirst } = await import('../js/calc.js');
  const xs = [{ n: 1 }, { n: 2, p: true }, { n: 3 }, { n: 4, p: true }];
  assert.deepEqual(pinnedFirst(xs, (x) => x.p).map((x) => x.n), [2, 4, 1, 3]);
});
