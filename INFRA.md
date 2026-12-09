# s3-live-monitor — Infrastructure Reference (CANONICAL)

> **AI assistants: read this file FIRST when asked to log in to the VM, check the
> dashboard, deploy, or touch anything in GCP.** Do not guess project/zone/bucket
> names — they are all listed below. This file is the single source of truth; if a
> script default disagrees with it, this file wins (and the script is a bug — fix it).

## 1. The dashboard VM (where the app runs)

| Item | Value |
|------|-------|
| VM name | `s3lm-budget` |
| **GCP project** | `project-9641a7b9-3759-4c98-9b8` |
| Project display name | **S3 Live Monitor** |
| **Current billing account** | `01D42C-5BB8A5-0CD6DA`, administered by `jk5391775@gmail.com` (linked 2026-11-25; billing enabled) |
| Operator account | **`jk5391775@gmail.com`**: Project Editor, Project Billing Manager and Project IAM Admin; old account `v2660228@gmail.com` no longer has access to this project, VM or bucket |
| Organization | **`organizations/580417351522` (`jk5391775-org`)**; project moved 2026-11-25 without copying resources |
| Zone | `asia-south1-a` |
| Machine / disk | `t2d-standard-8` (8 vCPU, 32 GB) · 100 GB boot disk (~57% used at resize trial) |
| External IP | `8.231.108.145` (reserved static address `s3lm-budget-ip`; re-check before connecting) |
| Dashboard URL | `http://8.231.108.145/` (re-check IP first) — bucket 1 `bx-s3-dev-001` |
| Bucket-2 dashboard | `http://8.231.108.145:81/` — `bxs3dev001` (690K keys, deposit/withdrawal slips) |
| Bucket-3 dashboard | `http://8.231.108.145:82/` — `tw-artifacts-center` (10K keys, QR/proofs/brand themes) |
| Bucket-4 dashboard | `http://8.231.108.145:83/` — `bx-s3-dev-002` (**hidden in Sources switcher since 2026-12-09**: 100% key-subset of b1, zero unique keys — see changelog; direct :83 links and the GCS mirror are preserved) |
| Bucket-5 dashboard | `http://8.231.108.145:84/` — `payment-static` (added 2026-12-09, ap-south-1 Django admin static; lean: OCR off, 2G cap) |
| Bucket-6 dashboard | `http://8.231.108.145:85/` — `payment-api` (added 2026-12-09, us-east-1; single-object bucket at probe) |
| Bucket-7 dashboard | `http://8.231.108.145:86/` — `games-assets` (added 2026-12-09, ap-southeast-1 casino banner/cover/icon art; 188 keys/39 MB at census) |
| Firewall | `allow-s3lm-extra-dashboards` (tcp:81,82,83,84,85,86, 0.0.0.0/0) + `default-allow-http` (tcp:80). **Verified/updated 2026-12-09** with the dedicated operator config: `CLOUDSDK_CONFIG=~/.config/gcloud-s3lm ~/google-cloud-sdk/bin/gcloud --account=jk5391775@gmail.com compute firewall-rules update allow-s3lm-extra-dashboards --project=project-9641a7b9-3759-4c98-9b8 --allow=tcp:81,tcp:82,tcp:83,tcp:84,tcp:85,tcp:86`. Do NOT use the default `~/.config/gcloud` identity (`jk5391775@gmail.com` is not logged in there — that is what produced the earlier false "lacks compute.firewalls.get" result) |
| Health endpoint | `http://<IP>[:port]/api/healthz` (public, no auth) |
| App dir on VM | `/opt/s3lm/s3-live-monitor` (git clone of this repo, branch `main`) |
| Containers | Seven dashboards `s3lm[-b2/-b3/-b4/-b5/-b6/-b7]` (:80–86), seven workers `s3sync[-b2/-b3/-b4/-b5/-b6/-b7]`, plus `bucketwatch` (LIST-only watchlist metadata monitor → `s3-mirror-watch/status.json` in evidence GCS, hourly; never downloads objects) |
| Dashboard auth | SINGLE shared key (2026-09-20, extended to b5/b6 2026-12-09): all seven dashboards (`s3lm`, `s3lm-b2`…`s3lm-b7`) accept the primary key — read it via `docker exec s3lm cat /root/.local/share/s3-live-monitor/access-token.txt` **on the VM**. (b2–b6 token files in their volumes were overwritten with the primary key; volumes persist across deploys so it survives redeploys. To rotate: write new key to all seven files + restart the dashboards. Sync workers share the same volume file and reload it by mtime — no sync restart needed.) Every `/api` route except `/api/healthz` needs `Authorization: Bearer <key>` |
| Watchdog | `/usr/local/bin/s3lm-watchdog.sh` via cron `/etc/cron.d/s3lm-watchdog` (restarts `s3lm` only after 3 consecutive failed checks; logs to syslog as `s3lm-watchdog`) |

## 2. SSH — copy-paste (ALWAYS pass `--project` and `--zone`)

```bash
# Interactive login
gcloud --account=jk5391775@gmail.com compute ssh s3lm-budget \
  --project=project-9641a7b9-3759-4c98-9b8 \
  --zone=asia-south1-a

# One-shot command (non-interactive — use this from agent shells)
gcloud --account=jk5391775@gmail.com compute ssh s3lm-budget \
  --project=project-9641a7b9-3759-4c98-9b8 \
  --zone=asia-south1-a --quiet \
  --command="sudo docker ps --format 'table {{.Names}}\t{{.Status}}'"
```

Every operator `gcloud` command must select `--account=jk5391775@gmail.com` and
the existing project explicitly. VM commands also need `--zone=asia-south1-a`.
The new account's empty `project-dc93abcc-b650-4c9e-880` is not the app project.
In Console, select **jk5391775-org → S3 Live Monitor**.

Deploy, bootstrap and ship use shared defaults in `deploy/gcp-config.sh` and
verify the billing account and organization before making changes. Run
`./deploy/deploy.sh --check` for read-only verification. They prefer the native
SDK at `~/google-cloud-sdk/bin/gcloud` when available and the dedicated
`~/.config/gcloud-s3lm` login when present; this avoids the Windows SDK/WSL
interop issue without changing other apps' gcloud configurations. Override with
`GCLOUD_BIN` and `GCP_CLOUDSDK_CONFIG` when needed. Never commit credentials.

## 3. Buckets / data sources (where evidence comes from)

| Item | Value |
|------|-------|
| **GCS evidence bucket** | `cbtf-case-evidence-518405669914` |
| Mirror prefix b1 (`bx-s3-dev-001`) | `gs://cbtf-case-evidence-518405669914/s3-mirror/` + status `s3-mirror-sync/` |
| Mirror prefix b2 (`bxs3dev001`) | `gs://…/s3-mirror-bxs3dev001/` + status `s3-mirror-bxs3dev001-sync/` |
| Mirror prefix b3 (`tw-artifacts-center`) | `gs://…/s3-mirror-tw-artifacts/` + status `s3-mirror-tw-artifacts-sync/` |
| Upstream public S3 buckets | `https://bx-s3-dev-001.s3.ap-southeast-1.amazonaws.com` · `https://bxs3dev001.s3.ap-southeast-1.amazonaws.com` · `https://tw-artifacts-center.s3.ap-southeast-1.amazonaws.com` |
| State DBs on VM | `s3lm-data` → `manifest.db` (b1) · `s3lm-data-b2` (b2) · `s3lm-data-b3` (b3); sync state `s3sync-state[-b2/-b3]` |

Defaults live in `docker-compose.yml` (`S3LM_GCS_BUCKET`, `S3SYNC_GCS_BUCKET`) and
`backend/config.py`. The VM uses compose defaults (no `.env` overrides on the VM).

> **2026-12-02 upstream source status:** b1 (`bx-s3-dev-001`) and b3
> (`tw-artifacts-center`) still allow anonymous listing. b2 (`bxs3dev001`)
> returns **403 AccessDenied for ListBucket** (direct GetObject still works),
> and b4 (`bx-s3-dev-002`) returns **403 for all anonymous requests**. Both
> stopped syncing around **2026-11-13 03:35 UTC**. These are third-party buckets
> we do not own; the GCS mirrors below are the preserved evidentiary copy and
> all four dashboards continue to serve them. The UI reports
> `UPSTREAM S3 FORBIDDEN (403)` on b2/b4.

> ⚠️ `S3LM_PUBLIC_URL` (default `http://8.231.108.145`, set in compose) is baked
> into officer-verifiable exhibit links in CSV exports. If the VM is ever
> recreated with a **new external IP**, update `S3LM_PUBLIC_URL` and redeploy —
> otherwise exhibits link to a dead address.

## 4. Deploy (after ANY code change)

```bash
cd s3-live-monitor
./deploy/ship.sh "what changed"   # commit → push → VM: git pull + cached rebuild + health check
./deploy/ship.sh --vm s3lm-budget "msg"  # explicit VM (same default)
```

Rules: fix locally → run `pytest` (all tests must pass) → `ship.sh` → verify
`http://<IP>/api/healthz` is 200 (and :81–:86) and `docker ps` shows all fourteen dashboard/sync containers healthy (+bucketwatch).
Never edit code directly on the VM — the next deploy (`git reset --hard`) wipes it.

## 5. Quick triage cheat-sheet (on the VM)

```bash
sudo docker ps --format 'table {{.Names}}\t{{.Status}}'   # 14 dashboard/sync containers healthy (+bucketwatch)
curl -s -m 10 http://127.0.0.1/api/healthz && echo         # :80 (b1)
curl -s -m 10 http://127.0.0.1:81/api/healthz && echo      # :81 (b2)
curl -s -m 10 http://127.0.0.1:82/api/healthz && echo      # :82 (b3)
curl -s -m 10 http://127.0.0.1:83/api/healthz && echo      # :83 (b4)
curl -s -m 10 http://127.0.0.1:84/api/healthz && echo      # :84 (b5 payment-static)
curl -s -m 10 http://127.0.0.1:85/api/healthz && echo      # :85 (b6 payment-api)
curl -s -m 10 http://127.0.0.1:86/api/healthz && echo      # :86 (b7 games-assets)
grep 's3lm-watchdog' /var/log/syslog | tail -n 5           # watchdog restarts
sudo docker logs --since 10m s3lm 2>&1 | tail -n 30        # app logs
sudo docker logs --since 10m s3sync 2>&1 | tail -n 30      # mirror-worker logs
sudo docker logs --since 10m s3sync-b2 2>&1 | tail -n 30   # b2 mirror logs
sudo docker logs --since 10m s3sync-b3 2>&1 | tail -n 30   # b3 mirror logs
sudo docker logs --since 10m s3sync-b4 2>&1 | tail -n 30   # b4 mirror logs
```

## 6. Change log (keep this updated when infra moves)

- 2026-12-09, **b7 `games-assets` added (:86)** + vendor-APK deep mining
  (`intelligence/analysis/CASE-2026-CBTF/bucket-deep-extract-2026-12-09/`):
  lean `s3lm-b7`/`s3sync-b7` (OCR off, 2G/600M), mirror
  `s3-mirror-games-assets/`, PEERS now [80,81,82,84,85,86] on all dashboards,
  firewall tcp:86 added, b7 token synced to the shared key on first deploy.
  APK mining (guide 05/16 §10): all **99 vendor-store APKs downloaded**
  (`intelligence/artifacts/vendor-apk-store-2026-12-09/`), DEX+bundle scanned —
  **28 new tenant APKs since Oct + `reddy66` rebuilt 2026-11-17**, every one
  signed by the same bulk Android-Debug cert `FA:C6:17:45:…` (no new identity
  cert), `api.b2cadmin.vip` + `/api/business/app-domain` in **99/99**, and
  **zero** hits for gc-seo-bucket/S3-host refs/AKIA/AIza/wallets/t.me/wa.me/wss
  (email-regex hits are protobuf class-name noise). Live `business.json`
  census (367 files, 365 folders): 67 new folder names vs Oct (alias domains +
  `404reddyanna` B2B sub-tenants), 78 distinct owner-WhatsApp values, 36
  Telegram, 0 emails.

- 2026-12-09, watchlist deep census (`intelligence/analysis/CASE-2026-CBTF/bucket-deep-census-2026-12-09/`): anonymous metadata census of the
  not-mirrored watchlist — `bookie` (37 keys, all 2008 legacy gambling-software
  zips), `mongo-s3` (7 keys, researcher canaries incl. probes uploaded
  2026-12-09), `lotus-db` (235 MTG-log CSVs, 2019), `exchange-docs` (465 Pinax
  docs, 2018) all dismissed as unrelated/legacy; `logs-s3` (878 keys, list-only,
  bodies 403, still written 2026-12-08) and the private five (`gc-seo-bucket`,
  `exchange-kyc`, `vpag`, `temp-uploads-live`, `agent-logs-s3` — HEAD 403 +
  region confirmed) remain Tier-3 AWS-legal targets. `chats` (1,143 keys),
  `wallet-images` (202 keys, KYC subset + today's researcher probes),
  `notificationss3`, `whitelabel-s3` (650 keys, frozen since 2025-01-28) stay
  **unmirrored** (PII; prior IO gate). Only clean new mirror candidate:
  `games-assets` (188 keys/39 MB casino art, updated 2026-11-05) — IO decision.
  Vendor APK store re-census from live b3 `business.json` (367 files): same 99
  store URLs as the 2026-12-09 inventory, 0 new; all 99 now resolve HTTP 200.
- 2026-12-09, duplicate audit (all six sources, manifest DBs on VM): ports map
  to six distinct upstream buckets, but **b4 `bx-s3-dev-002` (:83) is a bulk-copy
  snapshot of b1 `bx-s3-dev-001` (:80)** — all 1,196,099 b4 keys exist in b1
  (0 keys unique to b4; 1,194,391 same etag+size, remaining 1,708 same size with
  multipart-etag differences only, all >5 MB; b4 LastModified all in the
  2026-10-04 copy window). Action: **b4 hidden** by removing
  `bx-s3-dev-002|83` from `S3LM_PEERS`/`S3LM_PEER_INTERNAL` on all dashboards;
  `s3lm-b4`/`s3sync-b4`, firewall tcp:83 and the
  `s3-mirror-bx-s3-dev-002/` GCS mirror are preserved untouched (b4-baked
  exhibit links keep working). Other overlaps: b1–b2 share only 1,147 keys
  (shared theme assets); b3/b5/b6 share zero keys with any bucket. Within-bucket
  identical-content re-uploads (b1: 113,256 extra copies/41.7 GB; b2: 35,779;
  b3: 12,735) are distinct upstream uploads at distinct keys — retained as
  evidence (manifest rows must match the mirrors; the collector would
  resurrect deleted rows anyway). b5 `payment-static` is internally nested
  (`p/s/`, `p/s/p/s/` re-uploads of the Django admin static tree: 2,231 rows =
  851 canonical keys / 830 distinct contents), but the 2026-06-26 `p/s/p/s/`
  tree also carries 133 canonical files found nowhere shallower + 41 updated
  files, so no subtree was hidden; the default feed prefixes
  (`admin/,css/,js/,fonts/,img/`) already exclude `p/`. b6 `payment-api` is a
  single 271-byte `index.html` ("Payment!!", 2022-06-03), unique etag.

- 2026-12-09, ~15:55 UTC: **Bucket-watch service added** (`bucketwatch`, LIST-only
  metadata monitor over `sync/watchlist.json` — 13 unattributed/referral buckets
  incl. `business-apk-store-…`, `gc-seo-bucket`, `bookie`, `logs-s3`, `chats`,
  `wallet-images`). Publishes `s3-mirror-watch/status.json` hourly; never downloads
  objects or writes to watched buckets. Local `--once` verified + unit tests pass.
- 2026-12-09, ~15:25 UTC: **Buckets 5–6 added** (`payment-static` :84 ap-south-1,
  `payment-api` :85 us-east-1; lean instances, OCR off). Both anonymous-listable at
  probe (deep-preserve-dashboard phase). PEERS/PEER_INTERNAL updated on all
  dashboards; mirrors `s3-mirror-payment-static/`, `s3-mirror-payment-api/`.
  **Deploy completed 2026-12-09 (~15:25 UTC containers up; firewall/token
  verified ~15:36 UTC):** firewall rule `allow-s3lm-extra-dashboards` updated to
  tcp:81–85 via `~/.config/gcloud-s3lm` as `jk5391775@gmail.com` on
  `project-9641a7b9-3759-4c98-9b8` (the default gcloud identity lacks this
  account — earlier "lacks compute.firewalls.get" was that wrong config).
  External `http://8.231.108.145:84|85/api/healthz` = 200, and authenticated
  `/api/status` (shared key) returns b5 `payment-static` (2,231 objects) and
  b6 `payment-api` (1 object) with all six peers [80–85] — b5/b6 token files
  first had to be synced to the shared key (they were auto-generated distinct;
  `locked — access key required`) and `s3lm-b5`/`s3lm-b6` restarted. All
  twelve containers healthy; s3sync-b5/b6 cycles running.
  Watchlist deliberately NOT mirrored: `business-apk-store-495456622134-…`
  (ListBucket 403, objects public — HEAD inventory in case evidence),
  `gc-seo-bucket` (private), referral/unattributed buckets (`uploads-live`,
  `chats`, `notificationss3`, `wallet-images`, … — see case REPORT §3).
- 2026-12-02, 06:30 UTC: **Recovered the dashboard after a stopped VM.**
  `s3lm-budget` was found `TERMINATED` (clean ACPI power-off on 2026-12-01
  17:33 UTC) and was started; all eight containers and all four dashboards are
  healthy again. Upstream source audit: b1/b3 still list publicly; b2
  (`bxs3dev001`) now returns 403 for ListBucket (GetObject still works) and b4
  (`bx-s3-dev-002`) returns 403 for every anonymous request. Both stopped
  syncing around 2026-11-13 03:35 UTC; they are third-party buckets we do not
  own, so the preserved GCS mirrors remain the evidence of record. Also fixed
  `/api/status` alternating between `live-polling` and `idle` because the
  non-collector uvicorn worker published its idle placeholder; it now serves
  the collector owner's persisted status snapshot.

- 2026-11-25, 16:23 UTC: **Completed organization transfer** of the existing
  project from `v2660228-org` (`237163885821`) to `jk5391775-org`
  (`580417351522`) and renamed its display name **S3 Live Monitor**. Project
  ID/number, VM, disk, static IP, evidence bucket, service account, snapshots
  and Docker volumes stayed in place. Billing remains enabled on
  `01D42C-5BB8A5-0CD6DA`. New-account project/VM/bucket access passed; all eight
  containers remained healthy with their original start times, all four
  authenticated status and health endpoints returned HTTP 200, and VM
  service-account GCS reads passed. Removed old-account project bindings and
  verified HTTP 403 for its project, VM and bucket reads. Bucket and VM service
  account IAM contain no old-account user grant; SSH metadata does not name that
  account. Removed both temporary migration policies and source/destination org
  grants. Project IAM Admin remains on the new operator for ongoing management.
  The existing same-day recovery snapshot was verified READY before moving.
  Other old-account projects and billing were not changed. Current instructions
  above supersede the dated October migration history below.
- 2026-11-25: **Changed this project's billing** from
  `01A4FE-5BE581-D29766` to `01D42C-5BB8A5-0CD6DA` after the user's explicit
  instruction to switch now. Granted `jk5391775@gmail.com` Project Editor and
  Project Billing Manager; verified its effective billing permissions and access
  to the existing VM and evidence bucket. An external Owner binding required a
  Google invitation, so no Owner role was added. Existing access was retained.
  Enabled Cloud Resource Manager and Cloud Billing management APIs on the project.
  Created recovery disk snapshot `s3lm-pre-billing-20261125-153636` in
  `asia-south1`, confirmed READY before the billing switch. This is a live disk
  snapshot including SQLite WAL files, not a restore-tested application backup.
  New-account checks confirmed billing enabled, VM RUNNING with the same
  `t2d-standard-8` size, 100-GB disk, static IP `8.231.108.145`, service account,
  evidence bucket and original organization. All eight containers remained
  healthy without restarting; all four dashboards returned HTTP 200 for health
  and authenticated status requests. VM service-account GCS reads also passed.
  The other two projects on the old billing account were left there. Promotional
  credit balances ($18 old / $300 new as reported by the user) and expiry were
  not independently verified; billing enabled does not prove credit coverage.
  No automatic $5-remaining billing switch was installed; user chose immediate
  switching. Authorization reference: `CR71-2026-GUDIVADA-ILLEGAL-BETTING`.
- 2026-11-24, 12:54 UTC: **restored `t2d-standard-8` (8 vCPU/32 GB)** after
  the longer 16-GB trial exposed sustained 73–83% disk I/O wait and two slow
  API requests (6.643s and 20.741s), despite successful requests and healthy
  containers. The CPU-only trial on the 32-GB host did not reproduce reduced
  file-cache capacity; low anonymous/used memory alone was insufficient sizing
  evidence. After restoration all eight services were healthy with no OOM kills,
  API checks 0.003–0.031s, no OCR errors (four newly pending primary slips),
  7328 MiB used / 24353 MiB available and no swap use. Same reserved IP and
  persistent disk. **The ~$81/month compute target was not retained.** Reduce
  repeated background database scans and validate cold/warm disk behavior before
  another RAM reduction; do not repeat the resize based only on CPU averages.
- 2026-11-24 (trial; rolled back above): resized `s3lm-budget` from `t2d-standard-8` (8 vCPU/32 GB)
  to `t2d-standard-4` (4 vCPU/16 GB), retaining the 100-GB persistent disk,
  reserved IP, all four dashboards and all four sync services. OCR workers and
  polling settings are unchanged. Prerequisites: forbidden-source backoff
  (`b96bdb6`), per-API-worker heap reclamation (`a18e670`), and compact dashboard
  query indexes (`9f0f9a8`, 319 tests). A ten-minute four-CPU trial completed
  132 API checks without errors, slowest 0.601s, peak used memory 8950 MiB.
  Post-resize: all eight services healthy, no OOM kills, zero OCR backlog/errors,
  5803 MiB used / 9886 MiB available, no swap use; API checks 0.005–2.128s.
  Indicative public on-demand compute estimate is ~$81/month versus ~$163,
  excluding disks, IP, GCS, operations, egress, discounts and tax—not a billed
  cost measurement. Reassess on source recovery or sustained backlog/memory
  pressure; rollback type is `t2d-standard-8`. The installed Compose version
  does not support `docker compose start --wait`: use `docker start` followed
  by bounded `docker inspect` health checks (or the tested `compose up --wait`
  deployment path). Do not recreate the VM or delete its data volumes to resize.
- 2026-10-25: all old-account GCP projects moved to `v2660228-org` (237163885821):
  main project `project-9641a7b9...`, `gen-lang-client-0791146751`,
  `project-9dd84106-d3f1-4f89-b4e`, and `s3sync-508116`. Project IDs/numbers, VM
  `s3lm-budget`, static IP `8.231.108.145`, bucket
  `cbtf-case-evidence-518405669914`, and evidence are unchanged. Old billing
  `01B553-891570-5D2D90` is closed and has no linked projects; new billing
  `01A4FE-5BE581-D29766` is open. Old account `vijaykavuri72` was removed from all
  project IAM; both old orgs are empty and pending Console deletion. The VM's
  gcloud uses `518405669914-compute@developer.gserviceaccount.com`. Local gcloud
  currently authenticates as `learn2earncources@gmail.com` (checked 2026-10-25);
  re-authenticate as `v2660228@gmail.com` before further project IAM work.
- 2026-10-13: overview rails/24h-mix outage fixed (commit c40f534): `mule_rails(active_since)`
  ran a full-index GROUP BY+HAVING (69.3s measured on 1.08M-row VM data vs 25s
  frontend timeout) — blank RECEIVING RAILS + 0/0/0 24H MIX. Replaced with
  window-bounded `mule_rails_window()` + `GET /api/mule-rails-window`
  (0.06–0.15s uncached, ~3ms cached). Table grows 10–25K rows/day, so the old
  query crossed the timeout by growth, not by code change.
- 2026-10-13: VM access repaired. Local `gcloud` is the **Windows binary via WSL
  interop and hangs on every invocation** — do not use it from WSL shells.
  Working paths: (a) direct SSH as `opencode@<IP>` with the key whose public
  half is in the instance `ssh-keys` metadata (passwordless sudo); (b) GCP API
  via `vijaykavuri72@gmail.com` refresh token in `~/.config/gcloud/credentials.db`
  (only local identity with `compute.instances.get` on this project).
  Read-only GitHub deploy key `s3lm-budget-deploy-2026-10-13` added to the repo
  (id 166267261) + `/root/.ssh/config` on the VM points github.com at
  `/root/.ssh/github_deploy`, so `git fetch` as root works again; `/root`
  gitconfig has the `safe.directory` exception for `/opt/s3lm/s3-live-monitor`.

- 2026-09-25: b2 sync 40x speedup (`s3sync-b2` was ~0.5/s, 68h cycle-1 drain,
  13K dashboard-notify timeouts). Root causes: 4/s shared throttle +
  synchronous 30s×2 `/api/sync/object` notify blocking all 8 workers +
  tempfile+fsync per ~300KB slip + racy stats. Fix: async `NotifyWorker`
  (own HTTP pool, 8s timeout, cached token, best-effort), 8 MB in-RAM fast
  path, thread-safe stats, bounded 20K queue with back-pressure, live
  "listing" heartbeat (bounded queue stalls LIST for hours — status.json
  stayed at "starting"). b2 now `24/s × 16 workers` (1G mem); live verified
  ~23–25/s, errors=0. b1/b3 keep conservative rates, same code fast path.
- 2026-09-20: 3-bucket monitoring live. Added `s3lm-b2` (:81, `bxs3dev001`,
  690K keys deposit/withdrawal slips, slip-OCR on, 2 enrich workers, 10G cap)
  + `s3sync-b2` (→ `s3-mirror-bxs3dev001/`) and `s3lm-b3` (:82,
  `tw-artifacts-center`, 10K keys QR-images/payment-proofs/brand themes,
  QR+OCR prefix overrides, 6G cap) + `s3sync-b3`
  (→ `s3-mirror-tw-artifacts/`). Backend env-driven per-source config
  (`S3LM_SOURCE_LABEL`, `S3LM_SYNC_STATUS_PREFIX`, `S3LM_PEERS`,
  `S3LM_{HOT,QR,OCR,DEFAULT}_PREFIXES`, `S3LM_DOWNLOADS_SUBDIR`); sidebar
  Sources switcher; per-dashboard gate tokens. Firewall
  `allow-s3lm-extra-dashboards` (tcp:81,82). 198 pytest pass. Both new
  mirrors syncing LIVE, errors=0 (b2 catch-up ~4 obj/s over 690K keys).

- 2026-09-17: canonical doc created; verified live values (VM RUNNING, both
  containers healthy, bucket `…-518405669914` confirmed from running containers).
- 2026-09-17: fixed stale default bucket `cbtf-case-evidence-991096649643` in
  `sync/s3-gcs-sync.py` → `cbtf-case-evidence-518405669914` (env already overrode
  it on the VM; the default was a landmine).
- 2026-09-17: stale-ref sweep — `deploy/gcp-deploy.sh` defaults corrected
  (project `learn2earn-4f6a5`→`project-9641a7b9-3759-4c98-9b8`, machine
  `e2-standard-4`→`t2d-standard-8`, disk 40→100 GB); `docker-compose.yml` host
  comment `e2-standard-8`→`t2d-standard-8`; `S3LM_PUBLIC_URL` centralized in
  compose; plan docs (`DASHBOARD-FIX-PLAN.md`, `MONITORING-IMPROVEMENT-PLAN.md`)
  corrected to live bucket/machine/disk.
