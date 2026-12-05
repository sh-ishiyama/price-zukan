import * as api from '../backend.js';
import { UNIT_PRESETS } from '../calc.js';
import { checkedValues, checklistHtml, diffIds } from '../links.js';
import { clearErrorOnInput, esc, errorView, kindLabel, loading, setBack, setTitle, showFieldErrors, toast } from '../ui.js';

export async function render(el, params, ctx) {
  const isEdit = !!params.id;
  setTitle(isEdit ? '商品を編集' : '商品を追加');
  setBack(isEdit ? `#/products/${params.id}` : '#/');
  let product = null;
  let stores = [];
  let linkedIds = params.store ? [params.store] : []; // 店舗詳細から来た場合はその店舗を最初からチェック
  loading(el);
  try {
    if (isEdit) {
      [product, stores, linkedIds] = await Promise.all([api.getProduct(params.id), api.listStores(), api.getProductStoreIds(params.id)]);
    } else {
      stores = await api.listStores();
    }
  } catch (e) {
    return errorView(el, e, () => render(el, params, ctx));
  }
  if (!ctx.isCurrent()) return;
  if (isEdit && !product) {
    toast('商品が見つかりません（他の端末で削除された可能性があります）', 'error');
    return ctx.navigate('#/');
  }
  const unit = product?.unit || 'mL';
  const isPreset = UNIT_PRESETS.includes(unit);

  el.innerHTML = `
    <form class="card form" novalidate>
      <label>商品名 <span class="req">必須</span>
        <input name="name" type="text" maxlength="200" required value="${esc(product?.name || '')}" placeholder="例: ボディソープ 詰め替え">
        <small class="field-error" data-error-for="name" hidden></small>
      </label>
      <label>比較単位 <span class="req">必須</span>
        <select name="unitPreset">
          ${UNIT_PRESETS.map((u) => `<option value="${esc(u)}" ${isPreset && u === unit ? 'selected' : ''}>${esc(u)}</option>`).join('')}
          <option value="__custom" ${isPreset ? '' : 'selected'}>その他（自由入力）</option>
        </select>
      </label>
      <label class="custom-unit" ${isPreset ? 'hidden' : ''}>単位を入力
        <input name="unit" type="text" maxlength="20" value="${isPreset ? '' : esc(unit)}" placeholder="例: ロール">
        <small class="field-error" data-error-for="unit" hidden></small>
      </label>
      ${isEdit ? '<p class="note">※ 単位を変更しても、登録済みの容量の数値は変換されません。</p>' : ''}
      <fieldset class="links-field">
        <legend>取扱店舗（この商品を売っているお店）</legend>
        <p class="muted">チェックした店舗だけが商品詳細に表示されます。</p>
        ${checklistHtml(
          'storeIds',
          stores.map((s) => ({ id: s.id, label: s.name, sub: kindLabel(s.kind) })),
          linkedIds,
          '<p class="muted">店舗がまだありません。<a href="#/stores">店舗管理</a>で登録してください。</p>',
        )}
      </fieldset>
      <button class="btn primary block" type="submit">保存</button>
    </form>
    ${isEdit ? '<div class="danger-zone"><button class="btn danger block" type="button" data-delete>この商品を削除</button></div>' : ''}`;

  const form = el.querySelector('form');
  clearErrorOnInput(form);
  if (params.focus === 'stores') form.querySelector('.links-field').scrollIntoView({ block: 'start' });
  const customLabel = form.querySelector('.custom-unit');
  form.unitPreset.addEventListener('change', () => {
    customLabel.hidden = form.unitPreset.value !== '__custom';
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = form.name.value.trim();
    const unitValue = form.unitPreset.value === '__custom' ? form.unit.value.trim() : form.unitPreset.value;
    const errors = {};
    if (!name) errors.name = '商品名を入力してください';
    if (!unitValue) errors.unit = '単位を入力してください';
    else if (unitValue.length > 20) errors.unit = '単位は20文字以内で入力してください';
    showFieldErrors(form, errors);
    if (Object.keys(errors).length) return;

    const selected = checkedValues(form, 'storeIds');
    const { added, removed } = diffIds(isEdit ? linkedIds : [], selected);
    const storeName = (id) => stores.find((s) => s.id === id)?.name || '';

    const btn = form.querySelector('[type=submit]');
    btn.disabled = true;
    btn.textContent = '保存中…';
    try {
      let productId;
      if (isEdit) {
        productId = product.id;
        if (removed.length) {
          // 先に確認（キャンセルなら何も保存しない）
          const n = await api.countLinkedRecords(removed.map((storeId) => ({ productId, storeId })));
          if (n && !confirm(`取扱から外す「${removed.map(storeName).join('」「')}」の価格記録 ${n} 件（画像を含む）も削除されます。元に戻せません。よろしいですか？`)) {
            btn.disabled = false;
            btn.textContent = '保存';
            return;
          }
        }
        if (name !== product.name || unitValue !== product.unit) {
          await api.updateProduct(product.id, product.updated_at, { name, unit: unitValue });
        }
      } else {
        productId = (await api.createProduct({ name, unit: unitValue })).id;
      }
      const res = await api.updateLinks({
        add: added.map((storeId) => ({ productId, storeId })),
        remove: removed.map((storeId) => ({ productId, storeId })),
      });
      toast(
        res.imageCleanupFailed ? '保存しました（一部の画像ファイルの削除に失敗しました）' : isEdit ? '商品を更新しました' : '商品を登録しました',
        res.imageCleanupFailed ? 'warn' : 'info',
      );
      ctx.navigate(`#/products/${productId}`);
    } catch (err) {
      if (err instanceof api.ConflictError) {
        alert(err.message);
        return render(el, params, ctx);
      }
      toast('保存に失敗しました: ' + err.message, 'error');
      btn.disabled = false;
      btn.textContent = '保存';
    }
  });

  el.querySelector('[data-delete]')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    let count = 0;
    try {
      count = await api.productRecordCount(product.id);
    } catch (err) {
      return toast(err.message, 'error');
    }
    const msg = count
      ? `「${product.name}」と、その価格記録 ${count} 件（画像を含む）を削除します。元に戻せません。よろしいですか？`
      : `「${product.name}」を削除します。よろしいですか？`;
    if (!confirm(msg)) return;
    btn.disabled = true;
    try {
      const { imageCleanupFailed } = await api.deleteProduct(product.id);
      toast(imageCleanupFailed ? '商品を削除しました（一部の画像ファイルの削除に失敗しました）' : '商品を削除しました', imageCleanupFailed ? 'warn' : 'info');
      ctx.navigate('#/');
    } catch (err) {
      toast('削除に失敗しました: ' + err.message, 'error');
      btn.disabled = false;
    }
  });
}
