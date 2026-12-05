import * as api from '../backend.js';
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
    <p class="muted">表示順は全商品で共通です。▲▼で並べ替えできます。店舗名をタップすると、その店舗の取扱商品を見られます。</p>
    <ul class="list store-list">
      ${
        stores.length
          ? stores
              .map(
                (s, i) => `
        <li class="store-row" data-id="${esc(s.id)}">
          <div class="order-btns">
            <button class="btn icon" type="button" data-move="-1" ${i === 0 ? 'disabled' : ''} aria-label="上へ">▲</button>
            <button class="btn icon" type="button" data-move="1" ${i === stores.length - 1 ? 'disabled' : ''} aria-label="下へ">▼</button>
          </div>
          <div class="store-info">
            <a class="item-title" href="#/stores/${esc(s.id)}">${esc(s.name)} ›</a>
            <span class="badge ${esc(s.kind)}">${kindLabel(s.kind)}</span>
          </div>
          <div class="row-actions">
            <button class="btn small" type="button" data-edit>編集</button>
            <button class="btn small danger" type="button" data-delete>削除</button>
          </div>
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

  el.querySelectorAll('.store-row').forEach((row) => {
    const store = stores.find((s) => s.id === row.dataset.id);

    row.querySelectorAll('[data-move]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        const ids = stores.map((s) => s.id);
        const i = ids.indexOf(store.id);
        const j = i + Number(btn.dataset.move);
        if (j < 0 || j >= ids.length) return;
        [ids[i], ids[j]] = [ids[j], ids[i]];
        el.querySelectorAll('[data-move]').forEach((b) => (b.disabled = true));
        try {
          await api.setStoreOrder(ids);
        } catch (err) {
          toast('並べ替えに失敗しました: ' + err.message, 'error');
        }
        rerender();
      }),
    );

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
