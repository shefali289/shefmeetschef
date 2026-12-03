#!/usr/bin/env bash
# Nightly encrypted database backup, run by .github/workflows/backup.yml (see docs/backup-restore.md).
#
# Env: SUPABASE_DB_URL (Supabase > Connect > Session pooler URI), BACKUP_PASSPHRASE (32+ characters),
# BACKUP_DIR (optional, default "backups").
#
# pg_dump writes to stdout and is piped straight into gpg, so the plaintext dump never touches the
# disk. gpg reads the passphrase from file descriptor 3, never the command line or a file. Nothing
# here prints the passphrase or the database URL, and xtrace is never turned on.
set -euo pipefail

if [ -z "${SUPABASE_DB_URL:-}" ]; then
  echo "backup.sh: SUPABASE_DB_URL is not set" >&2
  exit 1
fi
passphrase="${BACKUP_PASSPHRASE:-}"
if [ "${#passphrase}" -lt 32 ]; then
  echo "backup.sh: BACKUP_PASSPHRASE must be at least 32 characters" >&2
  exit 1
fi

out_dir="${BACKUP_DIR:-backups}"
mkdir -p "$out_dir"
out="$out_dir/shefmeetschef-$(date -u +%Y%m%dT%H%M%SZ).dump.gpg"
partial="$out.partial"

# Any failure (or interrupt) removes the partial encrypted file, so only a complete backup is left.
cleanup() {
  rm -f "$partial"
  rmdir "$out_dir" 2>/dev/null || true
}
trap cleanup EXIT

# Only the schemas a restore needs (Supabase's own internal schemas stay out).
pg_dump --format=custom --no-owner --no-privileges \
    --schema=public --schema=auth --schema=storage --dbname="$SUPABASE_DB_URL" \
  | gpg --batch --yes --quiet --pinentry-mode loopback --no-symkey-cache \
      --symmetric --cipher-algo AES256 --s2k-digest-algo SHA512 --s2k-count 65011712 \
      --passphrase-fd 3 --output "$partial" \
      3< <(printf '%s' "$passphrase")

mv "$partial" "$out"
trap - EXIT
echo "backup.sh: wrote $out ($(wc -c < "$out" | tr -d ' ') bytes)"
