import json
import os
from pathlib import Path

import pytest
import torch
from PIL import Image

from pocketverse_ai import GenerationError, IdolRunner, inspect_ply
from pocketverse_ai.config import phase_data_dir
from pocketverse_ai.validation import validate_image

pytestmark = pytest.mark.gpu


@pytest.fixture(scope="module")
def image_path():
    path = Path(os.getenv("POCKETVERSE_IDOL_TEST_IMAGE") or phase_data_dir() / "inputs" / "fig-explorer.png")
    assert path.is_file(), f"GPU integration input missing: {path}"
    return path


@pytest.fixture(scope="module")
def runner():
    return IdolRunner(optimize=False, low_vram=os.getenv("POCKETVERSE_IDOL_TEST_LOW_VRAM") == "1")


def test_real_generation(runner, image_path, tmp_path):
    events = []
    result = runner.generate(image_path, "real", "low", 42, out_dir=tmp_path, on_progress=lambda *args: events.append(args))
    assert result.ply == inspect_ply(result.ply_path)
    assert result.ply.gaussian_count == 32_768
    assert result.metadata["ply"]["sha256"] == result.ply.sha256
    assert events == [
        ("preprocessing", 0), ("encoding", 0.2), ("sampling", 0.4),
        ("decoding", 0.6), ("saving", 0.8), ("saving", 1),
    ]
    assert list(result.metrics["stageSeconds"]) == [stage for stage, _ in events[:-1]]
    with Image.open(result.preview_path) as preview:
        assert preview.size == (1024, 1024)
    camera = json.loads(result.camera_path.read_text(encoding="utf-8"))
    assert set(camera) == {"yaw", "pitch", "radius", "fov"}


def test_wrapper_matches_direct_pipeline(runner, image_path, tmp_path):
    from idol import IdolPipeline
    from pocketverse_ai.config import FLUX2_VAE

    result = runner.generate(image_path, "synthetic", "low", 42, out_dir=tmp_path)
    direct = runner.pipeline
    if runner.low_vram:
        direct = IdolPipeline.from_pretrained(
            device=str(runner.device), optimize=False, dinov3_dtype="bf16",
            image_encoders={"flux2_vae": FLUX2_VAE},
        )
    expected = direct(validate_image(image_path), mode="synthetic", seed=42, num_gaussians=32_768)
    for attribute in ("xyz", "features_dc", "scaling", "rotation", "opacity"):
        actual = getattr(result.gaussian, attribute)
        reference = getattr(expected.gaussian, attribute).cpu()
        torch.testing.assert_close(actual, reference, rtol=1e-4, atol=1e-5)


def test_same_runner_recovers_after_oom(runner, image_path, tmp_path):
    device = runner.device
    original_fraction = torch.cuda.get_per_process_memory_fraction(device)
    torch.cuda.empty_cache()
    try:
        torch.cuda.set_per_process_memory_fraction(0.0, device)
        with pytest.raises(GenerationError) as caught:
            runner.generate(image_path, "real", "low", 42, out_dir=tmp_path)
        assert caught.value.code == "GPU_OOM"
        assert not (tmp_path / "meta.json").exists()
    finally:
        torch.cuda.set_per_process_memory_fraction(original_fraction, device)
    result = runner.generate(image_path, "real", "low", 42, out_dir=tmp_path)
    assert result.ply.gaussian_count == 32_768
