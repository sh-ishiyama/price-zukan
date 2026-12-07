-- =====================================================================
-- 日用品価格図鑑 : Supabase スキーマ（v6）
-- Supabase ダッシュボード > SQL Editor に貼り付けて実行する。
-- 新規環境でも、既存環境（v1 〜 v5）の再実行でも使える（登録済みのデータは移行して残す）。
--
-- v2: クーポン①②の併用
-- v3: 割引を最大5件のリスト（適用ON/OFF・並び順＝適用順）に変更、商品×店舗の取扱（product_stores）を追加
-- v4: 商品ごとのサイズ（product_sizes。例: 通常・大容量）を追加。価格履歴は 商品×店舗×サイズ ごとに最新と前回
-- v5: 記録を別の店舗・サイズへ移す関数 move_price_record を追加（店舗を間違えて記録したときの修正用）
-- v6: ピン留め（products.pinned: 一覧の上に固定、product_stores.pinned: 商品画面でその店舗を上に固定）
-- =====================================================================

-- ---------------------------------------------------------------------
-- 共通関数
-- ---------------------------------------------------------------------
-- 更新日時の自動更新（複数端末の競合検知に使う）
-- ピン留め（pinned）だけを変えたときは更新日時を変えない（相手が編集中でも、その保存を競合にしない）
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if (to_jsonb(new) - 'pinned' - 'updated_at') = (to_jsonb(old) - 'pinned' - 'updated_at') then
    new.updated_at := old.updated_at;
    return new;
  end if;
  new.updated_at := clock_timestamp();
  return new;
end;
$$;

-- 割引1件の適用（％引きは割引額の円未満切り捨て）。生成列・制約から使うため immutable。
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

-- 割引リストの形式チェック: [{ "type": "percent"|"yen", "value": 数値, "applied": true|false }, ...]（最大5件）
create or replace function public.discounts_valid(p_discounts jsonb)
returns boolean
language plpgsql
immutable
set search_path = public
as $$
declare
  d jsonb;
  v numeric;
begin
  if p_discounts is null or jsonb_typeof(p_discounts) <> 'array' or jsonb_array_length(p_discounts) > 5 then
    return false;
  end if;
  for d in select value from jsonb_array_elements(p_discounts) loop
    if jsonb_typeof(d) <> 'object' or jsonb_typeof(d -> 'value') is distinct from 'number'
       or jsonb_typeof(d -> 'applied') is distinct from 'boolean' then
      return false;
    end if;
    v := (d ->> 'value')::numeric;
    if d ->> 'type' = 'percent' then
      if not (v > 0 and v < 100 and v * 10 = trunc(v * 10)) then return false; end if;
    elsif d ->> 'type' = 'yen' then
      if not (v >= 1 and v = trunc(v)) then return false; end if;
    else
      return false;
    end if;
  end loop;
  return true;
end;
$$;

-- 「適用する」割引を並び順に適用した価格
create or replace function public.discounted_price(p_price integer, p_discounts jsonb)
returns integer
language plpgsql
immutable
set search_path = public
as $$
declare
  d jsonb;
  v_price integer := p_price;
begin
  if p_discounts is null or jsonb_typeof(p_discounts) <> 'array' then
    return p_price;
  end if;
  for d in select value from jsonb_array_elements(p_discounts) loop
    if coalesce((d ->> 'applied')::boolean, false) then
      v_price := public.coupon_price(v_price, d ->> 'type', (d ->> 'value')::numeric);
    end if;
  end loop;
  return v_price;
end;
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
-- サイズ（v4）: 同じ商品の容量違い（例: 通常・大容量）。商品には必ず1つ以上ある。
-- 商品を作ると「通常」が自動で1つ作られる。sort_order が表示順。
-- ---------------------------------------------------------------------
create table if not exists public.product_sizes (
  id          uuid primary key default gen_random_uuid(),
  product_id  uuid not null references public.products(id) on delete cascade,
  name        text not null check (char_length(btrim(name)) between 1 and 30),
  sort_order  integer not null default 0,
  created_at  timestamptz not null default clock_timestamp(),
  updated_at  timestamptz not null default clock_timestamp(),
  constraint product_sizes_name_unique unique (product_id, name),
  constraint product_sizes_id_product unique (id, product_id)
);

create or replace function public.create_default_size()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  insert into public.product_sizes (product_id, name, sort_order) values (new.id, '通常', 1);
  return new;
end;
$$;
drop trigger if exists products_default_size on public.products;
create trigger products_default_size after insert on public.products
  for each row execute function public.create_default_size();

-- 既存の商品（v3 以前）にも「通常」を作る
insert into public.product_sizes (product_id, name, sort_order)
select p.id, '通常', 1 from public.products p
 where not exists (select 1 from public.product_sizes z where z.product_id = p.id);

-- 商品の先頭のサイズ（サイズ指定の無い記録・旧版アプリからの記録に使う）
create or replace function public.first_size_id(p_product_id uuid)
returns uuid
language sql
stable
set search_path = public
as $$
  select id from public.product_sizes where product_id = p_product_id order by sort_order, created_at, id limit 1
$$;

-- ---------------------------------------------------------------------
-- 取扱（v3）: どの商品をどの店舗で扱っているか。商品詳細・店舗詳細には取扱のある組み合わせだけ表示する。
-- ---------------------------------------------------------------------
create table if not exists public.product_stores (
  product_id  uuid not null references public.products(id) on delete cascade,
  store_id    uuid not null references public.stores(id) on delete cascade,
  created_at  timestamptz not null default clock_timestamp(),
  primary key (product_id, store_id)
);
create index if not exists product_stores_store_idx on public.product_stores(store_id);

-- ピン留め（v6）: よく買う商品を一覧の上に、よく買う店舗を商品画面の上に固定する。二人の端末で共有
alter table public.products       add column if not exists pinned boolean not null default false;
alter table public.product_stores add column if not exists pinned boolean not null default false;

-- ---------------------------------------------------------------------
-- 価格記録。商品×店舗×サイズごとに slot='latest'（最新）と 'previous'（前回）の最大2件。
-- 金額はすべて税込・円。単価・割引後価格は生成列で DB 側でも計算する。
-- ---------------------------------------------------------------------
create table if not exists public.price_records (
  id             uuid primary key default gen_random_uuid(),
  product_id     uuid not null references public.products(id) on delete cascade,
  store_id       uuid not null references public.stores(id) on delete cascade,
  size_id        uuid not null,
  slot           text not null check (slot in ('latest', 'previous')),
  regular_price  integer not null check (regular_price > 0),
  volume         numeric(12, 3) not null check (volume > 0),
  quantity       integer not null check (quantity > 0),
  discounts      jsonb not null default '[]'::jsonb,
  year_month     text not null check (year_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  event_name     text check (event_name is null or char_length(event_name) <= 100),
  image_path     text,
  unit_price        numeric generated always as (regular_price / (volume * quantity)) stored,
  final_price       integer generated always as (public.discounted_price(regular_price, discounts)) stored,
  final_unit_price  numeric generated always as (public.discounted_price(regular_price, discounts) / (volume * quantity)) stored,
  created_at     timestamptz not null default clock_timestamp(),
  updated_at     timestamptz not null default clock_timestamp(),
  constraint price_records_one_per_size_slot unique (product_id, store_id, size_id, slot)
);

create index if not exists price_records_store_idx on public.price_records(store_id);

-- ---------------------------------------------------------------------
-- 既存環境（v1 / v2）からの移行。クーポン①②の列を割引リストに変換してから削除する。
--   ① → 適用あり
--   ② → v2 で「併用」にしていたものは適用あり、そうでないものは「適用しない」として登録だけ残す
-- ---------------------------------------------------------------------
do $$
declare
  v_stacked_expr text := 'false';
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'price_records' and column_name = 'coupon1_type') then
    if exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = 'price_records' and column_name = 'coupons_stacked') then
      v_stacked_expr := 'coalesce(coupons_stacked, false)';
    end if;

    alter table public.price_records add column if not exists discounts jsonb not null default '[]'::jsonb;
    execute format($m$
      update public.price_records set discounts = (
        select coalesce(jsonb_agg(x.d order by x.ord), '[]'::jsonb) from (
          select 1 as ord, jsonb_build_object('type', coupon1_type, 'value', coupon1_value, 'applied', true) as d
           where coupon1_type is not null
          union all
          select 2, jsonb_build_object('type', coupon2_type, 'value', coupon2_value, 'applied', %s)
           where coupon2_type is not null
        ) x
      )
    $m$, v_stacked_expr);

    alter table public.price_records
      drop column if exists stacked_price,
      drop column if exists stacked_unit_price,
      drop column if exists coupon1_price,
      drop column if exists coupon2_price,
      drop column if exists coupon1_unit_price,
      drop column if exists coupon2_unit_price;
    alter table public.price_records
      drop column if exists coupons_stacked,
      drop column if exists coupon1_type,
      drop column if exists coupon1_value,
      drop column if exists coupon2_type,
      drop column if exists coupon2_value;
  end if;
end;
$$;

alter table public.price_records add column if not exists discounts jsonb not null default '[]'::jsonb;
alter table public.price_records add column if not exists final_price integer
  generated always as (public.discounted_price(regular_price, discounts)) stored;
alter table public.price_records add column if not exists final_unit_price numeric
  generated always as (public.discounted_price(regular_price, discounts) / (volume * quantity)) stored;

alter table public.price_records drop constraint if exists discounts_check;
alter table public.price_records add constraint discounts_check check (
  public.discounts_valid(discounts) and public.discounted_price(regular_price, discounts) > 0
);

-- 価格記録のある組み合わせは取扱ありとして登録（再実行しても重複しない）
insert into public.product_stores (product_id, store_id)
select distinct product_id, store_id from public.price_records
on conflict do nothing;

-- 価格記録は取扱がある組み合わせにだけ存在できる。取扱を外すと記録も削除される。
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'price_records_product_store_fk') then
    alter table public.price_records
      add constraint price_records_product_store_fk foreign key (product_id, store_id)
      references public.product_stores (product_id, store_id) on delete cascade;
  end if;
end;
$$;

-- v4 への移行時に1回だけ: 単位の選択肢「粒」を「錠」に変えたので、登録済みの商品も「錠」にする
do $$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'price_records' and column_name = 'size_id') then
    update public.products set unit = '錠' where unit = '粒';
  end if;
end;
$$;

-- v4: サイズ列の追加と移行（既存の記録はその商品の「通常」サイズにする）
alter table public.price_records add column if not exists size_id uuid;
update public.price_records set size_id = public.first_size_id(product_id) where size_id is null;
alter table public.price_records alter column size_id set not null;
alter table public.price_records drop constraint if exists price_records_one_per_slot;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'price_records_one_per_size_slot') then
    alter table public.price_records
      add constraint price_records_one_per_size_slot unique (product_id, store_id, size_id, slot);
  end if;
  -- サイズは同じ商品のものに限る。サイズを消すとその記録も削除される。
  if not exists (select 1 from pg_constraint where conname = 'price_records_size_fk') then
    alter table public.price_records
      add constraint price_records_size_fk foreign key (size_id, product_id)
      references public.product_sizes (id, product_id) on delete cascade;
  end if;
end;
$$;
create index if not exists price_records_size_idx on public.price_records(size_id);

drop trigger if exists stores_touch on public.stores;
create trigger stores_touch before update on public.stores
  for each row execute function public.touch_updated_at();
drop trigger if exists products_touch on public.products;
create trigger products_touch before update on public.products
  for each row execute function public.touch_updated_at();
drop trigger if exists product_sizes_touch on public.product_sizes;
create trigger product_sizes_touch before update on public.product_sizes
  for each row execute function public.touch_updated_at();
drop trigger if exists price_records_touch on public.price_records;
create trigger price_records_touch before update on public.price_records
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------
-- 「新しい価格を記録」: 前回を削除 → 最新を前回へ → 新しい最新を追加 を1トランザクションで行う。
-- 取扱が無ければ同時に登録する。履歴は 商品×店舗×サイズ ごと。
-- p_size_id を省略（null）すると商品の先頭のサイズに記録する（旧版アプリとの互換）。
-- p_expected_latest_updated_at は編集開始時点の最新記録の updated_at（最新が無かった場合は null）。
-- 他端末で先に更新されていたら SQLSTATE PT409（HTTP 409）で失敗させる。
-- 戻り値の removed_image_path は削除された前回記録の画像。クライアントが保存成功後に Storage から消す。
-- ---------------------------------------------------------------------
drop function if exists public.record_new_price(uuid, uuid, timestamptz, integer, numeric, integer, text, numeric, text, numeric, text, text, text);
drop function if exists public.record_new_price(uuid, uuid, timestamptz, integer, numeric, integer, text, numeric, text, numeric, text, text, text, boolean);
drop function if exists public.record_new_price(uuid, uuid, timestamptz, integer, numeric, integer, jsonb, text, text, text);

create or replace function public.record_new_price(
  p_product_id uuid,
  p_store_id uuid,
  p_expected_latest_updated_at timestamptz,
  p_regular_price integer,
  p_volume numeric,
  p_quantity integer,
  p_discounts jsonb,
  p_year_month text,
  p_event_name text,
  p_image_path text,
  p_size_id uuid default null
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
  v_size    uuid := coalesce(p_size_id, public.first_size_id(p_product_id));
begin
  insert into public.product_stores (product_id, store_id)
  values (p_product_id, p_store_id)
  on conflict do nothing;

  select * into v_latest
    from public.price_records
   where product_id = p_product_id and store_id = p_store_id and size_id = v_size and slot = 'latest'
   for update;

  if found then
    if p_expected_latest_updated_at is null or v_latest.updated_at <> p_expected_latest_updated_at then
      raise exception 'CONFLICT' using errcode = 'PT409', hint = '他の端末で更新されています';
    end if;
  elsif p_expected_latest_updated_at is not null then
    raise exception 'CONFLICT' using errcode = 'PT409', hint = '他の端末で更新されています';
  end if;

  delete from public.price_records
   where product_id = p_product_id and store_id = p_store_id and size_id = v_size and slot = 'previous'
  returning image_path into v_removed;

  if v_latest.id is not null then
    update public.price_records set slot = 'previous' where id = v_latest.id;
  end if;

  insert into public.price_records (
    product_id, store_id, size_id, slot, regular_price, volume, quantity, discounts,
    year_month, event_name, image_path
  ) values (
    p_product_id, p_store_id, v_size, 'latest', p_regular_price, p_volume, p_quantity, coalesce(p_discounts, '[]'::jsonb),
    p_year_month, nullif(btrim(p_event_name), ''), p_image_path
  ) returning * into v_new;

  return jsonb_build_object('record', to_jsonb(v_new), 'removed_image_path', v_removed);
exception
  when unique_violation then
    -- 最新が無い状態で2端末が同時に記録した場合など
    raise exception 'CONFLICT' using errcode = 'PT409', hint = '他の端末で更新されています';
end;
$$;

-- 取扱を外す。その組み合わせの価格記録も削除され（外部キーのカスケード）、消えた画像のパスを返す。
create or replace function public.unlink_product_store(p_product_id uuid, p_store_id uuid)
returns text[]
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_paths text[];
begin
  select coalesce(array_agg(image_path) filter (where image_path is not null), '{}')
    into v_paths
    from public.price_records
   where product_id = p_product_id and store_id = p_store_id;
  delete from public.product_stores where product_id = p_product_id and store_id = p_store_id;
  return v_paths;
end;
$$;

-- 記録を別の店舗・サイズへ移す（店舗を間違えて記録したときの修正用）。
--   移した記録は移動先の「最新」になる。移動先の最新は前回になり、移動先の前回（と画像）は削除される。
--   移動元では、移したのが最新なら前回が最新に戻る。
-- p_expected_updated_at は移す記録の、p_expected_target_latest_updated_at は移動先の最新の updated_at（無ければ null）。
-- 戻り値の removed_image_path は削除された移動先の前回の画像。クライアントが保存成功後に Storage から消す。
create or replace function public.move_price_record(
  p_record_id uuid,
  p_expected_updated_at timestamptz,
  p_store_id uuid,
  p_size_id uuid,
  p_expected_target_latest_updated_at timestamptz
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_rec     public.price_records;
  v_target  public.price_records;
  v_removed text;
begin
  select * into v_rec from public.price_records where id = p_record_id for update;
  if not found or v_rec.updated_at <> p_expected_updated_at then
    raise exception 'CONFLICT' using errcode = 'PT409', hint = '他の端末で更新されています';
  end if;
  if v_rec.store_id = p_store_id and v_rec.size_id = p_size_id then
    return jsonb_build_object('record', to_jsonb(v_rec), 'removed_image_path', null);
  end if;

  insert into public.product_stores (product_id, store_id)
  values (v_rec.product_id, p_store_id)
  on conflict do nothing;

  select * into v_target
    from public.price_records
   where product_id = v_rec.product_id and store_id = p_store_id and size_id = p_size_id and slot = 'latest'
   for update;
  if found then
    if p_expected_target_latest_updated_at is null or v_target.updated_at <> p_expected_target_latest_updated_at then
      raise exception 'CONFLICT' using errcode = 'PT409', hint = '他の端末で更新されています';
    end if;
  elsif p_expected_target_latest_updated_at is not null then
    raise exception 'CONFLICT' using errcode = 'PT409', hint = '他の端末で更新されています';
  end if;

  -- 移動先: 前回を削除 → 最新を前回へ
  delete from public.price_records
   where product_id = v_rec.product_id and store_id = p_store_id and size_id = p_size_id and slot = 'previous'
  returning image_path into v_removed;
  if v_target.id is not null then
    update public.price_records set slot = 'previous' where id = v_target.id;
  end if;

  -- 記録を移す（移動先の最新になる）
  update public.price_records
     set store_id = p_store_id, size_id = p_size_id, slot = 'latest'
   where id = p_record_id
  returning * into v_target;

  -- 移動元: 移したのが最新なら、前回を最新に戻す
  if v_rec.slot = 'latest' then
    update public.price_records set slot = 'latest'
     where product_id = v_rec.product_id and store_id = v_rec.store_id and size_id = v_rec.size_id and slot = 'previous';
  end if;

  return jsonb_build_object('record', to_jsonb(v_target), 'removed_image_path', v_removed);
exception
  when unique_violation then
    raise exception 'CONFLICT' using errcode = 'PT409', hint = '他の端末で更新されています';
end;
$$;

-- サイズを削除する。そのサイズの価格記録も削除され、消えた画像のパスを返す。最後の1つは消せない。
create or replace function public.delete_product_size(p_size_id uuid)
returns text[]
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_product uuid;
  v_paths   text[];
begin
  select product_id into v_product from public.product_sizes where id = p_size_id;
  if not found then
    return '{}';
  end if;
  -- 同じ商品のサイズ削除が同時に走っても最後の1つが残るよう、商品行をロックする
  perform 1 from public.products where id = v_product for update;
  if (select count(*) from public.product_sizes where product_id = v_product) <= 1 then
    raise exception 'サイズは1つ以上必要です' using errcode = 'PT400';
  end if;
  select coalesce(array_agg(image_path) filter (where image_path is not null), '{}')
    into v_paths
    from public.price_records
   where size_id = p_size_id;
  delete from public.product_sizes where id = p_size_id;
  return v_paths;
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
alter table public.stores         enable row level security;
alter table public.products       enable row level security;
alter table public.product_stores enable row level security;
alter table public.product_sizes  enable row level security;
alter table public.price_records  enable row level security;

drop policy if exists "authenticated_all" on public.stores;
create policy "authenticated_all" on public.stores
  for all to authenticated using (true) with check (true);
drop policy if exists "authenticated_all" on public.products;
create policy "authenticated_all" on public.products
  for all to authenticated using (true) with check (true);
drop policy if exists "authenticated_all" on public.product_stores;
create policy "authenticated_all" on public.product_stores
  for all to authenticated using (true) with check (true);
drop policy if exists "authenticated_all" on public.product_sizes;
create policy "authenticated_all" on public.product_sizes
  for all to authenticated using (true) with check (true);
drop policy if exists "authenticated_all" on public.price_records;
create policy "authenticated_all" on public.price_records
  for all to authenticated using (true) with check (true);

revoke all on public.stores, public.products, public.product_sizes, public.product_stores, public.price_records from anon;
grant select, insert, update, delete on public.stores, public.products, public.product_sizes, public.product_stores, public.price_records to authenticated;

revoke execute on function public.record_new_price(uuid, uuid, timestamptz, integer, numeric, integer, jsonb, text, text, text, uuid) from public, anon;
grant  execute on function public.record_new_price(uuid, uuid, timestamptz, integer, numeric, integer, jsonb, text, text, text, uuid) to authenticated;
revoke execute on function public.move_price_record(uuid, timestamptz, uuid, uuid, timestamptz) from public, anon;
grant  execute on function public.move_price_record(uuid, timestamptz, uuid, uuid, timestamptz) to authenticated;
revoke execute on function public.delete_product_size(uuid) from public, anon;
grant  execute on function public.delete_product_size(uuid) to authenticated;
revoke execute on function public.unlink_product_store(uuid, uuid) from public, anon;
grant  execute on function public.unlink_product_store(uuid, uuid) to authenticated;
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
