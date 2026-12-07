// エントリポイント: ハッシュルーティングと認証ガード
import * as api from './backend.js';
import { esc, setBack, setTitle, toast } from './ui.js';
import * as loginView from './views/login.js';
import * as productListView from './views/productList.js';
import * as productFormView from './views/productForm.js';
import * as productDetailView from './views/productDetail.js';
import * as recordFormView from './views/recordForm.js';
import * as storesView from './views/stores.js';
import * as storeDetailView from './views/storeDetail.js';

const routes = [
  { pattern: /^\/login$/, view: loginView, public: true },
  { pattern: /^\/?$/, view: productListView },
  { pattern: /^\/stores$/, view: storesView },
  { pattern: /^\/stores\/([^/]+)$/, view: storeDetailView, keys: ['id'] },
  { pattern: /^\/products\/new$/, view: productFormView },
  { pattern: /^\/products\/([^/]+)\/edit$/, view: productFormView, keys: ['id'] },
  { pattern: /^\/products\/([^/]+)\/record$/, view: recordFormView, keys: ['id'] },
  { pattern: /^\/products\/([^/]+)$/, view: productDetailView, keys: ['id'] },
];

let session = null;
let renderSeq = 0;
const app = document.getElementById('app');

// 同じハッシュへの遷移では再描画しない（認証状態変化による描画との二重描画を防ぐ）
export function navigate(hash) {
  if (location.hash !== hash) location.hash = hash;
}

function parseHash() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, qs] = raw.split('?');
  return { path, query: Object.fromEntries(new URLSearchParams(qs || '')) };
}

async function render() {
  const seq = ++renderSeq;
  const { path, query } = parseHash();
  const route = routes.find((r) => r.pattern.test(path));
  if (!route) return navigate('#/');
  if (!route.public && !session) return navigate('#/login');
  if (route.public && session) return navigate('#/');

  const params = { ...query };
  const m = path.match(route.pattern);
  (route.keys || []).forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));

  document.getElementById('logout').hidden = !session;
  setBack(null);
  window.scrollTo(0, 0);
  try {
    // isCurrent: 非同期処理中に別画面へ移動したかを判定するため
    await route.view.render(app, params, { navigate, isCurrent: () => seq === renderSeq });
  } catch (e) {
    console.error(e);
    if (seq === renderSeq) app.innerHTML = `<div class="error-box"><p>${esc(e.message || e)}</p></div>`;
  }
}

// 画面上部に固定する要素（一覧の検索欄など）を、ヘッダーのすぐ下に置くための高さ
function trackHeaderHeight() {
  const header = document.querySelector('.app-header');
  const set = () => document.documentElement.style.setProperty('--header-h', `${header.offsetHeight}px`);
  set();
  if ('ResizeObserver' in window) new ResizeObserver(set).observe(header);
  else window.addEventListener('resize', set);
}

async function start() {
  window.__appStarted = true;
  trackHeaderHeight();
  const cfgErr = api.configError();
  if (cfgErr) {
    setTitle('設定エラー');
    app.innerHTML = `<div class="error-box"><p>${esc(cfgErr)}</p></div>`;
    return;
  }
  try {
    session = await api.getSession();
  } catch (e) {
    toast(e.message, 'error');
  }
  api.onAuthChange((s) => {
    const wasLoggedIn = !!session;
    session = s;
    // supabase-js の推奨に従い、コールバック内では Supabase を同期的に呼ばない
    if (wasLoggedIn !== !!s) setTimeout(render, 0);
  });
  document.getElementById('logout').addEventListener('click', async () => {
    if (!confirm('ログアウトしますか？')) return;
    await api.signOut(); // onAuthChange 経由でログイン画面へ遷移する
  });
  window.addEventListener('hashchange', render);
  render();
}

start();
