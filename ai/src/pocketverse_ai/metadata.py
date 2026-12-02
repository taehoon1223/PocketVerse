import json
from datetime import datetime, timezone
from functools import cache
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
) -> dict:
    min_x, min_y, min_z = ply.bounds_min
    max_x, _, max_z = ply.bounds_max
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
        "normalization": {
            "position": [-(min_x + max_x) / 2, -min_y, -(min_z + max_z) / 2],
            "rotation": [0, 0, 0, 1],
            "scale": [1, 1, 1],
        },
        "metrics": metrics,
    }
    _validator().validate(metadata)
    path.write_text(json.dumps(metadata, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    return metadata
