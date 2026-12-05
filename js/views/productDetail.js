import * as api from '../backend.js';
import { describeRecord, formatUnitPrice, formatYen } from '../calc.js';
import { esc, errorView, kindLabel, loading, setBack, setTitle } from '../ui.js';

function fmtYm(ym) {
  const [y, m] = String(ym).split('-');
  return `${y}年${Number(m)}月`;
}

function recordBlock(rec, label, unit, urls, editHref) {
  if (!rec) {
    return `<div class="rec rec-empty"><div class="rec-head">${label}</div><p class="muted">記録なし</p></div>`;
  }
  const d = describeRecord(rec);
  const per = `/${esc(unit)}`;
  const mainLines = d.final
    ? `<div class="price-line">
         <span class="pl-label">割引後（${esc(d.final.labels.join(' → '))}）</span>
         <span class="pl-unit">${esc(formatUnitPrice(d.final.unit))}<small>${per}</small></span>
         <span class="pl-sub">${esc(formatYen(d.final.price))}</span>
       </div>`
    : `<div class="price-line">
         <span class="pl-label">通常価格</span>
         <span class="pl-unit">${esc(formatUnitPrice(d.regular.unit))}<small>${per}</small></span>
       </div>`;
  const imgUrl = rec.image_path ? urls.get(rec.image_path) : null;
  const img = rec.image_path
    ? imgUrl
      ? `<a class="rec-img" href="${esc(imgUrl)}" target="_blank" rel="noopener"><img src="${esc(imgUrl)}" alt="${label}の画像" loading="lazy"></a>`
      : '<div class="rec-img missing">画像を表示できません</div>'
    : '';
  return `<div class="rec ${rec.slot}">
      <div class="rec-head">${label}<span class="ym">${esc(fmtYm(rec.year_month))}</span></div>
      ${rec.event_name ? `<div class="event">${esc(rec.event_name)}</div>` : ''}
      ${mainLines}
      ${d.unapplied.length ? `<div class="unapplied">未適用の割引: ${esc(d.unapplied.join('、'))}</div>` : ''}
      <div class="regular">通常 ${esc(formatYen(rec.regular_price))}（${esc(Number(rec.volume))}${esc(unit)}×${esc(rec.quantity)}）<br>単価 ${esc(formatUnitPrice(d.regular.unit))}${per}</div>
      ${img}
      ${editHref ? `<a class="btn small rec-edit" href="${editHref}">${label}を修正</a>` : ''}
    </div>`;
}

export async function render(el, params, ctx) {
  setTitle('商品詳細');
  setBack('#/');
  loading(el);
  let product, allStores, linkedIds, records, urls;
  try {
    [product, allStores, linkedIds, records] = await Promise.all([
      api.getProduct(params.id),
      api.listStores(),
      api.getProductStoreIds(params.id),
      api.listRecords(params.id),
    ]);
    if (product) urls = await api.signedUrls(records.map((r) => r.image_path));
  } catch (e) {
    return errorView(el, e, () => render(el, params, ctx));
  }
  if (!ctx.isCurrent()) return;
  if (!product) {
    el.innerHTML = '<div class="error-box"><p>商品が見つかりません（他の端末で削除された可能性があります）。</p><a class="btn" href="#/">商品一覧へ</a></div>';
    return;
  }
  setTitle(product.name);
  // 取扱のある店舗だけを、店舗管理の固定順で表示する
  const linked = new Set(linkedIds);
  const stores = allStores.filter((s) => linked.has(s.id));

  const byStore = new Map();
  records.forEach((r) => {
    if (!byStore.has(r.store_id)) byStore.set(r.store_id, {});
    byStore.get(r.store_id)[r.slot] = r;
  });

  const storeCards = stores
    .map((s) => {
      const recs = byStore.get(s.id) || {};
      const base = `#/products/${esc(product.id)}/record?store=${esc(s.id)}`;
      const head = `<header class="store-head"><h3><a href="#/stores/${esc(s.id)}">${esc(s.name)}</a></h3><span class="badge ${esc(s.kind)}">${kindLabel(s.kind)}</span></header>`;
      if (!recs.latest) {
        return `<section class="card store-card" data-store="${esc(s.id)}">${head}
          <p class="unregistered">未登録</p>
          <div class="btn-row"><a class="btn primary" href="${base}&mode=new">新しい価格を記録</a></div>
        </section>`;
      }
      return `<section class="card store-card" data-store="${esc(s.id)}">${head}
        <div class="rec-compare">
          ${recordBlock(recs.latest, '最新', product.unit, urls, `${base}&mode=edit&slot=latest`)}
          ${recordBlock(recs.previous, '前回', product.unit, urls, `${base}&mode=edit&slot=previous`)}
        </div>
        <div class="btn-row">
          <a class="btn primary block" href="${base}&mode=new">新しい価格を記録</a>
        </div>
      </section>`;
    })
    .join('');

  el.innerHTML = `
    <section class="card product-head">
      <h2>${esc(product.name)}</h2>
      <p class="muted">比較単位: <strong>${esc(product.unit)}</strong>（単価は 1${esc(product.unit)} あたりの税込価格。割引がある場合は割引後の単価を表示）</p>
      <div class="btn-row">
        <a class="btn small" href="#/products/${esc(product.id)}/edit">商品を編集</a>
        <a class="btn small" href="#/products/${esc(product.id)}/edit?focus=stores">取扱店舗を編集</a>
      </div>
    </section>
    ${
      stores.length
        ? storeCards
        : `<div class="card"><p>取扱店舗が登録されていません。「取扱店舗を編集」から、この商品を売っているお店を選んでください。</p>${
            allStores.length ? '' : '<a class="btn primary" href="#/stores">店舗管理へ</a>'
          }</div>`
    }`;
}
