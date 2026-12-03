import json
import math
import shutil
from datetime import datetime
from pathlib import Path
from tempfile import NamedTemporaryFile, TemporaryFile
from typing import Any, BinaryIO, Literal, Protocol

from .contracts import ASSET_VALIDATOR
from .errors import ApiError, not_found, uuid_id

AssetKind = Literal["ply", "preview", "thumbnail"]
ASSET_FILES = {"ply": "model.ply", "preview": "preview.png", "thumbnail": "thumb.webp"}
Metadata = dict[str, Any]


class AssetStore(Protocol):
    def list(self, limit: int) -> list[Metadata]: ...
    def get(self, asset_id: str) -> Metadata: ...
    def rename(self, asset_id: str, name: str) -> Metadata: ...
    def delete(self, asset_id: str) -> None: ...
    def open_file(self, asset_id: str, kind: AssetKind) -> tuple[Metadata, BinaryIO]: ...
    def check(self) -> None: ...


def local_directory(data_dir: Path, category: str) -> Path:
    location = data_dir / "storage" / category / "local"
    if location.resolve() != location:
        raise OSError("Storage directory traverses a link.")
    return location


def local_child(directory: Path, name: str) -> Path:
    path = directory / name
    if path.resolve() != path:
        raise not_found()
    return path


def save_upload(path: Path, source: BinaryIO) -> None:
    path.parent.mkdir(parents=True)
    try:
        with path.open("xb") as destination:
            shutil.copyfileobj(source, destination, length=1024 * 1024)
    except BaseException:
        discard_upload(path)
        raise


def discard_upload(path: Path) -> None:
    path.unlink(missing_ok=True)
    path.parent.rmdir()


def read_json(data: bytes | bytearray) -> Any:
    return json.loads(data, parse_constant=reject_non_json_number, parse_float=finite_float)


def reject_non_json_number(value: str) -> None:
    raise ValueError(f"Invalid JSON number: {value}")


def finite_float(value: str) -> float:
    number = float(value)
    if not math.isfinite(number):
        reject_non_json_number(value)
    return number


def write_json(path: Path, value: dict) -> None:
    tmp = NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, prefix=f".{path.stem}-", delete=False)
    temporary = Path(tmp.name)
    try:
        with tmp:
            json.dump(value, tmp, ensure_ascii=True, indent=2, allow_nan=False)
            tmp.write("\n")
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


class LocalAssetStore:
    def __init__(self, data_dir: Path):
        self.data_dir = data_dir

    @property
    def root(self) -> Path:
        return local_directory(self.data_dir, "assets")

    def check(self) -> None:
        for folder in (self.root, local_directory(self.data_dir, "uploads")):
            folder.mkdir(parents=True, exist_ok=True)
            with TemporaryFile(dir=folder) as probe:
                probe.write(b"ok")

    def _read(self, asset_id: str) -> tuple[Path, Metadata]:
        uuid_id(asset_id)
        folder = local_child(self.root, asset_id)
        path = local_child(folder, "meta.json")
        try:
            metadata = read_json(path.read_bytes())
        except (FileNotFoundError, NotADirectoryError, IsADirectoryError, ValueError):
            raise not_found() from None
        if not ASSET_VALIDATOR.is_valid(metadata) or metadata["assetId"] != asset_id:
            raise not_found()
        return path, metadata

    def list(self, limit: int) -> list[Metadata]:
        root = self.root
        if not root.exists():
            return []
        items = []
        for folder in root.iterdir():
            if folder.name.startswith(".") or not folder.is_dir():
                continue
            try:
                items.append(self.get(folder.name))
            except ApiError as exc:
                if exc.code != "NOT_FOUND":
                    raise
        items.sort(key=lambda asset: datetime.fromisoformat(asset["createdAt"].upper()), reverse=True)
        return items[:limit]

    def get(self, asset_id: str) -> Metadata:
        return self._read(asset_id)[1]

    def rename(self, asset_id: str, name: str) -> Metadata:
        path, metadata = self._read(asset_id)
        metadata["name"] = name
        write_json(path, metadata)
        return metadata

    def delete(self, asset_id: str) -> None:
        path, _ = self._read(asset_id)
        try:
            # Unpublish the entire asset before removing its files.
            removed = path.parent.rename(path.parent.with_name(f".deleting-{asset_id}"))
        except FileNotFoundError:
            raise not_found() from None
        shutil.rmtree(removed)

    def open_file(self, asset_id: str, kind: AssetKind) -> tuple[Metadata, BinaryIO]:
        path, metadata = self._read(asset_id)
        filename = ASSET_FILES[kind]
        if metadata["files"].get(kind) != filename:
            raise not_found()
        file_path = local_child(path.parent, filename)
        if not file_path.is_file():
            raise not_found()
        try:
            return metadata, file_path.open("rb")
        except FileNotFoundError:
            raise not_found() from None
