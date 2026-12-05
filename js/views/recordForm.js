import * as api from '../backend.js';
import { COUPON_TYPES, applyCoupon, applyStacked, currentYearMonth, formatUnitPrice, formatYen, unitPrice, validateRecord } from '../calc.js';
import { prepareImage } from '../image.js';
import { clearErrorOnInput, esc, errorView, kindLabel, loading, setBack, setTitle, showFieldErrors, toast } from '../ui.js';

function couponFields(n, rec) {
  const type = rec?.[`coupon${n}_type`] || '';
  const value = rec?.[`coupon${n}_value`] ?? '';
  return `
    <fieldset class="coupon">
      <legend>クーポン${n === 1 ? '①' : '②'}（任意）</legend>
      <div class="row">
        <select name="coupon${n}Type" aria-label="クーポン${n}の種別">
          <option value="">なし</option>
          ${Object.entries(COUPON_TYPES).map(([k, v]) => `<option value="${k}" ${k === type ? 'selected' : ''}>${v}</option>`).join('')}
        </select>
        <input name="coupon${n}Value" type="text" inputmode="decimal" value="${esc(value === null ? '' : Number(value))}" placeholder="割引値" ${type ? '' : 'disabled'} aria-label="クーポン${n}の割引値">
        <span class="suffix" data-suffix="${n}">${type === 'yen' ? '円' : type === 'percent' ? '%' : ''}</span>
      </div>
      <small class="field-error" data-error-for="coupon${n}Value" hidden></small>
    </fieldset>`;
}

export async function render(el, params, ctx) {
  const productId = params.id;
  let mode = params.mode === 'edit' ? 'edit' : 'new';
  const slot = params.slot === 'previous' ? 'previous' : 'latest'; // 修正対象（最新 / 前回）
  const slotLabel = slot === 'previous' ? '前回' : '最新';
  setBack(`#/products/${productId}`);
  setTitle(mode === 'edit' ? `${slotLabel}の記録を修正` : '新しい価格を記録');
  loading(el);

  let product, stores, recs;
  try {
    [product, stores] = await Promise.all([api.getProduct(productId), api.listStores()]);
  } catch (e) {
    return errorView(el, e, () => render(el, params, ctx));
  }
  if (!ctx.isCurrent()) return;
  if (!product) {
    toast('商品が見つかりません（他の端末で削除された可能性があります）', 'error');
    return ctx.navigate('#/');
  }
  if (!stores.length) {
    el.innerHTML = '<div class="card"><p>先に店舗を登録してください。</p><a class="btn primary" href="#/stores">店舗管理へ</a></div>';
    return;
  }
  let store = stores.find((s) => s.id === params.store) || stores[0];
  try {
    recs = await api.getRecords(productId, store.id);
  } catch (e) {
    return errorView(el, e, () => render(el, params, ctx));
  }
  if (!ctx.isCurrent()) return;
  if (mode === 'edit' && !recs[slot]) {
    toast(`修正できる${slotLabel}の記録がありません（他の端末で更新された可能性があります）。`, 'warn');
    mode = 'new';
    setTitle('新しい価格を記録');
  }

  // 編集開始時点のデータ（競合検知の基準）
  let latest = recs.latest;
  const target = mode === 'edit' ? recs[slot] : null; // 修正する記録
  const src = target;
  const unit = product.unit;
  let currentImageUrl = null;
  if (src?.image_path) currentImageUrl = (await api.signedUrls([src.image_path])).get(src.image_path) || null;
  if (!ctx.isCurrent()) return;

  el.innerHTML = `
    <form class="card form record-form" novalidate>
      <p class="product-name">${esc(product.name)}</p>
      ${mode === 'new' ? `<p class="note" data-replace-note ${latest ? '' : 'hidden'}>保存すると現在の「最新」が「前回」になり、それまでの「前回」の記録と画像は削除されます。</p>` : ''}
      ${mode === 'edit' ? `<p class="note">${slotLabel}の記録を書き換えます。${slot === 'previous' ? '最新' : '前回'}の記録は変更されません。</p>` : ''}
      <div class="image-field">
        <label class="photo-picker">
          <input name="image" type="file" accept="image/*,.heic,.heif" class="visually-hidden">
          <img class="photo-img" alt="写真" ${currentImageUrl ? `src="${esc(currentImageUrl)}"` : 'hidden'}>
          <span class="photo-placeholder" ${currentImageUrl ? 'hidden' : ''}>
            <span class="photo-icon" aria-hidden="true">📷</span>
            <span class="photo-text">写真を撮る・選ぶ</span>
            <small>値札・チラシ・スクリーンショットなど（任意・1枚）</small>
          </span>
          <span class="photo-change" ${currentImageUrl ? '' : 'hidden'}>タップして写真を変更</span>
        </label>
        <div class="photo-actions">
          <button type="button" class="btn small" data-clear-image hidden>選択を取り消す</button>
          ${src?.image_path ? '<label class="check"><input type="checkbox" name="removeImage"> 現在の写真を削除</label>' : ''}
        </div>
        <small class="muted image-status">${src?.image_path && !currentImageUrl ? '現在の写真を表示できません' : ''}</small>
      </div>
      <label>店舗
        <select name="store" ${mode === 'edit' ? 'disabled' : ''}>
          ${stores.map((s) => `<option value="${esc(s.id)}" ${s.id === store.id ? 'selected' : ''}>${esc(s.name)}（${kindLabel(s.kind)}）</option>`).join('')}
        </select>
      </label>
      <label>通常価格（税込） <span class="req">必須</span>
        <div class="row"><input name="regularPrice" type="text" inputmode="numeric" value="${esc(src?.regular_price ?? '')}" placeholder="例: 698"><span class="suffix">円</span></div>
        <small class="field-error" data-error-for="regularPrice" hidden></small>
      </label>
      <div class="grid2">
        <label>容量 <span class="req">必須</span>
          <div class="row"><input name="volume" type="text" inputmode="decimal" value="${esc(src ? Number(src.volume) : latest ? Number(latest.volume) : '')}" placeholder="例: 400"><span class="suffix">${esc(unit)}</span></div>
          <small class="field-error" data-error-for="volume" hidden></small>
        </label>
        <label>入数 <span class="req">必須</span>
          <div class="row"><span class="prefix">×</span><input name="quantity" type="text" inputmode="numeric" value="${esc(src?.quantity ?? latest?.quantity ?? 1)}"></div>
          <small class="field-error" data-error-for="quantity" hidden></small>
        </label>
      </div>
      ${couponFields(1, src)}
      ${couponFields(2, src)}
      <div class="stack-field">
        <label class="check"><input type="checkbox" name="couponsStacked" ${src?.coupon1_type && src?.coupon2_type ? (src.coupons_stacked ? 'checked' : '') : 'disabled'}> クーポン①と②を併用する（①を使った後の価格に②を適用）</label>
        <small class="field-error" data-error-for="couponsStacked" hidden></small>
      </div>
      <div class="preview" aria-live="polite"></div>
      <div class="grid2">
        <label>記録年月 <span class="req">必須</span>
          <input name="yearMonth" type="month" value="${esc(src?.year_month || currentYearMonth())}" placeholder="YYYY-MM">
          <small class="field-error" data-error-for="yearMonth" hidden></small>
        </label>
        <label>イベント名
          <input name="eventName" type="text" maxlength="100" value="${esc(src?.event_name || '')}" placeholder="任意 例: 5のつく日">
          <small class="field-error" data-error-for="eventName" hidden></small>
        </label>
      </div>
      <button class="btn primary block" type="submit">保存</button>
    </form>`;

  const form = el.querySelector('form');
  const preview = form.querySelector('.preview');
  let imageBlob = null;
  let imageBusy = false;
  let previewUrl = null;

  if (mode === 'new') {
    // 店舗の切替は画面を作り直さずに行う（先に選んだ写真や入力を消さないため）
    const select = form.store;
    select.addEventListener('change', async () => {
      const next = stores.find((s) => s.id === select.value);
      const saveBtn = form.querySelector('[type=submit]');
      select.disabled = true;
      saveBtn.disabled = true;
      try {
        const r = await api.getRecords(productId, next.id);
        store = next;
        latest = r.latest; // 競合検知の基準を切替先の店舗に合わせる
        form.querySelector('[data-replace-note]').hidden = !latest;
        if (latest) {
          if (!form.volume.value.trim()) form.volume.value = Number(latest.volume);
          if (!form.quantity.value.trim() || form.quantity.value.trim() === '1') form.quantity.value = latest.quantity;
          updatePreview();
        }
        history.replaceState(null, '', `#/products/${productId}/record?store=${encodeURIComponent(store.id)}&mode=new`);
      } catch (e) {
        select.value = store.id;
        toast('店舗の記録を読み込めませんでした: ' + e.message, 'error');
      } finally {
        select.disabled = false;
        saveBtn.disabled = false;
      }
    });
  }

  const updatePreview = () => {
    const price = Number(String(form.regularPrice.value).normalize('NFKC').replace(/[,\s]/g, ''));
    const vol = Number(String(form.volume.value).normalize('NFKC').replace(/[,\s]/g, ''));
    const qty = Number(String(form.quantity.value).normalize('NFKC').replace(/[,\s]/g, ''));
    const okBase = Number.isInteger(price) && price > 0 && vol > 0 && Number.isInteger(qty) && qty > 0;
    if (!okBase) {
      preview.innerHTML = '<p class="muted">通常価格・容量・入数を入力すると単価を計算します。</p>';
      return;
    }
    const lines = [
      `<div class="pv-row"><span>通常価格 ${esc(formatYen(price))}</span><strong>${esc(formatUnitPrice(unitPrice(price, vol, qty)))}/${esc(unit)}</strong></div>`,
    ];
    [1, 2].forEach((n) => {
      const type = form[`coupon${n}Type`].value;
      const raw = form[`coupon${n}Value`].value;
      if (!type || raw.trim() === '') return;
      const r = applyCoupon(price, type, Number(String(raw).normalize('NFKC')));
      lines.push(
        r.ok
          ? `<div class="pv-row coupon"><span>クーポン${n === 1 ? '①' : '②'} 適用後 ${esc(formatYen(r.price))}</span><strong>${esc(formatUnitPrice(unitPrice(r.price, vol, qty)))}/${esc(unit)}</strong></div>`
          : `<div class="pv-row error">クーポン${n === 1 ? '①' : '②'}: ${esc(r.error)}</div>`,
      );
    });
    const c1 = { type: form.coupon1Type.value, value: Number(String(form.coupon1Value.value).normalize('NFKC')) };
    const c2 = { type: form.coupon2Type.value, value: Number(String(form.coupon2Value.value).normalize('NFKC')) };
    if (form.couponsStacked.checked && c1.type && c2.type && form.coupon1Value.value.trim() && form.coupon2Value.value.trim()) {
      const r = applyStacked(price, c1, c2);
      lines.push(
        r.ok
          ? `<div class="pv-row coupon stacked"><span>①②併用 ${esc(formatYen(r.afterFirst))} → <b>${esc(formatYen(r.price))}</b></span><strong>${esc(formatUnitPrice(unitPrice(r.price, vol, qty)))}/${esc(unit)}</strong></div>`
          : `<div class="pv-row error">併用: ${esc(r.error)}</div>`,
      );
    }
    preview.innerHTML = `<div class="pv-title">計算結果（${esc(vol)}${esc(unit)} × ${esc(qty)} = ${esc(+(vol * qty).toFixed(3))}${esc(unit)}）</div>${lines.join('')}`;
  };

  // 併用チェックはクーポンが2つ選ばれているときだけ有効。
  // 新規記録では既定で併用ON、修正時は保存済みの設定を引き継ぐ。利用者が切り替えたらその選択を覚えておく。
  let stackPref = src ? !!src.coupons_stacked : true;
  form.couponsStacked.addEventListener('change', () => {
    stackPref = form.couponsStacked.checked;
    updatePreview();
  });
  const syncStackBox = () => {
    const both = !!(form.coupon1Type.value && form.coupon2Type.value);
    const wasDisabled = form.couponsStacked.disabled;
    form.couponsStacked.disabled = !both;
    if (both && wasDisabled) form.couponsStacked.checked = stackPref;
    if (!both) {
      form.couponsStacked.checked = false;
      form.querySelector('[data-error-for="couponsStacked"]').hidden = true;
    }
  };
  [1, 2].forEach((n) => {
    form[`coupon${n}Type`].addEventListener('change', () => {
      const type = form[`coupon${n}Type`].value;
      const input = form[`coupon${n}Value`];
      input.disabled = !type;
      if (!type) {
        input.value = '';
        input.removeAttribute('aria-invalid');
        form.querySelector(`[data-error-for="coupon${n}Value"]`).hidden = true;
      }
      form.querySelector(`[data-suffix="${n}"]`).textContent = type === 'yen' ? '円' : type === 'percent' ? '%' : '';
      syncStackBox();
      updatePreview();
    });
  });
  form.addEventListener('input', updatePreview);
  clearErrorOnInput(form);
  updatePreview();

  // 画像選択 → 縮小（写真欄は入力画面の先頭）
  const fileInput = form.image;
  const picker = form.querySelector('.photo-picker');
  const photoImg = picker.querySelector('.photo-img');
  const placeholder = picker.querySelector('.photo-placeholder');
  const changeHint = picker.querySelector('.photo-change');
  const clearBtn = form.querySelector('[data-clear-image]');
  const removeBox = form.removeImage;
  const status = form.querySelector('.image-status');
  const showPhoto = (url) => {
    photoImg.hidden = !url;
    if (url) photoImg.src = url;
    else photoImg.removeAttribute('src');
    placeholder.hidden = !!url;
    changeHint.hidden = !url;
  };
  const clearImage = () => {
    imageBlob = null;
    fileInput.value = '';
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
    clearBtn.hidden = true;
    picker.classList.remove('has-new');
    showPhoto(currentImageUrl);
    if (removeBox) removeBox.disabled = false;
    picker.classList.toggle('will-remove', !!removeBox?.checked);
    status.textContent = '';
  };
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    if (!file) return;
    imageBusy = true;
    status.textContent = '画像を処理中…';
    try {
      const { blob, width, height } = await prepareImage(file);
      imageBlob = blob;
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl = URL.createObjectURL(blob);
      showPhoto(previewUrl);
      picker.classList.add('has-new');
      picker.classList.remove('will-remove');
      clearBtn.hidden = false;
      if (removeBox) {
        removeBox.checked = false;
        removeBox.disabled = true; // 新しい写真を選んだら置き換え
      }
      status.textContent = `${width}×${height}px / ${Math.round(blob.size / 1024)}KB に縮小しました`;
    } catch (e) {
      clearImage();
      toast(e.message, 'error');
    } finally {
      imageBusy = false;
    }
  });
  clearBtn.addEventListener('click', clearImage);
  removeBox?.addEventListener('change', () => picker.classList.toggle('will-remove', removeBox.checked));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (imageBusy) return toast('画像の処理が終わるまでお待ちください', 'warn');
    const raw = Object.fromEntries(['regularPrice', 'volume', 'quantity', 'coupon1Type', 'coupon1Value', 'coupon2Type', 'coupon2Value', 'yearMonth', 'eventName'].map((k) => [k, form[k].value]));
    raw.couponsStacked = form.couponsStacked.checked;
    const v = validateRecord(raw);
    showFieldErrors(form, v.errors);
    if (!v.ok) {
      form.querySelector('[aria-invalid]')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return toast('入力内容を確認してください', 'error');
    }
    const btn = form.querySelector('[type=submit]');
    btn.disabled = true;
    btn.textContent = '保存中…';
    try {
      let result;
      if (mode === 'new') {
        result = await api.recordNewPrice({
          productId,
          storeId: store.id,
          expectedLatestUpdatedAt: latest ? latest.updated_at : null,
          fields: v.value,
          imageBlob,
        });
      } else {
        const imageAction = imageBlob ? 'replace' : form.removeImage?.checked ? 'remove' : 'keep';
        result = await api.editRecord({ record: target, fields: v.value, imageAction, imageBlob });
      }
      if (result.imageCleanupFailed) toast('保存しました（古い画像ファイルの削除に失敗しました。記録は正しく保存されています）', 'warn');
      else toast('保存しました');
      clearImage();
      ctx.navigate(`#/products/${productId}`);
    } catch (err) {
      btn.disabled = false;
      btn.textContent = '保存';
      if (err instanceof api.ConflictError) {
        alert(err.message + '\n\n（入力中の内容は破棄されます）');
        return render(el, { ...params, mode, slot, store: store.id }, ctx);
      }
      toast('保存に失敗しました: ' + err.message, 'error');
    }
  });
}
