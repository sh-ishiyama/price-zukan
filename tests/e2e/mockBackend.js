// E2E テスト用: js/backend.js と同じ API をメモリ上で実装したモック。
// supabase/schema.sql の record_new_price / 楽観ロックと同じ振る舞いをする（DB 側は tests/db で検証）。
export class ConflictError extends Error {
  constructor(message = '他の端末で更新されています。最新データを読み込み直してから、もう一度保存してください。') {
    super(message);
    this.name = 'ConflictError';
  }
}
let tick = 0;
const now = () => new Date(Date.UTC(2026, 11, 1) + ++tick).toISOString();
const uid = () => crypto.randomUUID();
const db = { stores: [], products: [], sizes: [], records: [], links: [], storage: new Map(), removed: [] };
let session = null;
const listeners = [];
window.__mock = {
  db,
  failNextImageRemoval: false,
  /** 別端末での更新をシミュレート */
  touchLatest(productId, storeId) {
    const r = db.records.find((x) => x.product_id === productId && x.store_id === storeId && x.size_id === firstSize(productId) && x.slot === 'latest');
    r.regular_price += 1;
    r.updated_at = now();
  },
};
const clone = (o) => JSON.parse(JSON.stringify(o));
const sizesOf = (productId) => db.sizes.filter((z) => z.product_id === productId).sort((a, b) => a.sort_order - b.sort_order || a.created_at.localeCompare(b.created_at));
const firstSize = (productId) => sizesOf(productId)[0]?.id;

export const configError = () => null;
export async function getSession() { return session; }
export async function signIn(email, password) {
  if (email === 'user1@example.com' && password === 'password123') {
    session = { user: { email } };
    listeners.forEach((cb) => cb(session));
    return;
  }
  throw new Error('メールアドレスまたはパスワードが正しくありません。');
}
export async function signOut() { session = null; listeners.forEach((cb) => cb(null)); }
export function onAuthChange(cb) { listeners.push(cb); }

export async function listStores() { return clone([...db.stores].sort((a, b) => a.sort_order - b.sort_order)); }
export async function createStore({ name, kind }) {
  const s = { id: uid(), name, kind, sort_order: db.stores.reduce((m, s) => Math.max(m, s.sort_order), 0) + 1, updated_at: now() };
  db.stores.push(s);
  return clone(s);
}
export async function updateStore(id, expected, fields) {
  const s = db.stores.find((x) => x.id === id && x.updated_at === expected);
  if (!s) throw new ConflictError();
  Object.assign(s, fields, { updated_at: now() });
  return clone(s);
}
export async function setStoreOrder(ids) {
  ids.forEach((id, i) => { const s = db.stores.find((x) => x.id === id); if (s.sort_order !== i + 1) { s.sort_order = i + 1; s.updated_at = now(); } });
}
export async function storeUsage(storeId) {
  const rows = db.records.filter((r) => r.store_id === storeId);
  return { count: rows.length, imagePaths: rows.map((r) => r.image_path).filter(Boolean) };
}
export async function deleteStore(id) {
  const { imagePaths } = await storeUsage(id);
  db.records = db.records.filter((r) => r.store_id !== id);
  db.links = db.links.filter((l) => l.store_id !== id);
  db.stores = db.stores.filter((s) => s.id !== id);
  return { imageCleanupFailed: !removeImages(imagePaths) };
}
export async function listProducts() {
  return clone(db.products).sort((a, b) => a.name.localeCompare(b.name)).map((p) => ({
    ...p,
    price_records: clone(db.records.filter((r) => r.product_id === p.id)),
    storeIds: db.links.filter((l) => l.product_id === p.id).map((l) => l.store_id),
    sizes: clone(sizesOf(p.id)),
  }));
}
export async function setProductPinned(id, pinned) {
  const p = db.products.find((x) => x.id === id);
  if (p) p.pinned = pinned; // DB と同じく、ピンだけの変更では updated_at を変えない
}
export async function getProduct(id) { const p = db.products.find((x) => x.id === id); return p ? clone(p) : null; }
export async function createProduct({ name, unit }) {
  const p = { id: uid(), name, unit, pinned: false, updated_at: now() };
  db.products.push(p);
  db.sizes.push({ id: uid(), product_id: p.id, name: '通常', sort_order: 1, created_at: now(), updated_at: now() }); // DB のトリガーと同じ
  return clone(p);
}
export async function listSizes(productId) { return clone(sizesOf(productId)); }
export async function createSize(productId, name) {
  if (sizesOf(productId).some((z) => z.name === name)) throw new Error('duplicate key value violates unique constraint "product_sizes_name_unique"');
  const z = { id: uid(), product_id: productId, name, sort_order: sizesOf(productId).reduce((m, x) => Math.max(m, x.sort_order), 0) + 1, created_at: now(), updated_at: now() };
  db.sizes.push(z);
  return clone(z);
}
export async function renameSize(size, name) {
  const z = db.sizes.find((x) => x.id === size.id && x.updated_at === size.updated_at);
  if (!z) throw new ConflictError();
  Object.assign(z, { name, updated_at: now() });
  return clone(z);
}
export async function sizeRecordCount(sizeIds) { return db.records.filter((r) => sizeIds.includes(r.size_id)).length; }
export async function deleteSize(sizeId) {
  const z = db.sizes.find((x) => x.id === sizeId);
  if (!z) return { imageCleanupFailed: false };
  if (sizesOf(z.product_id).length <= 1) throw new Error('サイズは1つ以上必要です');
  const paths = db.records.filter((r) => r.size_id === sizeId && r.image_path).map((r) => r.image_path);
  db.records = db.records.filter((r) => r.size_id !== sizeId);
  db.sizes = db.sizes.filter((x) => x.id !== sizeId);
  return { imageCleanupFailed: !removeImages(paths) };
}
export async function updateProduct(id, expected, fields) {
  const p = db.products.find((x) => x.id === id && x.updated_at === expected);
  if (!p) throw new ConflictError();
  Object.assign(p, fields, { updated_at: now() });
  return clone(p);
}
export async function productRecordCount(id) { return db.records.filter((r) => r.product_id === id).length; }
export async function deleteProduct(id) {
  const paths = db.records.filter((r) => r.product_id === id).map((r) => r.image_path).filter(Boolean);
  db.records = db.records.filter((r) => r.product_id !== id);
  db.links = db.links.filter((l) => l.product_id !== id);
  db.sizes = db.sizes.filter((z) => z.product_id !== id);
  db.products = db.products.filter((p) => p.id !== id);
  return { imageCleanupFailed: !removeImages(paths) };
}
const hasLink = (pid, sid) => db.links.some((l) => l.product_id === pid && l.store_id === sid);
export async function getProductStoreIds(productId) { return db.links.filter((l) => l.product_id === productId).map((l) => l.store_id); }
export async function getProductStoreLinks(productId) { return clone(db.links.filter((l) => l.product_id === productId).map((l) => ({ store_id: l.store_id, pinned: !!l.pinned }))); }
export async function setStorePinned(productId, storeId, pinned) {
  const l = db.links.find((x) => x.product_id === productId && x.store_id === storeId);
  if (l) l.pinned = pinned;
}
export async function getStoreProductIds(storeId) { return db.links.filter((l) => l.store_id === storeId).map((l) => l.product_id); }
export async function countLinkedRecords(pairs) {
  return pairs.reduce((n, x) => n + db.records.filter((r) => r.product_id === x.productId && r.store_id === x.storeId).length, 0);
}
export async function updateLinks({ add = [], remove = [] }) {
  add.forEach((x) => { if (!hasLink(x.productId, x.storeId)) db.links.push({ product_id: x.productId, store_id: x.storeId, pinned: false }); });
  const paths = [];
  remove.forEach((x) => {
    db.records.filter((r) => r.product_id === x.productId && r.store_id === x.storeId && r.image_path).forEach((r) => paths.push(r.image_path));
    db.records = db.records.filter((r) => !(r.product_id === x.productId && r.store_id === x.storeId));
    db.links = db.links.filter((l) => !(l.product_id === x.productId && l.store_id === x.storeId));
  });
  return { imageCleanupFailed: !removeImages(paths) };
}
export async function listRecords(productId) { return clone(db.records.filter((r) => r.product_id === productId)); }
export async function getRecords(productId, storeId, sizeId) {
  const rows = db.records.filter((r) => r.product_id === productId && r.store_id === storeId && r.size_id === sizeId);
  return { latest: clone(rows.find((r) => r.slot === 'latest') || null), previous: clone(rows.find((r) => r.slot === 'previous') || null) };
}
export async function recordNewPrice({ productId, storeId, sizeId, expectedLatestUpdatedAt, fields, imageBlob }) {
  const imagePath = imageBlob ? upload(productId, storeId, imageBlob) : null;
  sizeId = sizeId || firstSize(productId);
  if (!db.sizes.some((z) => z.id === sizeId && z.product_id === productId)) throw new Error('size of another product');
  const same = (r) => r.product_id === productId && r.store_id === storeId && r.size_id === sizeId;
  const latest = db.records.find((r) => same(r) && r.slot === 'latest');
  if ((latest && latest.updated_at !== expectedLatestUpdatedAt) || (!latest && expectedLatestUpdatedAt)) {
    if (imagePath) removeImages([imagePath]);
    throw new ConflictError();
  }
  if (!hasLink(productId, storeId)) db.links.push({ product_id: productId, store_id: storeId });
  const prev = db.records.find((r) => same(r) && r.slot === 'previous');
  if (prev) db.records = db.records.filter((r) => r !== prev);
  if (latest) { latest.slot = 'previous'; latest.updated_at = now(); }
  const rec = { id: uid(), product_id: productId, store_id: storeId, size_id: sizeId, slot: 'latest', ...fields, image_path: imagePath, updated_at: now() };
  db.records.push(rec);
  const imageCleanupFailed = prev?.image_path ? !removeImages([prev.image_path]) : false;
  return { record: clone(rec), imageCleanupFailed };
}
export async function editRecord({ record, fields, imageAction, imageBlob }) {
  const r = db.records.find((x) => x.id === record.id && x.slot === record.slot && x.updated_at === record.updated_at);
  if (!r) throw new ConflictError();
  Object.assign(r, fields, { updated_at: now() });
  if (imageAction === 'replace') r.image_path = upload(r.product_id, r.store_id, imageBlob);
  if (imageAction === 'remove') r.image_path = null;
  const imageCleanupFailed = imageAction !== 'keep' && record.image_path ? !removeImages([record.image_path]) : false;
  return { record: clone(r), imageCleanupFailed };
}
export async function moveRecord({ record, storeId, sizeId, expectedTargetLatestUpdatedAt }) {
  const r = db.records.find((x) => x.id === record.id && x.updated_at === record.updated_at);
  if (!r) throw new ConflictError();
  if (r.store_id === storeId && r.size_id === sizeId) return { record: clone(r), imageCleanupFailed: false };
  const at = (slot) => db.records.find((x) => x.product_id === r.product_id && x.store_id === storeId && x.size_id === sizeId && x.slot === slot);
  const target = at('latest');
  if ((target && target.updated_at !== expectedTargetLatestUpdatedAt) || (!target && expectedTargetLatestUpdatedAt)) throw new ConflictError();
  if (!hasLink(r.product_id, storeId)) db.links.push({ product_id: r.product_id, store_id: storeId });
  const prev = at('previous');
  if (prev) db.records = db.records.filter((x) => x !== prev);
  if (target) Object.assign(target, { slot: 'previous', updated_at: now() });
  const from = { store_id: r.store_id, size_id: r.size_id, slot: r.slot };
  Object.assign(r, { store_id: storeId, size_id: sizeId, slot: 'latest', updated_at: now() });
  if (from.slot === 'latest') {
    const back = db.records.find((x) => x.product_id === r.product_id && x.store_id === from.store_id && x.size_id === from.size_id && x.slot === 'previous');
    if (back) Object.assign(back, { slot: 'latest', updated_at: now() });
  }
  const imageCleanupFailed = prev?.image_path ? !removeImages([prev.image_path]) : false;
  return { record: clone(r), imageCleanupFailed };
}
function upload(productId, storeId, blob) {
  const path = `${productId}/${storeId}/${uid()}.jpg`;
  db.storage.set(path, { url: URL.createObjectURL(blob), size: blob.size, type: blob.type });
  return path;
}
function removeImages(paths) {
  if (window.__mock.failNextImageRemoval) { window.__mock.failNextImageRemoval = false; return false; }
  paths.forEach((p) => { db.storage.delete(p); db.removed.push(p); });
  return true;
}
export async function signedUrls(paths) {
  const m = new Map();
  paths.filter(Boolean).forEach((p) => db.storage.has(p) && m.set(p, db.storage.get(p).url));
  return m;
}
