import * as api from '../backend.js';
import { cheapestLatest, effectivePrice, formatUnitPrice, formatYen, normalizeForSearch, pickThumbnail } from '../calc.js';
import { esc, errorView, loading, setTitle } from '../ui.js';

let lastQuery = '';

/** 商品カード。価格は、最新記録のうち単価がいちばん安い店舗（とサイズ）の1件だけを表示する */
function card(p, stores, urls) {
  const records = p.price_records || [];
  const sizes = p.sizes || [];
  const best = cheapestLatest(records, stores, sizes);
  const thumb = pickThumbnail(records);
  const url = thumb ? urls.get(thumb) : null;
  let priceHtml = '<span class="pc-empty">価格未登録</span>';
  if (best) {
    const sp = effectivePrice(best.record);
    const sizeLabel = sizes.length > 1 && best.size ? `<small class="pc-size">${esc(best.size.name)}</small>` : '';
    priceHtml = `<ul class="pc-prices"><li>
        <span class="pc-store">${esc(best.store.name)}${sizeLabel}</span>
        <span class="pc-price">${sp.discounted ? '<span class="pc-tag">割引後</span>' : ''}${esc(formatYen(sp.price))}</span>
        <span class="pc-per">${esc(formatUnitPrice(sp.unit))}/${esc(p.unit)}</span>
      </li></ul>`;
  }
  return `
    <li><a class="product-card" href="#/products/${esc(p.id)}">
      ${url ? `<img class="pc-thumb" src="${esc(url)}" alt="" loading="lazy">` : '<span class="pc-thumb none" aria-hidden="true">🧴</span>'}
      <span class="pc-body">
        <span class="pc-name">${esc(p.name)}</span>
        <span class="pc-unit">比較単位: ${esc(p.unit)}</span>
        ${priceHtml}
      </span>
    </a></li>`;
}

export async function render(el, _params, ctx) {
  setTitle('価格図鑑');
  loading(el);
  let products, stores, urls;
  try {
    [products, stores] = await Promise.all([api.listProducts(), api.listStores()]);
    urls = await api.signedUrls(products.map((p) => pickThumbnail(p.price_records || [])));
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
