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
echo "DB tests passed"
