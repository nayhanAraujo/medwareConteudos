import contextlib
import hashlib
import io
import json
from pathlib import Path
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch
import zipfile

import prepare_vosk_pilot as prepare


class BrowserArchiveTests(unittest.TestCase):
    def test_parents_precede_files_and_packaging_is_reproducible(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            source = root / "model.zip"
            with zipfile.ZipFile(source, "w") as archive:
                archive.writestr("official/final.mdl", b"model")
                archive.writestr("official/ivector/final.ie", b"ivector")
            checksum = hashlib.sha256(source.read_bytes()).hexdigest()
            archives = []
            for name in ["first", "second"]:
                output = root / name
                with patch.object(prepare, "SOURCE_SHA256", checksum):
                    with patch.object(sys, "argv", ["prepare", "--zip", str(source), "--output", str(output)]):
                        with contextlib.redirect_stdout(io.StringIO()):
                            prepare.main()
                manifest = json.loads((output / "manifest.json").read_text())
                artifact = output / manifest["artifact"]
                self.assertEqual(manifest["sha256"], hashlib.sha256(artifact.read_bytes()).hexdigest())
                archives.append(artifact.read_bytes())
                directories = set()
                with tarfile.open(artifact) as archive:
                    for member in archive:
                        parent = str(Path(member.name).parent).replace("\\", "/")
                        if parent != ".":
                            self.assertIn(parent, directories)
                        if member.isdir():
                            directories.add(member.name.rstrip("/"))
                self.assertEqual(directories, {"model", "model/ivector"})
            self.assertEqual(archives[0], archives[1])


if __name__ == "__main__":
    unittest.main()
