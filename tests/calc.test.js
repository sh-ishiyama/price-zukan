import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCoupon, applyStacked, unitPrice, validateRecord, describeRecord, formatUnitPrice, normalizeForSearch, currentYearMonth } from '../js/calc.js';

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
  assert.equal(applyCoupon(500, 'yen', 600).ok, false);
  assert.equal(applyCoupon(500, 'percent', 100).ok, false);
  assert.equal(applyCoupon(500, 'percent', 0).ok, false);
  assert.equal(applyCoupon(500, 'percent', -5).ok, false);
  assert.equal(applyCoupon(500, 'yen', 10.5).ok, false);
  assert.equal(applyCoupon(500, 'percent', 10.25).ok, false);
  assert.equal(applyCoupon(1, 'percent', 99.9).ok, true); // 0.999→0円引き → 1円
});

test('単価 = 価格 ÷ (容量 × 入数)', () => {
  assert.equal(unitPrice(1200, 400, 3), 1);
  assert.equal(unitPrice(698, 100, 1), 6.98);
  assert.equal(unitPrice(0, 1, 1), null);
  assert.equal(unitPrice(100, 0, 1), null);
});

test('validateRecord: 正常系と正規化', () => {
  const r = validateRecord({ regularPrice: '１,９８０', volume: '400', quantity: '3', coupon1Type: '', coupon1Value: '', coupon2Type: 'yen', coupon2Value: '100', yearMonth: '2026-12', eventName: ' 5のつく日 ' });
  assert.equal(r.ok, true);
  assert.equal(r.value.regular_price, 1980);
  assert.equal(r.value.coupon1_type, 'yen'); // ②だけ入力 → ①に詰める
  assert.equal(r.value.coupon2_type, null);
  assert.equal(r.value.event_name, '5のつく日');
});

test('validateRecord: 必須・数値・0以下', () => {
  const r = validateRecord({ regularPrice: '', volume: '0', quantity: '1.5', coupon1Type: 'percent', coupon1Value: '', yearMonth: '2026-13' });
  assert.equal(r.ok, false);
  assert.ok(r.errors.regularPrice);
  assert.ok(r.errors.volume);
  assert.ok(r.errors.quantity);
  assert.ok(r.errors.coupon1Value);
  assert.ok(r.errors.yearMonth);
  const r2 = validateRecord({ regularPrice: '100', volume: '1', quantity: '1', coupon1Type: 'yen', coupon1Value: '100', yearMonth: '2026-01' });
  assert.match(r2.errors.coupon1Value, /0円以下/);
  const r3 = validateRecord({ regularPrice: '-5', volume: 'abc', quantity: '0', yearMonth: '2026-01' });
  assert.ok(r3.errors.regularPrice && r3.errors.volume && r3.errors.quantity);
});

test('describeRecord: クーポン別に独立した価格を出す（同時適用しない）', () => {
  const d = describeRecord({ regular_price: 1000, volume: '500.000', quantity: 2, coupon1_type: 'percent', coupon1_value: '10.0', coupon2_type: 'yen', coupon2_value: '300.0' });
  assert.equal(d.regular.unit, 1);
  assert.equal(d.coupons.length, 2);
  assert.equal(d.coupons[0].price, 900);
  assert.equal(d.coupons[0].unit, 0.9);
  assert.equal(d.coupons[1].price, 700);
});

test('表示・検索ヘルパー', () => {
  assert.equal(formatUnitPrice(0.123456), '0.123円');
  assert.equal(formatUnitPrice(12.3456), '12.35円');
  assert.equal(normalizeForSearch('シャンプー'), normalizeForSearch('しゃんぷー'));
  assert.equal(normalizeForSearch('ＡＢＣ'), 'abc');
  assert.equal(currentYearMonth(new Date(2026, 0, 5)), '2026-01');
});

test('クーポン併用: ①→②の順に適用', () => {
  assert.equal(applyStacked(1980, { type: 'percent', value: 15 }, { type: 'yen', value: 500 }).price, 1183);
  assert.equal(applyStacked(1980, { type: 'yen', value: 500 }, { type: 'percent', value: 15 }).price, 1258); // 1480 → 222円引き
  assert.equal(applyStacked(1000, { type: 'percent', value: 10 }, { type: 'percent', value: 10 }).price, 810);
  const ng = applyStacked(600, { type: 'percent', value: 50 }, { type: 'yen', value: 300 });
  assert.equal(ng.ok, false);
  assert.match(ng.error, /併用後/);
});

test('validateRecord: 併用', () => {
  const base = { regularPrice: '1980', volume: '400', quantity: '3', yearMonth: '2026-12' };
  const ok = validateRecord({ ...base, coupon1Type: 'percent', coupon1Value: '15', coupon2Type: 'yen', coupon2Value: '500', couponsStacked: true });
  assert.equal(ok.ok, true);
  assert.equal(ok.value.coupons_stacked, true);
  const one = validateRecord({ ...base, coupon1Type: 'percent', coupon1Value: '15', couponsStacked: true });
  assert.match(one.errors.couponsStacked, /2つ/);
  const zero = validateRecord({ ...base, regularPrice: '600', coupon1Type: 'percent', coupon1Value: '50', coupon2Type: 'yen', coupon2Value: '300', couponsStacked: true });
  assert.match(zero.errors.couponsStacked, /0円以下/);
  const off = validateRecord({ ...base, coupon1Type: 'percent', coupon1Value: '15', coupon2Type: 'yen', coupon2Value: '500' });
  assert.equal(off.value.coupons_stacked, false);
});

test('describeRecord: 併用時は併用後の価格1行', () => {
  const d = describeRecord({ regular_price: 1980, volume: '400', quantity: 3, coupon1_type: 'percent', coupon1_value: '15', coupon2_type: 'yen', coupon2_value: '500', coupons_stacked: true });
  assert.equal(d.coupons.length, 1);
  assert.equal(d.coupons[0].price, 1183);
  assert.match(d.coupons[0].label, /併用 15%引き＋500円引き/);
});
