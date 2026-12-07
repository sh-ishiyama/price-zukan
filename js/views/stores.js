import * as api from '../backend.js';
import { moveItem } from '../calc.js';
import { esc, errorView, kindLabel, loading, setBack, setTitle, toast } from '../ui.js';

function kindSelect(name, value) {
  return `<select name="${name}" aria-label="種別">
    <option value="store" ${value === 'store' ? 'selected' : ''}>実店舗</option>
    <option value="ec" ${value === 'ec' ? 'selected' : ''}>ECサイト</option>
  </select>`;
}

export async function render(el, params, ctx) {
  setTitle('店舗管理');
  setBack('#/');
  loading(el);
  let stores;
  try {
    stores = await api.listStores();
  } catch (e) {
    return errorView(el, e, () => render(el, params, ctx));
  }
  if (!ctx.isCurrent()) return;
  const rerender = () => render(el, params, ctx);

  el.innerHTML = `
    <form class="card form add-store" novalidate>
      <h2>店舗を追加</h2>
      <div class="row wrap">
        <input name="name" type="text" maxlength="100" placeholder="店舗名（例: ○○ドラッグ 駅前店）" aria-label="店舗名">
        ${kindSelect('kind', 'store')}
        <button class="btn primary" type="submit">追加</button>
      </div>
      <small class="field-error" data-error-for="name" hidden></small>
    </form>
    <p class="muted">表示順は全商品で共通です。右の「≡」をつかんで上下に動かすと並べ替えできます。店舗名をタップすると、その店舗の取扱商品を見られます。</p>
    <ul class="list store-list">
      ${
        stores.length
          ? stores
              .map(
                (s) => `
        <li class="store-row" data-id="${esc(s.id)}">
          <div class="store-info">
            <a class="item-title" href="#/stores/${esc(s.id)}">${esc(s.name)} ›</a>
            <span class="badge ${esc(s.kind)}">${kindLabel(s.kind)}</span>
          </div>
          <div class="row-actions">
            <button class="btn small" type="button" data-edit>編集</button>
            <button class="btn small danger" type="button" data-delete>削除</button>
          </div>
          ${stores.length > 1 ? '<span class="drag-handle" role="img" aria-label="つかんで並べ替え">≡</span>' : ''}
        </li>`,
              )
              .join('')
          : '<li class="empty">店舗がまだありません。</li>'
      }
    </ul>`;

  const addForm = el.querySelector('.add-store');
  addForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = addForm.name.value.trim();
    const errEl = addForm.querySelector('[data-error-for=name]');
    if (!name) {
      errEl.textContent = '店舗名を入力してください';
      errEl.hidden = false;
      return;
    }
    addForm.querySelector('button').disabled = true;
    try {
      await api.createStore({ name, kind: addForm.kind.value });
      toast('店舗を追加しました');
      rerender();
    } catch (err) {
      toast('追加に失敗しました: ' + err.message, 'error');
      addForm.querySelector('button').disabled = false;
    }
  });

  enableDragSort(el.querySelector('.store-list'), async (from, to) => {
    try {
      await api.setStoreOrder(moveItem(stores.map((s) => s.id), from, to));
    } catch (err) {
      toast('並べ替えに失敗しました: ' + err.message, 'error');
    }
    rerender();
  });

  el.querySelectorAll('.store-row').forEach((row) => {
    const store = stores.find((s) => s.id === row.dataset.id);

    row.querySelector('[data-edit]').addEventListener('click', () => {
      row.innerHTML = `
        <form class="edit-store row wrap" novalidate>
          <input name="name" type="text" maxlength="100" value="${esc(store.name)}" aria-label="店舗名">
          ${kindSelect('kind', store.kind)}
          <button class="btn primary small" type="submit">保存</button>
          <button class="btn small" type="button" data-cancel>キャンセル</button>
        </form>`;
      const f = row.querySelector('form');
      f.name.focus();
      f.querySelector('[data-cancel]').addEventListener('click', rerender);
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = f.name.value.trim();
        if (!name) return toast('店舗名を入力してください', 'error');
        try {
          await api.updateStore(store.id, store.updated_at, { name, kind: f.kind.value });
          toast('店舗を更新しました');
        } catch (err) {
          if (err instanceof api.ConflictError) alert(err.message);
          else return toast('更新に失敗しました: ' + err.message, 'error');
        }
        rerender();
      });
    });

    row.querySelector('[data-delete]').addEventListener('click', async () => {
      let usage;
      try {
        usage = await api.storeUsage(store.id);
      } catch (err) {
        return toast(err.message, 'error');
      }
      const msg = usage.count
        ? `「${store.name}」には価格記録が ${usage.count} 件（画像 ${usage.imagePaths.length} 枚）あります。\n店舗を削除すると、これらの記録と画像もすべて削除されます。元に戻せません。削除しますか？`
        : `「${store.name}」を削除しますか？`;
      if (!confirm(msg)) return;
      try {
        const { imageCleanupFailed } = await api.deleteStore(store.id);
        toast(imageCleanupFailed ? '店舗を削除しました（一部の画像ファイルの削除に失敗しました）' : '店舗を削除しました', imageCleanupFailed ? 'warn' : 'info');
      } catch (err) {
        toast('削除に失敗しました: ' + err.message, 'error');
      }
      rerender();
    });
  });
}

/**
 * 「≡」をつかんで上下に動かす並べ替え（指・マウスどちらでも）。離した位置が決まったら onDrop(from, to) を呼ぶ。
 * 動かしている間は、ほかの行が避けるように詰まる。画面の端まで持っていくと自動でスクロールする。
 */
function enableDragSort(listEl, onDrop) {
  let busy = false;
  // iOS Safari でつかんだときに画面がスクロールしないようにする
  listEl.addEventListener('touchstart', (e) => e.target.closest('.drag-handle') && e.preventDefault(), { passive: false });
  listEl.addEventListener('pointerdown', (e) => {
    const handle = e.target.closest('.drag-handle');
    if (!handle || busy || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    const rows = [...listEl.querySelectorAll('.store-row')];
    const row = handle.closest('.store-row');
    const from = rows.indexOf(row);
    if (from < 0 || listEl.querySelector('.edit-store')) return;
    busy = true;
    const scroll0 = window.scrollY;
    const tops = rows.map((r) => r.getBoundingClientRect().top + scroll0);
    const heights = rows.map((r) => r.offsetHeight);
    const step = rows.length > 1 ? tops[1] - tops[0] - heights[0] + heights[from] : heights[from]; // 行の高さ＋すき間
    const startY = e.clientY;
    let lastY = e.clientY;
    let to = from;
    let raf = 0;
    try {
      handle.setPointerCapture(e.pointerId);
    } catch {
      /* 取れなくても動かせる */
    }
    row.classList.add('dragging');
    listEl.classList.add('sorting');

    const update = () => {
      const dy = lastY - startY + (window.scrollY - scroll0);
      row.style.transform = `translateY(${dy}px)`;
      // つかんだ行の上端（下へ動かすときは下端）が、ほかの行の真ん中を越えたら入れ替わる
      const top = tops[from] + dy;
      const bottom = top + heights[from];
      to = from;
      rows.forEach((r, i) => {
        if (i === from) return;
        const mid = tops[i] + heights[i] / 2;
        if (i < from && top < mid) to = Math.min(to, i);
        if (i > from && bottom > mid) to = Math.max(to, i);
      });
      rows.forEach((r, i) => {
        if (i === from) return;
        const shift = i >= to && i < from ? step : i <= to && i > from ? -step : 0;
        r.style.transform = shift ? `translateY(${shift}px)` : '';
      });
    };
    const autoScroll = () => {
      raf = 0;
      const topEdge = (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--header-h')) || 52) + 40;
      const speed = lastY < topEdge ? -10 : lastY > window.innerHeight - 50 ? 10 : 0;
      if (!speed) return;
      window.scrollBy(0, speed);
      update();
      raf = requestAnimationFrame(autoScroll);
    };
    const move = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      ev.preventDefault();
      lastY = ev.clientY;
      update();
      if (!raf) raf = requestAnimationFrame(autoScroll);
    };
    const end = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      cancelAnimationFrame(raf);
      rows.forEach((r) => (r.style.transform = ''));
      row.classList.remove('dragging');
      listEl.classList.remove('sorting');
      if (ev.type === 'pointercancel' || to === from) {
        busy = false;
        return;
      }
      // 保存を待たずに見た目の順番を先に入れ替える
      listEl.insertBefore(row, to > from ? rows[to].nextSibling : rows[to]);
      onDrop(from, to);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  });
}
