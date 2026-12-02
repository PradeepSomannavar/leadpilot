#!/usr/bin/env bash
# Backup of Postgres (Supabase) of DeskcommCRM — complete public schema (CRM + agent
# harness). Runs on the host or in a VPS cron: 0 3 * * * /path/repo/scripts/backup-db.sh
#   /var/backups/deskcomm Requires: pg_dump in the PATH (major compatible) and the OWNER
# connection in .env/.env.local — with the app, the dump comes out partial and comes out green.
set -euo pipefail

DIR="${1:-./backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

URL="${SUPABASE_DB_ADMIN_URL:-${SUPABASE_DB_URL:-}}"
if [ -z "$URL" ]; then
  for f in "$ROOT/.env.local" "$ROOT/.env"; do
    if [ -f "$f" ]; then
      URL=$(grep -E '^SUPABASE_DB_ADMIN_URL=' "$f" | head -1 | cut -d= -f2- || true)
      if [ -z "$URL" ]; then URL=$(grep -E '^SUPABASE_DB_URL=' "$f" | head -1 | cut -d= -f2- || true); fi
      [ -n "$URL" ] && break
    fi
  done
fi
[ -n "$URL" ] || { echo "FATAL: SUPABASE_DB_ADMIN_URL/SUPABASE_DB_URL ausente (env ou .env/.env.local)" >&2; exit 1; }

# The dump is the entire database: only the owner reads it. In cron the umask is 022 (dump 644).
umask 077
mkdir -p "$DIR"
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
OUT="$DIR/deskcomm-$STAMP.dump"
pg_dump "$URL" --format=custom --schema=public --no-owner --no-privileges --file="$OUT"
echo "backup ok: $OUT ($(du -h "$OUT" | cut -f1))"

# retention: deletes dumps older than RETENTION_DAYS
find "$DIR" -name 'deskcomm-*.dump' -mtime +"$RETENTION_DAYS" -delete
echo "retenção aplicada (${RETENTION_DAYS}d)"
