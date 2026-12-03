import argparse
import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from pocketverse_ai.metadata import update_normalization


def check_sha256(path: Path, expected: str) -> str:
    with path.open("rb") as stream:
        actual = hashlib.file_digest(stream, "sha256").hexdigest()
    if actual != expected:
        raise ValueError(f"Manifest SHA-256 mismatch: {path}")
    return actual


def update_manifest_assets(manifest: Path) -> list[dict]:
    updates = []
    for asset in json.loads(manifest.read_text(encoding="utf-8")):
        ply_path = Path(asset["plyPath"])
        meta_path = Path(asset["metaPath"])
        expected_sha = asset["sha256"]
        before_sha = check_sha256(ply_path, expected_sha)
        original = json.loads(meta_path.read_text(encoding="utf-8"))
        if original["ply"]["sha256"] != expected_sha:
            raise ValueError(f"Metadata SHA-256 mismatch: {meta_path}")
        if (meta_path.parent / original["files"]["ply"]).resolve() != ply_path.resolve():
            raise ValueError(f"Metadata points to a different PLY: {meta_path}")
        camera_name = original["files"].get("camera")
        camera_path = meta_path.parent / camera_name if camera_name else None
        camera = json.loads(camera_path.read_text(encoding="utf-8")) if camera_path and camera_path.is_file() else None
        updated = update_normalization(original, camera)
        # Encode every validated document before changing any files, so bad inputs fail in preflight.
        payload = json.dumps(updated, indent=2, allow_nan=False) + "\n"
        report = {
            "inputFile": asset["inputFile"],
            "metaPath": str(meta_path),
            "before": original["normalization"],
            "after": updated["normalization"],
            "sha256Before": before_sha,
        }
        updates.append((ply_path, meta_path, payload, report))

    for _, meta_path, payload, report in updates:
        if report["before"] != report["after"]:
            with TemporaryDirectory(dir=meta_path.parent) as staging:
                temporary = Path(staging) / meta_path.name
                temporary.write_text(payload, encoding="utf-8")
                temporary.replace(meta_path)

    for ply_path, _, _, report in updates:
        report["sha256After"] = check_sha256(ply_path, report["sha256Before"])
    return [report for _, _, _, report in updates]


def main() -> None:
    parser = argparse.ArgumentParser(description="Apply normalization v2 to the meta.json files in a P1-INT manifest.")
    parser.add_argument("manifest", type=Path)
    args = parser.parse_args()
    print(json.dumps(update_manifest_assets(args.manifest), indent=2))


if __name__ == "__main__":
    main()
