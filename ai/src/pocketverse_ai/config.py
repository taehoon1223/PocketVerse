import os
from pathlib import Path


MODEL = "idol@52e558a"
DINO_REPO = "facebook/dinov3-vith16plus-pretrain-lvd1689m"
FLUX2_VAE = "black-forest-labs/FLUX.2-klein-4B"
CFG_STRENGTH = 3.0
RESCALE_T = 3.0
MIB = 1024**2
DEFAULT_DATA_DIR = Path(r"D:\Side_project\PocketVerse\.data")


def phase_data_dir() -> Path:
    return Path(os.getenv("POCKETVERSE_DATA_DIR") or DEFAULT_DATA_DIR) / "phase1" / "ai"
