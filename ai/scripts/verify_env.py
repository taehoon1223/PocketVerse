import argparse
import importlib
import json
import os
import platform
from importlib.metadata import distribution
from pathlib import Path

import torch
from huggingface_hub import auth_check, get_token, whoami
from huggingface_hub.errors import GatedRepoError, RepositoryNotFoundError
from torch.nn.functional import scaled_dot_product_attention

from gpu_lock import gpu_measurement
from pocketverse_ai.config import DINO_REPO, FLUX2_VAE, phase_data_dir


def huggingface_report() -> dict:
    token_available = get_token() is not None
    logged_in = False
    login_error = None
    if token_available:
        try:
            whoami()
            logged_in = True
        except Exception as exc:
            login_error = type(exc).__name__

    repos = {}
    for repo in (DINO_REPO, FLUX2_VAE):
        try:
            auth_check(repo)
            repos[repo] = {"status": "accessible"}
        except (GatedRepoError, RepositoryNotFoundError) as exc:
            repos[repo] = {
                "status": "denied",
                "error": type(exc).__name__,
                "httpStatus": exc.response.status_code if exc.response is not None else None,
            }
        except Exception as exc:
            repos[repo] = {"status": "unverified", "error": type(exc).__name__}
    return {"tokenAvailable": token_available, "loggedIn": logged_in, "loginError": login_error, "repositories": repos}


def cuda_report() -> dict:
    result = {
        "torch": torch.__version__,
        "cuda": torch.version.cuda,
        "cudaAvailable": torch.cuda.is_available(),
        "cudnn": torch.backends.cudnn.version(),
    }
    if not result["cudaAvailable"]:
        return result
    free, total = torch.cuda.mem_get_info()
    result.update(
        gpu=torch.cuda.get_device_name(),
        capability=torch.cuda.get_device_capability(),
        architectures=torch.cuda.get_arch_list(),
        totalVramBytes=total,
        freeVramBytes=free,
        bf16=torch.cuda.is_bf16_supported(including_emulation=False),
    )
    try:
        query = torch.randn((1, 2, 32, 32), device="cuda", dtype=torch.bfloat16)
        output = scaled_dot_product_attention(query, query, query)
        result["sdpaBf16Ok"] = bool(torch.isfinite(output).all().item()) and output.shape == query.shape
    except (RuntimeError, AssertionError) as exc:
        result.update(sdpaBf16Ok=False, sdpaError=type(exc).__name__)
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description="Verify the PocketVerse Windows CUDA and Hugging Face environment.")
    parser.add_argument("--output", type=Path, default=phase_data_dir() / "env.json")
    args = parser.parse_args()
    os.environ["ATTN_BACKEND"] = "sdpa"
    try:
        triton = importlib.import_module("triton")
        triton_report = {"importable": True, "version": getattr(triton, "__version__", None)}
    except Exception as exc:
        triton_report = {"importable": False, "error": type(exc).__name__}
    idol = distribution("idol")
    direct_url = json.loads(idol.read_text("direct_url.json") or "{}")
    hub = huggingface_report()
    with gpu_measurement("environment"):
        cuda = cuda_report()
    result = {
        "python": platform.python_version(),
        "idol": {"version": idol.version, "commit": direct_url.get("vcs_info", {}).get("commit_id")},
        "attentionBackend": os.environ["ATTN_BACKEND"],
        **cuda,
        "triton": triton_report,
        "huggingface": hub,
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    encoded = json.dumps(result, indent=2) + "\n"
    args.output.write_text(encoded, encoding="utf-8")
    print(encoded, end="")
    return 0 if (
        result.get("capability") == (12, 0)
        and "sm_120" in result.get("architectures", [])
        and result.get("bf16") and result.get("sdpaBf16Ok")
    ) else 1


if __name__ == "__main__":
    raise SystemExit(main())
