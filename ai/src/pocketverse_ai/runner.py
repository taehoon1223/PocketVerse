import json
import os
import sys
from collections.abc import Callable
from contextlib import ExitStack, contextmanager
from dataclasses import dataclass, field
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Lock
from time import perf_counter
from typing import TYPE_CHECKING, Literal, TypeVar
from uuid import uuid4

import numpy as np
import torch

from .config import CFG_STRENGTH, FLUX2_VAE, MIB, RESCALE_T, phase_data_dir
from .errors import GenerationError
from .metadata import write_metadata
from .ply import PlyInfo, inspect_ply
from .presets import GAUSSIAN_COUNTS, Quality
from .validation import ImageInput, validate_image

if TYPE_CHECKING:
    from idol.gaussian import Gaussian

Mode = Literal["synthetic", "real"]
Stage = Literal["preprocessing", "encoding", "sampling", "decoding", "saving"]
ProgressCallback = Callable[[Stage, float], None]
T = TypeVar("T")
_GPU_JOB = Lock()
_GAUSSIAN_FIELDS = ("xyz", "features_dc", "scaling", "rotation", "opacity")


@dataclass(frozen=True)
class StageMetrics:
    seconds: float
    peak_allocated_mib: float
    peak_reserved_mib: float
    free_vram_mib: float


@dataclass
class GenerationMetrics:
    started: float = field(default_factory=perf_counter, repr=False)
    stages: dict[Stage, StageMetrics] = field(default_factory=dict)

    def as_dict(self) -> dict:
        return {
            "totalSeconds": perf_counter() - self.started,
            "stageSeconds": {name: stage.seconds for name, stage in self.stages.items()},
            "peakVramAllocatedMiB": max((stage.peak_allocated_mib for stage in self.stages.values()), default=0),
            "peakVramReservedMiB": max((stage.peak_reserved_mib for stage in self.stages.values()), default=0),
            "stagePeakVramAllocatedMiB": {name: stage.peak_allocated_mib for name, stage in self.stages.items()},
            "stagePeakVramReservedMiB": {name: stage.peak_reserved_mib for name, stage in self.stages.items()},
            "stageEndFreeVramMiB": {name: stage.free_vram_mib for name, stage in self.stages.items()},
        }


@dataclass(frozen=True)
class GenerationResult:
    gaussian: "Gaussian"  # CPU tensors so callers can retain results between GPU jobs.
    ply_path: Path
    preview_path: Path
    camera_path: Path
    metadata_path: Path
    ply: PlyInfo
    metadata: dict
    metrics: dict


class IdolRunner:
    def __init__(self, *, low_vram: bool = False, optimize: bool = True):
        self.low_vram = low_vram
        if not torch.cuda.is_available():
            raise GenerationError("MODEL_UNAVAILABLE", "IdolRunner requires CUDA.")
        self.device = torch.device("cuda", torch.cuda.current_device())
        with _GPU_JOB:
            self.pipeline = self._run_cuda_job(lambda: self._load_pipeline(optimize))

    def _load_pipeline(self, optimize: bool):
        os.environ["ATTN_BACKEND"] = "sdpa"
        os.environ.setdefault("HF_HUB_CACHE", str(phase_data_dir() / "hub"))
        os.environ.setdefault("HF_XET_CACHE", str(phase_data_dir() / "xet"))
        try:
            from idol import IdolPipeline
            from idol.models import layers
            from idol.pipeline import compile_for_sampling

            layers.ATTN_BACKEND = "sdpa"
            pipeline = IdolPipeline.from_pretrained(
                device="cpu" if self.low_vram else str(self.device),
                dinov3_dtype="bf16",
                optimize=optimize,
                image_encoders={"flux2_vae": FLUX2_VAE},
            )
            if self.low_vram:
                pipeline.device = self.device
                pipeline.image_encoder.device = self.device
                pipeline.background_remover.half()
                pipeline.optimize = optimize
                if optimize:
                    # Match the SDK's CUDA constructor after loading the weights on CPU.
                    pipeline.cudnn_attention = torch.cuda.get_device_capability(self.device)[0] >= 8
                    compile_for_sampling(pipeline.denoiser)
                # The SDK moves this plain tensor on its first forward. Register it
                # so .to("cpu") also offloads it after sampling, including on OOM.
                embedder = pipeline.denoiser.pos_embedder
                freqs = embedder.freqs
                del embedder.freqs
                embedder.register_buffer("freqs", freqs, persistent=False)
            return pipeline
        except torch.cuda.OutOfMemoryError:
            raise
        except Exception as exc:
            raise GenerationError(
                "MODEL_UNAVAILABLE", f"Could not load Idol or its encoders ({type(exc).__name__})."
            ) from exc

    def _run_cuda_job(self, operation: Callable[[], T], metrics: GenerationMetrics | None = None) -> T:
        try:
            return operation()
        except torch.cuda.OutOfMemoryError:
            pass
        # Leave the exception handler first so the traceback releases stage tensors.
        torch.cuda.empty_cache()
        raise GenerationError(
            "GPU_OOM",
            "CUDA ran out of memory while running Idol.",
            metrics=metrics.as_dict() if metrics is not None else None,
        )

    @contextmanager
    def _stage(self, metrics: GenerationMetrics, name: Stage, *modules: torch.nn.Module):
        torch.cuda.synchronize(self.device)
        torch.cuda.reset_peak_memory_stats(self.device)
        started = perf_counter()
        try:
            if self.low_vram:
                for module in modules:
                    module.to(self.device)
            yield
            torch.cuda.synchronize(self.device)
        finally:
            if self.low_vram and modules:
                for module in modules:
                    module.to("cpu")
                torch.cuda.empty_cache()
            metrics.stages[name] = StageMetrics(
                seconds=perf_counter() - started,
                peak_allocated_mib=torch.cuda.max_memory_allocated(self.device) / MIB,
                peak_reserved_mib=torch.cuda.max_memory_reserved(self.device) / MIB,
                free_vram_mib=torch.cuda.mem_get_info(self.device)[0] / MIB,
            )

    def generate(
        self,
        image: ImageInput,
        mode: Mode,
        quality: Quality,
        seed: int,
        steps: int = 50,
        on_progress: ProgressCallback | None = None,
        *,
        out_dir: str | Path | None = None,
        on_sampling_step: Callable[[int, int], None] | None = None,
    ) -> GenerationResult:
        """Generate one asset. Report stage starts as fractions of 1 and saving completion as 1."""
        if mode not in ("synthetic", "real") or quality not in GAUSSIAN_COUNTS or steps < 1:
            raise ValueError("Expected a supported mode and quality and at least one sampling step.")
        name = (Path(image).stem if not isinstance(image, bytes) else "asset")[:80] or "asset"
        destination = Path(out_dir) if out_dir is not None else phase_data_dir() / "outputs" / uuid4().hex
        with _GPU_JOB:
            metrics = GenerationMetrics()
            return self._run_cuda_job(
                lambda: self._generate(
                    image, mode, quality, seed, steps, on_progress, destination, name, metrics, on_sampling_step,
                ),
                metrics,
            )

    @torch.no_grad()
    def _generate(self, image, mode, quality, seed, steps, on_progress, destination, name, metrics, on_sampling_step):
        """Instrument the inference stages of IdolPipeline.__call__ at 52e558a (Apache-2.0)."""
        from idol.camera import decode_camera
        from idol.sampler import sample_flow
        from tensordict import TensorDict

        def progress(stage: Stage, index: int):
            if on_progress is not None:
                on_progress(stage, index / 5)

        pipeline = self.pipeline
        encoder = pipeline.image_encoder
        progress("preprocessing", 0)
        with self._stage(metrics, "preprocessing", pipeline.background_remover):
            prepared = pipeline.preprocess(validate_image(image), mode=mode)
            pixels = torch.from_numpy(np.array(prepared)).permute(2, 0, 1).float().div(255.0)[None].to(self.device)

        progress("encoding", 1)
        with self._stage(metrics, "encoding", encoder.dinov3, encoder.flux2_vae):
            torch.manual_seed(seed)
            cond = encoder(pixels)
            del pixels

        progress("sampling", 2)
        denoiser = pipeline.denoiser
        sampling_model = denoiser
        if on_sampling_step is not None:
            # SDK 52e558a uses one batched or two separate forwards per Euler step with CFG.
            calls_per_step = 2 if CFG_STRENGTH > 0 and not pipeline.optimize else 1
            calls = 0

            def sampling_model(*args):
                nonlocal calls
                prediction = denoiser(*args)
                calls += 1
                if calls % calls_per_step == 0:
                    on_sampling_step(calls // calls_per_step, steps)
                return prediction

        with self._stage(metrics, "sampling", denoiser):
            noise = TensorDict(
                {
                    "latent": torch.randn(1, denoiser.q_token_length, denoiser.in_channels, device=self.device),
                    "camera": torch.randn(1, 1, denoiser.cam_channels, device=self.device),
                },
                batch_size=1,
                device=self.device,
            )
            with ExitStack() as settings:
                settings.enter_context(pipeline._sampling_settings())
                if sys.platform == "win32" and pipeline.optimize:
                    from torch._inductor import config as inductor_config

                    # Long generated Triton filenames can exceed Win32 MAX_PATH.
                    settings.enter_context(inductor_config.patch("triton.unique_kernel_names", False))
                sample = sample_flow(
                    sampling_model, noise, cond=cond, neg_cond=cond.apply(torch.zeros_like),
                    steps=steps, rescale_t=RESCALE_T, cfg_strength=CFG_STRENGTH,
                    verbose=False, batch_cfg=pipeline.optimize,
                )
            del noise, cond

        progress("decoding", 3)
        with self._stage(metrics, "decoding", pipeline.decoder, pipeline.decoder_gs):
            gaussian = pipeline.decode(sample["latent"], GAUSSIAN_COUNTS[quality])
            camera = decode_camera(sample["camera"][0, 0])
            del sample

        progress("saving", 4)
        destination.mkdir(parents=True, exist_ok=True)
        files = {"ply": f"{name}.ply", "preview": f"{name}_input.png", "camera": f"{name}_camera.json"}
        output_names = (*files.values(), "meta.json")
        if any((destination / filename).exists() for filename in output_names):
            raise FileExistsError(f"Generation files already exist in {destination}. Use a fresh output directory.")
        with TemporaryDirectory(dir=destination) as temporary:
            staging = Path(temporary)
            with self._stage(metrics, "saving"):
                ply_path = staging / files["ply"]
                gaussian.save_ply(str(ply_path))
                prepared.save(staging / files["preview"])
                (staging / files["camera"]).write_text(
                    json.dumps(camera, indent=2, allow_nan=False) + "\n", encoding="utf-8"
                )
                ply = inspect_ply(ply_path)
                for attribute in _GAUSSIAN_FIELDS:
                    setattr(gaussian, attribute, getattr(gaussian, attribute).cpu())
            measurements = metrics.as_dict()
            metadata = write_metadata(
                staging / "meta.json", name=name, mode=mode, quality=quality, seed=seed,
                steps=steps, files=files, ply=ply, metrics=measurements, camera=camera,
            )
            published = []
            try:
                for filename in output_names:
                    target = destination / filename
                    (staging / filename).rename(target)
                    published.append(target)
            except OSError:
                for target in published:
                    target.unlink()
                raise
        progress("saving", 5)
        return GenerationResult(
            gaussian=gaussian,
            ply_path=destination / files["ply"],
            preview_path=destination / files["preview"],
            camera_path=destination / files["camera"],
            metadata_path=destination / "meta.json",
            ply=ply,
            metadata=metadata,
            metrics=measurements,
        )
