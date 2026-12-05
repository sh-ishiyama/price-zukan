// 公開用ディレクトリ内の CSS/JS の参照に ?v=<版> を付け、iPhone Safari などが古いファイルを使い続けないようにする。
// 使い方: node scripts/stamp-version.mjs <公開ディレクトリ> <版>
import fs from 'node:fs';
import path from 'node:path';

const [dir, version] = process.argv.slice(2);
if (!dir || !/^[\w.-]+$/.test(version || '')) {
  console.error('usage: node scripts/stamp-version.mjs <dir> <version>');
  process.exit(1);
}
const v = `?v=${version}`;

// index.html: CSS・設定・入口の JS
const indexPath = path.join(dir, 'index.html');
let html = fs.readFileSync(indexPath, 'utf8');
html = html.replace(/(href|src)="((?:css|js)\/[^"?]+\.(?:css|js)|config\.js)"/g, `$1="$2${v}"`);
fs.writeFileSync(indexPath, html);

// js/**/*.js: 相対パスの import に版を付ける（どのモジュールも同じ URL で読み込まれるので重複しない）
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
let count = 0;
for (const file of walk(path.join(dir, 'js')).filter((f) => f.endsWith('.js'))) {
  const src = fs.readFileSync(file, 'utf8');
  const out = src.replace(/(from\s+|import\s*\(\s*)(['"])(\.{1,2}\/[^'"?]+\.js)\2/g, (_, pre, q, spec) => {
    count++;
    return `${pre}${q}${spec}${v}${q}`;
  });
  if (out !== src) fs.writeFileSync(file, out);
}
console.log(`stamped ${count} imports with ${v}`);
