# Study Atlas on the personal cloud server

## Share the student site

Share [https://130.210.70.114/](https://130.210.70.114/) for browser access from any public IPv4 address. Caddy redirects HTTP to HTTPS and renews the short-lived Let's Encrypt IP certificate automatically. TCP 80 is needed for certificate validation. TCP 443 serves the student site. Both rules are in the existing OCI security list and the VM's persistent IPv4 firewall. TCP 22 remains restricted in OCI to the operator's current public IP.

The public URL starts a separate browser profile from the localhost tunnel. Use the localhost URL below for study history already saved from that browser address. PostgreSQL and the OCR worker remain on the private Docker network.

Check the public link from outside the VM:

```sh
curl -fsS https://130.210.70.114/api/health
curl -sS -o /dev/null -w '%{http_code}\n' https://130.210.70.114/admin
```

Expect a ready response and a 404 for admin on port 443. If HTTPS fails while loopback still works, check the OCI web rules, the VM firewall, and `sudo journalctl -u caddy -n 100`. The VM runs Caddy from the official stable package repository. [Caddy installation](https://caddyserver.com/docs/install) · [Let's Encrypt IP certificates](https://letsencrypt.org/2026/01/15/6day-and-ip-general-availability)

## Share the admin console

Open [Admin](https://130.210.70.114:8443/admin) or [Publication history](https://130.210.70.114:8443/admin/imports/publications) in a browser. Port 8443 is reachable without SSH. Study Atlas redirects signed-out visitors to its own sign-in page.

The `owner` account can add or revoke individual admin accounts under **Manage access**. Each admin signs in with their own account. After a deployment, check that a signed-out browser reaches `/admin-login` and that protected import files remain inaccessible until sign-in.

## Connect from the Mac

Open an SSH tunnel and leave the terminal connected:

```sh
key_dir="$HOME/Library/Application Support/Study Atlas OCI"
ssh -N -o ExitOnForwardFailure=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes \
  -o "UserKnownHostsFile=$key_dir/known_hosts" -i "$HOME/.ssh/study-atlas-oci" \
  -L 127.0.0.1:8080:127.0.0.1:8080 -L 127.0.0.1:3200:127.0.0.1:3200 ubuntu@130.210.70.114
```

- Student site — [127.0.0.1:8080](http://127.0.0.1:8080/)
- Admin console — [127.0.0.1:3200/admin](http://127.0.0.1:3200/admin)

SSH encrypts traffic between your Mac and the VM. Caddy keeps a separate loopback listener for tunneled student access. Both Next.js services bind to loopback. The admin service checks the Study Atlas session for protected pages and files. The student app has admin disabled.

### If the site stops opening on the Mac

1. Check `http://127.0.0.1:8080/api/health`. A refused local connection usually means the tunnel is closed. Try the SSH tunnel command above.
2. If SSH to port 22 times out while OCI shows the VM as `RUNNING`, compare your current public IPv4 with the source of the TCP/22 rule in the OCI security list named `study-atlas-ssh`. Changing Wi-Fi, using a hotspot or VPN, or an ISP address change can make the allowed address stale.
3. In OCI Console, open the security list in Mumbai and replace the old SSH ingress source with your current public IPv4 followed by `/32`. Keep the rule scoped to TCP port 22. Reconnect the tunnel and check both readiness endpoints.
4. For fewer interruptions, connect from a stable public IPv4 or use an existing trusted VPN with a fixed egress address and allow only that address.

## Service operations

Run on the VM:

```bash
cd /opt/personal-cloud/projects/study-atlas
dc() { sudo docker compose --env-file .env -f source/deploy/compose.yml "$@"; }
dc ps --all
dc logs --tail 100 student admin worker database
dc restart student admin worker
sudo /usr/local/libexec/personal-cloud/study-atlas-health
sudo journalctl -u study-atlas-health.service -u study-atlas-backup.service -n 100
```

The one-shot migration container exits successfully after running Drizzle migrations. A nonzero exit blocks dependent services. Project data lives in the `study-atlas_postgres_data` and `study-atlas_source_files` volumes. Keep both volumes when updating or rolling back.

Open **Admin → PDF imports → select a paper → Worker log** for recent processing stages, warnings, failures and retries. Times are shown in IST. After deploying the worker logging update, the container also emits JSON lines in UTC with the import ID, attempt and processing stage. For a single import, copy its UUID from the admin URL and run the following on the VM using the `dc` function above.

```bash
dc logs --no-log-prefix --since 24h worker | grep -F 'PASTE-IMPORT-UUID-HERE'
```

## Update a release

1. Run the test suite on the Mac and create a VM backup before changes.
2. Transfer a source-only archive over SSH into `/opt/personal-cloud/projects/study-atlas/source`. Exclude environment files, uploads, the database, `node_modules`, and build outputs.
3. Record the current image IDs or tag them for rollback. Rebuild with `dc build migrate worker`, then run `dc up -d --no-build --wait`. Check `dc ps --all` and both readiness endpoints.
4. If a release fails after a schema migration, assess whether the older image can use the migrated schema before rolling back. Use an isolated restore to verify recovery before restoring production data.

## Backups and monitoring

The local backup timer runs nightly at 03:15 IST. It briefly stops the admin and worker to keep the uploaded files consistent with the database snapshot, then restarts them. It keeps up to seven backups within a 5 GiB retention budget. The health timer checks both HTTP listeners, Docker health, and disk usage every 30 minutes.

```bash
sudo systemctl start study-atlas-backup.service
sudo systemctl list-timers 'study-atlas-*'
sudo ls -lh /opt/personal-cloud/backups
```

To copy a backup to the Mac, use the verified SSH options above without the forwarding flags. Stream `sudo cat /opt/personal-cloud/backups/<backup-file>.tar` to a local file with owner-only permissions.

For recovery, extract the bundle into a private temporary directory. Run `sha256sum -c SHA256SUMS` on the VM to check the custom PostgreSQL dump and uploaded-file archive. Restore the dump with `pg_restore --single-transaction --exit-on-error --no-owner --no-privileges` into an empty PostgreSQL database. Restore `files.tar.gz` into a fresh project volume and set file ownership to UID/GID 1000. Compare question, attempt, bookmark, and import counts and verify access to a known file. Restore into a separate Compose project first.

## Add another project or a domain

Give each project its own directory under `/opt/personal-cloud/projects`, Compose project name, private network, data volumes, and unused loopback port. Keep the Caddy configuration under `/opt/personal-cloud/infrastructure/reverse-proxy`. The public student and admin sites share the existing public IPv4 certificate and use separate HTTPS ports. Both app backends listen on loopback.

The existing daily OCI financial check and the scheduled 29 November recheck run separately from deployment. [Oracle Always Free resources](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm)

## Release verification on 28 November 2026 IST

- PostgreSQL restored 100 published questions, 251 drafts, 5 imports, 159 attempts, and 27 bookmarks. The upload manifest and database counts matched after restarting Docker. Systemd and Docker restart policies restored all four running services.
- The initial 59.8 MiB backup restored into an isolated Compose project. Counts matched and the restored files had a byte-identical manifest.
- Browser checks covered admin publishing, detailed answers and source images, fresh scanned PDF OCR, practice and revision, supported question formats, and mobile accessibility. All 14 selected scenarios passed after updating the scanned fixture check to accept legacy answer-key filenames and force a new upload in the isolated database.
- On the VM, Caddy loopback responses measured 20.9 ms homepage median and 97.1 ms p95 over 10 requests. Question search measured 45.7 ms median and 73.1 ms p95 over 20 requests on the 100-question dataset. These measurements exclude the SSH tunnel and browser rendering.
- A sampled OCR run peaked at about 80% of one CPU core and 110 MiB of worker memory. After deployment the VM had 10,863 MiB of available memory and 86 GiB of available disk space at measurement.
- OCI reported the attached boot volume as SKU `B91445` (Block Volume – Free) at SGD 0. The reported A1 CPU and memory rows also cost SGD 0 at the time of verification.

## Extended production audit on 28 November 2026 IST

- Verified 13 student and admin routes through the live SSH tunnel. Ran a disposable scanned-paper and answer-key import on the live OCR worker. It completed in 3.3 seconds, produced the expected table and OCR review flags, and was removed without publishing. Also verified paper selection, keyboard navigation, submission, and review deletion with an unanswered test.
- All 36 browser scenarios passed across the full run and targeted reruns on the isolated stack. They covered the student study flows, editorial operations, source PDF viewer, data exchange, supported question formats, access boundaries, accessibility, and visual snapshots. Automatic submission at timer expiry also passed in a separate check.
- All 54 Python extraction tests passed with the complete fixture set, and all 11 TypeScript unit tests passed. The ARM64 worker completed the full 50-question scan in 6 minutes 9 seconds on its existing CPU limit. Review verified nine tables and all 50 answer mappings.
- The initial failures came from repeated question numbers across papers, a test interacting with the departing page during navigation, and the large PDF fixture and timeout. The browser tests now scope matching to the intended paper and allow the large scanned case to finish. The production application image was unchanged.
