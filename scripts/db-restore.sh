#!/usr/bin/env bash
set -euo pipefail

if [[ "${CONFIRM_RESTORE:-}" != "yes" ]]; then
  printf 'Refusing restore without CONFIRM_RESTORE=yes. This overwrites the target database.\n' >&2
  exit 1
fi
if [[ $# -ne 2 ]]; then
  printf 'Usage: %s business|knowledge BACKUP_FILE\n' "$0" >&2
  exit 1
fi
case "$1" in
  business) url="${DATABASE_URL:?DATABASE_URL is required}" ;;
  knowledge) url="${KNOWLEDGE_DATABASE_URL:?KNOWLEDGE_DATABASE_URL is required}" ;;
  *) printf 'Unknown database: %s\n' "$1" >&2; exit 1 ;;
esac
backup="$2"
[[ -f "$backup" ]] || { printf 'Backup not found: %s\n' "$backup" >&2; exit 1; }
if [[ "$backup" == *.gpg ]]; then
  gpg --batch --decrypt "$backup" | pg_restore --dbname="$url" --clean --if-exists --no-owner --no-privileges
else
  pg_restore --dbname="$url" --clean --if-exists --no-owner --no-privileges "$backup"
fi
