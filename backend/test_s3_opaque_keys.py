"""Literal dot segments must reach S3 unchanged, never resolve as local paths."""

import ast
from pathlib import Path
from urllib.parse import unquote

import httpx
import pytest

from backend.s3client import quote_key


def sync_escape():
    # Load just the pure helper; importing the daemon needs cloud credentials.
    source = Path(__file__).parents[1] / "sync/s3-gcs-sync.py"
    tree = ast.parse(source.read_text())
    helper = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == "s3_escape")
    module = ast.Module(body=[helper], type_ignores=[])
    scope = {}
    exec(compile(module, str(source), "exec"), scope)
    return scope["s3_escape"]


@pytest.mark.parametrize("key", [
    "chat_file/../proofs/t961-trav.png", "chat_file//../proofs/i1048e.txt",
    "chat_file/x/../../proofs/trav_c.png", "./file", "a/./b", "../file",
    "/leading//slash.jpg", "deposit/normal.jpg", "a/space #?% ü.png",
    "a/%2E%2E/file", "a/.../file", "a/..hidden/file", "a/../",
])
def test_helpers_preserve_exact_key_on_wire(key):
    for encode in (quote_key, sync_escape()):
        encoded = encode(key)
        request = httpx.Request("GET", "https://example.invalid/" + encoded)
        assert request.url.raw_path.decode("ascii") == "/" + encoded
        assert unquote(request.url.raw_path.decode("ascii")[1:]) == key


def test_regular_keys_remain_compatible():
    assert quote_key("deposit/a-1_2.jpg") == "deposit/a-1_2.jpg"
    assert quote_key("a/%2E%2E/b") == "a/%252E%252E/b"
