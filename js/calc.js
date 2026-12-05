// 価格計算・入力検証（DOMやSupabaseに依存しない純粋関数。Node の単体テスト対象）

export const UNIT_PRESETS = ['mL', 'L', 'g', 'kg', '枚', '粒', '個', '本', 'm', '回'];

export const COUPON_TYPES = {
  percent: '％引き',
  yen: '円引き',
};

/**
 * クーポン適用後価格。
 * ％引きは「割引額の円未満を切り捨て」る（例: 1,980円の15%引き → 割引297円 → 1,683円）。
 * 適用後が0円以下になる場合は ok:false。
 */
export function applyCoupon(price, type, value) {
  if (!Number.isInteger(price) || price <= 0) return { ok: false, error: '通常価格が不正です' };
  if (type === 'percent') {
    if (!(value > 0 && value < 100)) return { ok: false, error: '％は0より大きく100未満で入力してください' };
    const tenths = Math.round(value * 10);
    if (Math.abs(tenths - value * 10) > 1e-9) return { ok: false, error: '％は小数第1位まで入力できます' };
    const discount = Math.floor((price * tenths) / 1000); // 整数演算で誤差を避ける
    const result = price - discount;
    if (result <= 0) return { ok: false, error: '適用後価格が0円以下になります' };
    return { ok: true, price: result, discount };
  }
  if (type === 'yen') {
    if (!Number.isInteger(value) || value <= 0) return { ok: false, error: '円引きは1以上の整数で入力してください' };
    const result = price - value;
    if (result <= 0) return { ok: false, error: '適用後価格が0円以下になります' };
    return { ok: true, price: result, discount: value };
  }
  return { ok: false, error: 'クーポン種別が不正です' };
}

/**
 * クーポン2つの併用。①を適用した後の価格に②を適用する（％引きの端数は各段階で割引額を切り捨て）。
 * 例: 1,980円 → ①15%引き 1,683円 → ②500円引き 1,183円
 */
export function applyStacked(price, c1, c2) {
  const r1 = applyCoupon(price, c1.type, c1.value);
  if (!r1.ok) return r1;
  const r2 = applyCoupon(r1.price, c2.type, c2.value);
  if (!r2.ok) return { ok: false, error: r2.error === '適用後価格が0円以下になります' ? '併用後の価格が0円以下になります' : r2.error };
  return { ok: true, price: r2.price, discount: price - r2.price, afterFirst: r1.price };
}

/** 単位あたりの価格 = 価格 ÷（容量 × 入数） */
export function unitPrice(price, volume, quantity) {
  const total = volume * quantity;
  if (!(price > 0) || !(total > 0)) return null;
  return price / total;
}

export function formatYen(n) {
  return '¥' + Math.round(n).toLocaleString('ja-JP');
}

/** 単価の表示。1円未満は有効数字3桁、それ以上は小数2桁まで */
export function formatUnitPrice(v) {
  if (v == null || !Number.isFinite(v)) return '-';
  const opts = v < 1 ? { maximumSignificantDigits: 3 } : { maximumFractionDigits: 2 };
  return v.toLocaleString('ja-JP', opts) + '円';
}

export function formatCoupon(type, value) {
  if (type === 'percent') return `${value}%引き`;
  if (type === 'yen') return `${Number(value).toLocaleString('ja-JP')}円引き`;
  return '';
}

export function currentYearMonth(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function toNumber(raw) {
  if (raw === null || raw === undefined) return NaN;
  const s = String(raw).normalize('NFKC').replace(/[,\s]/g, '');
  if (s === '') return NaN;
  return Number(s);
}

/**
 * 価格記録フォームの入力を検証・正規化する。
 * @returns {{ ok: boolean, errors: Record<string,string>, value: object }}
 */
export function validateRecord(raw) {
  const errors = {};
  const price = toNumber(raw.regularPrice);
  if (String(raw.regularPrice ?? '').trim() === '') errors.regularPrice = '通常価格を入力してください';
  else if (!Number.isInteger(price) || price <= 0) errors.regularPrice = '通常価格は1以上の整数（円）で入力してください';

  const volume = toNumber(raw.volume);
  if (String(raw.volume ?? '').trim() === '') errors.volume = '容量を入力してください';
  else if (!(volume > 0)) errors.volume = '容量は0より大きい数値で入力してください';
  else if (Math.abs(volume * 1000 - Math.round(volume * 1000)) > 1e-6) errors.volume = '容量は小数第3位まで入力できます';

  const quantity = toNumber(raw.quantity);
  if (String(raw.quantity ?? '').trim() === '') errors.quantity = '入数を入力してください';
  else if (!Number.isInteger(quantity) || quantity <= 0) errors.quantity = '入数は1以上の整数で入力してください';

  const coupons = [];
  [1, 2].forEach((n) => {
    const type = raw[`coupon${n}Type`] || '';
    const rawValue = raw[`coupon${n}Value`];
    if (!type) return;
    const value = toNumber(rawValue);
    if (String(rawValue ?? '').trim() === '' || Number.isNaN(value)) {
      errors[`coupon${n}Value`] = '割引値を入力してください';
      return;
    }
    if (!errors.regularPrice) {
      const r = applyCoupon(price, type, value);
      if (!r.ok) {
        errors[`coupon${n}Value`] = r.error;
        return;
      }
    }
    coupons.push({ type, value });
  });

  const wantsStacked = raw.couponsStacked === true || raw.couponsStacked === 'on';
  if (wantsStacked && !errors.regularPrice && !errors.coupon1Value && !errors.coupon2Value) {
    if (coupons.length < 2) errors.couponsStacked = '併用するにはクーポンを2つ入力してください';
    else {
      const r = applyStacked(price, coupons[0], coupons[1]);
      if (!r.ok) errors.couponsStacked = r.error;
    }
  }

  const ym = String(raw.yearMonth ?? '').trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(ym)) errors.yearMonth = '記録年月を YYYY-MM 形式で入力してください';

  const eventName = String(raw.eventName ?? '').trim();
  if (eventName.length > 100) errors.eventName = 'イベント名は100文字以内で入力してください';

  const ok = Object.keys(errors).length === 0;
  return {
    ok,
    errors,
    value: ok
      ? {
          regular_price: price,
          volume,
          quantity,
          // クーポン②だけ入力された場合は①に詰める
          coupon1_type: coupons[0]?.type ?? null,
          coupon1_value: coupons[0]?.value ?? null,
          coupon2_type: coupons[1]?.type ?? null,
          coupon2_value: coupons[1]?.value ?? null,
          coupons_stacked: wantsStacked && coupons.length === 2,
          year_month: ym,
          event_name: eventName || null,
        }
      : null,
  };
}

/**
 * 記録1件から表示用の価格行を作る。クーポンがあればクーポン別、なければ通常価格の単価。
 * @returns {{ regular: {price, unit}, coupons: Array<{label, price, unit}> }}
 */
export function describeRecord(rec) {
  const regular = { price: rec.regular_price, unit: unitPrice(rec.regular_price, Number(rec.volume), rec.quantity) };
  const coupons = [];
  const total = Number(rec.volume) * rec.quantity;
  if (rec.coupons_stacked && rec.coupon1_type && rec.coupon2_type) {
    const c1 = { type: rec.coupon1_type, value: Number(rec.coupon1_value) };
    const c2 = { type: rec.coupon2_type, value: Number(rec.coupon2_value) };
    const r = applyStacked(rec.regular_price, c1, c2);
    if (r.ok) {
      coupons.push({
        label: `クーポン併用 ${formatCoupon(c1.type, c1.value)}＋${formatCoupon(c2.type, c2.value)}`,
        price: r.price,
        unit: unitPrice(r.price, total, 1),
        stacked: true,
      });
      return { regular, coupons };
    }
  }
  [1, 2].forEach((n) => {
    const type = rec[`coupon${n}_type`];
    if (!type) return;
    const value = Number(rec[`coupon${n}_value`]);
    const r = applyCoupon(rec.regular_price, type, value);
    if (!r.ok) return;
    coupons.push({
      label: `クーポン${n === 1 ? '①' : '②'} ${formatCoupon(type, value)}`,
      price: r.price,
      unit: unitPrice(r.price, Number(rec.volume), rec.quantity),
    });
  });
  return { regular, coupons };
}

/** 検索用の正規化（全角半角・大文字小文字・カタカナ/ひらがなを同一視） */
export function normalizeForSearch(s) {
  return String(s ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
}
