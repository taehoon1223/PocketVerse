import hashlib
import os
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from plyfile import PlyData


IDOL_PROPERTIES = tuple(
    "x y z nx ny nz f_dc_0 f_dc_1 f_dc_2 opacity scale_0 scale_1 scale_2 rot_0 rot_1 rot_2 rot_3".split()
)


@dataclass(frozen=True)
class PlyInfo:
    gaussian_count: int
    properties: tuple[str, ...]
    sh_degree: int
    bounds_min: tuple[float, float, float]
    bounds_max: tuple[float, float, float]
    file_size_bytes: int
    sha256: str


def inspect_ply(path: str | Path) -> PlyInfo:
    with Path(path).open("rb") as source:
        ply = PlyData.read(source, mmap=False)
        if ply.text or tuple(element.name for element in ply.elements) != ("vertex",):
            raise ValueError("Idol PLY requires one binary vertex element.")
        vertex = ply["vertex"]
        properties = tuple(prop.name for prop in vertex.properties)
        fields = vertex.data.dtype.fields
        if properties != IDOL_PROPERTIES or any(
            fields[name][0].kind != "f" or fields[name][0].itemsize != 4 for name in properties
        ):
            raise ValueError("Idol PLY requires the 17 ordered float32 properties.")
        count = vertex.count
        if not 32_768 <= count <= 1_048_576 or count % 32:
            raise ValueError("Idol PLY vertex count is outside the supported range or is not a multiple of 32.")
        file_size = os.fstat(source.fileno()).st_size
        if source.tell() != file_size:
            raise ValueError("Unexpected data follows the Idol PLY vertex element.")
        for name in properties:
            if not np.isfinite(vertex[name]).all():
                raise ValueError(f"Non-finite values in Idol PLY property {name}.")
        source.seek(0)
        digest = hashlib.file_digest(source, "sha256").hexdigest()
    return PlyInfo(
        gaussian_count=count,
        properties=properties,
        sh_degree=0,
        bounds_min=tuple(float(vertex[axis].min()) for axis in ("x", "y", "z")),
        bounds_max=tuple(float(vertex[axis].max()) for axis in ("x", "y", "z")),
        file_size_bytes=file_size,
        sha256=digest,
    )
