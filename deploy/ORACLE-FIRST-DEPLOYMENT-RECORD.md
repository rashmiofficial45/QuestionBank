# 🚀 Study Atlas on Oracle Cloud — First Deployment Record

> **What this page records**
> The steps actually performed to take Study Atlas from the Mac to the existing Oracle VM on **27–28 November 2026 IST**. It includes the setup decisions, the problems encountered, and the evidence that the deployed app worked. For instructions on shipping future changes, use the separate `ORACLE-DEPLOYMENT-GUIDE.md`.

## 📍 Deployment at a glance

- **Server** `personal-cloud-server`, Oracle Cloud, India West (Mumbai), AD-1.
- **Allocation** Ampere A1 ARM64, 2 OCPUs, 12 GB configured RAM, 100 GB Balanced boot volume at 10 VPU/GB.
- **Access** SSH from the authorized source address. Student and admin sites are available through the SSH tunnel.
- **Go-live** Both application readiness endpoints returned healthy at about **5:50 AM IST on 28 November 2026**.
- **Stack** Caddy, separate Next.js student and admin processes, PostgreSQL 18, and a Python/Tesseract worker, managed with Docker Compose.

## 1. 🔑 Set up access on the Mac

1. Inspected the Study Atlas repository and the existing deployment files. Identified the major components and confirmed that PostgreSQL and uploaded documents both needed persistent storage.
2. Generated a dedicated Ed25519 SSH key pair at `~/.ssh/study-atlas-oci`. Verified owner-only permissions and gave you the public key for the VM.
3. Installed the OCI CLI through Homebrew and generated a separate RSA API signing key in `~/.oci`. The SSH key was used for Linux access. The RSA key was used for authenticated OCI API calls.
4. After you registered the API public key in Oracle Console, configured the `STUDY_ATLAS` profile in `~/.oci/config`, using an absolute path to the signing key. Verified the registered fingerprint, set the configuration and private key to mode `600`, and authenticated against live OCI APIs.
5. Confirmed that `ap-mumbai-1` was the tenancy’s home region and that AD-1 was available as a deployment target.

## 2. 🌐 Create the private access boundary and obtain the VM

1. Inventoried existing instances, boot and block volumes, network resources, and service limits. No existing VCN, public subnet, or study VM was available to reuse.
2. Created `study-atlas-vcn`, the regional public subnet `study-atlas-public`, an enabled internet gateway, a route table with an IPv4 default route, and an SSH security list. Restricted inbound TCP port 22 to your Mac connection’s public IPv4 address at that time.
3. Installed a macOS LaunchAgent for the initial request of **1 OCPU, 6 GB RAM, and a 50 GB Balanced boot volume**. The first real request reached Oracle and returned `Out of host capacity`. The 15-minute job was then active.
4. When you requested one larger personal server, stopped and unloaded the 15-minute scheduler, checked OCI for an in-flight or created instance, and preserved the prior logs, SSH access, and network.
5. Updated the target to a single `personal-cloud-server` with **2 OCPUs, 12 GB RAM, and a 100 GB Balanced encrypted boot volume**. Used the Ubuntu 24.04 ARM64 platform image, on-demand capacity, automatic fault-domain placement, an ephemeral public IPv4 address, and the existing subnet and SSH public key.
6. Changed the retry interval to **five minutes plus up to 30 seconds of jitter**. Added checks for duplicates and free-tier headroom, idempotency and reconciliation after uncertain responses, and backoff for throttling. Tested those branches before activating the new scheduler.
7. Made the first larger-VM request immediately. Oracle continued reporting insufficient capacity until **attempt 49**, when it allocated the VM at **1:44 AM IST on 28 November**. Recorded the instance and connection details, stopped creation attempts, and checked that the scheduler unloaded after verification.
8. Verified that exactly one target instance reached `RUNNING`, then connected over SSH and confirmed Ubuntu 24.04 ARM64 at about **1:49 AM IST**.

## 3. 💳 Verify the server and the financial boundary

1. Queried the OCI control plane for the actual shape, boot volume, encryption, networking, and lifecycle state, then inspected the OS over SSH.
2. Measured two ARM Neoverse-N1 logical CPUs, 11,927 MiB of usable RAM, and a 96 GiB ext4 root filesystem with about 94 GiB available before deployment. The root partition already occupied nearly the whole 100 GB disk, so filesystem expansion was unnecessary.
3. Checked that the OCI account was on **Free Trial**. Compared the configured resources with the published Always Free limits. One 2-OCPU, 12 GB VM running for an entire 31-day month uses **1,488 OCPU-hours and 8,928 GB-hours**. The single 100 GB boot volume used half of the 200 GB free storage allocation.
4. Paused server changes under your original billing gate while Cost and Usage records were empty. Scheduled read-only financial monitoring and a separate billing recheck. Resumed only after you explicitly authorized software installation and deployment on the existing VM while billing verification continued separately.
5. When OCI posted resource-level metering, matched the exact boot volume to **Block Volume – Free** (`B91445`). The reported CPU, RAM, and boot-volume rows each cost **SGD 0**. A later trial-meter check also showed zero cost for the posted entries, including outbound data.
6. Preserved the account type, existing VM, boot volume, and its performance setting throughout the application deployment.

## 4. 🛡️ Prepare and harden Ubuntu

1. Inspected the existing services, listening ports, SSH settings, Oracle host firewall, disk space, memory, and time synchronization.
2. Applied Ubuntu package and security updates. Kept the Oracle ingress restriction and the host firewall’s inbound rejection rule in place.
3. Enforced SSH public-key access for `ubuntu`, disabled password and direct root login, validated the SSH configuration, and verified a separate SSH connection after the reload.
4. Enabled fail2ban for SSH, kept automatic security updates and log rotation active, set the time zone to `Asia/Kolkata`, and rechecked NTP synchronization.
5. Installed Docker Engine **29.10.1**, Docker Compose **5.8.1**, and Caddy. Enabled Docker at boot and set its local logging driver to rotate logs.
6. Created the reusable directory layout containing `projects`, `infrastructure`, `backups`, and `documentation` under `/opt/personal-cloud`. The Study Atlas project has its own Compose configuration, networks, and volumes.

## 5. 📦 Prepare the production images and snapshot your data

1. Reviewed the Next.js build, PostgreSQL connection, Drizzle migrations, worker queue, Python dependencies, PDF/OCR pipeline, and source PDF route.
2. Kept the existing application and its UI. Prepared separate student and admin web containers using the same ARM64 Next.js image, a PostgreSQL container, a one-shot migration container, and a separate Python/Tesseract container.
3. Used two separate Docker volumes for the database and uploaded files. Configured health checks, restart policies, resource limits, and one OCR worker with a CPU cap and constrained OCR threading.
4. Temporarily started the Mac’s existing PostgreSQL cluster for the export. Counted the original records, made a custom-format `pg_dump`, and archived the uploads separately. Shut down the local database process started for the export.
5. Transferred the source archive and the two data snapshots to the VM over SSH. Excluded local credentials, dependency folders, and build output from the source transfer. Verified checksums for the transferred database dump and upload archive.
6. Created fresh production database credentials on the VM. Stored them in the project’s `.env` outside the source directory, with mode `600`.
7. Built the ARM64 images directly on the VM with the existing Node, Python, and dependency versions.

### Build and startup issues I resolved

- The worker’s Dockerfile omitted `layout_cache.py` and `detailed_answers.py`, which its parser imports. I added both to the image.
- The first web image build tried to query PostgreSQL while prerendering admin pages. I made the admin layout render at request time. The next ARM64 build passed prerendering and TypeScript checking without requiring database credentials at build time.
- The copied source files were too restricted for the non-root runtime users. I set ownership in the image build and made the Next.js build output writable by the runtime user where needed.
- The container’s `pnpm exec` tried to modify the installed dependency tree at startup. I configured production Compose to run the compiled Next.js app directly with Node. The web services then started under the non-root user.

## 6. 🗄️ Restore production data and start the stack

1. Started PostgreSQL 18 on the VM’s internal Docker network. Verified it was healthy and the target database had no existing Study Atlas tables before restoring.
2. Restored the database dump in a single transaction with errors set to stop the restore. Extracted the uploads into the separate source-files volume and set their ownership for the app and OCR worker.
3. Compared the restored counts with the Mac snapshot:

- **100** published questions
- **251** drafts
- **5** PDF imports
- **159** saved attempts
- **27** bookmarks

4. Ran the Drizzle migration service. It exited successfully. Started the student, admin, and OCR worker services after the database and migration dependencies were ready.
5. Verified all four long-running services were healthy and that PostgreSQL had no published host port.

## 7. 🔒 Route student and admin access through SSH

1. Configured Caddy on the VM to bind to **`127.0.0.1:8080`** and proxy the student app on loopback port **3100**. Disabled admin capabilities in the student instance and added an explicit Caddy rule denying its admin routes.
2. Bound the separate private admin app to **`127.0.0.1:3200`**. The app’s admin console has no application login, so loopback and SSH access provide its access boundary.
3. Opened the SSH tunnel from the Mac and verified both readiness endpoints and pages.
4. Verified that a student-facing request for an admin page or original PDF received **404**. The authorized admin listener could open the original PDF.
5. Kept the web listeners private. The deployment used SSH encryption between the Mac and VM. A public domain and public HTTPS were outside the completed setup.

- **Student** [http://127.0.0.1:8080/](http://127.0.0.1:8080/)
- **Admin** [http://127.0.0.1:3200/admin](http://127.0.0.1:3200/admin)

These URLs require the SSH tunnel to be open on your Mac.

## 8. 💾 Set up and verify backups and monitoring

1. Installed a local backup service for the PostgreSQL dump and uploaded-file archive. Added checksums, disk-space checks, and retention of up to seven backups within a 5 GiB total budget.
2. Enabled the nightly backup timer at **3:15 AM IST** and a health timer every **30 minutes**. Health checks cover both web listeners, Docker container health, and host resources.
3. Created the first **59.8 MiB** backup and verified it by restoring to a separate Compose project with its own database and upload volumes. The restored record counts matched, and the uploaded-file manifest matched byte for byte.
4. Restarted Docker, watched the four production services recover, and compared database counts and upload hashes again. That exercised Docker service recovery. A full VM reboot was outside the test.
5. Saved the operational documentation on the VM at `/opt/personal-cloud/documentation/study-atlas.md` and kept the separate OCI account and billing monitors running.

## 9. ✅ Test the release and measure the result

1. Ran the initial browser checks on an isolated restore, including PDF ingestion, publication, grading, question formats, mobile accessibility, and persistence.
2. Measured warm loopback responses through Caddy on the VM. The homepage took **20.9 ms median** and **97.1 ms p95** across 10 requests. Search took **45.7 ms median** and **73.1 ms p95** across 20 requests on the 100-question database. These measurements excluded the SSH tunnel and browser rendering.
3. Measured **10,863 MiB of available RAM** and **86 GiB of available disk space** after deployment. The sampled small OCR job peaked at about **80% of one CPU core** and **110 MiB of worker memory**.
4. During the later production audit, checked **13 live student and admin routes** and ran a disposable scanned import through the actual production worker. It completed in **3.3 seconds**, recovered the expected table, and showed the expected OCR review flags. Removed the unpublished test import afterward.
5. Completed **36 browser scenarios** across the full run and targeted reruns, alongside **54 Python extraction tests** and **11 TypeScript unit tests**. A fully scanned 50-question paper took **6 minutes 9 seconds** on the worker. Verified **all 50 answer mappings** and **nine structured tables**.
6. Corrected test setup issues involving duplicate question numbers, browser navigation timing, and the large OCR fixture. The production image remained unchanged during that later audit. Removed the disposable test stack and rechecked the live services and queue.

## 📚 Related files

- `deploy/OPERATIONS.md` — connection command, service checks, backup and recovery, and measured results.
- `deploy/ORACLE-DEPLOYMENT-GUIDE.md` — detailed instructions for deploying a new local revision.
- `tasks/oracle-host-verification.md` — initial host inspection and billing verification.
- `~/Library/Application Support/Study Atlas OCI/state.json` and `retry.log` — allocation evidence and provisioning history on the Mac.

To add this page to Notion, import this Markdown file with **Settings → Import → Text & Markdown**.
