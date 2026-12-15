"""spec: PLAN §4.5 — Unit tests for scripts/models.py (offline, deterministic)."""
import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPTS_DIR = Path(__file__).resolve().parent.parent
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import models  # noqa: E402


class TestModelsScript(unittest.TestCase):
    def test_default_manifest_valid(self) -> None:
        manifest = models.load_manifest()
        ids = {m["id"] for m in manifest["models"]}
        self.assertIn("whisper-large-v3-turbo-q5_0", ids)
        self.assertIn("whisper-large-v3-q5_0", ids)
        self.assertIn("silero-vad-v5.1.2", ids)
        for m in manifest["models"]:
            self.assertEqual(len(m["sha256"]), 64)
            self.assertTrue(m["url"].startswith("https://"))

    def test_import_and_verify_roundtrip(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            payload = b"texther-model-fixture-bytes"
            digest = hashlib.sha256(payload).hexdigest()
            src = root / "src.bin"
            src.write_bytes(payload)
            models_dir = root / "models"
            entry = {
                "id": "test-model",
                "file": "test.bin",
                "url": "https://example.invalid/test.bin",
                "sha256": digest,
            }
            out = models.import_model(entry, src, models_dir)
            self.assertTrue(out.exists())
            st = models.verify_model(entry, models_dir)
            self.assertTrue(st["present"])
            self.assertIs(st["verified"], True)

    def test_import_rejects_bad_sha256(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            src = root / "corrupt.bin"
            src.write_bytes(b"corrupted")
            entry = {
                "id": "test-model",
                "file": "test.bin",
                "url": "https://example.invalid/test.bin",
                "sha256": "0" * 64,
            }
            with self.assertRaises(ValueError):
                models.import_model(entry, src, root / "models")
            self.assertFalse((root / "models" / "test.bin").exists())


if __name__ == "__main__":
    unittest.main()
