\set ON_ERROR_STOP on
-- v3 のスキーマ上に作ったデータ（tests/db/run.sh が schema_v3.sql の後に実行）
do $$
declare p uuid; q uuid; s1 uuid; s2 uuid; r jsonb;
begin
  insert into stores(name, kind) values ('A', 'store') returning id into s1;
  insert into stores(name, kind) values ('B', 'ec') returning id into s2;
  insert into products(name, unit) values ('X', '粒') returning id into p;
  insert into products(name, unit) values ('Y', 'mL') returning id into q;
  r := record_new_price(p, s1, null, 1000, 100, 1, '[{"type":"percent","value":10,"applied":true}]', '2026-11', null, 'x1.jpg');
  perform record_new_price(p, s1, (r->'record'->>'updated_at')::timestamptz, 900, 100, 1, '[]', '2026-12', null, 'x2.jpg');
  perform record_new_price(p, s2, null, 950, 100, 1, '[]', '2026-12', null, null);
  insert into product_stores(product_id, store_id) values (q, s2);
end $$;
