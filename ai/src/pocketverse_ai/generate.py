import argparse
import json
import sys
from pathlib import Path

from .errors import GenerationError
from .presets import GAUSSIAN_COUNTS
from .runner import IdolRunner
from .validation import validate_image


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate a Gaussian Splat asset with Idol.")
    parser.add_argument("--image", type=Path, required=True)
    parser.add_argument("--mode", choices=("real", "synthetic"), required=True)
    parser.add_argument("--quality", choices=GAUSSIAN_COUNTS, required=True)
    parser.add_argument("--out-dir", type=Path, required=True)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--steps", type=int, default=50)
    parser.add_argument("--low-vram", action="store_true")
    parser.add_argument("--no-optimize", action="store_true")
    args = parser.parse_args()
    if args.steps < 1:
        parser.error("--steps must be positive")

    try:
        # Feedback for invalid uploads does not depend on model access.
        validate_image(args.image)
        runner = IdolRunner(low_vram=args.low_vram, optimize=not args.no_optimize)
        result = runner.generate(args.image, args.mode, args.quality, args.seed, args.steps, out_dir=args.out_dir)
    except GenerationError as exc:
        print(f"{exc.code}: {exc}", file=sys.stderr)
        return 1
    print(json.dumps(result.metadata, indent=2, allow_nan=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
