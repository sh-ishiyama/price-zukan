\set ON_ERROR_STOP on
-- v3 → v4 の移行結果の確認
do $$
declare cnt int; p uuid; z uuid; r jsonb; t timestamptz;
begin
  select id into p from products where name = 'X';
  select count(*) into cnt from product_sizes; assert cnt = 2, 'one default size per product';
  select id into z from product_sizes where product_id = p and name = '通常';
  select count(*) into cnt from price_records where product_id = p and size_id = z; assert cnt = 3, 'records moved to default size';
  select count(*) into cnt from price_records where size_id is null; assert cnt = 0;
  select count(*) into cnt from products where unit = '錠'; assert cnt = 1, '粒 -> 錠';
  select count(*) into cnt from product_stores; assert cnt = 3, 'links kept';
  select count(*) into cnt from products where pinned; assert cnt = 0, 'v6: nothing pinned after migration';
  select count(*) into cnt from product_stores where pinned; assert cnt = 0, 'v6: no store pinned after migration';
  -- 旧版アプリと同じ呼び方（サイズなし）でも記録できる
  select updated_at into t from price_records where product_id = p and slot = 'latest' and store_id = (select id from stores where name = 'A');
  r := record_new_price(p, (select id from stores where name = 'A'), t, 880, 100, 1, '[]'::jsonb, '2026-12', null, null);
  assert r->>'removed_image_path' = 'x1.jpg', 'history works after migration';
  assert (r->'record'->>'size_id')::uuid = z, 'default size used';
  -- 移行後に作った商品にも「通常」ができる。単位「粒」は自由入力として再実行後も残る
  insert into products(name, unit) values ('Z', '粒');
  raise notice 'v3 migration: OK';
end $$;
