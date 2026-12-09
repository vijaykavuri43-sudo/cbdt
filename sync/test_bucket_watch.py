"""Unit tests for bucket_watch LIST-only parsing/summarising (no network)."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import bucket_watch as bw  # noqa: E402

PAGE1 = b"""<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
<KeyCount>2</KeyCount><IsTruncated>true</IsTruncated>
<NextContinuationToken>tok1</NextContinuationToken>
<Contents><Key>a/b.zip</Key><Size>100</Size><LastModified>2026-01-01T00:00:00.000Z</LastModified><ETag>"x"</ETag></Contents>
<Contents><Key>a/c.zip</Key><Size>50</Size><LastModified>2026-06-01T00:00:00.000Z</LastModified><ETag>"y"</ETag></Contents>
</ListBucketResult>"""

PAGE2 = b"""<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
<KeyCount>1</KeyCount><IsTruncated>false</IsTruncated>
<Contents><Key>readme.txt</Key><Size>10</Size><LastModified>2025-01-01T00:00:00.000Z</LastModified><ETag>"z"</ETag></Contents>
</ListBucketResult>"""

ERRPAGE = b"""<?xml version="1.0" encoding="UTF-8"?>
<Error><Code>AccessDenied</Code><Message>Access Denied</Message></Error>"""


def fake_get_factory(pages):
    calls = []

    def get(url):
        calls.append(url)
        return 200, pages[len(calls) - 1]

    get.calls = calls
    return get


def test_parse_page():
    entries, truncated, token, err = bw.parse_list_page(PAGE1)
    assert err is None and truncated is True and token == "tok1"
    assert [e["key"] for e in entries] == ["a/b.zip", "a/c.zip"]
    assert entries[0]["size"] == 100


def test_parse_error_page():
    entries, truncated, token, err = bw.parse_list_page(ERRPAGE)
    assert entries == [] and err == "AccessDenied"


def test_fetch_bucket_paginates_and_summarizes():
    get = fake_get_factory([PAGE1, PAGE2])
    r = bw.fetch_bucket(get, "demo", "us-east-1", max_pages=6)
    assert r["status"] == 200 and r["error_code"] is None
    assert r["count_listed"] == 3 and r["total_bytes_listed"] == 160
    assert not r["truncated_at_cap"]
    assert r["newest_last_modified"].startswith("2026-06-01")
    assert ("a/", 2) in r["prefix_top"]
    assert len(get.calls) == 2 and "continuation-token=tok1" in get.calls[1]


def test_fetch_bucket_denied_records_error():
    def get(url):
        return 403, ERRPAGE

    r = bw.fetch_bucket(get, "priv", "eu-west-1")
    assert r["status"] == 403 and r["error_code"] == "AccessDenied" and r["count_listed"] == 0


def test_fetch_bucket_transport_error_does_not_raise():
    def get(url):
        raise ConnectionError("boom")

    r = bw.fetch_bucket(get, "down", "us-east-1")
    assert r["status"] == 0 and "ConnectionError" in r["error_code"]
