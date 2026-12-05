// 店舗詳細: その店舗で扱っている商品と最新価格。取扱商品の追加・解除もここからできる。
import * as api from '../backend.js';
import { effectivePrice, formatUnitPrice, formatYen, pickThumbnail } from '../calc.js';
import { checkedValues, checklistHtml, confirmAndSaveLinks, diffIds } from '../links.js';
import { esc, errorView, kindLabel, loading, setBack, setTitle, toast } from '../ui.js';

export async function render(el, params, ctx) {
  setTitle('店舗');
  setBack('#/stores');
  loading(el);
  let stores, products, urls;
  try {
    [stores, products] = await Promise.all([api.listStores(), api.listProducts()]);
  } catch (e) {
    return errorView(el, e, () => render(el, params, ctx));
  }
  const store = stores.find((s) => s.id === params.id);
  if (!store) {
    el.innerHTML = '<div class="error-box"><p>店舗が見つかりません（他の端末で削除された可能性があります）。</p><a class="btn" href="#/stores">店舗管理へ</a></div>';
    return;
  }
  const linked = products.filter((p) => p.storeIds.includes(store.id));
  // この店舗の最新記録（サイズの表示順）
  const latestHere = (p) => {
    const recs = (p.price_records || []).filter((r) => r.store_id === store.id && r.slot === 'latest');
    const order = new Map((p.sizes || []).map((z, i) => [z.id, i]));
    return recs.sort((a, b) => (order.get(a.size_id) ?? 0) - (order.get(b.size_id) ?? 0));
  };
  const thumbHere = (p) => pickThumbnail((p.price_records || []).filter((r) => r.store_id === store.id));
  try {
    urls = await api.signedUrls(linked.map(thumbHere));
  } catch {
    urls = new Map();
  }
  if (!ctx.isCurrent()) return;
  setTitle(store.name);
  const editing = params.edit === '1';

  const rows = linked
    .map((p) => {
      const recs = latestHere(p);
      const thumb = thumbHere(p);
      const url = thumb ? urls.get(thumb) : null;
      const multiSize = (p.sizes || []).length > 1;
      const priceLine = (rec) => {
        const price = effectivePrice(rec);
        const sizeName = multiSize ? p.sizes.find((z) => z.id === rec.size_id)?.name : null;
        return `<span class="sp-price">${sizeName ? `<span class="sp-size">${esc(sizeName)}</span>` : ''}${price.discounted ? '<span class="pc-tag">割引後</span>' : ''}${esc(formatYen(price.price))} <small>${esc(formatUnitPrice(price.unit))}/${esc(p.unit)}</small></span>`;
      };
      return `<li><a class="store-product" href="#/products/${esc(p.id)}">
        ${url ? `<img class="sp-thumb" src="${esc(url)}" alt="" loading="lazy">` : '<span class="sp-thumb none" aria-hidden="true">🧴</span>'}
        <span class="sp-body">
          <span class="sp-name">${esc(p.name)}</span>
          ${recs.length ? recs.map(priceLine).join('') : '<span class="sp-price muted">価格未登録</span>'}
        </span>
      </a></li>`;
    })
    .join('');

  el.innerHTML = `
    <section class="card">
      <h2>${esc(store.name)} <span class="badge ${esc(store.kind)}">${kindLabel(store.kind)}</span></h2>
      <p class="muted">この店舗の取扱商品 ${linked.length} 件</p>
      <div class="btn-row">
        <a class="btn small" href="#/stores/${esc(store.id)}?edit=1">取扱商品を編集</a>
        <a class="btn small" href="#/products/new?store=${esc(store.id)}">＋ この店舗の商品を追加</a>
      </div>
    </section>
    ${
      editing
        ? `<form class="card form links-form" novalidate>
            <h2>取扱商品を選ぶ</h2>
            <p class="muted">チェックした商品の詳細ページに、この店舗が表示されます。</p>
            ${checklistHtml(
              'productIds',
              products.map((p) => ({ id: p.id, label: p.name })),
              linked.map((p) => p.id),
              '<p class="muted">商品がまだありません。</p>',
            )}
            <div class="btn-row">
              <a class="btn" href="#/stores/${esc(store.id)}">キャンセル</a>
              <button class="btn primary" type="submit">保存</button>
            </div>
          </form>`
        : `<ul class="list store-products">${rows || '<li class="empty">取扱商品がまだありません。「取扱商品を編集」から選んでください。</li>'}</ul>`
    }`;

  const form = el.querySelector('.links-form');
  if (!form) return;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const { added, removed } = diffIds(linked.map((p) => p.id), checkedValues(form, 'productIds'));
    const btn = form.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      const res = await confirmAndSaveLinks({
        add: added.map((productId) => ({ productId, storeId: store.id })),
        remove: removed.map((productId) => ({ productId, storeId: store.id })),
        removedNames: removed.map((id) => products.find((p) => p.id === id)?.name || ''),
      });
      if (!res) {
        btn.disabled = false;
        return;
      }
      toast(res.imageCleanupFailed ? '保存しました（一部の画像ファイルの削除に失敗しました）' : '取扱商品を保存しました', res.imageCleanupFailed ? 'warn' : 'info');
      ctx.navigate(`#/stores/${store.id}`);
    } catch (err) {
      toast('保存に失敗しました: ' + err.message, 'error');
      btn.disabled = false;
    }
  });
}
