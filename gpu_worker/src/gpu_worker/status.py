import json
import logging
from functools import partial
from os import getpid
from threading import Event, Lock, Thread

from redis import Redis
from redis.exceptions import RedisError

from .contracts import timestamp

STATUS_KEY = "pocketverse:gpu-worker"
STATUS_TTL = 30
HEARTBEAT_INTERVAL = 5
logger = logging.getLogger(__name__)


class LeaseLost(RuntimeError):
    pass


class WorkerStatus:
    def __init__(self, redis: Redis, memory_fraction: float, optimize: bool, low_vram: bool):
        self.redis = redis
        self.state = {
            "state": "loading",
            "pid": getpid(),
            "startedAt": timestamp(),
            "modelLoaded": False,
            "memoryFraction": memory_fraction,
            "optimize": optimize,
            "lowVram": low_vram,
            "currentJobId": None,
        }
        self._stop = Event()
        self.lost = Event()
        self._lock = Lock()
        self._thread = Thread(target=self._heartbeat, name="gpu-worker-heartbeat", daemon=True)

    def _encode(self) -> bytes:
        return json.dumps({**self.state, "updatedAt": timestamp()}).encode("utf-8")

    def start(self) -> bool:
        self._last_value = self._encode()
        if not self.redis.set(STATUS_KEY, self._last_value, ex=STATUS_TTL, nx=True):
            return False
        self._thread.start()
        return True

    def _write(self, pipeline, value: bytes | None) -> bool:
        if pipeline.get(STATUS_KEY) != self._last_value:
            return False
        pipeline.multi()
        if value is None:
            pipeline.delete(STATUS_KEY)
        else:
            pipeline.set(STATUS_KEY, value, ex=STATUS_TTL)
        return True

    def update(self, **fields) -> None:
        with self._lock:
            if self.lost.is_set():
                raise LeaseLost("GPU worker status lease expired or changed owner.")
            self.state.update(fields)
            value = self._encode()
            if not self.redis.transaction(partial(self._write, value=value), STATUS_KEY, value_from_callable=True):
                self.lost.set()
                raise LeaseLost("GPU worker status lease expired or changed owner.")
            self._last_value = value

    def require_lease(self) -> None:
        try:
            self.update()
        except RedisError:
            self.lost.set()
            raise LeaseLost("Could not confirm GPU worker status lease.") from None

    def _heartbeat(self) -> None:
        while not self._stop.wait(HEARTBEAT_INTERVAL):
            try:
                self.update()
            except RedisError:
                logger.exception("Could not refresh GPU worker status")
            except RuntimeError:
                logger.exception("Lost GPU worker status lease")
                return

    def close(self, *, keep_status: bool = False) -> None:
        self._stop.set()
        self._thread.join()
        if not keep_status:
            self.redis.transaction(partial(self._write, value=None), STATUS_KEY)
