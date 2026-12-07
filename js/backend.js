// データアクセス層。Supabase を直接呼ぶのはこのファイルだけ（E2Eテストではモックに差し替える）。
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';
import { sortSizes } from './calc.js';

const BUCKET = 'price-images';
const SIGNED_URL_TTL = 60 * 60; // 1時間

export class ConflictError extends Error {
  constructor(message = '他の端末で更新されています。最新データを読み込み直してから、もう一度保存してください。') {
    super(message);
    this.name = 'ConflictError';
  }
}

// ---------------------------------------------------------------------
// 設定の読込（config.js が window.APP_CONFIG を定義する）
// ---------------------------------------------------------------------
function decodeJwtRole(key) {
  try {
    const payload = JSON.parse(atob(key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return payload.role;
  } catch {
    return null;
  }
}

export function configError() {
  const cfg = window.APP_CONFIG;
  if (!cfg || !cfg.SUPABASE_URL || !cfg.SUPABASE_ANON_KEY || cfg.SUPABASE_URL.includes('YOUR-PROJECT')) {
    return 'config.js が未設定です。README の「設定ファイル」の手順で SUPABASE_URL と SUPABASE_ANON_KEY を設定してください。';
  }
  const key = cfg.SUPABASE_ANON_KEY;
  if (key.startsWith('sb_secret_') || decodeJwtRole(key) === 'service_role') {
    return 'config.js に秘密鍵（service_role / secret キー）が設定されています。anon（publishable）キーに置き換え、秘密鍵は直ちに再発行してください。';
  }
  return null;
}

let client = null;
function sb() {
  if (!client) {
    const err = configError();
    if (err) throw new Error(err);
    client = createClient(window.APP_CONFIG.SUPABASE_URL, window.APP_CONFIG.SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
    });
  }
  return client;
}

function toAppError(e) {
  if (!e) return new Error('不明なエラー');
  if (e instanceof ConflictError) return e;
  if (e.code === 'PT409' || /CONFLICT/.test(e.message || '')) return new ConflictError();
  const msg = e.message || String(e);
  if (/Failed to fetch|NetworkError|Load failed/i.test(msg)) {
    return new Error('サーバーに接続できません。通信状態を確認してください。しばらく使っていない場合は Supabase プロジェクトが一時停止している可能性があります（README「休止からの再開」参照）。');
  }
  const err = new Error(msg);
  err.cause = e;
  return err;
}

async function run(promise) {
  let res;
  try {
    res = await promise;
  } catch (e) {
    throw toAppError(e);
  }
  if (res.error) throw toAppError(res.error);
  return res.data;
}

// ---------------------------------------------------------------------
// 認証
// ---------------------------------------------------------------------
export async function getSession() {
  const { data } = await sb().auth.getSession();
  return data.session;
}

export async function signIn(email, password) {
  const { error } = await sb().auth.signInWithPassword({ email, password });
  if (error) {
    if (/invalid login credentials/i.test(error.message)) throw new Error('メールアドレスまたはパスワードが正しくありません。');
    throw toAppError(error);
  }
}

export async function signOut() {
  await sb().auth.signOut();
}

export function onAuthChange(callback) {
  sb().auth.onAuthStateChange((_event, session) => callback(session));
}

// ---------------------------------------------------------------------
// 店舗
// ---------------------------------------------------------------------
export async function listStores() {
  return run(sb().from('stores').select('*').order('sort_order').order('created_at'));
}

export async function createStore({ name, kind }) {
  const stores = await listStores();
  const sortOrder = stores.reduce((m, s) => Math.max(m, s.sort_order), 0) + 1;
  return run(sb().from('stores').insert({ name, kind, sort_order: sortOrder }).select().single());
}

export async function updateStore(id, expectedUpdatedAt, fields) {
  const rows = await run(sb().from('stores').update(fields).eq('id', id).eq('updated_at', expectedUpdatedAt).select());
  if (!rows.length) throw new ConflictError();
  return rows[0];
}

export async function setStoreOrder(ids) {
  await run(sb().rpc('set_store_order', { p_ids: ids }));
}

/** 店舗に紐づく価格記録の件数と画像パス */
export async function storeUsage(storeId) {
  const rows = await run(sb().from('price_records').select('image_path').eq('store_id', storeId));
  return { count: rows.length, imagePaths: rows.map((r) => r.image_path).filter(Boolean) };
}

/** 店舗を削除（価格記録はDBのカスケードで削除）。画像は削除成功後に消す。 */
export async function deleteStore(id) {
  const { imagePaths } = await storeUsage(id);
  await run(sb().from('stores').delete().eq('id', id));
  const imageCleanupFailed = !(await removeImages(imagePaths));
  return { imageCleanupFailed };
}

// ---------------------------------------------------------------------
// 商品
// ---------------------------------------------------------------------
const LIST_RECORD_COLUMNS = 'store_id, size_id, slot, regular_price, volume, quantity, discounts, image_path, updated_at';

/**
 * 商品一覧。各商品に、価格記録（一覧表示に必要な列だけ）を price_records、
 * 取扱店舗を storeIds、サイズ（表示順）を sizes として含める。
 */
export async function listProducts() {
  const rows = await run(
    sb()
      .from('products')
      .select(`id, name, unit, pinned, updated_at, price_records(${LIST_RECORD_COLUMNS}), product_stores(store_id), product_sizes(${SIZE_COLUMNS})`)
      .order('name'),
  );
  return rows.map(({ product_stores: links, product_sizes: sizes, ...p }) => ({
    ...p,
    storeIds: (links || []).map((l) => l.store_id),
    sizes: sortSizes(sizes || []),
  }));
}

/** 商品のピン留め（一覧の上に固定）。二人の端末で共有する */
export async function setProductPinned(id, pinned) {
  await run(sb().from('products').update({ pinned }).eq('id', id));
}

export async function getProduct(id) {
  return run(sb().from('products').select('*').eq('id', id).maybeSingle());
}

export async function createProduct({ name, unit }) {
  return run(sb().from('products').insert({ name, unit }).select().single());
}

// ---------------------------------------------------------------------
// サイズ（同じ商品の容量違い。商品には必ず1つ以上ある）
// ---------------------------------------------------------------------
const SIZE_COLUMNS = 'id, product_id, name, sort_order, created_at, updated_at';

export async function listSizes(productId) {
  return sortSizes(await run(sb().from('product_sizes').select(SIZE_COLUMNS).eq('product_id', productId)));
}

export async function createSize(productId, name) {
  const sizes = await listSizes(productId);
  const sortOrder = sizes.reduce((m, z) => Math.max(m, z.sort_order), 0) + 1;
  return run(sb().from('product_sizes').insert({ product_id: productId, name, sort_order: sortOrder }).select(SIZE_COLUMNS).single());
}

export async function renameSize(size, name) {
  const rows = await run(sb().from('product_sizes').update({ name }).eq('id', size.id).eq('updated_at', size.updated_at).select(SIZE_COLUMNS));
  if (!rows.length) throw new ConflictError();
  return rows[0];
}

/** サイズの価格記録の件数（削除の確認用） */
export async function sizeRecordCount(sizeIds) {
  if (!sizeIds.length) return 0;
  const rows = await run(sb().from('price_records').select('id').in('size_id', sizeIds));
  return rows.length;
}

/** サイズを削除（その記録もDBで削除）。画像は削除成功後に消す。 */
export async function deleteSize(sizeId) {
  const paths = await run(sb().rpc('delete_product_size', { p_size_id: sizeId }));
  const imageCleanupFailed = !(await removeImages(paths || []));
  return { imageCleanupFailed };
}

// ---------------------------------------------------------------------
// 取扱（商品×店舗）
// ---------------------------------------------------------------------
/** 商品の取扱店舗ID */
export async function getProductStoreIds(productId) {
  const rows = await run(sb().from('product_stores').select('store_id').eq('product_id', productId));
  return rows.map((r) => r.store_id);
}

/** 商品の取扱店舗と、その店舗のピン留め [{ store_id, pinned }] */
export async function getProductStoreLinks(productId) {
  return run(sb().from('product_stores').select('store_id, pinned').eq('product_id', productId));
}

/** 商品画面での店舗のピン留め（その商品の画面で上に固定） */
export async function setStorePinned(productId, storeId, pinned) {
  await run(sb().from('product_stores').update({ pinned }).eq('product_id', productId).eq('store_id', storeId));
}

/** 店舗の取扱商品ID */
export async function getStoreProductIds(storeId) {
  const rows = await run(sb().from('product_stores').select('product_id').eq('store_id', storeId));
  return rows.map((r) => r.product_id);
}

/** 外すと消える価格記録の件数（確認ダイアログ用） */
export async function countLinkedRecords(pairs) {
  let count = 0;
  for (const { productId, storeId } of pairs) {
    const rows = await run(sb().from('price_records').select('id').eq('product_id', productId).eq('store_id', storeId));
    count += rows.length;
  }
  return count;
}

/**
 * 取扱の追加・解除。解除した組み合わせの価格記録はDBで削除され、その画像は削除成功後に Storage から消す。
 * @param add    [{ productId, storeId }]
 * @param remove [{ productId, storeId }]
 */
export async function updateLinks({ add = [], remove = [] }) {
  if (add.length) {
    await run(
      sb().from('product_stores').upsert(add.map((x) => ({ product_id: x.productId, store_id: x.storeId })), { onConflict: 'product_id,store_id', ignoreDuplicates: true }),
    );
  }
  const paths = [];
  for (const x of remove) {
    const removed = await run(sb().rpc('unlink_product_store', { p_product_id: x.productId, p_store_id: x.storeId }));
    paths.push(...(removed || []));
  }
  const imageCleanupFailed = !(await removeImages(paths));
  return { imageCleanupFailed };
}

export async function updateProduct(id, expectedUpdatedAt, fields) {
  const rows = await run(sb().from('products').update(fields).eq('id', id).eq('updated_at', expectedUpdatedAt).select());
  if (!rows.length) throw new ConflictError();
  return rows[0];
}

export async function productRecordCount(id) {
  const rows = await run(sb().from('price_records').select('id').eq('product_id', id));
  return rows.length;
}

export async function deleteProduct(id) {
  const rows = await run(sb().from('price_records').select('image_path').eq('product_id', id));
  await run(sb().from('products').delete().eq('id', id));
  const imageCleanupFailed = !(await removeImages(rows.map((r) => r.image_path).filter(Boolean)));
  return { imageCleanupFailed };
}

// ---------------------------------------------------------------------
// 価格記録
// ---------------------------------------------------------------------
export async function listRecords(productId) {
  return run(sb().from('price_records').select('*').eq('product_id', productId));
}

export async function getRecords(productId, storeId, sizeId) {
  const rows = await run(sb().from('price_records').select('*').eq('product_id', productId).eq('store_id', storeId).eq('size_id', sizeId));
  return {
    latest: rows.find((r) => r.slot === 'latest') || null,
    previous: rows.find((r) => r.slot === 'previous') || null,
  };
}

/**
 * 新しい価格を記録。最新→前回へ移動し、それまでの前回（と画像）を削除する。
 * 画像: 先にアップロード → DB 保存 → 成功後に古い画像を削除。
 * DB 保存に失敗した場合はアップロードした画像を消す。古い画像の削除失敗は記録に影響させない。
 */
export async function recordNewPrice({ productId, storeId, sizeId, expectedLatestUpdatedAt, fields, imageBlob }) {
  const imagePath = imageBlob ? await uploadImage(productId, storeId, imageBlob) : null;
  let result;
  try {
    result = await run(
      sb().rpc('record_new_price', {
        p_product_id: productId,
        p_store_id: storeId,
        p_expected_latest_updated_at: expectedLatestUpdatedAt,
        p_regular_price: fields.regular_price,
        p_volume: fields.volume,
        p_quantity: fields.quantity,
        p_discounts: fields.discounts,
        p_year_month: fields.year_month,
        p_event_name: fields.event_name,
        p_image_path: imagePath,
        p_size_id: sizeId,
      }),
    );
  } catch (e) {
    if (imagePath) await removeImages([imagePath]);
    throw e;
  }
  let imageCleanupFailed = false;
  if (result.removed_image_path) imageCleanupFailed = !(await removeImages([result.removed_image_path]));
  return { record: result.record, imageCleanupFailed };
}

/**
 * 記録（最新・前回のどちらか）をその場で修正。もう一方の記録は変更しない。
 * imageAction: 'keep' | 'replace' | 'remove'
 */
export async function editRecord({ record, fields, imageAction, imageBlob }) {
  let newPath = null;
  const update = { ...fields };
  if (imageAction === 'replace') {
    newPath = await uploadImage(record.product_id, record.store_id, imageBlob);
    update.image_path = newPath;
  } else if (imageAction === 'remove') {
    update.image_path = null;
  }
  let rows;
  try {
    rows = await run(
      sb().from('price_records').update(update).eq('id', record.id).eq('slot', record.slot).eq('updated_at', record.updated_at).select(),
    );
    if (!rows.length) throw new ConflictError();
  } catch (e) {
    if (newPath) await removeImages([newPath]);
    throw e;
  }
  let imageCleanupFailed = false;
  if (imageAction !== 'keep' && record.image_path) imageCleanupFailed = !(await removeImages([record.image_path]));
  return { record: rows[0], imageCleanupFailed };
}

/**
 * 記録を別の店舗・サイズへ移す（移動先の最新になる）。移動先の前回は画像ごと削除され、
 * 移動元では移したのが最新なら前回が最新に戻る。画像は DB 更新成功後に消す。
 */
export async function moveRecord({ record, storeId, sizeId, expectedTargetLatestUpdatedAt }) {
  const result = await run(
    sb().rpc('move_price_record', {
      p_record_id: record.id,
      p_expected_updated_at: record.updated_at,
      p_store_id: storeId,
      p_size_id: sizeId,
      p_expected_target_latest_updated_at: expectedTargetLatestUpdatedAt,
    }),
  );
  let imageCleanupFailed = false;
  if (result.removed_image_path) imageCleanupFailed = !(await removeImages([result.removed_image_path]));
  return { record: result.record, imageCleanupFailed };
}

// ---------------------------------------------------------------------
// 画像（非公開バケット + 署名付きURL）
// ---------------------------------------------------------------------
async function uploadImage(productId, storeId, blob) {
  const path = `${productId}/${storeId}/${crypto.randomUUID()}.jpg`;
  const { error } = await sb().storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg', upsert: false });
  if (error) throw new Error('画像の保存に失敗しました: ' + toAppError(error).message);
  return path;
}

/** 失敗しても例外にせず false を返す（記録データの整合性には影響しない） */
async function removeImages(paths) {
  if (!paths.length) return true;
  try {
    const { error } = await sb().storage.from(BUCKET).remove(paths);
    if (error) console.warn('image cleanup failed', error);
    return !error;
  } catch (e) {
    console.warn('image cleanup failed', e);
    return false;
  }
}

/** パス → 署名付きURL の Map */
export async function signedUrls(paths) {
  const map = new Map();
  const unique = [...new Set(paths.filter(Boolean))];
  if (!unique.length) return map;
  try {
    const { data, error } = await sb().storage.from(BUCKET).createSignedUrls(unique, SIGNED_URL_TTL);
    if (error) throw error;
    data.forEach((d) => d.signedUrl && map.set(d.path, d.signedUrl));
  } catch (e) {
    console.warn('signed url failed', e);
  }
  return map;
}
