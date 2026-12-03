import * as api from '../backend.js';
import { esc, setTitle } from '../ui.js';

export async function render(el, _params, { navigate }) {
  setTitle('ログイン');
  el.innerHTML = `
    <form class="card form login-form" novalidate>
      <p class="muted">登録済みのメールアドレスとパスワードでログインしてください。</p>
      <label>メールアドレス
        <input name="email" type="email" autocomplete="username" inputmode="email" required>
      </label>
      <label>パスワード
        <input name="password" type="password" autocomplete="current-password" required>
      </label>
      <p class="form-error" hidden></p>
      <button class="btn primary block" type="submit">ログイン</button>
    </form>`;
  const form = el.querySelector('form');
  const errEl = form.querySelector('.form-error');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = form.email.value.trim();
    const password = form.password.value;
    if (!email || !password) {
      errEl.textContent = 'メールアドレスとパスワードを入力してください。';
      errEl.hidden = false;
      return;
    }
    const btn = form.querySelector('button');
    btn.disabled = true;
    btn.textContent = 'ログイン中…';
    try {
      await api.signIn(email, password);
      navigate('#/');
    } catch (err) {
      errEl.innerHTML = esc(err.message);
      errEl.hidden = false;
      btn.disabled = false;
      btn.textContent = 'ログイン';
    }
  });
}
