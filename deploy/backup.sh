#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

project=/opt/personal-cloud/projects/study-atlas
backups=/opt/personal-cloud/backups
compose=(docker compose --project-name study-atlas --env-file "$project/.env" -f "$project/source/deploy/compose.yml")
exec 9>"$backups/.study-atlas.lock"
flock -n 9

# Keep working room for PostgreSQL and leave current backups intact on failure.
available_kib=$(df --output=avail "$backups" | tail -n 1)
(( available_kib >= 8 * 1024 * 1024 )) || { echo "Less than 8 GiB free for the backup" >&2; exit 1; }
work=$(mktemp -d "$backups/.study-atlas.XXXXXXXX")
resume=()
cleanup() {
  local result=$?
  if (("${#resume[@]}")); then "${compose[@]}" start "${resume[@]}" >/dev/null || result=1; fi
  rm -f -- "$work/database.dump" "$work/files.tar.gz" "$work/SHA256SUMS" "$work/bundle.tar"
  rmdir -- "$work"
  exit "$result"
}
trap cleanup EXIT

while IFS= read -r service; do
  case "$service" in admin|worker) resume+=("$service");; esac
done < <("${compose[@]}" ps --status running --services)
if (("${#resume[@]}")); then "${compose[@]}" stop "${resume[@]}" >/dev/null; fi
"${compose[@]}" exec -T database pg_dump -U question_bank -d question_bank -Fc --no-owner --no-privileges >"$work/database.dump"
docker run --rm --network none --mount type=volume,src=study-atlas_source_files,dst=/snapshot,readonly \
  postgres:18 tar -czf - -C /snapshot . >"$work/files.tar.gz"
if (("${#resume[@]}")); then "${compose[@]}" start "${resume[@]}" >/dev/null; resume=(); fi
(
  cd "$work"
  sha256sum database.dump files.tar.gz >SHA256SUMS
  tar -cf bundle.tar database.dump files.tar.gz SHA256SUMS
)
(( $(stat -c %s "$work/bundle.tar") <= 5 * 1024 * 1024 * 1024 )) ||
  { echo "Backup exceeds the 5 GiB retention budget" >&2; exit 1; }
bundle="$backups/study-atlas-$(date -u +%Y%m%dT%H%M%SZ).tar"
mv -- "$work/bundle.tar" "$bundle"
find "$backups" -maxdepth 1 -type f -name 'study-atlas-????????T??????Z.tar' -mtime +6 -delete
mapfile -t archives < <(find "$backups" -maxdepth 1 -type f -name 'study-atlas-????????T??????Z.tar' | sort)
for archive in "${archives[@]}"; do
  total=$(du -cb -- "${archives[@]}" | tail -n 1 | cut -f 1)
  (( total > 5 * 1024 * 1024 * 1024 || ${#archives[@]} > 7 )) || break
  rm -- "$archive"
  archives=("${archives[@]:1}")
done
printf 'Study Atlas backup %s (%s bytes)\n' "$bundle" "$(stat -c %s "$bundle")"
