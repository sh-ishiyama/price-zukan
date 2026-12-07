// 価格計算・入力検証（DOMやSupabaseに依存しない純粋関数。Node の単体テスト対象）

export const UNIT_PRESETS = ['mL', 'L', 'g', 'kg', '枚', '錠', '個', '本', 'm', '回'];

export const DISCOUNT_TYPES = {
  percent: '％引き',
  yen: '円引き',
};
export const MAX_DISCOUNTS = 5;

/** 割引値そのものの検証（価格に依存しない部分）。問題なければ null */
export function discountValueError(type, value) {
  if (type === 'percent') {
    if (!(value > 0 && value < 100)) return '％は0より大きく100未満で入力してください';
    if (Math.abs(Math.round(value * 10) - value * 10) > 1e-9) return '％は小数第1位まで入力できます';
    return null;
  }
  if (type === 'yen') {
    if (!Number.isInteger(value) || value <= 0) return '円引きは1以上の整数で入力してください';
    return null;
  }
  return '割引の種類を選んでください';
}

/**
 * 割引1件を適用した価格。
 * ％引きは「割引額の円未満を切り捨て」る（例: 1,980円の15%引き → 割引297円 → 1,683円）。
 * 適用後が0円以下になる場合は ok:false。
 */
export function applyCoupon(price, type, value) {
  if (!Number.isInteger(price) || price <= 0) return { ok: false, error: '価格が不正です' };
  const err = discountValueError(type, value);
  if (err) return { ok: false, error: err };
  // 整数演算で誤差を避ける（％は小数第1位まで）
  const discount = type === 'percent' ? Math.floor((price * Math.round(value * 10)) / 1000) : value;
  const result = price - discount;
  if (result <= 0) return { ok: false, error: '適用後価格が0円以下になります' };
  return { ok: true, price: result, discount };
}

/**
 * 「適用する」にチェックした割引を、並び順のとおり上から順に適用する。
 * 例: 1,746円 → 50円引き 1,696円 → 10%引き 1,527円
 * @param discounts [{ type, value, applied }]
 * @returns {{ ok: boolean, price?: number, steps: Array<{type, value, before, after}>, error?: string }}
 */
export function applyDiscounts(price, discounts) {
  let current = price;
  const steps = [];
  for (const d of discounts || []) {
    if (!d.applied) continue;
    const r = applyCoupon(current, d.type, Number(d.value));
    if (!r.ok) {
      return { ok: false, steps, error: r.error === '適用後価格が0円以下になります' ? '割引後の価格が0円以下になります' : r.error };
    }
    steps.push({ type: d.type, value: Number(d.value), before: current, after: r.price });
    current = r.price;
  }
  return { ok: true, price: current, steps };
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

export function formatDiscount(type, value) {
  if (type === 'percent') return `${Number(value)}%引き`;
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
 * raw.discounts: [{ type, value, applied }]（並び順 = 適用順。type が空の行は無視）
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

  const discounts = [];
  const rowErrors = [];
  const rawDiscounts = (raw.discounts || []).filter((d) => d && d.type);
  rawDiscounts.forEach((d, i) => {
    const value = toNumber(d.value);
    let err = null;
    if (String(d.value ?? '').trim() === '' || Number.isNaN(value)) err = '割引値を入力してください';
    else err = discountValueError(d.type, value);
    if (err) rowErrors.push(`割引${i + 1}: ${err}`);
    discounts.push({ type: d.type, value, applied: !!d.applied });
  });
  if (rawDiscounts.length > MAX_DISCOUNTS) errors.discounts = `割引は${MAX_DISCOUNTS}件まで登録できます`;
  else if (rowErrors.length) errors.discounts = rowErrors.join(' / ');
  else if (!errors.regularPrice) {
    const r = applyDiscounts(price, discounts);
    if (!r.ok) errors.discounts = r.error;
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
          discounts,
          year_month: ym,
          event_name: eventName || null,
        }
      : null,
  };
}

/** 記録の割引（jsonb）を配列で取り出す */
export function recordDiscounts(rec) {
  return Array.isArray(rec?.discounts) ? rec.discounts : [];
}

/**
 * 記録1件から表示用の価格を作る。
 * - regular: 通常価格と単価
 * - final: 適用する割引がある場合の割引後価格・単価と適用順のラベル（なければ null）
 * - unapplied: 登録だけして適用しない割引のラベル
 */
export function describeRecord(rec) {
  const total = Number(rec.volume) * rec.quantity;
  const regular = { price: rec.regular_price, unit: unitPrice(rec.regular_price, total, 1) };
  const list = recordDiscounts(rec);
  let final = null;
  if (list.some((d) => d.applied)) {
    const r = applyDiscounts(rec.regular_price, list);
    if (r.ok) {
      final = {
        price: r.price,
        unit: unitPrice(r.price, total, 1),
        labels: r.steps.map((st) => formatDiscount(st.type, st.value)),
        steps: r.steps,
      };
    }
  }
  const unapplied = list.filter((d) => !d.applied).map((d) => formatDiscount(d.type, d.value));
  return { regular, final, unapplied };
}

/** 一覧などで使う代表価格: 割引後があればそれ、なければ通常価格 */
export function effectivePrice(rec) {
  const d = describeRecord(rec);
  return d.final
    ? { price: d.final.price, unit: d.final.unit, discounted: true }
    : { price: d.regular.price, unit: d.regular.unit, discounted: false };
}

/**
 * 商品一覧のサムネイルにする画像。
 * 各店舗の最新記録のうち画像のあるものから、単価（割引があれば割引後）がいちばん安い記録の画像を選ぶ。
 * 同じ単価なら更新日時が新しい方。最新記録に画像が1枚もなければ、前回記録の画像（新しい順）を使う。
 */
export function pickThumbnail(records) {
  const withImage = (records || []).filter((r) => r.image_path);
  const newer = (a, b) => (a.updated_at < b.updated_at ? 1 : a.updated_at > b.updated_at ? -1 : 0);
  const latest = withImage
    .filter((r) => r.slot === 'latest')
    .map((r) => ({ r, unit: effectivePrice(r).unit ?? Infinity }))
    .sort((a, b) => a.unit - b.unit || newer(a.r, b.r));
  if (latest.length) return latest[0].r.image_path;
  const prev = withImage.filter((r) => r.slot !== 'latest').sort(newer);
  return prev[0]?.image_path || null;
}

/** 検索用の正規化（全角半角・大文字小文字・カタカナ/ひらがなを同一視） */
export function normalizeForSearch(s) {
  return String(s ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

// ---------------------------------------------------------------------
// サイズ（同じ商品の容量違い）
// ---------------------------------------------------------------------
export const MAX_SIZE_NAME = 30;

/** サイズを表示順（sort_order → 作成順）に並べた新しい配列 */
export function sortSizes(sizes) {
  return [...(sizes || [])].sort(
    (a, b) => a.sort_order - b.sort_order || String(a.created_at).localeCompare(String(b.created_at)) || String(a.id).localeCompare(String(b.id)),
  );
}

/** サイズ名の検証。others は同じ商品のほかのサイズ名。問題がなければ null */
export function sizeNameError(name, others = []) {
  const n = String(name ?? '').trim();
  if (!n) return 'サイズ名を入力してください';
  if (n.length > MAX_SIZE_NAME) return `サイズ名は${MAX_SIZE_NAME}文字以内で入力してください`;
  if (others.map((o) => String(o).trim()).includes(n)) return `「${n}」は登録済みです`;
  return null;
}

/**
 * 商品一覧に出す「いちばん安い」記録。各店舗・各サイズの最新記録のうち、
 * 単価（割引後があればそれ）がいちばん安いもの。同じ単価なら店舗の表示順が先、次にサイズの表示順が先。
 * @returns {{ record, store, size } | null}
 */
export function cheapestLatest(records, stores, sizes = []) {
  const storeIdx = new Map((stores || []).map((s, i) => [s.id, i]));
  const sizeIdx = new Map((sizes || []).map((z, i) => [z.id, i]));
  const candidates = (records || [])
    .filter((r) => r.slot === 'latest' && storeIdx.has(r.store_id))
    .map((r) => ({ r, unit: effectivePrice(r).unit ?? Infinity }))
    .sort(
      (a, b) =>
        a.unit - b.unit ||
        storeIdx.get(a.r.store_id) - storeIdx.get(b.r.store_id) ||
        (sizeIdx.get(a.r.size_id) ?? 0) - (sizeIdx.get(b.r.size_id) ?? 0),
    );
  if (!candidates.length) return null;
  const record = candidates[0].r;
  return {
    record,
    store: stores[storeIdx.get(record.store_id)],
    size: (sizes || []).find((z) => z.id === record.size_id) || null,
  };
}

// ---------------------------------------------------------------------
// 検索履歴・並べ替え・ピン留め
// ---------------------------------------------------------------------
export const MAX_SEARCH_HISTORY = 8;

/** 検索履歴に語を加えた新しい配列（新しい順。表記ゆれ違いの同じ語は1つにまとめる。空文字は加えない） */
export function addSearchHistory(history, query, max = MAX_SEARCH_HISTORY) {
  const q = String(query ?? '').trim();
  const list = (Array.isArray(history) ? history : []).filter((h) => typeof h === 'string' && h.trim());
  if (!q) return list.slice(0, max);
  const key = normalizeForSearch(q);
  return [q, ...list.filter((h) => normalizeForSearch(h.trim()) !== key)].slice(0, max);
}

/** 配列の from 番目を to 番目へ移した新しい配列 */
export function moveItem(items, from, to) {
  const a = [...items];
  if (from < 0 || from >= a.length) return a;
  const [x] = a.splice(from, 1);
  a.splice(Math.max(0, Math.min(to, a.length)), 0, x);
  return a;
}

/** ピン留めしたものを先頭に（それぞれの中の順番は保つ） */
export function pinnedFirst(items, isPinned) {
  return [...items.filter((x) => isPinned(x)), ...items.filter((x) => !isPinned(x))];
}
