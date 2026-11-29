# Deploying Study Atlas updates to Oracle

Use this guide after changing the app on your Mac. Git captures the exact code you want to ship. You send that version over SSH and build the ARM64 images on your existing Oracle VM. PostgreSQL, uploaded PDFs, generated images, practice history, and server secrets stay on the VM.

## Where everything lives

- **Mac project** `~/Desktop/Question Bank`
- **Oracle host** `ubuntu@130.210.70.114`
- **VM project** `/opt/personal-cloud/projects/study-atlas`
- **Live source** `/opt/personal-cloud/projects/study-atlas/source`
- **Compose file** `source/deploy/compose.yml` inside the VM project
- **Production credentials** `.env` inside the VM project, outside the source folder
- **Persistent data** Docker volumes `study-atlas_postgres_data` and `study-atlas_source_files`
- **Public student site** [https://130.210.70.114/](https://130.210.70.114/)
- **Student site through SSH** [http://127.0.0.1:8080/](http://127.0.0.1:8080/)
- **Password-protected admin** [https://130.210.70.114:8443/admin](https://130.210.70.114:8443/admin)
- **Admin through SSH** [http://127.0.0.1:3200/admin](http://127.0.0.1:3200/admin)

Anyone with the public URL can open the student site. The admin HTTPS link opens Study Atlas sign-in for Owner and Admin accounts. The SSH tunnel remains available for student profiles saved at the localhost address. An ordinary app release uses your existing VM and needs only the SSH key. It requires no Git push, Oracle API credentials, or new cloud resources.

## 1. Test your changes on the Mac

Open Terminal and run:

```bash
cd "$HOME/Desktop/Question Bank"
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm build
```

If you changed the PDF parser, worker, or OCR behavior, run the existing extraction tests too. The command assumes the project's local Python environment has already been set up.

```bash
PYTHONPATH=worker .venv/bin/python -m pytest worker/tests -q
```

For a database schema change, run `pnpm db:generate` against your updated Drizzle schema, inspect the generated SQL, and test `pnpm db:migrate` on a local or isolated copy of the database. Include the migration SQL and the migration metadata in the release commit. For a migration that drops or renames data the running app still uses, make a separate release plan and test both the change and recovery on an isolated restore first.

## 2. Commit the exact version you want to deploy

Check what changed, then stage the files for this release.

```bash
git status --short
git diff
git add -- Dockerfile worker/Dockerfile deploy/compose.yml src/app/admin/layout.tsx
git add -p
git diff --cached --name-only
git diff --cached --check
git commit -m "Describe this Study Atlas release"
```

The explicit `git add` picks up the existing Oracle deployment changes, including the request-time admin layout that the production build needs. Review those paths before staging if you have edited them since the initial deployment. Use `git add -- path/to/file` for other new release files, such as components or migrations. `git add -p` lets you review changes in tracked files.

Check the staged file list before committing. Keep real `.env` files, SSH keys, database dumps, uploads, and local data out of Git. The release contains exactly what you committed. A local commit is enough even without a remote repository.

## 3. Send a source-only release to the VM

Run this on your **Mac** from the project root. It creates a new staging directory on the server and prints a release ID. Existing containers continue running during the upload.

```bash
bash <<'UPLOAD'
set -euo pipefail

cd "$HOME/Desktop/Question Bank"
key="$HOME/.ssh/study-atlas-oci"
known_hosts="$HOME/Library/Application Support/Study Atlas OCI/known_hosts"
release="$(date -u +%Y%m%dT%H%M%SZ)-$(git rev-parse --short=12 HEAD)"
host=ubuntu@130.210.70.114

git cat-file -e HEAD:deploy/compose.yml
git cat-file -e HEAD:Dockerfile
git cat-file -e HEAD:worker/Dockerfile

ssh -i "$key" -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes \
  -o "UserKnownHostsFile=$known_hosts" "$host" \
  "umask 077; mkdir -p /opt/personal-cloud/projects/study-atlas/releases; \
   mkdir /opt/personal-cloud/projects/study-atlas/releases/$release"

git archive --format=tar.gz HEAD |
  ssh -i "$key" -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes \
    -o "UserKnownHostsFile=$known_hosts" "$host" \
    "umask 077; mkdir /opt/personal-cloud/projects/study-atlas/releases/$release/source; \
     tar -xzf - -C /opt/personal-cloud/projects/study-atlas/releases/$release/source"

printf 'Release ID: %s\n' "$release"
UPLOAD
```

Keep the printed release ID. If the transfer fails before the release ID is printed, rerun the block to create a new staging directory. You can run `git status --short` to see which local files are still outside the release.

## 4. Connect to the VM

Run on your **Mac**. The steps after this one run in the SSH session unless otherwise marked.

```bash
key_dir="$HOME/Library/Application Support/Study Atlas OCI"
ssh -i "$HOME/.ssh/study-atlas-oci" \
  -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes \
  -o "UserKnownHostsFile=$key_dir/known_hosts" ubuntu@130.210.70.114
```

If SSH times out, check that your current internet connection is still allowed by the OCI SSH security rule. If the host key changes, verify the VM identity before editing your known-hosts file.

## 5. Build the new images and take a production backup

Run on the **VM**. Replace `PASTE_RELEASE_ID` with the ID from step 3. The script builds candidate images without replacing the running services. Then it runs and checks the existing local backup. The backup service briefly pauses the admin console and OCR worker while it takes a consistent snapshot.

```bash
release=PASTE_RELEASE_ID
bash -s -- "$release" <<'PREPARE'
set -euo pipefail

release=$1
[[ "$release" =~ ^[0-9]{8}T[0-9]{6}Z-[0-9a-f]{12,}$ ]]
project=/opt/personal-cloud/projects/study-atlas
slot="$project/releases/$release"
staged="$slot/source"
cd "$project"
test -f "$staged/deploy/compose.yml"
test -f "$project/.env"

df -h .
sudo docker compose --project-name study-atlas --env-file "$project/.env" \
  -f "$staged/deploy/compose.yml" config --quiet

sudo docker build -t "study-atlas-web:candidate-$release" "$staged"
sudo docker build -t "study-atlas-worker:candidate-$release" "$staged/worker"

started=$(date +%s)
sudo systemctl start study-atlas-backup.service
backup=$(sudo find /opt/personal-cloud/backups -maxdepth 1 -type f \
  -name 'study-atlas-*.tar' -print | sort | sed -n '$p')
test -n "$backup"
test "$(sudo stat -c %Y "$backup")" -ge "$started"
sudo tar -tf "$backup"
for member in database.dump files.tar.gz; do
  expected=$(sudo tar -xOf "$backup" SHA256SUMS | awk -v name="$member" '$2 == name {print $1}')
  actual=$(sudo tar -xOf "$backup" "$member" | sha256sum | awk '{print $1}')
  test -n "$expected"
  test "$actual" = "$expected"
done
printf '%s\n' "$backup" > "$slot/backup-path.txt"
printf 'Fresh production backup: %s\n' "$backup"
PREPARE
```

The backup archive should list `database.dump`, `files.tar.gz`, and `SHA256SUMS`. Preparation also checks both archived files against their recorded checksums. If either build or the backup fails, stop here and inspect the error. The running site still uses the previous images. Check the VM has enough free space for the new images and backup before retrying.

## 6. Switch production to the new release

Run on the **VM** with the same release ID. Choose a quiet moment if students are using the app or the admin is importing PDFs. The student, admin, and worker containers can restart briefly. The Compose project runs Drizzle migrations before the dependent services start.

For a routine release, preserve the existing Compose project name, persistent volume names, and loopback-only listeners. If you intentionally edited `deploy/compose.yml`, review its diff before this step. A change to the Caddyfile or installed systemd scripts is a separate infrastructure change and does not take effect from a source upload alone.

```bash
release=PASTE_RELEASE_ID
bash -s -- "$release" <<'PROMOTE'
set -euo pipefail

release=$1
[[ "$release" =~ ^[0-9]{8}T[0-9]{6}Z-[0-9a-f]{12,}$ ]]
project=/opt/personal-cloud/projects/study-atlas
slot="$project/releases/$release"
source="$project/source"
cd "$project"
test -s "$slot/backup-path.txt"
sudo test -s "$(cat "$slot/backup-path.txt")"
test -d "$slot/source"
test ! -e "$slot/previous-source"

dc() {
  sudo docker compose --project-name study-atlas --env-file "$project/.env" \
    -f "$source/deploy/compose.yml" "$@"
}

student_id=$(dc ps -q student)
worker_id=$(dc ps -q worker)
test -n "$student_id"
test -n "$worker_id"
old_web=$(sudo docker inspect --format '{{.Image}}' "$student_id")
old_worker=$(sudo docker inspect --format '{{.Image}}' "$worker_id")
sudo docker tag "$old_web" "study-atlas-web:previous-$release"
sudo docker tag "$old_worker" "study-atlas-worker:previous-$release"
sudo docker image inspect "study-atlas-web:candidate-$release" \
  "study-atlas-worker:candidate-$release" >/dev/null

mv -- "$source" "$slot/previous-source"
if ! mv -- "$slot/source" "$source"; then
  mv -- "$slot/previous-source" "$source"
  exit 1
fi

sudo docker tag "study-atlas-web:candidate-$release" study-atlas-web:production
sudo docker tag "study-atlas-worker:candidate-$release" study-atlas-worker:production
dc up -d --no-build --pull never --wait --wait-timeout 180
dc ps --all
PROMOTE
```

Expect `student`, `admin`, `worker`, and `database` to be healthy. The one-shot `migrate` service should show `Exited (0)`. Keep the release ID, previous image tags, and backup path until you are satisfied with the new version. Run one release at a time.

## 7. Verify the deployed version

Run on the **VM**:

```bash
curl -fsS http://127.0.0.1:8080/api/health
curl -fsS http://127.0.0.1:3200/api/health
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/admin
sudo /usr/local/libexec/personal-cloud/study-atlas-health
```

Both readiness URLs should return `{"status":"ready"}`. The student site’s admin URL should return `404`. Readiness alone doesn’t check the full import pipeline.

On the **Mac**, reuse any already-open tunnel. If it is closed, open a new terminal and leave this command running:

```bash
key_dir="$HOME/Library/Application Support/Study Atlas OCI"
ssh -N -o ExitOnForwardFailure=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes \
  -o "UserKnownHostsFile=$key_dir/known_hosts" -i "$HOME/.ssh/study-atlas-oci" \
  -L 127.0.0.1:8080:127.0.0.1:8080 -L 127.0.0.1:3200:127.0.0.1:3200 \
  ubuntu@130.210.70.114
```

- Open the [public student site](https://130.210.70.114/) and sign in to the [admin console](https://130.210.70.114:8443/admin) using a Study Atlas Owner or Admin account. The [localhost student site](http://127.0.0.1:8080/) is also available for study history already saved at that address.
- Refresh any tabs that were open during the release. Check the exact change you shipped and confirm that an existing question and import still load.
- If the release changed OCR or file handling, import a small disposable paper and answer key through the admin console, wait for Review, check the extraction, and delete the unpublished test import when finished.
- For destructive or bulk tests, use an isolated database and file volume.

## 8. If something fails

Run on the **VM**:

```bash
cd /opt/personal-cloud/projects/study-atlas
dc() { sudo docker compose --project-name study-atlas --env-file .env -f source/deploy/compose.yml "$@"; }
dc ps --all
dc logs --tail 120 migrate student admin worker database
sudo journalctl -u caddy -n 50 --no-pager
sudo journalctl -u study-atlas-backup.service -n 50 --no-pager
```

- **Build or backup failed before the switch** — Fix the error and rerun preparation. The old release can keep serving.
- **Migration failed** — Inspect the migration log and determine what committed before retrying or rolling back. Keep the existing volumes.
- **Site returns 502** — Check student container readiness and Caddy status. Compare the VM loopback test with the Mac tunnel test.
- **OCR seems stuck** — Check the worker log and the import’s current stage. A full 50-question scan took about six minutes in production testing.
- **Port already in use on the Mac** — An existing tunnel may already be listening. Check it with `curl -fsS http://127.0.0.1:8080/api/health` before opening a second one.

### Roll back a code-only or schema-compatible release

Use the ID of the release you just promoted. If its migrations changed the schema incompatibly, use the checked backup to rehearse a recovery in an isolated project before touching production data. Restoring the backup over production could discard changes made after the backup.

```bash
release=PASTE_RELEASE_ID
bash -s -- "$release" <<'ROLLBACK'
set -euo pipefail

release=$1
[[ "$release" =~ ^[0-9]{8}T[0-9]{6}Z-[0-9a-f]{12,}$ ]]
project=/opt/personal-cloud/projects/study-atlas
slot="$project/releases/$release"
cd "$project"
test -d "$slot/previous-source"
test ! -e "$slot/failed-source"
sudo docker image inspect "study-atlas-web:previous-$release" \
  "study-atlas-worker:previous-$release" >/dev/null

mv -- source "$slot/failed-source"
if ! mv -- "$slot/previous-source" source; then
  mv -- "$slot/failed-source" source
  exit 1
fi
sudo docker tag "study-atlas-web:previous-$release" study-atlas-web:production
sudo docker tag "study-atlas-worker:previous-$release" study-atlas-worker:production
sudo docker compose --project-name study-atlas --env-file .env \
  -f source/deploy/compose.yml up -d --no-build --pull never --wait --wait-timeout 180
ROLLBACK
```

Repeat the checks in step 7. Keep the failed source, logs, and backup so you can diagnose the problem. In routine updates and rollbacks, leave both named Docker data volumes in place. Avoid `docker compose down -v`, which removes Compose-managed volumes.

## Code updates and data updates

A code deployment ships files and migrations. Use the production admin console over SSH to import and publish content on the Oracle site. Changes you make in the local admin console, such as newly published questions, are stored in your Mac’s separate database and file store. To move that content, use the app’s supported export/import flows and verify any source PDFs and explanation images separately. A full database and file migration is a separate operation that must account for existing production records.

## Import this guide into Notion

In Notion, go to **Settings → Import → Text & Markdown** and select `ORACLE-DEPLOYMENT-GUIDE.md`. Headings, lists, and code blocks import as standard Markdown. [Notion import help](https://www.notion.com/help/import-data-into-notion)
