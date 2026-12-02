from weakref import ref

import pytest
import torch

from pocketverse_ai import GenerationError, IdolRunner
from pocketverse_ai.runner import GenerationMetrics


@pytest.mark.gpu
def test_real_allocator_oom_and_module_offload():
    runner = object.__new__(IdolRunner)
    runner.device = torch.device("cuda", torch.cuda.current_device())
    runner.low_vram = True
    device = runner.device
    module_fixture = torch.nn.Linear(8, 8)
    original_fraction = torch.cuda.get_per_process_memory_fraction(device)
    metrics = GenerationMetrics()
    intermediates = []

    def exhaust_allocator():
        with runner._stage(metrics, "preprocessing", module_fixture):
            assert next(module_fixture.parameters()).is_cuda
            temporary = torch.ones(8, device=device)
            intermediates.append(ref(temporary))
            # A previous GPU test can leave reusable blocks below the new cap.
            # A request larger than the entire reserved pool must reach the allocator limit.
            request_bytes = torch.cuda.memory_reserved(device) + 64 * 1024**2
            torch.cuda.set_per_process_memory_fraction(0.0, device)
            torch.empty(request_bytes, dtype=torch.uint8, device=device)

    try:
        with pytest.raises(GenerationError) as caught:
            runner._run_cuda_job(exhaust_allocator, metrics)
        assert caught.value.code == "GPU_OOM"
        assert caught.value.__context__ is None
        assert intermediates[0]() is None
        assert "preprocessing" in caught.value.metrics["stageSeconds"]
        assert next(module_fixture.parameters()).device.type == "cpu"
    finally:
        torch.cuda.set_per_process_memory_fraction(original_fraction, device)

    def next_operation():
        with runner._stage(metrics, "preprocessing", module_fixture):
            return module_fixture(torch.ones(1, 8, device=device))

    assert bool(torch.isfinite(runner._run_cuda_job(next_operation, metrics)).all().item())
    assert next(module_fixture.parameters()).device.type == "cpu"
