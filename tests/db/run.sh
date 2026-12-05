#!/usr/bin/env bash
# ローカル PostgreSQL で supabase/schema.sql を検証する
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | tail -1)}"
WORK="$(mktemp -d)"
RUN=""
if [ "$(id -u)" = "0" ]; then chown postgres "$WORK"; RUN="runuser -u postgres --"; fi
cleanup() { $RUN "$PGBIN/pg_ctl" -D "$WORK/data" -m fast stop >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT
$RUN "$PGBIN/initdb" -D "$WORK/data" -A trust -U postgres >/dev/null
$RUN "$PGBIN/pg_ctl" -D "$WORK/data" -o "-k $WORK -p 54329 -c listen_addresses=''" -l "$WORK/log" start >/dev/null
PSQL=(psql -h "$WORK" -p 54329 -U postgres -d postgres -v ON_ERROR_STOP=1 -q)
cat "$ROOT/tests/db/stubs.sql" | $RUN "${PSQL[@]}"
cat "$ROOT/supabase/schema.sql" | $RUN "${PSQL[@]}"
cat "$ROOT/supabase/schema.sql" | $RUN "${PSQL[@]}"   # 再実行しても壊れないこと
cat "$ROOT/tests/db/test.sql" | $RUN "${PSQL[@]}"

# v2 → 現行スキーマへの移行（別データベースで検証）
$RUN psql -h "$WORK" -p 54329 -U postgres -d postgres -q -c "create database migr" >/dev/null
PSQL2=(psql -h "$WORK" -p 54329 -U postgres -d migr -v ON_ERROR_STOP=1 -q)
sed -e '/^create role/d' "$ROOT/tests/db/stubs.sql" | $RUN "${PSQL2[@]}"
cat "$ROOT/tests/db/schema_v2.sql" "$ROOT/tests/db/migrate_v2.sql" | $RUN "${PSQL2[@]}"
cat "$ROOT/supabase/schema.sql" | $RUN "${PSQL2[@]}"
cat "$ROOT/supabase/schema.sql" | $RUN "${PSQL2[@]}"   # 移行後に再実行しても壊れないこと
cat "$ROOT/tests/db/migrate_check.sql" | $RUN "${PSQL2[@]}"

# v3 → 現行スキーマへの移行（本番の移行経路）
$RUN psql -h "$WORK" -p 54329 -U postgres -d postgres -q -c "create database migr3" >/dev/null
PSQL3=(psql -h "$WORK" -p 54329 -U postgres -d migr3 -v ON_ERROR_STOP=1 -q)
sed -e '/^create role/d' "$ROOT/tests/db/stubs.sql" | $RUN "${PSQL3[@]}"
cat "$ROOT/tests/db/schema_v3.sql" "$ROOT/tests/db/migrate_v3.sql" | $RUN "${PSQL3[@]}"
cat "$ROOT/supabase/schema.sql" | $RUN "${PSQL3[@]}"
cat "$ROOT/tests/db/migrate_v3_check.sql" | $RUN "${PSQL3[@]}"
cat "$ROOT/supabase/schema.sql" | $RUN "${PSQL3[@]}"   # 移行後に再実行しても壊れない・「粒」を勝手に変えない
$RUN "${PSQL3[@]}" -tA -c "select count(*) from products where unit = '粒'" | grep -qx 1
$RUN "${PSQL3[@]}" -tA -c "select count(*) from product_sizes" | grep -qx 3
echo "DB tests passed"
