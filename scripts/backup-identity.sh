#!/usr/bin/env bash
set -euo pipefail
umask 077
: "${PGDATABASE:?Set PGDATABASE}"
: "${PGUSER:?Set PGUSER}"
: "${BACKUP_DIR:?Set BACKUP_DIR}"
mkdir -p -- "$BACKUP_DIR"
stamp=$(date -u +%Y%m%dT%H%M%SZ)
tmp=$(mktemp "$BACKUP_DIR/.identity-$stamp.XXXXXX")
trap 'rm -f -- "$tmp"' EXIT
pg_dump --format=custom --no-owner --no-acl --file="$tmp"
pg_restore --list "$tmp" >/dev/null
out="$BACKUP_DIR/identity-$stamp.dump"
# Never overwrite an existing backup.
ln -- "$tmp" "$out"
sha256sum "$out" > "$out.sha256"
printf 'Backup created: %s\n' "$out"
