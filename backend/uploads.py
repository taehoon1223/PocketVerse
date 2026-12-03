from pathlib import PurePosixPath
from secrets import randbelow
from typing import AsyncIterator

from fastapi import Request
from PIL import Image
from pydantic import ValidationError
from python_multipart.multipart import parse_options_header
from starlette.datastructures import UploadFile
from starlette.formparsers import MultiPartException, MultiPartParser

from .contracts import GenerationFields, GenerationParams
from .errors import ApiError, validation_error

MAX_IMAGE_BYTES = 20_000_000
SIGNATURES = {"png": b"\x89PNG\r\n\x1a\n", "jpg": b"\xff\xd8\xff"}


class UploadTooLarge(MultiPartException):
    pass


class GenerationMultipartParser(MultiPartParser):
    def on_part_begin(self) -> None:
        super().on_part_begin()
        self.file_bytes = 0

    def on_part_data(self, data: bytes, start: int, end: int) -> None:
        # UploadFile.size is updated after the parser has processed the HTTP chunk.
        if self._current_part.file is not None:
            self.file_bytes += end - start
            if self.file_bytes > MAX_IMAGE_BYTES:
                raise UploadTooLarge("Image exceeds 20,000,000 bytes.")
        super().on_part_data(data, start, end)


async def generation_form(request: Request) -> AsyncIterator[tuple[UploadFile, GenerationParams]]:
    media_type, _ = parse_options_header(request.headers.get("content-type", ""))
    if media_type != b"multipart/form-data":
        raise ApiError(422, "VALIDATION_ERROR", "Expected multipart/form-data.")
    try:
        form = await GenerationMultipartParser(request.headers, request.stream(), max_files=1, max_fields=4).parse()
    except UploadTooLarge as exc:
        raise ApiError(413, "IMAGE_TOO_LARGE", exc.message) from None
    except MultiPartException as exc:
        raise ApiError(422, "VALIDATION_ERROR", exc.message) from None

    try:
        values = dict(form)
        upload = values.pop("image", None)
        if not isinstance(upload, UploadFile):
            raise ApiError(422, "VALIDATION_ERROR", "An image file is required.")
        if len(form.multi_items()) != len(form):
            raise ApiError(422, "VALIDATION_ERROR", "Multipart fields must be unique.")
        try:
            fields = GenerationFields.model_validate(values)
        except ValidationError as exc:
            raise validation_error(exc.errors()) from None

        stem = PurePosixPath((upload.filename or "").replace("\\", "/")).stem
        yield upload, GenerationParams(
            mode=fields.mode,
            quality=fields.quality,
            seed=fields.seed if fields.seed is not None else randbelow(2**31),
            name=fields.name if fields.name is not None else stem[:80] or "image",
        )
    finally:
        await form.close()


def image_extension(upload: UploadFile) -> str:
    header = upload.file.read(8)
    extension = next((ext for ext, magic in SIGNATURES.items() if header.startswith(magic)), None)
    if extension is None:
        raise ApiError(400, "IMAGE_INVALID_FORMAT", "Image must be a JPEG or PNG.")
    upload.file.seek(0)
    try:
        with Image.open(upload.file, formats=["PNG" if extension == "png" else "JPEG"]) as image:
            if min(image.size) < 256 or max(image.size) > 8192:
                raise ApiError(400, "IMAGE_RESOLUTION", "Image sides must be between 256 and 8192 pixels.")
            image.verify()
    except Image.DecompressionBombError:
        raise ApiError(400, "IMAGE_RESOLUTION", "Image sides must be between 256 and 8192 pixels.") from None
    except (OSError, SyntaxError, ValueError):
        raise ApiError(400, "IMAGE_INVALID_FORMAT", "Image could not be read as a JPEG or PNG.") from None
    upload.file.seek(0)
    return extension
