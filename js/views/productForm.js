import * as api from '../backend.js';
import { UNIT_PRESETS } from '../calc.js';
import { clearErrorOnInput, esc, errorView, loading, setBack, setTitle, showFieldErrors, toast } from '../ui.js';

export async function render(el, params, ctx) {
  const isEdit = !!params.id;
  setTitle(isEdit ? '商品を編集' : '商品を追加');
  setBack(isEdit ? `#/products/${params.id}` : '#/');
  let product = null;
  if (isEdit) {
    loading(el);
    try {
      product = await api.getProduct(params.id);
    } catch (e) {
      return errorView(el, e, () => render(el, params, ctx));
    }
    if (!ctx.isCurrent()) return;
    if (!product) {
      toast('商品が見つかりません（他の端末で削除された可能性があります）', 'error');
      return ctx.navigate('#/');
    }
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
      <button class="btn primary block" type="submit">保存</button>
    </form>
    ${isEdit ? '<div class="danger-zone"><button class="btn danger block" type="button" data-delete>この商品を削除</button></div>' : ''}`;

  const form = el.querySelector('form');
  clearErrorOnInput(form);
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

    const btn = form.querySelector('[type=submit]');
    btn.disabled = true;
    btn.textContent = '保存中…';
    try {
      if (isEdit) {
        await api.updateProduct(product.id, product.updated_at, { name, unit: unitValue });
        toast('商品を更新しました');
        ctx.navigate(`#/products/${product.id}`);
      } else {
        const created = await api.createProduct({ name, unit: unitValue });
        toast('商品を登録しました');
        ctx.navigate(`#/products/${created.id}`);
      }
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
