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
