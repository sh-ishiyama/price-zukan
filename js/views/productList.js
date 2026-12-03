import * as api from '../backend.js';
import { normalizeForSearch } from '../calc.js';
import { esc, errorView, loading, setTitle } from '../ui.js';

let lastQuery = '';

export async function render(el, _params, ctx) {
  setTitle('価格図鑑');
  loading(el);
  let products;
  try {
    products = await api.listProducts();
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
    <ul class="list product-list"></ul>`;

  const listEl = el.querySelector('.product-list');
  const search = el.querySelector('.search');
  const draw = () => {
    const q = normalizeForSearch(search.value.trim());
    const items = products.filter((p) => !q || normalizeForSearch(p.name).includes(q));
    if (!products.length) {
      listEl.innerHTML = '<li class="empty">商品がまだありません。「商品を追加」から登録してください。</li>';
    } else if (!items.length) {
      listEl.innerHTML = '<li class="empty">該当する商品がありません。</li>';
    } else {
      listEl.innerHTML = items
        .map(
          (p) => `
        <li><a class="list-item" href="#/products/${esc(p.id)}">
          <span class="item-title">${esc(p.name)}</span>
          <span class="item-meta">比較単位: ${esc(p.unit)} ・ 価格登録 ${p.storeCount}店舗</span>
        </a></li>`,
        )
        .join('');
    }
  };
  search.addEventListener('input', () => {
    lastQuery = search.value;
    draw();
  });
  draw();
}
