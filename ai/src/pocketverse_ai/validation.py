from io import BytesIO
from os import PathLike
from pathlib import Path

from PIL import Image, ImageOps, UnidentifiedImageError

from .errors import GenerationError

ImageInput = str | PathLike[str] | bytes
MAX_IMAGE_BYTES = 20_000_000


def validate_image(image: ImageInput) -> Image.Image:
    try:
        if isinstance(image, bytes):
            data = image
        else:
            with Path(image).open("rb") as source:
                data = source.read(MAX_IMAGE_BYTES + 1)
    except OSError as exc:
        raise GenerationError("IMAGE_INVALID_FORMAT", "Could not read the input image.") from exc

    if len(data) > MAX_IMAGE_BYTES:
        raise GenerationError("IMAGE_TOO_LARGE", "The image exceeds 20 MB.")
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        image_format = "PNG"
    elif data.startswith(b"\xff\xd8\xff"):
        image_format = "JPEG"
    else:
        raise GenerationError("IMAGE_INVALID_FORMAT", "Expected JPEG or PNG image bytes.")

    try:
        with Image.open(BytesIO(data), formats=[image_format]) as opened:
            if min(opened.size) < 256 or max(opened.size) > 8192:
                raise GenerationError("IMAGE_RESOLUTION", "Image sides must be between 256 and 8192 px.")
            opened.verify()
        with Image.open(BytesIO(data), formats=[image_format]) as opened:
            oriented = ImageOps.exif_transpose(opened)
            has_alpha = "A" in oriented.getbands() or "transparency" in oriented.info
            return oriented.convert("RGBA" if has_alpha else "RGB")
    except Image.DecompressionBombError as exc:
        raise GenerationError("IMAGE_RESOLUTION", "The image exceeds the resolution limit.") from exc
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError) as exc:
        raise GenerationError("IMAGE_INVALID_FORMAT", "Could not decode the input image.") from exc
