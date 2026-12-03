"""Prepare the official Portuguese model for the local Studio wake-word pilot."""
import argparse
import gzip
import hashlib
import io
import json
from pathlib import Path
import shutil
import tarfile
import urllib.request
import zipfile

SOURCE = "https://alphacephei.com/vosk/models/vosk-model-small-pt-0.3.zip"
SOURCE_SHA256 = "6e1ce909032e1afa7a88e68a3d628ecafff302bdf195befab308826c395e93b7"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, type=Path, help="Directory for generated pilot assets")
    parser.add_argument("--zip", type=Path, help="Optional previously downloaded official ZIP")
    args = parser.parse_args()
    data = args.zip.read_bytes() if args.zip else urllib.request.urlopen(SOURCE, timeout=90).read()
    if hashlib.sha256(data).hexdigest() != SOURCE_SHA256:
        raise ValueError("The source checksum differs from the reviewed model.")
    args.output.mkdir(parents=True, exist_ok=True)
    destination = args.output / "vosk-small-pt-0.3-studio-v2.tar.gz"
    if destination.exists():
        raise FileExistsError(destination)
    # Deterministic archive metadata allows repeated preparation to be verified.
    with zipfile.ZipFile(io.BytesIO(data)) as source:
        with destination.open("wb") as output:
            with gzip.GzipFile(fileobj=output, filename="", mode="wb", mtime=0) as compressed:
                with tarfile.open(fileobj=compressed, mode="w") as archive:
                    directories = set()
                    for member in sorted(source.namelist()):
                        if member.endswith("/"):
                            continue
                        relative = Path(member).parts[1:]
                        if not relative or ".." in relative:
                            raise ValueError("Unexpected archive member")
                        # The browser extractor persists directory metadata to IDBFS.
                        # Declare parents before files, including the stripped model root.
                        for depth in range(len(relative)):
                            directory = "/".join(("model", *relative[:depth]))
                            if directory in directories:
                                continue
                            info = tarfile.TarInfo(directory + "/")
                            info.type = tarfile.DIRTYPE
                            info.mode = 0o755
                            archive.addfile(info)
                            directories.add(directory)
                        content = source.read(member)
                        info = tarfile.TarInfo("model/" + "/".join(relative))
                        info.size = len(content)
                        info.mode = 0o644
                        archive.addfile(info, io.BytesIO(content))
    manifest = {
        "source": SOURCE,
        "sourceSha256": SOURCE_SHA256,
        "artifact": destination.name,
        "sha256": hashlib.sha256(destination.read_bytes()).hexdigest(),
        "license": "Apache-2.0",
        "licenseSource": "https://alphacephei.com/vosk/models",
        "wakePhrase": "Olá, assistente",
        "vocabularyAudit": {"olá": 20982, "ola": 20981, "assistente": 64092},
        "productionApproved": False,
        "reason": "The phrase words exist in the stock lexicon. Real speech validation is required before production.",
    }
    (args.output / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf8")
    shutil.copyfile(Path(__file__).with_name("LICENSE-APACHE-2.0.txt"), args.output / "LICENSE.txt")
    (args.output / "NOTICE.txt").write_text(
        "Vosk Portuguese pilot model, vosk-model-small-pt-0.3.\n"
        "Source: " + SOURCE + "\n"
        "Prepared by the Studio packaging utility without modifying acoustic or language files.\n"
        "License: Apache-2.0, as listed at https://alphacephei.com/vosk/models\n"
        "Vocabulary audit is not approval for production wake-word recognition.\n",
        encoding="utf8",
    )
    print(json.dumps(manifest, indent=2))


if __name__ == "__main__":
    main()
