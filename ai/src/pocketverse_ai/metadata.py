import json
from collections.abc import Mapping
from datetime import datetime, timezone
from functools import cache
from math import cos, pi, sin
from pathlib import Path
from uuid import uuid4

from jsonschema import Draft202012Validator

from .config import CFG_STRENGTH, FLUX2_VAE, MODEL
from .ply import PlyInfo


@cache
def _validator() -> Draft202012Validator:
    here = Path(__file__).resolve()
    bundled = here.with_name("asset-metadata.schema.json")
    source = bundled if bundled.is_file() else here.parents[3] / "shared/schemas/asset-metadata.schema.json"
    schema = json.loads(source.read_text(encoding="utf-8"))
    Draft202012Validator.check_schema(schema)
    return Draft202012Validator(schema, format_checker=Draft202012Validator.FORMAT_CHECKER)


def update_normalization(metadata: dict, camera: Mapping[str, float] | None = None) -> dict:
    """Return schema-validated metadata with the DATA_MODEL v2 transform."""
    min_x, _, min_z = metadata["bounds"]["min"]
    max_x, max_y, max_z = metadata["bounds"]["max"]
    center_x, center_z = (min_x + max_x) / 2, (min_z + max_z) / 2
    theta = camera["yaw"] - pi if camera is not None and cos(camera["pitch"]) >= 0.25 else 0.0
    cos_theta, sin_theta = cos(theta), sin(theta)
    # Apply the X half-turn first, then the Y rotation, and negate the rotated bottom center.
    normalization = {
        "position": [
            -cos_theta * center_x + sin_theta * center_z,
            max_y,
            sin_theta * center_x + cos_theta * center_z,
        ],
        "rotation": [cos(theta / 2), 0, -sin(theta / 2), 0],
        "scale": [1, 1, 1],
    }
    updated = {**metadata, "normalization": normalization}
    _validator().validate(updated)
    return updated


def write_metadata(
    path: Path,
    *,
    name: str,
    mode: str,
    quality: str,
    seed: int,
    steps: int,
    files: dict[str, str],
    ply: PlyInfo,
    metrics: dict,
    camera: Mapping[str, float] | None = None,
) -> dict:
    metadata = {
        "schemaVersion": 1,
        "assetId": str(uuid4()),
        "name": name,
        "createdAt": datetime.now(timezone.utc).isoformat(),
        "source": {
            "mode": mode,
            "quality": quality,
            "seed": seed,
            "steps": steps,
            "cfgStrength": CFG_STRENGTH,
            "model": MODEL,
            "flux2Vae": FLUX2_VAE,
        },
        "files": files,
        "ply": {
            "gaussianCount": ply.gaussian_count,
            "fileSizeBytes": ply.file_size_bytes,
            "sha256": ply.sha256,
            "shDegree": ply.sh_degree,
            "format": "3dgs-ply",
        },
        "bounds": {"min": list(ply.bounds_min), "max": list(ply.bounds_max)},
        "metrics": metrics,
    }
    metadata = update_normalization(metadata, camera)
    path.write_text(json.dumps(metadata, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    return metadata
