import subprocess
import sys
from contextlib import contextmanager
from datetime import datetime, timezone
from time import sleep, time

from pocketverse_ai.config import DEFAULT_DATA_DIR, phase_data_dir

GPU_LOCK = DEFAULT_DATA_DIR / "locks" / "gpu-benchmark"


@contextmanager
def gpu_measurement(name: str):
    GPU_LOCK.parent.mkdir(parents=True, exist_ok=True)
    log = phase_data_dir() / f"{name}-nvidia-smi.log"
    log.parent.mkdir(parents=True, exist_ok=True)
    while True:
        try:
            GPU_LOCK.mkdir()
            break
        except FileExistsError:
            try:
                age_minutes = (time() - GPU_LOCK.stat().st_mtime) / 60
            except FileNotFoundError:
                continue
            print(f"Waiting for GPU benchmark lock ({age_minutes:.0f} min old).", file=sys.stderr, flush=True)
            sleep(30)

    def snapshot(phase: str):
        with log.open("a", encoding="utf-8") as stream:
            print(f"{datetime.now(timezone.utc).isoformat()} {phase}", file=stream, flush=True)
            subprocess.run(["nvidia-smi"], stdout=stream, stderr=subprocess.STDOUT, check=True)

    owner = GPU_LOCK / "owner.txt"
    try:
        owner.write_text(f"P1-AI\n{datetime.now(timezone.utc).isoformat()}\n", encoding="utf-8")
        snapshot("start")
        try:
            yield
        finally:
            snapshot("end")
    finally:
        owner.unlink(missing_ok=True)
        GPU_LOCK.rmdir()


if __name__ == "__main__":
    if len(sys.argv) < 3:
        raise SystemExit("Usage: gpu_lock.py NAME COMMAND [ARGS ...]")
    with gpu_measurement(sys.argv[1]):
        raise SystemExit(subprocess.call(sys.argv[2:]))
