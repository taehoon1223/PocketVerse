import hashlib
import json

import numpy as np
import pytest
from jsonschema import ValidationError
from plyfile import PlyData, PlyElement

from pocketverse_ai import inspect_ply
from pocketverse_ai.metadata import write_metadata
from pocketverse_ai.presets import GAUSSIAN_COUNTS

FIXTURE_PROPERTIES = (
    "x", "y", "z", "nx", "ny", "nz", "f_dc_0", "f_dc_1", "f_dc_2", "opacity",
    "scale_0", "scale_1", "scale_2", "rot_0", "rot_1", "rot_2", "rot_3",
)


def write_fixture(path, *, properties=FIXTURE_PROPERTIES, count=32_768, text=False, dtype="f4"):
    data = np.zeros(count, dtype=[(name, dtype) for name in properties])
    data["x"][0] = 0.5
    data["y"][1] = -0.5
    data["z"][1] = 0.25
    PlyData([PlyElement.describe(data, "vertex")], text=text).write(str(path))


def test_presets():
    assert GAUSSIAN_COUNTS == {"low": 32_768, "medium": 65_536, "high": 131_072, "ultra": 262_144}


def test_inspection_preserves_fixture_bytes(tmp_path):
    path = tmp_path / "fixture.ply"
    write_fixture(path)
    before = path.read_bytes()
    info = inspect_ply(path)
    assert info.gaussian_count == 32_768
    assert info.properties == FIXTURE_PROPERTIES
    assert info.sh_degree == 0
    assert info.bounds_min == (0, -0.5, 0)
    assert info.bounds_max == (0.5, 0, 0.25)
    assert info.file_size_bytes == len(before)
    assert info.sha256 == hashlib.sha256(before).hexdigest()
    assert path.read_bytes() == before


@pytest.mark.parametrize(
    "kwargs",
    [
        {"count": 32_769},
        {"dtype": "f8"},
        {"properties": tuple(reversed(FIXTURE_PROPERTIES))},
        {"properties": (*FIXTURE_PROPERTIES, "f_rest_0")},
    ],
)
def test_reject_invalid_ply_fixture(tmp_path, kwargs):
    path = tmp_path / "fixture.ply"
    write_fixture(path, **kwargs)
    with pytest.raises(ValueError, match="Idol PLY"):
        inspect_ply(path)


def test_reject_ascii_fixture(tmp_path):
    path = tmp_path / "fixture.ply"
    write_fixture(path, count=2, text=True)
    with pytest.raises(ValueError, match="binary vertex"):
        inspect_ply(path)


def test_meta_schema_and_normalization(tmp_path):
    path = tmp_path / "fixture.ply"
    write_fixture(path)
    ply = inspect_ply(path)
    output = tmp_path / "meta.json"
    arguments = dict(
        name="fixture", mode="real", quality="low", seed=42, steps=50, files={"ply": path.name},
        ply=ply, metrics={"totalSeconds": 1.0},
    )
    written = write_metadata(output, **arguments)
    assert json.loads(output.read_text(encoding="utf-8")) == written
    assert written["normalization"] == {
        "position": [-0.25, 0.5, -0.125], "rotation": [0, 0, 0, 1], "scale": [1, 1, 1]
    }
    assert written["ply"]["sha256"] == ply.sha256
    arguments["quality"] = "invalid"
    with pytest.raises(ValidationError):
        write_metadata(output, **arguments)
    assert json.loads(output.read_text(encoding="utf-8")) == written
