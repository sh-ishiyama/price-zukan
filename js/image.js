// 画像の縮小（長辺1280pxのJPEG）。iPhone の HEIC にも対応。
const MAX_EDGE = 1280;
const QUALITY = 0.85;
const HEIC2ANY_URL = 'https://cdn.jsdelivr.net/npm/heic2any@0.0.4/+esm';

function isHeic(file) {
  return /image\/hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name || '');
}

function loadImage(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => resolve({ img, release: () => URL.revokeObjectURL(url) });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('画像を読み込めませんでした'));
    };
    img.src = url;
  });
}

async function decode(file) {
  try {
    // iPhone Safari は HEIC をそのまま描画できる（またはファイル選択時に JPEG へ変換して渡す）
    return await loadImage(file);
  } catch (e) {
    if (!isHeic(file)) throw new Error('この画像形式は読み込めません。JPEG または PNG を選んでください。');
    // HEIC を描画できないブラウザ（PC の Chrome 等）向けフォールバック
    try {
      const { default: heic2any } = await import(HEIC2ANY_URL);
      const converted = await heic2any({ blob: file, toType: 'image/jpeg', quality: QUALITY });
      return await loadImage(Array.isArray(converted) ? converted[0] : converted);
    } catch {
      throw new Error('HEIC 画像を変換できませんでした。iPhone の写真アプリから選ぶか、JPEG で保存し直してください。');
    }
  }
}

/** File → { blob: JPEG Blob, width, height } */
export async function prepareImage(file) {
  if (!file) return null;
  const { img, release } = await decode(file);
  try {
    const w0 = img.naturalWidth;
    const h0 = img.naturalHeight;
    if (!w0 || !h0) throw new Error('画像サイズを取得できませんでした');
    const scale = Math.min(1, MAX_EDGE / Math.max(w0, h0));
    const w = Math.round(w0 * scale);
    const h = Math.round(h0 * scale);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; // 透過PNGの背景を白に
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h); // 撮影時の向き（EXIF）はブラウザが反映済み
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', QUALITY));
    if (!blob) throw new Error('画像の変換に失敗しました');
    return { blob, width: w, height: h };
  } finally {
    release();
  }
}
