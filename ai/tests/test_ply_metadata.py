import hashlib
import json
from math import acos, cos, pi, sin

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
    data["y"][0] = 0.25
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
    assert info.bounds_max == (0.5, 0.25, 0.25)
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


@pytest.fixture
def metadata_arguments(tmp_path):
    path = tmp_path / "fixture.ply"
    write_fixture(path)
    return dict(
        name="fixture", mode="real", quality="low", seed=42, steps=50, files={"ply": path.name},
        ply=inspect_ply(path), metrics={"totalSeconds": 1.0},
    )


def test_meta_schema_and_normalization(tmp_path, metadata_arguments):
    output = tmp_path / "meta.json"
    arguments = {**metadata_arguments, "camera": {"yaw": pi, "pitch": 0.0}}
    written = write_metadata(output, **arguments)
    assert json.loads(output.read_text(encoding="utf-8")) == written
    assert written["normalization"] == {
        "position": [-0.25, 0.25, 0.125], "rotation": [1, 0, 0, 0], "scale": [1, 1, 1]
    }
    assert written["ply"]["sha256"] == arguments["ply"].sha256
    arguments["quality"] = "invalid"
    with pytest.raises(ValidationError):
        write_metadata(output, **arguments)
    assert json.loads(output.read_text(encoding="utf-8")) == written


def rotate(vector, rotation):
    axis = np.asarray(rotation[:3])
    cross = np.cross(axis, vector)
    return vector + 2 * (rotation[3] * cross + np.cross(axis, cross))


def test_camera_alignment_and_floor_pivot(tmp_path, metadata_arguments):
    rng = np.random.default_rng(42)
    for yaw, pitch in zip(rng.uniform(-pi, pi, 20), rng.uniform(-acos(0.25), acos(0.25), 20)):
        written = write_metadata(
            tmp_path / "meta.json", **metadata_arguments, camera={"yaw": yaw, "pitch": pitch}
        )
        norm = written["normalization"]
        rotation = norm["rotation"]
        # save_ply maps each internal vector (x, y, z) to (x, -z, y).
        camera_in_ply = np.array([cos(pitch) * sin(yaw), -sin(pitch), cos(pitch) * cos(yaw)])
        np.testing.assert_allclose(rotate(camera_in_ply, rotation), [0, sin(pitch), cos(pitch)], atol=1e-6, rtol=0)
        np.testing.assert_allclose(rotate(np.array([0, -1, 0]), rotation), [0, 1, 0], atol=1e-6, rtol=0)
        minimum, maximum = written["bounds"]["min"], written["bounds"]["max"]
        floor = np.array([(minimum[0] + maximum[0]) / 2, maximum[1], (minimum[2] + maximum[2]) / 2])
        np.testing.assert_allclose(rotate(floor, rotation) + norm["position"], [0, 0, 0], atol=1e-6, rtol=0)


@pytest.mark.parametrize("camera", [None, {"yaw": 0.7, "pitch": 1.5}, {"yaw": -1.1, "pitch": -1.5}])
def test_missing_or_near_vertical_camera_gets_axis_correction_only(tmp_path, metadata_arguments, camera):
    written = write_metadata(tmp_path / "meta.json", **metadata_arguments, camera=camera)
    assert written["normalization"] == {
        "position": [-0.25, 0.25, 0.125], "rotation": [1, 0, 0, 0], "scale": [1, 1, 1]
    }
