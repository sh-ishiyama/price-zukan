// 画面共通の小物
export function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

let toastTimer = null;
export function toast(message, type = 'info') {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.className = `toast show ${type}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.className = 'toast'), type === 'error' ? 6000 : 3000);
}

export function loading(container, text = '読み込み中…') {
  container.innerHTML = `<p class="loading">${esc(text)}</p>`;
}

export function errorView(container, err, retry) {
  container.innerHTML = `<div class="error-box"><p>${esc(err.message || err)}</p>${retry ? '<button class="btn" data-retry>再読み込み</button>' : ''}</div>`;
  if (retry) container.querySelector('[data-retry]').addEventListener('click', retry);
}

export function kindLabel(kind) {
  return kind === 'ec' ? 'ECサイト' : '実店舗';
}

export function setTitle(title) {
  document.getElementById('page-title').textContent = title;
  document.title = title === '価格図鑑' ? '日用品価格図鑑' : `${title} | 日用品価格図鑑`;
}

/** 戻るボタン（href 指定。null で非表示） */
export function setBack(href) {
  const el = document.getElementById('back');
  if (href) {
    el.href = href;
    el.hidden = false;
  } else {
    el.hidden = true;
  }
}

/** フィールドのエラー表示をまとめて更新 */
export function showFieldErrors(form, errors) {
  form.querySelectorAll('[data-error-for]').forEach((el) => {
    const msg = errors[el.dataset.errorFor];
    el.textContent = msg || '';
    el.hidden = !msg;
  });
  form.querySelectorAll('[name]').forEach((el) => el.toggleAttribute('aria-invalid', !!errors[el.name]));
}

/** 入力し直したフィールドのエラー表示を消す */
export function clearErrorOnInput(form) {
  form.addEventListener('input', (e) => {
    const name = e.target.name;
    if (!name) return;
    e.target.removeAttribute('aria-invalid');
    const msg = form.querySelector(`[data-error-for="${name}"]`);
    if (msg) msg.hidden = true;
  });
}

// ピンのアイコン: カードの右上の隅に重ねる小さな丸いバッジ（中に白い画鋲の線画。ピン留め中は塗りつぶし）
const PIN_ICON =
  '<span class="pin-badge" aria-hidden="true"><svg class="pin-icon" viewBox="0 0 24 24" width="14" height="14" focusable="false">' +
  '<path d="M9 3h6l-1 6 3 3v2H7v-2l3-3-1-6z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>' +
  '<path d="M12 14v7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" fill="none"/></svg></span>';

/** ピン留めボタン（押すたびに固定・解除）。name は読み上げ用の対象名 */
export function pinButton(pinned, name) {
  return `<button type="button" class="pin-btn" data-pin aria-pressed="${pinned ? 'true' : 'false'}" aria-label="${esc(name)}を${pinned ? 'ピン留めから外す' : '上にピン留め'}">${PIN_ICON}</button>`;
}

/** ピン留めボタンの表示を切り替える */
export function setPinButton(btn, pinned, name) {
  btn.setAttribute('aria-pressed', pinned ? 'true' : 'false');
  btn.setAttribute('aria-label', `${name}を${pinned ? 'ピン留めから外す' : '上にピン留め'}`);
}
