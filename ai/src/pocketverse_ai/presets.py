from typing import Literal

Quality = Literal["low", "medium", "high", "ultra"]
GAUSSIAN_COUNTS: dict[Quality, int] = {
    "low": 32_768,
    "medium": 65_536,
    "high": 131_072,
    "ultra": 262_144,
}
