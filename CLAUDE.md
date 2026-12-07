# CLAUDE.md

日用品価格図鑑（夫婦2人で使う、日用品の店舗別価格を記録・比較する Web アプリ）。
仕様・セットアップ・運用手順の詳細は [README.md](README.md) を参照。

## 現状

- 公開中: GitHub Pages（`main` に push すると `.github/workflows/pages.yml` がテスト → ビルド → デプロイ）
- バックエンド: Supabase（Auth はメール+パスワード、アカウント2つのみ・新規登録は無効、RLS は authenticated のみ、Storage は private バケット + 署名付き URL）
- DB スキーマ: `supabase/schema.sql`（現在 v6）。冪等に書いてあり、再実行で既存データを移行する
- 利用者はスマホ（iPhone Safari）から操作する。手順を案内するときはスマホでの操作を前提にする

## 構成

- 素の HTML/CSS/ES modules（ビルドなし）。ハッシュルーティング（`js/app.js`）
- `js/calc.js`: 価格計算・入力検証・サムネイル選択などの純粋関数（単体テスト対象）
- `js/backend.js`: Supabase 呼び出しをここに集約（E2E では `tests/e2e/mockBackend.js` に差し替え）
- `js/views/*`: 画面。`js/links.js`: 商品×店舗の取扱チェックリスト
- `scripts/generate-config.mjs`: リポジトリ Variables（`SUPABASE_URL` / `SUPABASE_ANON_KEY`）から `config.js` を生成。secret / service_role キーは拒否する
- `scripts/stamp-version.mjs`: 公開時に CSS/JS 参照へ `?v=<commit>` を付ける（端末の古いキャッシュ対策）

## 主な仕様（README の仕様表が正）

- 商品にはサイズ（`product_sizes`、例: 通常・大容量）が1つ以上ある（商品作成時にトリガーで「通常」を作る）。価格履歴は商品×店舗×サイズごとに最新と前回の2件。新規記録で最新→前回、最古は画像ごと削除。修正画面で店舗・サイズを選び直すと記録を移す（`move_price_record`。移動先の最新になり、移動元は前回が最新に戻る）
- 割引は1記録に5件まで。「適用」チェックのあるものをリストの上から順に適用（％引きは各段階で円未満切り捨て）。未適用は記録だけ残す
- 商品×店舗の取扱（`product_stores`）は商品側・店舗側の双方向で登録。取扱を外すとその組の記録と画像も削除
- 単価 = 価格 ÷（容量 × 入数）。一覧のサムネイルは最新記録のうち単価が最も安い記録の写真
- 競合検知は `updated_at` による楽観ロック。Storage の削除は DB 更新成功後に行い、失敗は警告のみ
- ピン留め（v6）: `products.pinned`（一覧の上に固定）と `product_stores.pinned`（商品画面で店舗を上に固定）。DB に保存して二人で共有。ピンだけの更新では `updated_at` を変えない（`touch_updated_at` で除外）
- 商品一覧は1商品1行の横長リスト（左に小さいサムネイル）。検索欄・商品追加・店舗管理は上部に固定。検索履歴は localStorage（端末ごと）。店舗の並べ替えは「≡」のドラッグ（Pointer Events、`touch-action: none`）
- 商品一覧のカードは、最新記録のうち単価がいちばん安い店舗（とサイズ）1件だけを表示する（v4 で利用者の要望により変更。それ以前は店舗別に最大3件）。ランキングやおすすめは出さない

## テスト

```bash
npm run test:unit   # node --test
npm run test:db     # ローカル PostgreSQL 16 が必要（tests/db/run.sh）
SHOTS_DIR=<作業用ディレクトリ> npm run test:e2e   # Playwright + Chromium、iPhone 幅
SITE_DIR=<公開用ビルド> ...                        # 版スタンプ済みビルドに対して E2E を実行する場合
```

変更後は3種類とも通し、E2E のスクリーンショットを目で確認してから commit する。

## 運用ルール

- **DB スキーマを変えるとき**: 旧版アプリと互換性がない変更は、先に feature ブランチへ push → 利用者に raw URL の `schema.sql` を Supabase の SQL Editor で再実行してもらう → 実行を確認してから `main` に push する。README §4.6 の版の表に追記する
- 互換性のある変更（DB 変更なし）は `main` に直接 push してよい（これまでの運用）。デプロイ完了は `gh api repos/sh-ishiyama/price-zukan/actions/runs?per_page=1` で確認する。`deploy-pages` が一時エラーで落ちたら workflow 全体を再実行する（失敗したジョブだけの再実行は artifact 重複で失敗する）
- **このリポジトリは Public**。個人名・メールアドレス・個人のファイルパス・キー類をコードや文書に入れない（過去に除去して履歴も整理済み）。service_role キーはクライアントにもリポジトリにも置かない
- force push・履歴の書き換えは利用者の指示があるときだけ
- コミットの author は `sh-ishiyama <sh-ishiyama@users.noreply.github.com>`

## 報告

作業完了時は、実施内容・変更ファイル・テスト結果・git の状態・commit hash・残課題・利用者に判断してほしいことを日本語で報告する。

## 残課題

- v3（割引リスト・取扱）と一覧サムネイル変更の実機確認（利用者の確認待ち）
- v4（サイズ・一覧の最安1件表示・「粒」→「錠」）の実機確認
- v5（記録の店舗変更）の実機確認
- v6（ピン留め・一覧の横長化・検索履歴と×・上部固定・店舗のドラッグ並べ替え）の実機確認
- README §9 の実機確認チェックリストは未消化
