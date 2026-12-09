#!/usr/bin/env python3
"""Watchlist bucket metadata monitor (LIST-ONLY, no object downloads).

Case CASE-2026-CBTF (Cr.No.71/2026). Watches public/paywalled S3 buckets that are
deliberately NOT mirrored by s3-gcs-sync (unattributed/referral buckets whose
contents must not be bulk-imported into the case evidence bucket). For each
watchlist bucket it lists up to WATCH_MAX_PAGES pages (keys/sizes/dates only,
anonymous ListObjectsV2) and publishes a status JSON to
gs://<WATCH_GCS_BUCKET>/s3-mirror-watch/<bucket>.json (best-effort) + stdout log.
It NEVER GETs objects and never writes to the watched buckets.

Usage:
  python3 bucket_watch.py --once [outfile.json]   # one cycle, write local JSON
  python3 bucket_watch.py                         # loop every WATCH_INTERVAL_SEC
Env: BUCKET_WATCHLIST (path, default alongside this file), WATCH_INTERVAL_SEC,
     WATCH_MAX_PAGES, WATCH_GCS_BUCKET (optional), S3LM_CASE, S3LM_AUTH.
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

NS = {"s": "http://s3.amazonaws.com/doc/2006-03-01/"}
UA = {"User-Agent": "Mozilla/5.0 CASE-2026-CBTF-bucket-watch"}


def utcnow():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_list_page(xml_bytes):
    """Parse one ListObjectsV2 page -> (entries, is_truncated, next_token, error_code)."""
    try:
        x = ET.fromstring(xml_bytes)
    except ET.ParseError:
        return [], False, None, "ParseError"
    err = x.findtext(".//s:Code", namespaces=NS) or x.findtext(".//Code")
    if err:
        return [], False, None, err
    entries = []
    for c in x.findall(".//s:Contents", NS):
        entries.append({
            "key": c.findtext("s:Key", namespaces=NS) or "",
            "size": int(c.findtext("s:Size", namespaces=NS) or 0),
            "last_modified": c.findtext("s:LastModified", namespaces=NS) or "",
            "etag": c.findtext("s:ETag", namespaces=NS) or "",
        })
    tr = x.find(".//s:IsTruncated", namespaces=NS)
    truncated = tr is not None and tr.text == "true"
    nt = x.find(".//s:NextContinuationToken", namespaces=NS)
    token = nt.text if nt is not None else None
    return entries, truncated, token, None


def summarize(bucket, region, entries, truncated, status, error_code=None):
    exts = Counter()
    prefixes = Counter()
    for e in entries:
        suffix = Path(e["key"]).suffix.lower()
        exts[suffix or "(none)"] += 1
        prefixes[e["key"].split("/", 1)[0] + "/" if "/" in e["key"] else "(root)"] += 1
    newest = max((e["last_modified"] for e in entries), default="")
    oldest = min((e["last_modified"] for e in entries), default="")
    return {
        "bucket": bucket, "region": region, "status": status,
        "error_code": error_code, "count_listed": len(entries),
        "truncated_at_cap": bool(truncated),
        "total_bytes_listed": sum(e["size"] for e in entries),
        "ext_top": exts.most_common(10), "prefix_top": prefixes.most_common(10),
        "newest_last_modified": newest, "oldest_last_modified": oldest,
        "mode": "list-only (no object downloads)",
    }


def fetch_bucket(get_page, bucket, region, max_pages=6):
    """get_page(url) -> (http_status, body_bytes). Injectable for tests."""
    entries, truncated, token, status = [], False, None, 200
    for _ in range(max_pages):
        url = f"https://{bucket}.s3.{region}.amazonaws.com/?list-type=2&max-keys=1000"
        if token:
            from urllib.parse import quote
            url += f"&continuation-token={quote(token)}"
        try:
            http_status, body = get_page(url)
        except Exception as exc:  # transport error: record, do not crash the cycle
            return summarize(bucket, region, entries, truncated, 0, f"{type(exc).__name__}: {exc}")
        page, truncated, token, err = parse_list_page(body)
        entries.extend(page)
        if err:
            return summarize(bucket, region, entries, truncated, http_status, err)
        if not truncated:
            break
    return summarize(bucket, region, entries, truncated, status)


def http_get_page(url):
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30) as r:
            return r.status, r.read(4_000_000)
    except urllib.error.HTTPError as e:
        return e.code, e.read(4000)


def run_cycle(watchlist, max_pages=6, get_page=http_get_page):
    results = []
    for item in watchlist:
        r = fetch_bucket(get_page, item["bucket"], item["region"], max_pages=max_pages)
        r["label"] = item.get("label", "")
        r["reason_not_mirrored"] = item.get("reason", "")
        results.append(r)
        print(f"[bucket-watch] {r['bucket']} status={r['status']} err={r['error_code']} "
              f"count={r['count_listed']} bytes={r['total_bytes_listed']} "
              f"truncated={r['truncated_at_cap']} newest={r['newest_last_modified']}", flush=True)
    return {
        "utc": utcnow(), "case": os.environ.get("S3LM_CASE", "CASE-2026-CBTF"),
        "authorization_ref": os.environ.get("S3LM_AUTH", "STANDING-JUDICIAL-AUTH-ILLEGAL-BETTING"),
        "mode": "list-only metadata watch (no object downloads)",
        "buckets": results,
    }


def publish_gcs(payload):
    bucket_name = os.environ.get("WATCH_GCS_BUCKET", "")
    if not bucket_name:
        return False
    try:
        from google.cloud import storage  # type: ignore
        client = storage.Client()
        blob = client.bucket(bucket_name).blob("s3-mirror-watch/status.json")
        blob.upload_from_string(json.dumps(payload, indent=2), content_type="application/json")
        return True
    except Exception as exc:
        print(f"[bucket-watch] GCS publish failed (continuing): {exc}", flush=True)
        return False


def main(argv):
    here = Path(__file__).resolve().parent
    watchlist_path = Path(os.environ.get("BUCKET_WATCHLIST", here / "watchlist.json"))
    watchlist = json.loads(watchlist_path.read_text())
    max_pages = int(os.environ.get("WATCH_MAX_PAGES", "6"))
    if len(argv) > 1 and argv[1] == "--once":
        payload = run_cycle(watchlist, max_pages=max_pages)
        out = Path(argv[2]) if len(argv) > 2 else None
        if out:
            out.write_text(json.dumps(payload, indent=2))
        else:
            print(json.dumps(payload, indent=2))
        publish_gcs(payload)
        return 0
    interval = int(os.environ.get("WATCH_INTERVAL_SEC", "3600"))
    while True:
        try:
            payload = run_cycle(watchlist, max_pages=max_pages)
            publish_gcs(payload)
        except Exception as exc:
            print(f"[bucket-watch] cycle failed: {exc}", flush=True)
        time.sleep(interval)


if __name__ == "__main__":
    sys.exit(main(sys.argv))
