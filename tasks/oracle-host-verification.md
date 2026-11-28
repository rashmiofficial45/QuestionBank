# Personal cloud server verification

## Verified on 28 November 2026 IST

Oracle allocated `personal-cloud-server` on attempt 49. The provisioning LaunchAgent has unloaded. The instance is running in Mumbai AD-1 and accepts the existing Study Atlas SSH key.

| Item | Observed |
| --- | --- |
| OCI shape | `VM.Standard.A1.Flex`, 2 OCPUs, 12 GB configured RAM |
| OS and CPU | Ubuntu 24.04.5 LTS, kernel `6.17.0-1020-oracle`, two logical ARM Neoverse-N1 CPUs |
| OS memory | 11,927 MiB total, 11,365 MiB available, no swap |
| Boot storage | 100 GB allocated, 99 GiB root partition, 96 GiB ext4 filesystem, 94 GiB available |
| Boot performance | Balanced at 10 VPU/GB, auto-tuning off, in-transit encryption enabled |
| Networking | Ephemeral public IPv4 `130.210.70.114`, private IPv4 `10.42.1.164` |
| Baseline utilization | Load average 0.00, 0.06, 0.09 and one idle CPU sample at 100% idle |
| Time | Synchronized with NTP, system timezone still UTC |

The root partition already spans nearly the entire drive. No expansion was needed.

## Connect from the Mac

```sh
oci_dir="$HOME/Library/Application Support/Study Atlas OCI"
ssh -F /dev/null -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes \
  -o "UserKnownHostsFile=$oci_dir/known_hosts" \
  -i "$HOME/.ssh/study-atlas-oci" ubuntu@130.210.70.114
```

OCI only allows SSH from the authorized source IPv4. The instance OCID and prior attempts are recorded in `state.json` and `retry.log` in the same local directory.

## Financial gate

- OCI reports `FREE_TRIAL`, with the subscription ending on 27 December IST. A 31-day month at the allocated size uses 1,488 OCPU-hours and 8,928 GB-hours, below Oracle’s published 1,500 and 9,000 allowances. Ubuntu is a free platform image. [Oracle Always Free resources](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm)
- OCI reports 100 GB used and 100 GB remaining in the Always Free storage allocation. Direct inventory found one boot volume and zero additional block volumes. The VCN does not carry a separate creation fee, and the public address is ephemeral. [Oracle VCN FAQ](https://www.oracle.com/cloud/networking/virtual-cloud-network/faq/)
- Both Cost and Usage summaries returned no records yet. Verify whether the Balanced boot volume generates any usage at a nonzero rate or draws trial credits. Oracle publishes paid Balanced performance pricing and says cost reports can be delayed by up to 24 hours. Review the storage line items in **Billing & Cost Management → Cost Analysis** once data appears. Read the trial terms in the console for any exception to standard Always Free retention. [Oracle price list](https://www.oracle.com/cloud/price-list/) · [Cost reports](https://docs.oracle.com/en-us/iaas/Content/Billing/Concepts/costusagereportsoverview.htm) · [Free Tier FAQ](https://www.oracle.com/cloud/free/faq/)

The Codex automation **OCI Always Free verification** checks the account, inventory, usage, and published policy daily. It only reads OCI. Server changes and deployment are paused until the financial gate is verified.

At the follow-up on 28 November at 03:38 IST, OCI still reported `FREE_TRIAL` and `FREE_AND_TRIAL`. The resource-level BootVolume API confirmed the 100 GB Balanced configuration and exposed no explicit Always Free classification field. Both resource-grouped billing summaries were still empty. Separate trial-credit queries did not return a balance. The daily automation is active, and a separate read-only billing recheck is scheduled for 29 November at 02:15 IST.

Later on 28 November, after deployment was authorized independently of billing, Oracle published resource-level metering. The boot volume appeared under **Block Volume – Free** (SKU `B91445`) at SGD 0. A1 CPU and RAM also appeared at SGD 0. Both scheduled checks remain active.

For the deployed app, see [Study Atlas operations](../deploy/OPERATIONS.md).

## Deployment preflight

The repository contains a production Next.js build, PostgreSQL 18, Drizzle migrations, and a Python/Tesseract PDF worker. The worker image copy list needs to include `layout_cache.py` and `detailed_answers.py`, which its parser imports. This must be verified in an ARM64 build.

Admin access is unauthenticated in the application. Keep it on a loopback-only listener reached over SSH. If a public domain is configured, use a separate student listener with `ENABLE_PRIVATE_ADMIN=0` and `STUDY_COOKIE_SECURE=1` behind HTTPS. Preserve the database and uploaded files as separate persistent volumes and verify a restore before opening the site.
