from io import BytesIO

import pytest
from PIL import Image

from pocketverse_ai import GenerationError
from pocketverse_ai.validation import MAX_IMAGE_BYTES, validate_image


def encoded_image(fmt="PNG", size=(256, 300), mode="RGB", **kwargs):
    output = BytesIO()
    Image.new(mode, size).save(output, format=fmt, **kwargs)
    return output.getvalue()


def test_magic_bytes_override_filename(tmp_path):
    path = tmp_path / "photo.webp"
    path.write_bytes(encoded_image())
    assert validate_image(path).format is None
    assert validate_image(path).size == (256, 300)


def test_jpeg_exif_orientation():
    exif = Image.Exif()
    exif[274] = 6
    result = validate_image(encoded_image("JPEG", exif=exif))
    assert result.size == (300, 256)
    assert result.getexif().get(274) is None


def test_palette_transparency_is_preserved_for_idol():
    result = validate_image(encoded_image(mode="P", transparency=0))
    assert result.mode == "RGBA"
    assert result.getpixel((0, 0))[3] == 0


@pytest.mark.parametrize(
    ("image", "code"),
    [
        (lambda: b"invalid", "IMAGE_INVALID_FORMAT"),
        (lambda: b"\x89PNG\r\n\x1a\ninvalid", "IMAGE_INVALID_FORMAT"),
        (lambda: encoded_image()[:-20], "IMAGE_INVALID_FORMAT"),
        (lambda: encoded_image("JPEG")[:-50], "IMAGE_INVALID_FORMAT"),
        (lambda: encoded_image("WEBP"), "IMAGE_INVALID_FORMAT"),
        (lambda: bytes(MAX_IMAGE_BYTES + 1), "IMAGE_TOO_LARGE"),
        (lambda: encoded_image(size=(255, 256)), "IMAGE_RESOLUTION"),
        (lambda: encoded_image(size=(8193, 256)), "IMAGE_RESOLUTION"),
    ],
)
def test_reject_invalid_image(image, code):
    with pytest.raises(GenerationError) as caught:
        validate_image(image())
    assert caught.value.code == code


def test_accept_exact_size_and_resolution_limits():
    data = encoded_image(size=(8192, 256))
    padded = data + bytes(MAX_IMAGE_BYTES - len(data))
    assert validate_image(padded).size == (8192, 256)
