import * as api from '../backend.js';
import {
  DISCOUNT_TYPES,
  MAX_DISCOUNTS,
  applyDiscounts,
  currentYearMonth,
  formatDiscount,
  formatUnitPrice,
  formatYen,
  MAX_SIZE_NAME,
  recordDiscounts,
  sizeNameError,
  unitPrice,
  validateRecord,
} from '../calc.js';
import { prepareImage } from '../image.js';
import { clearErrorOnInput, esc, errorView, kindLabel, loading, setBack, setTitle, showFieldErrors, toast } from '../ui.js';

const num = (v) => Number(String(v ?? '').normalize('NFKC').replace(/[,\s]/g, ''));

/** 割引1行。並び順 = 適用順 */
function discountRowHtml(d, i, count) {
  return `<li class="discount-row" data-i="${i}">
    <span class="d-order">${i + 1}</span>
    <label class="d-apply"><input type="checkbox" data-f="applied" ${d.applied ? 'checked' : ''}> 適用</label>
    <select data-f="type" aria-label="割引${i + 1}の種類">
      ${Object.entries(DISCOUNT_TYPES).map(([k, v]) => `<option value="${k}" ${k === d.type ? 'selected' : ''}>${v}</option>`).join('')}
    </select>
    <input data-f="value" type="text" inputmode="decimal" value="${esc(d.value)}" placeholder="${d.type === 'yen' ? '例: 50' : '例: 10'}" aria-label="割引${i + 1}の値">
    <span class="suffix">${d.type === 'yen' ? '円' : '%'}</span>
    <span class="d-btns">
      <button type="button" class="btn icon" data-act="up" ${i === 0 ? 'disabled' : ''} aria-label="割引${i + 1}を上へ">▲</button>
      <button type="button" class="btn icon" data-act="down" ${i === count - 1 ? 'disabled' : ''} aria-label="割引${i + 1}を下へ">▼</button>
      <button type="button" class="btn icon danger" data-act="remove" aria-label="割引${i + 1}を削除">✕</button>
    </span>
  </li>`;
}

export async function render(el, params, ctx) {
  const productId = params.id;
  let mode = params.mode === 'edit' ? 'edit' : 'new';
  const slot = params.slot === 'previous' ? 'previous' : 'latest'; // 修正対象（最新 / 前回）
  const slotLabel = slot === 'previous' ? '前回' : '最新';
  setBack(`#/products/${productId}`);
  setTitle(mode === 'edit' ? `${slotLabel}の記録を修正` : '新しい価格を記録');
  loading(el);

  let product, stores, linkedIds, sizes, recs;
  try {
    [product, stores, linkedIds, sizes] = await Promise.all([
      api.getProduct(productId),
      api.listStores(),
      api.getProductStoreIds(productId),
      api.listSizes(productId),
    ]);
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
  // 取扱店舗を先に、それ以外は「保存すると取扱に追加」として後ろに並べる
  const linked = new Set(linkedIds);
  const linkedStores = stores.filter((s) => linked.has(s.id));
  const otherStores = stores.filter((s) => !linked.has(s.id));
  let store = stores.find((s) => s.id === params.store) || linkedStores[0] || stores[0];
  let size = sizes.find((z) => z.id === params.size) || sizes[0];
  try {
    recs = await api.getRecords(productId, store.id, size.id);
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
      ${mode === 'edit' ? `<p class="note">${slotLabel}の記録を書き換えます。${slot === 'previous' ? '最新' : '前回'}の記録は変更されません。店舗を間違えたときは、下の「店舗」を選び直して保存すると記録を移せます。</p>` : ''}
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
        <select name="store">
          ${[
            [linkedStores, '取扱店舗'],
            [otherStores, 'その他の店舗（保存すると取扱店舗に追加）'],
          ]
            .filter(([list]) => list.length)
            .map(
              ([list, label]) => `<optgroup label="${label}">${list
                .map((s) => `<option value="${esc(s.id)}" ${s.id === store.id ? 'selected' : ''}>${esc(s.name)}（${kindLabel(s.kind)}）</option>`)
                .join('')}</optgroup>`,
            )
            .join('')}
        </select>
      </label>
      <label>サイズ
        <select name="size">
          ${sizes.map((z) => `<option value="${esc(z.id)}" ${z.id === size.id ? 'selected' : ''}>${esc(z.name)}</option>`).join('')}
          ${mode === 'new' ? '<option value="__new">＋ 新しいサイズを追加</option>' : ''}
        </select>
      </label>
      <label class="new-size" hidden>新しいサイズの名前 <span class="req">必須</span>
        <input name="newSize" type="text" maxlength="${MAX_SIZE_NAME}" placeholder="例: 大容量">
        <small class="field-error" data-error-for="newSize" hidden></small>
      </label>
      ${mode === 'edit' ? '<p class="note move-note" hidden></p>' : ''}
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
      <fieldset class="discounts">
        <legend>割引・クーポン（任意・${MAX_DISCOUNTS}件まで）</legend>
        <p class="muted">「適用」にチェックした割引を、<b>上から順に</b>適用します。▲▼で順番を入れ替えられます（例: 円引き → ％引き）。</p>
        <ol class="discount-list"></ol>
        <button type="button" class="btn small" data-add-discount>＋ 割引を追加</button>
        <small class="field-error" data-error-for="discounts" hidden></small>
      </fieldset>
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
  // 割引の編集中の状態（修正時は保存済みの割引を引き継ぐ）
  const discounts = recordDiscounts(src).map((d) => ({ type: d.type, value: String(Number(d.value)), applied: !!d.applied }));
  let imageBlob = null;
  let imageBusy = false;
  let previewUrl = null;

  if (mode === 'new') {
    // 店舗・サイズの切替は画面を作り直さずに行う（先に選んだ写真や入力を消さないため）
    const storeSelect = form.store;
    const sizeSelect = form.size;
    const newSizeLabel = form.querySelector('.new-size');
    // 自動で入れた容量・入数。利用者が書き換えていなければ、切替先の最新記録の値に入れ替える
    let autoVolume = form.volume.value;
    let autoQuantity = form.quantity.value;
    const applyDefaults = () => {
      if (form.volume.value.trim() === '' || form.volume.value === autoVolume) {
        form.volume.value = autoVolume = latest ? String(Number(latest.volume)) : '';
      }
      if (['', '1', autoQuantity].includes(form.quantity.value.trim())) {
        form.quantity.value = autoQuantity = String(latest ? latest.quantity : 1);
      }
      form.querySelector('[data-replace-note]').hidden = !latest;
      updatePreview();
    };
    const reload = async () => {
      const nextStore = stores.find((s) => s.id === storeSelect.value);
      const isNewSize = sizeSelect.value === '__new';
      const nextSize = isNewSize ? null : sizes.find((z) => z.id === sizeSelect.value);
      newSizeLabel.hidden = !isNewSize;
      const saveBtn = form.querySelector('[type=submit]');
      storeSelect.disabled = sizeSelect.disabled = saveBtn.disabled = true;
      try {
        const r = isNewSize ? { latest: null } : await api.getRecords(productId, nextStore.id, nextSize.id);
        store = nextStore;
        size = nextSize;
        latest = r.latest; // 競合検知の基準を切替先に合わせる
        applyDefaults();
        if (isNewSize) form.newSize.focus();
        const sizeParam = size ? `&size=${encodeURIComponent(size.id)}` : '';
        history.replaceState(null, '', `#/products/${productId}/record?store=${encodeURIComponent(store.id)}${sizeParam}&mode=new`);
      } catch (e) {
        storeSelect.value = store.id;
        sizeSelect.value = size ? size.id : '__new';
        newSizeLabel.hidden = !!size;
        toast('記録を読み込めませんでした: ' + e.message, 'error');
      } finally {
        storeSelect.disabled = sizeSelect.disabled = saveBtn.disabled = false;
      }
    };
    storeSelect.addEventListener('change', reload);
    sizeSelect.addEventListener('change', reload);
  }

  // 修正時に店舗・サイズを選び直すと、保存時にその記録を移す（移動先の最新になる）
  let moveTo = null; // { store, size, latest, previous }
  if (mode === 'edit') {
    const storeSelect = form.store;
    const sizeSelect = form.size;
    const moveNote = form.querySelector('.move-note');
    const reloadTarget = async () => {
      const nextStore = stores.find((s) => s.id === storeSelect.value);
      const nextSize = sizes.find((z) => z.id === sizeSelect.value);
      if (nextStore.id === target.store_id && nextSize.id === target.size_id) {
        moveTo = null;
        moveNote.hidden = true;
        return;
      }
      const saveBtn = form.querySelector('[type=submit]');
      storeSelect.disabled = sizeSelect.disabled = saveBtn.disabled = true;
      try {
        const r = await api.getRecords(productId, nextStore.id, nextSize.id);
        moveTo = { store: nextStore, size: nextSize, latest: r.latest, previous: r.previous };
        const where = sizes.length > 1 ? `${nextStore.name}・${nextSize.name}` : nextStore.name;
        moveNote.textContent = [
          `保存すると、この記録を「${where}」の最新に移します。`,
          r.latest ? '移動先の今の最新は前回になります。' : '',
          r.previous ? '移動先の今の前回の記録（と画像）は削除されます。' : '',
          slot === 'latest' && recs.previous ? '元の店舗では前回の記録が最新に戻ります。' : '',
        ].join('');
        moveNote.hidden = false;
      } catch (e) {
        storeSelect.value = moveTo ? moveTo.store.id : target.store_id;
        sizeSelect.value = moveTo ? moveTo.size.id : target.size_id;
        toast('移動先の記録を読み込めませんでした: ' + e.message, 'error');
      } finally {
        storeSelect.disabled = sizeSelect.disabled = saveBtn.disabled = false;
      }
    };
    storeSelect.addEventListener('change', reloadTarget);
    sizeSelect.addEventListener('change', reloadTarget);
  }

  const updatePreview = () => {
    const price = num(form.regularPrice.value);
    const vol = num(form.volume.value);
    const qty = num(form.quantity.value);
    const okBase = Number.isInteger(price) && price > 0 && vol > 0 && Number.isInteger(qty) && qty > 0;
    if (!okBase) {
      preview.innerHTML = '<p class="muted">通常価格・容量・入数を入力すると単価を計算します。</p>';
      return;
    }
    const lines = [
      `<div class="pv-row"><span>通常価格 ${esc(formatYen(price))}</span><strong>${esc(formatUnitPrice(unitPrice(price, vol, qty)))}/${esc(unit)}</strong></div>`,
    ];
    const entered = discounts.filter((d) => String(d.value).trim() !== '').map((d) => ({ ...d, value: num(d.value) }));
    if (entered.some((d) => d.applied)) {
      const r = applyDiscounts(price, entered);
      if (r.ok) {
        const chain = r.steps.map((st) => `${formatDiscount(st.type, st.value)} ${formatYen(st.after)}`).join(' → ');
        lines.push(
          `<div class="pv-row coupon stacked"><span>${esc(formatYen(price))} → ${esc(chain)}</span></div>`,
          `<div class="pv-row coupon"><span>割引後 <b>${esc(formatYen(r.price))}</b></span><strong>${esc(formatUnitPrice(unitPrice(r.price, vol, qty)))}/${esc(unit)}</strong></div>`,
        );
      } else {
        lines.push(`<div class="pv-row error">割引: ${esc(r.error)}</div>`);
      }
    }
    preview.innerHTML = `<div class="pv-title">計算結果（${esc(vol)}${esc(unit)} × ${esc(qty)} = ${esc(+(vol * qty).toFixed(3))}${esc(unit)}）</div>${lines.join('')}`;
  };

  // 割引リストの編集（並び順 = 適用順）
  const list = form.querySelector('.discount-list');
  const addBtn = form.querySelector('[data-add-discount]');
  const drawDiscounts = () => {
    list.innerHTML = discounts.map((d, i) => discountRowHtml(d, i, discounts.length)).join('');
    addBtn.hidden = discounts.length >= MAX_DISCOUNTS;
    updatePreview();
  };
  list.addEventListener('input', (e) => {
    const row = e.target.closest('.discount-row');
    if (!row) return;
    const d = discounts[Number(row.dataset.i)];
    const f = e.target.dataset.f;
    if (f === 'applied') d.applied = e.target.checked;
    else if (f === 'value') d.value = e.target.value;
    form.querySelector('[data-error-for="discounts"]').hidden = true;
  });
  list.addEventListener('change', (e) => {
    const row = e.target.closest('.discount-row');
    if (!row) return;
    const d = discounts[Number(row.dataset.i)];
    if (e.target.dataset.f === 'applied') d.applied = e.target.checked;
    if (e.target.dataset.f === 'type') {
      d.type = e.target.value;
      drawDiscounts(); // 単位表示（円 / %）を更新
    } else updatePreview();
  });
  list.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const i = Number(btn.closest('.discount-row').dataset.i);
    const act = btn.dataset.act;
    if (act === 'remove') discounts.splice(i, 1);
    const j = act === 'up' ? i - 1 : act === 'down' ? i + 1 : -1;
    if (j >= 0 && j < discounts.length) [discounts[i], discounts[j]] = [discounts[j], discounts[i]];
    drawDiscounts();
  });
  addBtn.addEventListener('click', () => {
    if (discounts.length >= MAX_DISCOUNTS) return;
    discounts.push({ type: 'percent', value: '', applied: true }); // 実際に多い％引きを初期値にする
    drawDiscounts();
    list.querySelector('.discount-row:last-child [data-f="value"]').focus();
  });
  form.addEventListener('input', updatePreview);
  clearErrorOnInput(form);
  drawDiscounts();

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
    const raw = Object.fromEntries(['regularPrice', 'volume', 'quantity', 'yearMonth', 'eventName'].map((k) => [k, form[k].value]));
    raw.discounts = discounts;
    const v = validateRecord(raw);
    const creatingSize = mode === 'new' && !size;
    if (creatingSize) {
      const err = sizeNameError(form.newSize.value, sizes.map((z) => z.name));
      if (err) {
        v.ok = false;
        v.errors = { ...v.errors, newSize: err };
      }
    }
    showFieldErrors(form, v.errors);
    if (!v.ok) {
      form.querySelector('[aria-invalid]')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return toast('入力内容を確認してください', 'error');
    }
    if (moveTo?.previous && !confirm(`移動先「${moveTo.store.name}」の今の前回の記録（と画像）が削除されます。元に戻せません。よろしいですか？`)) return;
    const btn = form.querySelector('[type=submit]');
    btn.disabled = true;
    btn.textContent = '保存中…';
    try {
      let result;
      if (mode === 'new') {
        if (creatingSize) {
          size = await api.createSize(productId, form.newSize.value.trim());
          sizes.push(size);
        }
        result = await api.recordNewPrice({
          productId,
          storeId: store.id,
          sizeId: size.id,
          expectedLatestUpdatedAt: latest ? latest.updated_at : null,
          fields: v.value,
          imageBlob,
        });
      } else {
        const imageAction = imageBlob ? 'replace' : form.removeImage?.checked ? 'remove' : 'keep';
        result = await api.editRecord({ record: target, fields: v.value, imageAction, imageBlob });
        if (moveTo) {
          let moved;
          try {
            moved = await api.moveRecord({
              record: result.record,
              storeId: moveTo.store.id,
              sizeId: moveTo.size.id,
              expectedTargetLatestUpdatedAt: moveTo.latest ? moveTo.latest.updated_at : null,
            });
          } catch (err) {
            // 内容の修正は保存済み。移動だけ失敗した
            alert(`記録の内容は保存しましたが、店舗の変更に失敗しました。\n${err.message}`);
            clearImage();
            return ctx.navigate(`#/products/${productId}`);
          }
          result = { record: moved.record, imageCleanupFailed: result.imageCleanupFailed || moved.imageCleanupFailed };
        }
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
        return render(el, { ...params, mode, slot, store: store.id, size: size?.id }, ctx);
      }
      toast('保存に失敗しました: ' + err.message, 'error');
    }
  });
}
