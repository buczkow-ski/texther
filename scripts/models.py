#!/usr/bin/env python3
"""spec: NATIVE_STACK §5, BUILD_AND_INSTALL §6 — Offline-first model downloader (HTTP Range resume) & SHA-256 verifier."""
import argparse
import hashlib
import json
import os
import shutil
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_MANIFEST = ROOT / "models" / "manifest.json"


def default_models_dir() -> Path:
    if sys.platform == "win32":
        base = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
        return Path(base) / "Texther" / "models"
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / "Texther" / "models"
    return Path.home() / ".local" / "share" / "Texther" / "models"


def load_manifest(path: Path = DEFAULT_MANIFEST) -> dict[str, Any]:
    with path.open("r", encoding="utf-8") as f:
        data = json.load(f)
    if data.get("schemaVersion") != 1 or not isinstance(data.get("models"), list):
        raise ValueError(f"Invalid models manifest: {path}")
    return data


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while True:
            chunk = f.read(1024 * 1024)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest().lower()


def verify_model(entry: dict[str, Any], models_dir: Path) -> dict[str, Any]:
    target = models_dir / entry["file"]
    if not target.exists():
        return {"id": entry["id"], "present": False, "verified": False, "path": str(target)}
    expected = str(entry.get("sha256", "")).lower()
    actual = sha256_file(target)
    if not expected or expected == "unknown":
        verified: Any = "unknown-hash"
    else:
        verified = actual == expected
    return {
        "id": entry["id"],
        "present": True,
        "verified": verified,
        "sizeBytes": target.stat().st_size,
        "sha256": actual,
        "path": str(target),
    }


def _fetch_to_part(url: str, part: Path, resume_from: int, timeout: int) -> None:
    headers = {"User-Agent": "TextherModelFetcher/1.0"}
    if resume_from > 0:
        headers["Range"] = f"bytes={resume_from}-"
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        status = getattr(resp, "status", 200)
        mode = "ab" if (resume_from > 0 and status == 206) else "wb"
        with part.open(mode) as out:
            shutil.copyfileobj(resp, out, length=1024 * 256)


def download_model(entry: dict[str, Any], models_dir: Path, timeout: int = 30) -> Path:
    models_dir.mkdir(parents=True, exist_ok=True)
    target = models_dir / entry["file"]
    part = models_dir / (entry["file"] + ".part")
    url = entry["url"]
    if not (url.startswith("https://") or url.startswith("http://127.0.0.1") or url.startswith("http://localhost")):
        raise ValueError(f"Refusing non-HTTPS model URL: {url}")

    expected = str(entry.get("sha256", "")).lower()
    resume_from = part.stat().st_size if part.exists() else 0

    try:
        _fetch_to_part(url, part, resume_from, timeout)
    except urllib.error.HTTPError as err:
        if err.code == 416 and resume_from > 0:
            # Existing .part may already be complete (or oversized); verify before restarting from 0
            if expected and expected != "unknown" and sha256_file(part) == expected:
                os.replace(part, target)
                return target
            part.unlink(missing_ok=True)
            _fetch_to_part(url, part, 0, timeout)
        else:
            raise

    actual = sha256_file(part)
    if expected and expected != "unknown" and actual != expected:
        part.unlink(missing_ok=True)
        raise ValueError(f"SHA-256 mismatch for {entry['id']}: expected {expected}, got {actual}")

    os.replace(part, target)
    return target


def import_model(entry: dict[str, Any], src: Path, models_dir: Path) -> Path:
    if not src.is_file():
        raise FileNotFoundError(f"Source file not found: {src}")
    models_dir.mkdir(parents=True, exist_ok=True)
    target = models_dir / entry["file"]
    part = models_dir / (entry["file"] + ".part")
    shutil.copy2(src, part)
    expected = str(entry.get("sha256", "")).lower()
    actual = sha256_file(part)
    if expected and expected != "unknown" and actual != expected:
        part.unlink(missing_ok=True)
        raise ValueError(f"SHA-256 mismatch for {entry['id']}: expected {expected}, got {actual}")
    os.replace(part, target)
    return target


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Manage local Texther speech/VAD models.")
    parser.add_argument("--manifest", type=Path, default=DEFAULT_MANIFEST)
    parser.add_argument("--dir", type=Path, default=default_models_dir())
    sub = parser.add_subparsers(dest="cmd", required=True)
    sub.add_parser("list")
    sub.add_parser("verify")
    dl = sub.add_parser("download")
    dl.add_argument("id", help='Model id from manifest, or "all" to download every model')
    imp = sub.add_parser("import")
    imp.add_argument("id")
    imp.add_argument("path", type=Path)

    args = parser.parse_args(argv)
    manifest = load_manifest(args.manifest)
    by_id = {m["id"]: m for m in manifest["models"]}

    if args.cmd in ("list", "verify"):
        statuses = [verify_model(m, args.dir) for m in manifest["models"]]
        print(json.dumps(statuses, indent=2))
        if args.cmd == "verify" and any(s["present"] and s["verified"] is False for s in statuses):
            return 1
        return 0

    if args.cmd == "download":
        if args.id == "all":
            for entry in manifest["models"]:
                st = verify_model(entry, args.dir)
                if st["present"] and st["verified"] is True:
                    print(f"Already verified {entry['id']} -> {st['path']}")
                    continue
                out = download_model(entry, args.dir)
                print(f"Downloaded {entry['id']} -> {out}")
            return 0
        if args.id not in by_id:
            print(f"Unknown model id: {args.id}", file=sys.stderr)
            return 2
        out = download_model(by_id[args.id], args.dir)
        print(f"Downloaded {args.id} -> {out}")
        return 0

    if args.cmd == "import":
        if args.id not in by_id:
            print(f"Unknown model id: {args.id}", file=sys.stderr)
            return 2
        out = import_model(by_id[args.id], args.path, args.dir)
        print(f"Imported {args.id} -> {out}")
        return 0

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
