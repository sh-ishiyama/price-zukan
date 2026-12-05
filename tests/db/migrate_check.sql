\set ON_ERROR_STOP on
-- v2 → 現行スキーマへの移行結果の確認
do $$
declare cnt int; rec record;
begin
  select pr.* into rec from price_records pr join stores s on s.id = pr.store_id where s.name = 'A';
  assert rec.final_price = 1527, 'stacked migrated: ' || rec.final_price;
  assert rec.discounts = '[{"type":"yen","value":50.0,"applied":true},{"type":"percent","value":10.0,"applied":true}]'::jsonb, 'A discounts: ' || rec.discounts::text;
  assert rec.image_path = 'a.jpg', 'image kept';
  select pr.* into rec from price_records pr join stores s on s.id = pr.store_id where s.name = 'B';
  assert rec.final_price = 1683, 'non-stacked: only first applied: ' || rec.final_price;
  assert (rec.discounts->1->>'applied')::boolean = false, 'second registered but not applied';
  select count(*) into cnt from product_stores; assert cnt = 2, 'links created only for stores with records';
  select count(*) into cnt from information_schema.columns where table_name = 'price_records' and column_name like 'coupon%';
  assert cnt = 0, 'old coupon columns dropped';
  select count(*) into cnt from pg_proc where proname = 'record_new_price'; assert cnt = 1, 'old rpc replaced';
  -- v4: 既存の商品に「通常」サイズができ、既存の記録はそのサイズになる
  select count(*) into cnt from product_sizes where name = '通常'; assert cnt = 2, 'default size for existing products';
  select count(*) into cnt from products where unit = '粒'; assert cnt = 0, '粒 -> 錠';
  select count(*) into cnt from products where unit = '錠'; assert cnt = 2, '粒 -> 錠';
  select count(*) into cnt from price_records pr join product_sizes z on z.id = pr.size_id where z.name = '通常';
  assert cnt = 2, 'existing records moved to default size';
  raise notice 'v2 migration: OK';
end $$;
