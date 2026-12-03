// 環境変数から config.js を生成する（GitHub Actions のデプロイで使用）。
// 使い方: SUPABASE_URL=... SUPABASE_ANON_KEY=... node scripts/generate-config.mjs _site/config.js
import fs from 'node:fs';

const url = (process.env.SUPABASE_URL || '').trim();
const key = (process.env.SUPABASE_ANON_KEY || '').trim();
const out = process.argv[2] || 'config.js';

function fail(msg) {
  console.error('config 生成エラー: ' + msg);
  process.exit(1);
}
if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(url)) fail('SUPABASE_URL が https://xxxx.supabase.co 形式ではありません');
if (!key) fail('SUPABASE_ANON_KEY が空です');
if (key.startsWith('sb_secret_')) fail('secret キーが指定されています。publishable(anon) キーを使ってください');
if (key.split('.').length === 3) {
  try {
    const role = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString()).role;
    if (role === 'service_role') fail('service_role キーが指定されています。anon キーを使ってください');
  } catch {
    fail('SUPABASE_ANON_KEY を解釈できません');
  }
}
fs.writeFileSync(out, `window.APP_CONFIG = ${JSON.stringify({ SUPABASE_URL: url.replace(/\/$/, ''), SUPABASE_ANON_KEY: key }, null, 2)};\n`);
console.log('wrote ' + out);
