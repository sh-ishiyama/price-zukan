import * as api from '../backend.js';
import { describeRecord, formatUnitPrice, formatYen, normalizeForSearch } from '../calc.js';
import { esc, errorView, loading, setTitle } from '../ui.js';

const MAX_STORES_IN_CARD = 3;
let lastQuery = '';

/** サムネイルにする画像: 最新の記録の画像を優先し、その中で更新日時が新しいもの */
function thumbnailPath(records) {
  const withImage = records.filter((r) => r.image_path);
  withImage.sort((a, b) => (a.slot === b.slot ? (a.updated_at < b.updated_at ? 1 : -1) : a.slot === 'latest' ? -1 : 1));
  return withImage[0]?.image_path || null;
}

/**
 * 店舗1件分の表示価格。クーポンがあればクーポン適用後（2つある場合はその店舗内で安い方）、なければ通常価格。
 * 店舗間の順位付けはしない（並びは店舗管理の固定順）。
 */
function storePrice(rec) {
  const d = describeRecord(rec);
  if (!d.coupons.length) return { price: d.regular.price, unit: d.regular.unit, coupon: false };
  const c = d.coupons.reduce((a, b) => (b.price < a.price ? b : a));
  return { price: c.price, unit: c.unit, coupon: true };
}

function card(p, stores, urls) {
  const records = p.price_records || [];
  const latestByStore = new Map(records.filter((r) => r.slot === 'latest').map((r) => [r.store_id, r]));
  const registered = stores.filter((s) => latestByStore.has(s.id));
  const shown = registered.slice(0, MAX_STORES_IN_CARD);
  const thumb = thumbnailPath(records);
  const url = thumb ? urls.get(thumb) : null;
  const prices = shown
    .map((s) => {
      const sp = storePrice(latestByStore.get(s.id));
      return `<li>
        <span class="pc-store">${esc(s.name)}</span>
        <span class="pc-price">${sp.coupon ? '<span class="pc-tag">クーポン</span>' : ''}${esc(formatYen(sp.price))}</span>
        <span class="pc-per">${esc(formatUnitPrice(sp.unit))}/${esc(p.unit)}</span>
      </li>`;
    })
    .join('');
  return `
    <li><a class="product-card" href="#/products/${esc(p.id)}">
      ${url ? `<img class="pc-thumb" src="${esc(url)}" alt="" loading="lazy">` : '<span class="pc-thumb none" aria-hidden="true">🧴</span>'}
      <span class="pc-body">
        <span class="pc-name">${esc(p.name)}</span>
        <span class="pc-unit">比較単位: ${esc(p.unit)}</span>
        ${shown.length ? `<ul class="pc-prices">${prices}</ul>` : '<span class="pc-empty">価格未登録</span>'}
        ${registered.length > shown.length ? `<span class="pc-more">ほか ${registered.length - shown.length} 店舗</span>` : ''}
      </span>
    </a></li>`;
}

export async function render(el, _params, ctx) {
  setTitle('価格図鑑');
  loading(el);
  let products, stores, urls;
  try {
    [products, stores] = await Promise.all([api.listProducts(), api.listStores()]);
    urls = await api.signedUrls(products.map((p) => thumbnailPath(p.price_records || [])));
  } catch (e) {
    return errorView(el, e, () => render(el, _params, ctx));
  }
  if (!ctx.isCurrent()) return;

  el.innerHTML = `
    <div class="toolbar">
      <input class="search" type="search" placeholder="商品名で検索" value="${esc(lastQuery)}" aria-label="商品名で検索">
    </div>
    <div class="actions">
      <a class="btn primary" href="#/products/new">＋ 商品を追加</a>
      <a class="btn" href="#/stores">店舗管理</a>
    </div>
    <ul class="list product-grid"></ul>`;

  const listEl = el.querySelector('.product-grid');
  const search = el.querySelector('.search');
  const draw = () => {
    const q = normalizeForSearch(search.value.trim());
    const items = products.filter((p) => !q || normalizeForSearch(p.name).includes(q));
    if (!products.length) {
      listEl.innerHTML = '<li class="empty">商品がまだありません。「商品を追加」から登録してください。</li>';
    } else if (!items.length) {
      listEl.innerHTML = '<li class="empty">該当する商品がありません。</li>';
    } else {
      listEl.innerHTML = items.map((p) => card(p, stores, urls)).join('');
    }
  };
  search.addEventListener('input', () => {
    lastQuery = search.value;
    draw();
  });
  draw();
}
