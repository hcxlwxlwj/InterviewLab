#!/usr/bin/env bash
set -euo pipefail

backup_dir="${BACKUP_DIR:-backups/database}"
retention_days="${BACKUP_RETENTION_DAYS:-30}"
mkdir -p "$backup_dir"
chmod 700 "$backup_dir"
timestamp="$(date -u +%Y%m%dT%H%M%SZ)"

backup_one() {
  local name="$1" url="$2" target
  target="$backup_dir/${name}-${timestamp}.dump"
  if [[ -n "${GPG_RECIPIENT:-}" ]]; then
    target="$target.gpg"
    pg_dump --dbname="$url" --format=custom --no-owner --no-privileges | gpg --batch --yes --trust-model always --encrypt --recipient "$GPG_RECIPIENT" > "$target"
  else
    pg_dump --dbname="$url" --format=custom --no-owner --no-privileges --file="$target"
  fi
  chmod 600 "$target"
  printf '%s\n' "$target"
}

: "${DATABASE_URL:?DATABASE_URL is required}"
backup_one business "$DATABASE_URL"
if [[ -n "${KNOWLEDGE_DATABASE_URL:-}" ]]; then
  backup_one knowledge "$KNOWLEDGE_DATABASE_URL"
fi
find "$backup_dir" -maxdepth 1 -type f \( -name '*.dump' -o -name '*.dump.gpg' \) -mtime "+$retention_days" -delete
