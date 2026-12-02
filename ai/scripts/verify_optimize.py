"""Exercise the CUDA compiler and Idol's cuDNN SDPA route without model weights."""

import os
from importlib.metadata import PackageNotFoundError, version
from time import perf_counter
from traceback import print_exc

import torch

from gpu_lock import gpu_measurement
from pocketverse_ai.config import phase_data_dir


def pointwise(value):
    return value.sin() + value.square()


def verify_compile():
    value = torch.linspace(-1, 1, 8192, device="cuda")
    compiled = torch.compile(pointwise, dynamic=False, fullgraph=True)
    torch.testing.assert_close(compiled(value), pointwise(value))


def verify_cudnn_attention():
    from idol.models import layers

    backend = layers.ATTN_BACKEND
    layers.ATTN_BACKEND = "sdpa_cudnn"
    try:
        # B=2 for batched CFG. Joint block: 8192 latent + 4101 image + 1 camera token.
        for tokens in (4101, 8192, 12294):
            qkv = torch.randn((2, tokens, 3, 16, 64), device="cuda", dtype=torch.float16)
            attention = layers.scaled_dot_product_attention(*qkv.unbind(dim=2))
            assert attention.shape == (2, tokens, 16, 64)
            assert torch.isfinite(attention).all().item()
            print(f"  CUDA fp16 QKV B=2, L={tokens}, H=16, D=64: passed", flush=True)
            del qkv, attention
    finally:
        layers.ATTN_BACKEND = backend


def main():
    cache_dir = phase_data_dir() / "optimize-smoke"
    os.environ.setdefault("TORCHINDUCTOR_CACHE_DIR", str(cache_dir / "inductor"))
    os.environ.setdefault("TRITON_CACHE_DIR", str(cache_dir / "triton"))
    os.environ["ATTN_BACKEND"] = "sdpa"
    with gpu_measurement("optimize-smoke"):
        try:
            triton = version("triton-windows")
        except PackageNotFoundError:
            triton = "not installed"
        print(
            f"{torch.cuda.get_device_name()} sm_{''.join(map(str, torch.cuda.get_device_capability()))} "
            f"torch={torch.__version__} cuda={torch.version.cuda} "
            f"cudnn={torch.backends.cudnn.version()} triton-windows={triton}",
            flush=True,
        )
        failed = False
        for probe in (verify_compile, verify_cudnn_attention):
            started = perf_counter()
            try:
                probe()
                print(f"{probe.__name__}: passed ({perf_counter() - started:.2f}s)", flush=True)
            except Exception:
                print(f"{probe.__name__}: failed", flush=True)
                print_exc()
                failed = True
    return int(failed)


if __name__ == "__main__":
    raise SystemExit(main())
