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
