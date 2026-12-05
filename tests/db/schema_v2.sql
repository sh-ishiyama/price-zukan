-- テスト用: v2 時点の schema.sql（v2 → 現行への移行テストで使う。編集しない）
-- =====================================================================
-- 日用品価格図鑑 MVP : Supabase スキーマ
-- Supabase ダッシュボード > SQL Editor に貼り付けて 1 回実行する。
-- 再実行しても壊れないよう、可能な範囲で冪等にしてある。
-- =====================================================================

-- ---------------------------------------------------------------------
-- 共通: 更新日時の自動更新（複数端末の競合検知に使う）
-- ---------------------------------------------------------------------
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end;
$$;

-- クーポン適用後価格（％引きは割引額の円未満切り捨て）。生成列・制約から使うため immutable。
create or replace function public.coupon_price(p_price integer, p_type text, p_value numeric)
returns integer
language sql
immutable
set search_path = public
as $$
  select case p_type
    when 'percent' then p_price - floor(p_price * p_value / 100)::integer
    when 'yen' then p_price - p_value::integer
    else null
  end
$$;

-- ---------------------------------------------------------------------
-- 店舗（実店舗 / ECサイト）。sort_order が全商品共通の表示順。
-- ---------------------------------------------------------------------
create table if not exists public.stores (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(btrim(name)) between 1 and 100),
  kind        text not null check (kind in ('store', 'ec')),
  sort_order  integer not null default 0,
  created_at  timestamptz not null default clock_timestamp(),
  updated_at  timestamptz not null default clock_timestamp()
);

-- ---------------------------------------------------------------------
-- 商品。unit は比較単位（mL, g, 枚 ... または自由入力）。
-- ---------------------------------------------------------------------
create table if not exists public.products (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(btrim(name)) between 1 and 200),
  unit        text not null check (char_length(btrim(unit)) between 1 and 20),
  created_at  timestamptz not null default clock_timestamp(),
  updated_at  timestamptz not null default clock_timestamp()
);

-- ---------------------------------------------------------------------
-- 価格記録。商品×店舗ごとに slot='latest'（最新）と 'previous'（前回）の最大2件。
-- 金額はすべて税込・円。単価・クーポン適用後価格は生成列で DB 側でも計算する。
-- ---------------------------------------------------------------------
create table if not exists public.price_records (
  id             uuid primary key default gen_random_uuid(),
  product_id     uuid not null references public.products(id) on delete cascade,
  store_id       uuid not null references public.stores(id) on delete cascade,
  slot           text not null check (slot in ('latest', 'previous')),
  regular_price  integer not null check (regular_price > 0),
  volume         numeric(12, 3) not null check (volume > 0),
  quantity       integer not null check (quantity > 0),
  coupon1_type   text check (coupon1_type in ('percent', 'yen')),
  coupon1_value  numeric(10, 1),
  coupon2_type   text check (coupon2_type in ('percent', 'yen')),
  coupon2_value  numeric(10, 1),
  year_month     text not null check (year_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  event_name     text check (event_name is null or char_length(event_name) <= 100),
  image_path     text,
  unit_price          numeric generated always as (regular_price / (volume * quantity)) stored,
  coupon1_price       integer generated always as (public.coupon_price(regular_price, coupon1_type, coupon1_value)) stored,
  coupon2_price       integer generated always as (public.coupon_price(regular_price, coupon2_type, coupon2_value)) stored,
  coupon1_unit_price  numeric generated always as (public.coupon_price(regular_price, coupon1_type, coupon1_value) / (volume * quantity)) stored,
  coupon2_unit_price  numeric generated always as (public.coupon_price(regular_price, coupon2_type, coupon2_value) / (volume * quantity)) stored,
  created_at     timestamptz not null default clock_timestamp(),
  updated_at     timestamptz not null default clock_timestamp(),
  constraint price_records_one_per_slot unique (product_id, store_id, slot),
  constraint coupon1_pair check ((coupon1_type is null) = (coupon1_value is null)),
  constraint coupon2_pair check ((coupon2_type is null) = (coupon2_value is null)),
  constraint coupon2_needs_coupon1 check (coupon2_type is null or coupon1_type is not null),
  constraint coupon1_valid check (
    coupon1_type is null or (
      (coupon1_type <> 'percent' or (coupon1_value > 0 and coupon1_value < 100)) and
      (coupon1_type <> 'yen' or (coupon1_value >= 1 and coupon1_value = trunc(coupon1_value))) and
      public.coupon_price(regular_price, coupon1_type, coupon1_value) > 0
    )
  ),
  constraint coupon2_valid check (
    coupon2_type is null or (
      (coupon2_type <> 'percent' or (coupon2_value > 0 and coupon2_value < 100)) and
      (coupon2_type <> 'yen' or (coupon2_value >= 1 and coupon2_value = trunc(coupon2_value))) and
      public.coupon_price(regular_price, coupon2_type, coupon2_value) > 0
    )
  )
);

create index if not exists price_records_store_idx on public.price_records(store_id);

-- ---------------------------------------------------------------------
-- 追加 (v2): クーポン①②の併用。true のとき ①適用後の価格に ② を適用する。
-- 既存環境でもこのファイルを再実行すれば列が追加される。
-- ---------------------------------------------------------------------
alter table public.price_records add column if not exists coupons_stacked boolean not null default false;
alter table public.price_records add column if not exists stacked_price integer generated always as (
  case when coupons_stacked then
    public.coupon_price(public.coupon_price(regular_price, coupon1_type, coupon1_value), coupon2_type, coupon2_value)
  end
) stored;
alter table public.price_records add column if not exists stacked_unit_price numeric generated always as (
  case when coupons_stacked then
    public.coupon_price(public.coupon_price(regular_price, coupon1_type, coupon1_value), coupon2_type, coupon2_value) / (volume * quantity)
  end
) stored;
alter table public.price_records drop constraint if exists coupons_stacked_valid;
alter table public.price_records add constraint coupons_stacked_valid check (
  not coupons_stacked or (
    coupon1_type is not null and coupon2_type is not null and
    public.coupon_price(public.coupon_price(regular_price, coupon1_type, coupon1_value), coupon2_type, coupon2_value) > 0
  )
);

drop trigger if exists stores_touch on public.stores;
create trigger stores_touch before update on public.stores
  for each row execute function public.touch_updated_at();
drop trigger if exists products_touch on public.products;
create trigger products_touch before update on public.products
  for each row execute function public.touch_updated_at();
drop trigger if exists price_records_touch on public.price_records;
create trigger price_records_touch before update on public.price_records
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------
-- 「新しい価格を記録」: 前回を削除 → 最新を前回へ → 新しい最新を追加 を1トランザクションで行う。
-- p_expected_latest_updated_at は編集開始時点の最新記録の updated_at（最新が無かった場合は null）。
-- 他端末で先に更新されていたら SQLSTATE PT409（HTTP 409）で失敗させる。
-- 戻り値の removed_image_path は削除された前回記録の画像。クライアントが保存成功後に Storage から消す。
-- ---------------------------------------------------------------------
-- v1 の引数構成の関数を置き換える（併用フラグを追加）
drop function if exists public.record_new_price(uuid, uuid, timestamptz, integer, numeric, integer, text, numeric, text, numeric, text, text, text);

create or replace function public.record_new_price(
  p_product_id uuid,
  p_store_id uuid,
  p_expected_latest_updated_at timestamptz,
  p_regular_price integer,
  p_volume numeric,
  p_quantity integer,
  p_coupon1_type text,
  p_coupon1_value numeric,
  p_coupon2_type text,
  p_coupon2_value numeric,
  p_year_month text,
  p_event_name text,
  p_image_path text,
  p_coupons_stacked boolean default false
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_latest  public.price_records;
  v_new     public.price_records;
  v_removed text;
begin
  select * into v_latest
    from public.price_records
   where product_id = p_product_id and store_id = p_store_id and slot = 'latest'
   for update;

  if found then
    if p_expected_latest_updated_at is null or v_latest.updated_at <> p_expected_latest_updated_at then
      raise exception 'CONFLICT' using errcode = 'PT409', hint = '他の端末で更新されています';
    end if;
  elsif p_expected_latest_updated_at is not null then
    raise exception 'CONFLICT' using errcode = 'PT409', hint = '他の端末で更新されています';
  end if;

  delete from public.price_records
   where product_id = p_product_id and store_id = p_store_id and slot = 'previous'
  returning image_path into v_removed;

  if v_latest.id is not null then
    update public.price_records set slot = 'previous' where id = v_latest.id;
  end if;

  insert into public.price_records (
    product_id, store_id, slot, regular_price, volume, quantity,
    coupon1_type, coupon1_value, coupon2_type, coupon2_value, coupons_stacked,
    year_month, event_name, image_path
  ) values (
    p_product_id, p_store_id, 'latest', p_regular_price, p_volume, p_quantity,
    p_coupon1_type, p_coupon1_value, p_coupon2_type, p_coupon2_value, coalesce(p_coupons_stacked, false),
    p_year_month, nullif(btrim(p_event_name), ''), p_image_path
  ) returning * into v_new;

  return jsonb_build_object('record', to_jsonb(v_new), 'removed_image_path', v_removed);
exception
  when unique_violation then
    -- 最新が無い状態で2端末が同時に記録した場合など
    raise exception 'CONFLICT' using errcode = 'PT409', hint = '他の端末で更新されています';
end;
$$;

-- 店舗の表示順を一括設定（渡した配列の順に 1,2,3...）。順番が変わる行だけ更新する。
create or replace function public.set_store_order(p_ids uuid[])
returns void
language sql
security invoker
set search_path = public
as $$
  update public.stores s
     set sort_order = t.ord
    from unnest(p_ids) with ordinality as t(id, ord)
   where s.id = t.id and s.sort_order <> t.ord;
$$;

-- ---------------------------------------------------------------------
-- Row Level Security: ログイン済みユーザー（authenticated）のみ読み書き可。
-- サインアップは無効化し、アカウントは二人分だけ手動作成する（README参照）。
-- ---------------------------------------------------------------------
alter table public.stores        enable row level security;
alter table public.products      enable row level security;
alter table public.price_records enable row level security;

drop policy if exists "authenticated_all" on public.stores;
create policy "authenticated_all" on public.stores
  for all to authenticated using (true) with check (true);
drop policy if exists "authenticated_all" on public.products;
create policy "authenticated_all" on public.products
  for all to authenticated using (true) with check (true);
drop policy if exists "authenticated_all" on public.price_records;
create policy "authenticated_all" on public.price_records
  for all to authenticated using (true) with check (true);

revoke all on public.stores, public.products, public.price_records from anon;
grant select, insert, update, delete on public.stores, public.products, public.price_records to authenticated;

revoke execute on function public.record_new_price(uuid, uuid, timestamptz, integer, numeric, integer, text, numeric, text, numeric, text, text, text, boolean) from public, anon;
grant  execute on function public.record_new_price(uuid, uuid, timestamptz, integer, numeric, integer, text, numeric, text, numeric, text, text, text, boolean) to authenticated;
revoke execute on function public.set_store_order(uuid[]) from public, anon;
grant  execute on function public.set_store_order(uuid[]) to authenticated;

-- ---------------------------------------------------------------------
-- Storage: 非公開バケット price-images（画像は署名付きURLで表示）
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('price-images', 'price-images', false)
on conflict (id) do update set public = false;

drop policy if exists "price_images_select" on storage.objects;
create policy "price_images_select" on storage.objects
  for select to authenticated using (bucket_id = 'price-images');
drop policy if exists "price_images_insert" on storage.objects;
create policy "price_images_insert" on storage.objects
  for insert to authenticated with check (bucket_id = 'price-images');
drop policy if exists "price_images_update" on storage.objects;
create policy "price_images_update" on storage.objects
  for update to authenticated using (bucket_id = 'price-images') with check (bucket_id = 'price-images');
drop policy if exists "price_images_delete" on storage.objects;
create policy "price_images_delete" on storage.objects
  for delete to authenticated using (bucket_id = 'price-images');

-- API（PostgREST）に関数・列の変更を反映させる
notify pgrst, 'reload schema';
