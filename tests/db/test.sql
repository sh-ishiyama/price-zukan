\set ON_ERROR_STOP on
-- 検証シナリオ（authenticated ロールで実行）
set role authenticated;

do $$
declare
  p uuid; p2 uuid; s1 uuid; s2 uuid; s3 uuid; r jsonb; r2 jsonb; r3 jsonb; t timestamptz; cnt int; rec record; paths text[];
  d_yen_pct jsonb := '[{"type":"yen","value":50,"applied":true},{"type":"percent","value":10,"applied":true},{"type":"yen","value":100,"applied":false}]';
begin
  insert into stores(name, kind, sort_order) values ('ドラッグA', 'store', 1) returning id into s1;
  insert into stores(name, kind, sort_order) values ('通販B', 'ec', 2) returning id into s2;
  insert into stores(name, kind, sort_order) values ('百均C', 'store', 3) returning id into s3;
  insert into products(name, unit) values ('エビオス', '錠') returning id into p;
  insert into products(name, unit) values ('目薬', 'mL') returning id into p2;

  -- 取扱の登録（店舗Cでは扱わない）
  insert into product_stores(product_id, store_id) values (p, s1), (p2, s1), (p2, s3);

  -- 1件目: 割引は並び順に適用（50円引き → 10%引き）、未適用は計算に入らない
  r := record_new_price(p, s1, null, 1746, 1200, 1, d_yen_pct, '2026-10', 'ポイント祭', 'img/1.jpg');
  assert (r->>'removed_image_path') is null, 'first: nothing removed';
  assert (r->'record'->>'final_price')::int = 1527, 'final price: ' || (r->'record'->>'final_price');
  assert round((r->'record'->>'final_unit_price')::numeric, 4) = 1.2725, 'final unit';
  assert round((r->'record'->>'unit_price')::numeric, 4) = 1.455, 'unit price';
  assert jsonb_array_length(r->'record'->'discounts') = 3, 'discounts kept in order';

  -- 2件目（割引の順番を逆にすると結果が変わる: 10%引き → 50円引き）
  t := (r->'record'->>'updated_at')::timestamptz;
  r2 := record_new_price(p, s1, t, 1746, 1200, 1, '[{"type":"percent","value":10,"applied":true},{"type":"yen","value":50,"applied":true}]', '2026-11', null, 'img/2.jpg');
  assert (r2->'record'->>'final_price')::int = 1522, 'order matters';
  select * into rec from price_records where product_id = p and store_id = s1 and slot = 'previous';
  assert rec.regular_price = 1746 and rec.image_path = 'img/1.jpg', 'previous is first';

  -- 競合
  begin
    perform record_new_price(p, s1, t, 999, 1, 1, '[]', '2026-12', null, null);
    assert false, 'conflict expected';
  exception when sqlstate 'PT409' then null;
  end;
  begin
    perform record_new_price(p, s1, null, 999, 1, 1, '[]', '2026-12', null, null);
    assert false, 'conflict expected (null)';
  exception when sqlstate 'PT409' then null;
  end;

  -- 3件目: 最古（1件目）の画像パスが返る。割引なし → final = 通常価格
  t := (r2->'record'->>'updated_at')::timestamptz;
  r3 := record_new_price(p, s1, t, 2000, 1200, 1, '[]', '2026-12', null, null);
  assert r3->>'removed_image_path' = 'img/1.jpg', 'third removes oldest image';
  assert (r3->'record'->>'final_price')::int = 2000, 'no discount';
  select count(*) into cnt from price_records where product_id = p and store_id = s1;
  assert cnt = 2, 'still two records';

  -- 最新の修正（前回は変わらない）・前回の修正（最新は変わらない）
  t := (r3->'record'->>'updated_at')::timestamptz;
  update price_records set regular_price = 2100 where id = (r3->'record'->>'id')::uuid and updated_at = t;
  get diagnostics cnt = row_count; assert cnt = 1, 'edit latest';
  update price_records set regular_price = 1 where id = (r3->'record'->>'id')::uuid and updated_at = t;
  get diagnostics cnt = row_count; assert cnt = 0, 'stale edit matches 0 rows';
  select * into rec from price_records where product_id = p and store_id = s1 and slot = 'previous';
  update price_records set discounts = '[{"type":"yen","value":46,"applied":true}]' where id = rec.id and updated_at = rec.updated_at;
  get diagnostics cnt = row_count; assert cnt = 1, 'edit previous';
  select final_price into cnt from price_records where id = rec.id; assert cnt = 1700, 'previous final recomputed';
  select regular_price into cnt from price_records where product_id = p and store_id = s1 and slot = 'latest';
  assert cnt = 2100, 'latest untouched';

  -- 不正な割引は拒否
  begin
    update price_records set discounts = '[{"type":"yen","value":2100,"applied":true}]' where id = (r3->'record'->>'id')::uuid;
    assert false, 'final <= 0 must fail';
  exception when check_violation then null;
  end;
  begin
    update price_records set discounts = '[{"type":"percent","value":100,"applied":false}]' where id = (r3->'record'->>'id')::uuid;
    assert false, 'invalid percent must fail even if not applied';
  exception when check_violation then null;
  end;
  begin
    update price_records set discounts = '[{"type":"yen","value":1,"applied":false},{"type":"yen","value":1,"applied":false},{"type":"yen","value":1,"applied":false},{"type":"yen","value":1,"applied":false},{"type":"yen","value":1,"applied":false},{"type":"yen","value":1,"applied":false}]' where id = (r3->'record'->>'id')::uuid;
    assert false, 'more than 5 must fail';
  exception when check_violation then null;
  end;
  begin
    update price_records set discounts = '[{"type":"yen","value":"10","applied":true}]' where id = (r3->'record'->>'id')::uuid;
    assert false, 'string value must fail';
  exception when check_violation then null;
  end;

  -- 取扱の無い組み合わせに直接記録は作れない（FK）。RPC なら取扱も同時に登録される
  begin
    insert into price_records(product_id, store_id, slot, regular_price, volume, quantity, year_month)
      values (p, s3, 'latest', 100, 1, 1, '2026-12');
    assert false, 'record without link must fail';
  exception when foreign_key_violation then null;
  end;
  perform record_new_price(p, s2, null, 1800, 1200, 1, '[]', '2026-12', null, 'img/b.jpg');
  select count(*) into cnt from product_stores where product_id = p and store_id = s2; assert cnt = 1, 'rpc links store';

  -- 取扱を外すと、その組み合わせの記録が消え、画像パスが返る。他の組み合わせは残る
  paths := unlink_product_store(p, s2);
  assert paths = array['img/b.jpg'], 'unlink returns image paths';
  select count(*) into cnt from price_records where product_id = p and store_id = s2; assert cnt = 0, 'unlink deletes records';
  select count(*) into cnt from price_records where product_id = p and store_id = s1; assert cnt = 2, 'other store kept';
  paths := unlink_product_store(p2, s3);
  assert paths = '{}', 'unlink without records';

  -- 表示順の一括変更
  perform set_store_order(array[s2, s1, s3]);
  select sort_order into cnt from stores where id = s2; assert cnt = 1, 'reorder';

  -- 店舗削除で取扱・記録もカスケード削除
  delete from stores where id = s1;
  select count(*) into cnt from price_records where store_id = s1; assert cnt = 0, 'cascade records';
  select count(*) into cnt from product_stores where store_id = s1; assert cnt = 0, 'cascade links';

  raise notice 'authenticated scenario: OK';
end $$;

-- anon は読めない・書けない
reset role;
set role anon;
do $$
begin
  begin
    perform count(*) from product_stores;
    assert false, 'anon must not read product_stores';
  exception when insufficient_privilege then null;
  end;
  begin
    perform count(*) from stores;
    assert false, 'anon must not read stores';
  exception when insufficient_privilege then null;
  end;
  begin
    perform record_new_price(gen_random_uuid(), gen_random_uuid(), null, 1, 1, 1, '[]', '2026-12', null, null);
    assert false, 'anon must not execute rpc';
  exception when insufficient_privilege then null;
  end;
  begin
    perform unlink_product_store(gen_random_uuid(), gen_random_uuid());
    assert false, 'anon must not execute unlink';
  exception when insufficient_privilege then null;
  end;
  assert (select count(*) from storage.objects) = 0;
  raise notice 'anon scenario: OK';
end $$;
reset role;
select relname, relrowsecurity from pg_class where relname in ('stores','products','product_stores','price_records') order by 1;
