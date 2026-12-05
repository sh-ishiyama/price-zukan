\set ON_ERROR_STOP on
-- 検証シナリオ（authenticated ロールで実行）
set role authenticated;

do $$
declare
  p uuid; s1 uuid; s2 uuid; r jsonb; r2 jsonb; r3 jsonb; t timestamptz; cnt int; rec record;
begin
  insert into stores(name, kind, sort_order) values ('ドラッグA', 'store', 1) returning id into s1;
  insert into stores(name, kind, sort_order) values ('通販B', 'ec', 2) returning id into s2;
  insert into products(name, unit) values ('シャンプー詰替', 'mL') returning id into p;

  -- 1件目（最新なし → expected null）
  r := record_new_price(p, s1, null, 1980, 400, 3, 'percent', 15, 'yen', 300, '2026-10', 'ポイント祭', 'img/1.jpg');
  assert (r->>'removed_image_path') is null, 'first: nothing removed';
  assert (r->'record'->>'coupon1_price')::int = 1683, 'percent coupon floor discount: ' || (r->'record'->>'coupon1_price');
  assert (r->'record'->>'coupon2_price')::int = 1680, 'yen coupon';
  assert round((r->'record'->>'unit_price')::numeric, 4) = 1.65, 'unit price 1980/1200';

  -- 2件目
  t := (r->'record'->>'updated_at')::timestamptz;
  r2 := record_new_price(p, s1, t, 2100, 400, 3, null, null, null, null, '2026-11', null, 'img/2.jpg');
  assert (r2->>'removed_image_path') is null, 'second: nothing removed';
  select count(*) into cnt from price_records where product_id = p and store_id = s1;
  assert cnt = 2, 'two records';
  select * into rec from price_records where product_id = p and store_id = s1 and slot = 'previous';
  assert rec.regular_price = 1980, 'previous is first';

  -- 競合: 古い updated_at で記録 → PT409
  begin
    perform record_new_price(p, s1, t, 999, 1, 1, null, null, null, null, '2026-12', null, null);
    assert false, 'conflict expected';
  exception when sqlstate 'PT409' then null;
  end;
  -- 競合: 最新が存在するのに expected null
  begin
    perform record_new_price(p, s1, null, 999, 1, 1, null, null, null, null, '2026-12', null, null);
    assert false, 'conflict expected (null)';
  exception when sqlstate 'PT409' then null;
  end;

  -- 3件目: 最古（1件目）と画像パスが返る
  t := (r2->'record'->>'updated_at')::timestamptz;
  r3 := record_new_price(p, s1, t, 2200, 400, 3, null, null, null, null, '2026-12', null, null);
  assert r3->>'removed_image_path' = 'img/1.jpg', 'third removes oldest image: ' || coalesce(r3->>'removed_image_path','null');
  select count(*) into cnt from price_records where product_id = p and store_id = s1;
  assert cnt = 2, 'still two records';
  select * into rec from price_records where product_id = p and store_id = s1 and slot = 'previous';
  assert rec.regular_price = 2100 and rec.image_path = 'img/2.jpg', 'previous is second';

  -- 最新の修正: 前回は変わらない。updated_at 条件付き update（クライアントと同じ方式）
  t := (r3->'record'->>'updated_at')::timestamptz;
  update price_records set regular_price = 2150 where id = (r3->'record'->>'id')::uuid and updated_at = t;
  get diagnostics cnt = row_count; assert cnt = 1, 'edit latest';
  update price_records set regular_price = 1 where id = (r3->'record'->>'id')::uuid and updated_at = t;
  get diagnostics cnt = row_count; assert cnt = 0, 'stale edit matches 0 rows';
  select * into rec from price_records where product_id = p and store_id = s1 and slot = 'previous';
  assert rec.regular_price = 2100, 'previous untouched by edit';

  -- 前回の記録も updated_at 条件付きで修正できる（最新は変わらない）
  select * into rec from price_records where product_id = p and store_id = s1 and slot = 'previous';
  update price_records set event_name = '修正済み' where id = rec.id and updated_at = rec.updated_at;
  get diagnostics cnt = row_count; assert cnt = 1, 'edit previous';
  select regular_price into cnt from price_records where product_id = p and store_id = s1 and slot = 'latest';
  assert cnt = 2150, 'latest untouched by previous edit';

  -- クーポン併用（①15%引き → ②500円引き）
  select updated_at into t from price_records where product_id = p and store_id = s1 and slot = 'latest';
  r := record_new_price(p, s1, t, 1980, 400, 3, 'percent', 15, 'yen', 500, '2026-12', null, null, true);
  assert (r->'record'->>'stacked_price')::int = 1183, 'stacked price: ' || coalesce(r->'record'->>'stacked_price', 'null');
  assert (r->'record'->>'coupon1_price')::int = 1683 and (r->'record'->>'coupon2_price')::int = 1480, 'individual prices kept';
  -- 併用フラグ省略時は false（旧クライアント互換）
  t := (r->'record'->>'updated_at')::timestamptz;
  r := record_new_price(p, s1, t, 1980, 400, 3, 'percent', 15, 'yen', 500, '2026-12', null, null);
  assert (r->'record'->>'coupons_stacked')::boolean = false and (r->'record'->>'stacked_price') is null, 'default not stacked';
  -- 併用後0円以下・クーポン1つでの併用は拒否
  begin
    insert into price_records(product_id, store_id, slot, regular_price, volume, quantity, coupon1_type, coupon1_value, coupon2_type, coupon2_value, coupons_stacked, year_month)
      values (p, s2, 'previous', 600, 1, 1, 'percent', 50, 'yen', 300, true, '2026-12');
    assert false, 'stacked <=0 must fail';
  exception when check_violation then null;
  end;
  begin
    insert into price_records(product_id, store_id, slot, regular_price, volume, quantity, coupon1_type, coupon1_value, coupons_stacked, year_month)
      values (p, s2, 'previous', 600, 1, 1, 'percent', 50, true, '2026-12');
    assert false, 'stacked with one coupon must fail';
  exception when check_violation then null;
  end;

  -- 別店舗は独立
  perform record_new_price(p, s2, null, 1800, 1200, 1, null, null, null, null, '2026-12', null, null);
  select count(*) into cnt from price_records where store_id = s1; assert cnt = 2, 's1 untouched';

  -- 不正値: 0円以下になるクーポン
  begin
    insert into price_records(product_id, store_id, slot, regular_price, volume, quantity, coupon1_type, coupon1_value, year_month)
      values (p, s2, 'previous', 100, 1, 1, 'yen', 100, '2026-12');
    assert false, 'coupon <=0 must fail';
  exception when check_violation then null;
  end;
  begin
    insert into price_records(product_id, store_id, slot, regular_price, volume, quantity, year_month)
      values (p, s2, 'previous', 0, 1, 1, '2026-12');
    assert false, 'price 0 must fail';
  exception when check_violation then null;
  end;

  -- 表示順の一括変更
  perform set_store_order(array[s2, s1]);
  select sort_order into cnt from stores where id = s2; assert cnt = 1, 'reorder';

  -- 店舗削除で記録もカスケード削除
  delete from stores where id = s1;
  select count(*) into cnt from price_records where store_id = s1; assert cnt = 0, 'cascade';

  raise notice 'authenticated scenario: OK';
end $$;

-- anon は読めない・書けない
reset role;
set role anon;
do $$
begin
  begin
    perform count(*) from stores;
    assert false, 'anon must not read stores';
  exception when insufficient_privilege then null;
  end;
  begin
    perform record_new_price(gen_random_uuid(), gen_random_uuid(), null, 1, 1, 1, null, null, null, null, '2026-12', null, null);
    assert false, 'anon must not execute rpc';
  exception when insufficient_privilege then null;
  end;
  perform 1 from storage.objects;  -- RLS で 0 行
  assert (select count(*) from storage.objects) = 0;
  raise notice 'anon scenario: OK';
end $$;
reset role;
-- RLS 有効確認
select relname, relrowsecurity from pg_class where relname in ('stores','products','price_records') order by 1;
