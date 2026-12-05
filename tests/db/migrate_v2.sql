\set ON_ERROR_STOP on
-- v2 のスキーマ上に作ったデータ（tests/db/run.sh が schema_v2.sql の後に実行）
do $$
declare p uuid; s1 uuid; s2 uuid; s3 uuid;
begin
  insert into stores(name, kind) values ('A', 'store') returning id into s1;
  insert into stores(name, kind) values ('B', 'store') returning id into s2;
  insert into stores(name, kind) values ('C', 'store') returning id into s3;  -- 記録なし
  insert into products(name, unit) values ('X', '錠') returning id into p;
  insert into products(name, unit) values ('Y', '粒');  -- v4 で「錠」に変わる
  -- 併用: 50円引き → 10%引き
  perform record_new_price(p, s1, null, 1746, 1200, 1, 'yen', 50, 'percent', 10, '2026-12', null, 'a.jpg', true);
  -- 併用なし（①のみ適用、②は登録だけ）
  perform record_new_price(p, s2, null, 1980, 400, 3, 'percent', 15, 'yen', 500, '2026-12', null, null, false);
end $$;
