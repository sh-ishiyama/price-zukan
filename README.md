# 日用品価格図鑑 MVP

日用品を商品ごとに登録し、実店舗・ECサイトごとの価格（クーポン適用後の単価）を並べて見比べるための Web アプリです。
**アプリ側は最安値の強調・ランキング・おすすめを出しません。** 購入先は利用者が判断します。

- フロントエンド: HTML / CSS / JavaScript（ES Modules、ビルド不要）
- バックエンド: Supabase（Auth・Postgres + RLS・Storage）
- 公開先: GitHub Pages（GitHub Actions でデプロイ）
- 推奨環境: iPhone Safari（PC ブラウザでも利用可）

---

## 1. 機能

| 画面 | 内容 |
|---|---|
| A 商品一覧 `#/` | 商品ごとに大きなサムネイル（最新記録の写真）と、価格登録済みの店舗を固定順で最大3件（店舗名・価格・単価）表示。4件目以降は「ほか n 店舗」。商品名検索（全角半角・ひらがなとカタカナを区別しない）、商品追加、店舗管理への導線 |
| B 商品詳細 `#/products/:id` | 店舗ごと（固定順）に最新と前回を左右に並べて表示。クーポン別の適用後単価、通常価格、記録年月、イベント名、画像。未登録の店舗は「未登録」 |
| C 価格登録・修正 `#/products/:id/record` | 先頭の大きな写真欄（タップで撮影・選択）→ 店舗・通常価格・容量×入数・クーポン2つまで・年月・イベント名。単価をその場で計算して表示。写真を選んだ後に店舗を切り替えても写真・入力は保持 |
| D 店舗管理 `#/stores` | 追加・編集・削除、実店舗/EC の区別、▲▼ で表示順を変更（全商品共通） |
| E ログイン `#/login` | メールアドレス + パスワード |

### 価格履歴（商品×店舗ごとに最新と前回の2件）

- **新しい価格を記録**: 最新 → 前回 に移動し、それまでの前回の記録と画像を削除して、新しい記録を最新にします。
- **最新を修正／前回を修正**: 選んだ記録をその場で書き換えます。もう一方の記録は変更しません（各記録の下のボタンから）。
- 他の店舗の記録には影響しません。

## 2. 仕様として決めた点（要件が未確定だった箇所）

| 項目 | 採用した仕様 |
|---|---|
| ％引きの端数 | **割引額の円未満を切り捨て**（例: 1,980円の15%引き → 割引297円 → 1,683円）。％は小数第1位まで入力可 |
| 円引き | 1円以上の整数。適用後が0円以下になる値はエラー |
| 複数クーポン | 新規記録ではクーポンを2つ入力すると「併用する」が既定でON（修正時は保存済みの設定を引き継ぐ）。併用OFFのときはそれぞれ単独で適用した価格・単価を表示。併用ONのときは、①を適用した後の価格に②を適用した価格（％引きの端数は各段階で切り捨て）を1行で表示。適用順は①→②なので、先に使うクーポンを①に入力する。クーポン②だけを入力した場合は①として保存 |
| 単価 | `価格 ÷（容量 × 入数）`。「1単位あたり ○円」で表示（1円未満は有効数字3桁、それ以外は小数2桁まで） |
| 通常価格 | 税込・1円以上の整数 |
| 容量 | 0より大きい数（小数第3位まで）。入数は1以上の整数 |
| 単位の選択肢 | mL / L / g / kg / 枚 / 粒 / 個 / 本 / m / 回、または自由入力（20文字以内） |
| 単位変更時 | 登録済み記録の容量は変換しない（画面に注意書きあり） |
| 新規記録時の初期値 | 年月は当月。容量・入数はその店舗の最新記録の値（なければ空・入数1） |
| 画像 | 長辺1280px・JPEG（品質0.85）に縮小して保存。新しい画像を選ぶと置き換え、チェックで削除 |
| 商品削除 | 確認ダイアログを出し、価格記録と画像も削除（店舗削除と同じ扱い） |
| 競合時 | 警告を出し、最新データを読み込み直す（入力中の内容は破棄）→ 利用者が入力し直して保存 |
| 店舗の並べ替え | 競合検知の対象外（並べ替えは最後に行った操作が反映される） |
| 署名付きURLの有効期限 | 1時間（画面を開くたびに発行） |
| 一覧の表示価格 | 各店舗の最新記録について、クーポンがあれば適用後価格（2つある場合はその店舗内で安い方）、なければ通常価格。店舗間の順位付け・強調はしない |
| 一覧のサムネイル | 最新記録の写真を優先（複数あれば更新が新しいもの）、なければ前回記録の写真 |

## 3. ディレクトリ構成

```
index.html              画面の外枠（ヘッダー・トースト）。config.js と js/app.js を読み込む
config.example.js       設定ファイルの雛形（config.js は Git 管理外）
css/style.css           スタイル（スマホ優先、ダークモード対応）
js/app.js               ハッシュルーティング・ログインガード
js/backend.js           Supabase とのやり取りをすべてここに集約（画像の削除順序・競合検知もここ）
js/calc.js              単価・クーポン計算と入力検証（純粋関数）
js/image.js             画像の縮小・HEIC 対応
js/ui.js                共通 UI 部品
js/views/*.js           各画面
supabase/schema.sql     テーブル・関数・RLS・Storage ポリシー
scripts/generate-config.mjs  デプロイ時に環境変数から config.js を生成（秘密鍵なら停止）
tests/                  単体テスト・DB テスト・E2E テスト
.github/workflows/pages.yml  GitHub Pages へのデプロイ
```

### データモデル

```
stores         id, name, kind('store'|'ec'), sort_order, created_at, updated_at
products       id, name, unit, created_at, updated_at
price_records  id, product_id → products (cascade), store_id → stores (cascade),
               slot('latest'|'previous')  ※ (product_id, store_id, slot) は一意 = 最大2件
               regular_price, volume, quantity,
               coupon1_type/value, coupon2_type/value, year_month, event_name, image_path,
               unit_price, coupon1_price, coupon2_price, coupon1_unit_price, coupon2_unit_price（生成列）,
               created_at, updated_at
```

- 「新しい価格を記録」は DB 関数 `record_new_price` が 1 トランザクションで実行します。編集を始めた時点の最新の `updated_at` と一致しなければ `CONFLICT`（HTTP 409）になります。
- 「最新の記録を修正」・商品・店舗の編集は `updated_at` が一致する場合だけ更新し、0 件なら競合として扱います。
- 画像の保存順序は「新しい画像をアップロード → DB に保存 → **保存に成功してから**古い画像を削除」です。DB 保存に失敗した場合は、アップロードした画像を消します。古い画像の削除に失敗しても記録は正しく保存されます（画面に警告が出て、ファイルだけが Storage に残ります）。

---

## 4. Supabase の設定手順（初回のみ）

### 4.1 プロジェクト作成
1. https://supabase.com にサインアップし、**New project** を作成します（Free プラン、Region は Tokyo (Northeast Asia) 推奨）。
2. データベースのパスワードは控えておきます（アプリ自体では使いません）。

### 4.2 テーブル・RLS・Storage の作成
1. ダッシュボード左の **SQL Editor** → **New query** を開きます。
2. `supabase/schema.sql` の中身をすべて貼り付けて **Run** を押します。
3. **Table Editor** に `stores` / `products` / `price_records` が、**Storage** に非公開バケット `price-images` ができていれば完了です。
   - 3つのテーブルの RLS が有効（Table Editor で「RLS enabled」と表示）になっていることを確認してください。

### 4.3 新規登録（サインアップ）の無効化
1. **Authentication** → **Sign In / Providers**（表示名は時期により「Providers」「Settings」の場合あり）を開きます。
2. **Allow new users to sign up** を **OFF** にして保存します。
3. 同じ画面の Email プロバイダーは有効のままにします。

### 4.4 二人分のアカウント作成
1. **Authentication** → **Users** → **Add user** → **Create new user** を選びます。
2. 1人目のメールアドレスとパスワード（8文字以上推奨）を入力し、**Auto Confirm User** にチェックを入れて作成します。
3. 2人目の分も同じように作成します。
4. パスワードは各自に安全な方法で伝えてください。パスワードを変えたいときは、同じ画面のユーザーメニューから再設定できます。

> RLS は「ログイン済みユーザー（authenticated）なら読み書き可」です。サインアップを無効にしているので、ログインできるのはここで作った二人だけです。**サインアップを再度有効にしないでください。**

### 4.5 URL と anon キーの確認
**Project Settings** → **API**（または **Data API** / **API Keys**）で次の2つを確認します。

- **Project URL**（`https://xxxx.supabase.co`）
- **anon public** キー、または **publishable** キー（`sb_publishable_...`）

> ⚠️ **service_role キー / secret キー（`sb_secret_...`）は絶対にアプリや GitHub に入れないでください。** 誤って設定した場合、アプリと生成スクリプトは起動・デプロイを拒否します。万一漏れた場合はダッシュボードから再発行してください。
> anon / publishable キーはブラウザに配布される前提の公開用キーで、データは RLS とログインで保護されます。

---

### 4.6 アップデート時のデータベース更新

新しい版で `supabase/schema.sql` が変わった場合は、4.2 と同じ手順で **schema.sql 全体を SQL Editor で再実行**してください。登録済みのデータは消えません（何度実行しても同じ結果になるように書いてあります）。

| 版 | 変更内容 |
|---|---|
| v2 | クーポン併用（`coupons_stacked` 列、`stacked_price` 生成列、`record_new_price` に併用フラグ引数を追加） |

> アプリの新しい版を公開する**前に** SQL を再実行してください。順番が逆だと、公開から SQL 実行までの間、価格の保存がエラーになります。

## 5. ローカルでの起動

```bash
cp config.example.js config.js   # SUPABASE_URL と SUPABASE_ANON_KEY を書き換える
python3 -m http.server 8080      # または npm start
```

ブラウザで http://localhost:8080 を開きます（ES Modules と `crypto.randomUUID` を使うため、`file://` で直接開くのではなく HTTP サーバー経由で開いてください）。

同じ Wi-Fi の iPhone から試す場合は、HTTPS でないと画像アップロードで使う一部 API が動かないことがあるため、GitHub Pages に公開して確認するのが確実です。

## 6. テスト

```bash
npm run test:unit   # 単価・クーポン計算・入力検証（Node 22 以上）
npm run test:db     # supabase/schema.sql をローカル PostgreSQL で検証（要 PostgreSQL 14+）
npm run test:e2e    # iPhone サイズの Chromium で画面操作を通しで確認（要 Playwright、backend はモック）
```

- DB テスト: 履歴2件の入れ替え、3件目で最古の画像パスが返ること、競合（PT409）、修正で前回が変わらないこと、0円以下のクーポンの拒否、カスケード削除、anon ロールの読み書き拒否を確認します。
- E2E テスト: ログイン、店舗登録・並べ替え、商品登録、入力検証、クーポン計算、画像縮小、最新・前回の比較、3件目での最古画像の削除、修正時に前回が変わらないこと、古い画像の削除失敗時の警告、競合時の警告、検索、店舗削除時の確認、PC 幅の表示を確認します。スクリーンショットは `tests/e2e/screenshots/` に出力されます。
- 実機の iPhone Safari での確認（HEIC 写真の選択、ホーム画面追加）は手動で行ってください（§9 のチェックリスト）。

---

## 7. 公開手順（GitHub Pages）

> **注意:** GitHub の無料プランでは、**Private リポジトリから GitHub Pages を公開できません。** 次のいずれかを選んでください。
> - (a) リポジトリを Public にする（コードに秘密情報は含まれず、データは Supabase の RLS とログインで守られます。ただしソースコードは誰でも閲覧できます）
> - (b) GitHub Pro 等の有料プランにする（Private のまま公開可。公開されたサイトの URL は誰でもアクセスできますが、ログインしないとデータは見えません）
> - (c) Netlify / Vercel など Private リポジトリから無料で公開できるサービスを使う（`index.html`, `css/`, `js/`, `config.js` を配置するだけで動きます）

GitHub Pages の手順:

1. リポジトリの **Settings** → **Secrets and variables** → **Actions** → **Variables** タブで、次の2つを **Repository variables** として登録します。
   - `SUPABASE_URL` … Project URL
   - `SUPABASE_ANON_KEY` … anon / publishable キー
2. **Settings** → **Pages** → **Build and deployment** の **Source** を **GitHub Actions** にします。
3. `main` ブランチに push する（または **Actions** → **Deploy to GitHub Pages** → **Run workflow**）と、テスト → `config.js` の生成 → デプロイが行われます。
4. 公開 URL（`https://<ユーザー名>.github.io/<リポジトリ名>/`）を iPhone の Safari で開き、共有ボタン → **ホーム画面に追加** するとアプリのように使えます。

ログイン状態はブラウザ（ホーム画面アプリごと）に保存されるため、毎回ログインする必要はありません。

---

## 8. Supabase が一時停止したときの再開手順

Supabase の Free プランは、**一定期間（目安7日間）アクセスがないとプロジェクトが一時停止（Paused）** されます。データは消えません。

症状: アプリで「サーバーに接続できません … 一時停止している可能性があります」と表示される／ログインできない。

再開手順:
1. https://supabase.com/dashboard にログインします。
2. 該当プロジェクトを開くと「This project is paused」と表示されるので、**Restore project**（または Resume）を押します。
3. 数分待ち、ステータスが Active（緑）になったらアプリを再読み込みします。URL とキーは変わらないので設定変更は不要です。

> 停止期間が長くなる（目安90日超）とダッシュボードから復元できなくなる場合があります。長期間使わない時期も、ときどきアプリを開いてください。

---

## 9. 実機確認チェックリスト（iPhone Safari）

- [ ] ログイン → アプリを閉じて開き直してもログインしたまま
- [ ] 店舗を3つ登録し、▲▼で並べ替え → 商品詳細でその順に並ぶ
- [ ] 写真アプリから HEIC の写真を選んで保存できる（縮小後のサイズが表示される）
- [ ] カメラで撮影した写真が正しい向きで表示される
- [ ] 同じ店舗で3回「新しい価格を記録」→ 最初の画像が表示されなくなる
- [ ] もう一方の端末（別アカウント）で同じデータが見え、編集できる
- [ ] 2台で同じ記録を同時に修正 → 後から保存した側に警告が出る

## 10. MVP で実装していない機能

OCR、AI による推薦、最安値ランキング、カテゴリ検索、クーポンの使用済み管理、ポイント還元、価格の自動取得、通知、購入履歴・家計簿、3件以上の価格履歴。
