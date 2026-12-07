import * as api from '../backend.js';
import { addSearchHistory, cheapestLatest, effectivePrice, formatUnitPrice, formatYen, normalizeForSearch, pickThumbnail, pinnedFirst } from '../calc.js';
import { esc, errorView, loading, pinButton, setTitle, toast } from '../ui.js';

let lastQuery = '';
const HISTORY_KEY = 'priceZukan.searchHistory';

// 検索履歴はこの端末にだけ保存する（localStorage）。読めない環境では履歴なしで動かす
function loadHistory() {
  try {
    return addSearchHistory(JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]'), '');
  } catch {
    return [];
  }
}
function saveHistory(list) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(list));
  } catch {
    /* 保存できなくても検索はできる */
  }
}

/** 商品の行（左に小さいサムネイル、右に商品名と、単価がいちばん安い店舗・サイズの1件） */
function row(p, stores, urls) {
  const records = p.price_records || [];
  const sizes = p.sizes || [];
  const best = cheapestLatest(records, stores, sizes);
  const thumb = pickThumbnail(records);
  const url = thumb ? urls.get(thumb) : null;
  let priceHtml = '<span class="pc-empty">価格未登録</span>';
  if (best) {
    const sp = effectivePrice(best.record);
    const sizeLabel = sizes.length > 1 && best.size ? `<small class="pc-size">${esc(best.size.name)}</small>` : '';
    priceHtml = `<span class="pc-best">
        <span class="pc-store">${esc(best.store.name)}${sizeLabel}</span>
        <span class="pc-price">${sp.discounted ? '<span class="pc-tag">割引後</span>' : ''}${esc(formatYen(sp.price))}</span>
        <span class="pc-per">${esc(formatUnitPrice(sp.unit))}/${esc(p.unit)}</span>
      </span>`;
  }
  return `
    <li class="product-item${p.pinned ? ' pinned' : ''}" data-id="${esc(p.id)}"><a class="product-card" href="#/products/${esc(p.id)}">
      ${url ? `<img class="pc-thumb" src="${esc(url)}" alt="" loading="lazy">` : '<span class="pc-thumb none" aria-hidden="true">🧴</span>'}
      <span class="pc-body">
        <span class="pc-name">${esc(p.name)}</span>
        ${priceHtml}
      </span>
    </a>${pinButton(p.pinned, p.name)}</li>`;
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

  // 検索欄と2つのボタンは画面上部に固定（スクロールしても隠れない）
  el.innerHTML = `
    <div class="list-top">
      <div class="search-box">
        <input class="search" type="search" placeholder="商品名で検索" value="${esc(lastQuery)}" aria-label="商品名で検索" enterkeyhint="search" autocomplete="off">
        <button class="search-clear" type="button" aria-label="検索語を消す" ${lastQuery ? '' : 'hidden'}>×</button>
        <div class="search-history" hidden></div>
      </div>
      <div class="actions">
        <a class="btn primary small" href="#/products/new">＋ 商品を追加</a>
        <a class="btn small" href="#/stores">店舗管理</a>
      </div>
    </div>
    <ul class="list product-grid"></ul>`;

  const listEl = el.querySelector('.product-grid');
  const box = el.querySelector('.search-box');
  const search = el.querySelector('.search');
  const clearBtn = el.querySelector('.search-clear');
  const historyEl = el.querySelector('.search-history');
  let history = loadHistory();

  const draw = () => {
    const q = normalizeForSearch(search.value.trim());
    // ピン留めした商品を上に（それぞれの中は名前順のまま）
    const items = pinnedFirst(products.filter((p) => !q || normalizeForSearch(p.name).includes(q)), (p) => p.pinned);
    if (!products.length) {
      listEl.innerHTML = '<li class="empty">商品がまだありません。「商品を追加」から登録してください。</li>';
    } else if (!items.length) {
      listEl.innerHTML = '<li class="empty">該当する商品がありません。</li>';
    } else {
      listEl.innerHTML = items.map((p) => row(p, stores, urls)).join('');
    }
  };

  // 検索履歴: 検索欄を空のままタップしたときに出す
  const drawHistory = () => {
    const show = document.activeElement === search && !search.value && history.length > 0;
    historyEl.hidden = !show;
    if (!show) return;
    historyEl.innerHTML = `
      <div class="sh-head"><span>最近の検索</span><button type="button" class="sh-clear-all">履歴を消す</button></div>
      <ul>${history
        .map((h, i) => `<li><button type="button" class="sh-item" data-i="${i}">🕘 ${esc(h)}</button><button type="button" class="sh-del" data-del="${i}" aria-label="「${esc(h)}」を履歴から消す">×</button></li>`)
        .join('')}</ul>`;
  };
  const remember = () => {
    const q = search.value.trim();
    if (!q) return;
    history = addSearchHistory(history, q);
    saveHistory(history);
  };
  const setQuery = (v) => {
    search.value = v;
    lastQuery = v;
    clearBtn.hidden = !v;
    draw();
    drawHistory();
  };

  search.addEventListener('input', () => setQuery(search.value));
  search.addEventListener('focus', drawHistory);
  search.addEventListener('change', remember); // 確定（キーボードの「検索」・欄から離れる）で履歴に残す
  search.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      remember();
      search.blur();
    }
  });
  // 履歴をタップしても検索欄のフォーカスが外れないようにする
  historyEl.addEventListener('mousedown', (e) => e.preventDefault());
  box.addEventListener('focusout', () => setTimeout(() => !box.contains(document.activeElement) && (historyEl.hidden = true), 150));
  historyEl.addEventListener('click', (e) => {
    const item = e.target.closest('[data-i]');
    const del = e.target.closest('[data-del]');
    if (e.target.closest('.sh-clear-all')) {
      history = [];
    } else if (del) {
      history = history.filter((_, i) => i !== Number(del.dataset.del));
    } else if (item) {
      const q = history[Number(item.dataset.i)];
      history = addSearchHistory(history, q);
      saveHistory(history);
      setQuery(q);
      search.blur();
      historyEl.hidden = true;
      return;
    } else {
      return;
    }
    saveHistory(history);
    drawHistory();
  });
  clearBtn.addEventListener('mousedown', (e) => e.preventDefault());
  clearBtn.addEventListener('click', () => {
    setQuery('');
    search.focus();
  });
  listEl.addEventListener('click', async (e) => {
    // 検索結果から商品を開いたら、その検索語を履歴に残す
    if (e.target.closest('a.product-card')) return remember();
    const btn = e.target.closest('[data-pin]');
    if (!btn) return;
    const p = products.find((x) => x.id === btn.closest('.product-item').dataset.id);
    const pinned = !p.pinned;
    p.pinned = pinned; // 先に並べ替えて見せ、保存に失敗したら戻す
    draw();
    try {
      await api.setProductPinned(p.id, pinned);
      toast(pinned ? `「${p.name}」を上にピン留めしました` : `「${p.name}」のピン留めを外しました`);
    } catch (err) {
      p.pinned = !pinned;
      draw();
      toast('ピン留めを保存できませんでした: ' + err.message, 'error');
    }
  });
  draw();
}
