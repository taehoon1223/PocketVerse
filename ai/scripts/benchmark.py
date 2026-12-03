import argparse
import itertools
import json
import os
import subprocess
import sys
from dataclasses import asdict
from datetime import datetime, timezone
from pathlib import Path
from time import perf_counter

import torch
from PIL import Image

from gpu_lock import gpu_measurement
from pocketverse_ai import GenerationError, IdolRunner
from pocketverse_ai.config import DINO_REPO, FLUX2_VAE, MIB, phase_data_dir
from pocketverse_ai.presets import GAUSSIAN_COUNTS

EXAMPLES = {"fig-explorer": "synthetic", "food-donut": "synthetic", "obj-stand-mixer": "real"}


def write_json(path: Path, payload):
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(payload, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    temporary.replace(path)


def prepare_inputs(examples: Path, inputs: Path):
    inputs.mkdir(parents=True, exist_ok=True)
    for name in EXAMPLES:
        with Image.open(examples / f"{name}.webp") as image:
            image.save(inputs / f"{name}.png")


def find_inputs(inputs: Path) -> list[dict]:
    cases = [{"path": str(inputs / f"{name}.png"), "mode": mode} for name, mode in EXAMPLES.items()]
    for path in sorted((inputs / "real").glob("*")):
        if path.is_file() and path.suffix.lower() in {".jpg", ".jpeg", ".png"}:
            cases.append({"path": str(path), "mode": "real"})
    missing = [item["path"] for item in cases if not Path(item["path"]).is_file()]
    if missing:
        raise SystemExit(f"Provide SDK examples using --sdk-examples. Missing: {missing}")
    return cases


def gpu_baseline() -> dict:
    value = subprocess.check_output(
        ["nvidia-smi", "--id=0", "--query-gpu=memory.total,memory.used", "--format=csv,noheader,nounits"],
        text=True,
    )
    total, used = (int(part) for part in value.strip().split(","))
    return {"totalMiB": total, "usedMiB": used}


def wddm_snapshot(pid: int) -> dict | None:
    command = (
        "Get-CimInstance -ClassName Win32_PerfFormattedData_GPUPerformanceCounters_GPUProcessMemory "
        f"""-Filter "Name LIKE 'pid[_]{pid}[_]%'" """
        + "| Select-Object Name,SharedUsage,DedicatedUsage | ConvertTo-Json -Compress"
    )
    try:
        result = subprocess.check_output(
            ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", command],
            text=True, stderr=subprocess.DEVNULL, timeout=8, creationflags=subprocess.CREATE_NO_WINDOW,
        ).strip()
        if not result:
            return None
        devices = json.loads(result)
        if isinstance(devices, dict):
            devices = [devices]
        return {
            "time": datetime.now(timezone.utc).isoformat(),
            "sharedBytes": sum(int(device["SharedUsage"]) for device in devices),
            "dedicatedBytes": sum(int(device["DedicatedUsage"]) for device in devices),
        }
    except (OSError, subprocess.SubprocessError, ValueError):
        return None


def run_case(spec_path: Path):
    spec = json.loads(spec_path.read_text(encoding="utf-8"))
    folder = spec_path.parent
    # The Windows venv launcher has a different PID from the CUDA process.
    (folder / "pid.txt").write_text(str(os.getpid()), encoding="ascii")
    os.environ["ATTN_BACKEND"] = "sdpa"
    os.environ["TORCHINDUCTOR_CACHE_DIR"] = str(folder / "inductor")
    os.environ["TRITON_CACHE_DIR"] = str(folder / "triton")
    fraction = spec["memoryFraction"]
    if fraction is not None:
        torch.cuda.set_per_process_memory_fraction(fraction)
    torch.cuda.reset_peak_memory_stats()
    status = {"runs": []}
    started = perf_counter()
    try:
        runner = IdolRunner(optimize=spec["optimize"], low_vram=spec["lowVram"])
        torch.cuda.synchronize()
        status["load"] = {"status": "succeeded"}
    except GenerationError as exc:
        status["load"] = {"status": "failed", "error": exc.code, "message": str(exc)}
    status["load"].update(
        seconds=perf_counter() - started,
        peakAllocatedMiB=torch.cuda.max_memory_allocated() / MIB,
        peakReservedMiB=torch.cuda.max_memory_reserved() / MIB,
    )
    write_json(folder / "results.json", status)
    if status["load"]["status"] == "failed":
        return

    warm_jobs = itertools.product(spec["inputs"], spec["qualities"])
    jobs = [("first", spec["inputs"][0], spec["qualities"][0])]
    jobs.extend(("warm", entry, quality) for entry, quality in warm_jobs)
    for number, (phase, entry, quality) in enumerate(jobs):
        image = Path(entry["path"])
        output = Path(spec["outputs"]) / f"{number:03}-{phase}-{image.stem}-{quality}"
        row = {
            "phase": phase, "input": image.name, "mode": entry["mode"], "quality": quality,
            "startedAt": datetime.now(timezone.utc).isoformat(),
        }
        print(row, flush=True)
        started = perf_counter()
        try:
            result = runner.generate(
                image, entry["mode"], quality, spec["seed"], spec["steps"], out_dir=output,
                on_progress=lambda stage, progress: print(f"{stage} {progress:.0%}", flush=True),
            )
            row.update(status="succeeded", metrics=result.metrics, ply=asdict(result.ply), output=str(result.ply_path))
        except GenerationError as exc:
            row.update(status="failed", error=exc.code, message=str(exc), metrics=exc.metrics)
        except Exception as exc:
            row.update(status="failed", error=type(exc).__name__, message=str(exc))
        row["elapsedSeconds"] = perf_counter() - started
        status["runs"].append(row)
        write_json(folder / "results.json", status)


def supervise_case(spec_path: Path, timeout: int) -> dict:
    folder = spec_path.parent
    pid_path = folder / "pid.txt"
    samples = []
    deadline = perf_counter() + timeout
    timed_out = False
    with (folder / "run.log").open("w", encoding="utf-8") as log:
        command = [sys.executable, __file__, "--case", str(spec_path)]
        with subprocess.Popen(command, stdout=log, stderr=subprocess.STDOUT) as child:
            try:
                while child.poll() is None:
                    try:
                        child.wait(timeout=min(5, max(0.01, deadline - perf_counter())))
                    except subprocess.TimeoutExpired:
                        if perf_counter() >= deadline:
                            timed_out = True
                            break
                        if pid_path.is_file():
                            pid_text = pid_path.read_text(encoding="ascii")
                            if pid_text.isdigit():
                                sample = wddm_snapshot(int(pid_text))
                                if sample is not None:
                                    samples.append(sample)
            finally:
                if child.poll() is None:
                    subprocess.run(
                        ["taskkill.exe", "/PID", str(child.pid), "/T", "/F"],
                        stdout=log, stderr=subprocess.STDOUT, check=False,
                    )
                    child.wait()
    write_json(folder / "wddm.json", samples)
    results = folder / "results.json"
    status = json.loads(results.read_text(encoding="utf-8")) if results.exists() else {}
    return {
        **status,
        "processExit": child.returncode,
        "timeout": timed_out,
        "wddmSamples": len(samples),
        "wddmMemorySamples": samples,
        "wddmPeakSharedMiB": max(sample["sharedBytes"] for sample in samples) / MIB if samples else None,
        "logDirectory": str(folder),
    }


def main():
    data = phase_data_dir()
    report_directory = Path(__file__).resolve().parents[2] / "docs/benchmarks/data/ai"
    parser = argparse.ArgumentParser(description="Measure native Windows Idol inference and WDDM memory.")
    parser.add_argument("--sdk-examples", type=Path, help="Path to the pinned SDK's demo/examples directory.")
    parser.add_argument("--prepare-only", action="store_true", help="Convert the SDK WebP examples to PNG and exit.")
    residency = parser.add_mutually_exclusive_group()
    residency.add_argument("--include-low-vram", action="store_true")
    residency.add_argument("--low-vram-only", action="store_true", help="Run only the offload matrix after the default run.")
    parser.add_argument("--optimize-only", action="store_true", help="Retry only the optimized configurations.")
    parser.add_argument("--memory-fraction", type=float, help="Override the test cap inferred from available VRAM.")
    parser.add_argument("--timeout-seconds", type=int, default=1800, help="Deadline for an isolated configuration.")
    parser.add_argument("--case", type=Path, help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.case is not None:
        return run_case(args.case)
    if args.memory_fraction is not None and not 0 < args.memory_fraction <= 1:
        parser.error("--memory-fraction must be in (0, 1]")
    if args.timeout_seconds < 1:
        parser.error("--timeout-seconds must be positive")
    inputs = data / "inputs"
    if args.sdk_examples is not None:
        prepare_inputs(args.sdk_examples, inputs)
    if args.prepare_only:
        find_inputs(inputs)
        return

    from verify_env import huggingface_report

    hub = huggingface_report()["repositories"]
    for repo in (DINO_REPO, FLUX2_VAE):
        if hub[repo]["status"] != "accessible":
            raise SystemExit(f"Benchmark blocked: {repo} access {hub[repo]['status']}. Run verify_env.py.")
    entries = find_inputs(inputs)
    run_id = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    report_directory.mkdir(parents=True, exist_ok=True)
    report_path = report_directory / f"benchmark-{run_id}.json"
    report = {"id": run_id, "configurations": []}
    low_vram_modes = (False, True) if args.include_low_vram else (args.low_vram_only,)
    optimize_modes = (True,) if args.optimize_only else (True, False)
    settings = itertools.product(optimize_modes, low_vram_modes, (False, True))
    for optimize, low_vram, capped in settings:
        label = f"opt-{int(optimize)}-offload-{int(low_vram)}-cap-{int(capped)}"
        folder = data / "benchmark" / run_id / label
        folder.mkdir(parents=True)
        with gpu_measurement(f"benchmark-{run_id}-{label}"):
            baseline = gpu_baseline()
            inferred_cap = max(0.01, (baseline["totalMiB"] - baseline["usedMiB"] - 256) / baseline["totalMiB"])
            spec = {
                "optimize": optimize,
                "lowVram": low_vram,
                "memoryFraction": (args.memory_fraction or inferred_cap) if capped else None,
                "baseline": baseline,
                "inputs": entries,
                "qualities": list(GAUSSIAN_COUNTS),
                "seed": 42,
                "steps": 50,
                "outputs": str(data / "outputs" / run_id / label),
            }
            spec_path = folder / "case.json"
            write_json(spec_path, spec)
            print(f"Running {label}; log: {folder / 'run.log'}", flush=True)
            report["configurations"].append({**spec, **supervise_case(spec_path, args.timeout_seconds)})
        write_json(report_path, report)
    print(report_path)


if __name__ == "__main__":
    main()
