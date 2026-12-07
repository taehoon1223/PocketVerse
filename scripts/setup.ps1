$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
foreach ($tool in @('docker', 'py', 'node', 'npm.cmd', 'nvidia-smi')) {
    if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) {
        throw "Missing $tool. Install Docker Desktop, Python 3.11, Node.js and the NVIDIA driver."
    }
}
& docker compose version
if ($LASTEXITCODE) { throw 'Install Docker Desktop with Docker Compose.' }
& py -3.11 --version
if ($LASTEXITCODE) { throw 'Install Python 3.11.' }
& nvidia-smi --query-gpu=name --format=csv,noheader
if ($LASTEXITCODE) { throw 'Install the NVIDIA display driver.' }
Push-Location -LiteralPath $repo
try {
    if (-not (Test-Path '.env')) { Copy-Item '.env.example' '.env' }
    & "$PSScriptRoot/start-supabase.ps1" -ConfigureOnly
    $python = 'backend/.venv/Scripts/python.exe'
    if (-not (Test-Path $python)) {
        & py -3.11 -m venv 'backend/.venv'
        if ($LASTEXITCODE) { throw 'Backend venv creation failed.' }
    }
    & $python -m pip --disable-pip-version-check install -r 'backend/requirements-test.txt'
    if ($LASTEXITCODE) { throw 'Backend installation failed.' }
    & powershell -NoProfile -ExecutionPolicy Bypass -File 'gpu_worker/setup.ps1'
    if ($LASTEXITCODE) { throw 'GPU worker installation failed.' }
    foreach ($project in @('engine','web')) {
        & npm.cmd ci --prefix "$project"
        if ($LASTEXITCODE) { throw "npm install failed for $project." }
    }
    $data = if ($env:POCKETVERSE_DATA_DIR) { $env:POCKETVERSE_DATA_DIR } else { 'D:/Side_project/PocketVerse/.data' }
    $hub = if ($env:HF_HUB_CACHE) { $env:HF_HUB_CACHE } else { Join-Path $data 'phase1/ai/hub' }
    if (Test-Path -LiteralPath $hub) { Write-Output "HF cache directory found at $hub" }
    else { Write-Output 'Request DINOv3 access on Hugging Face, sign in locally, then see gpu_worker/README.md and the Phase 1 benchmark for cache preparation.' }
} finally { Pop-Location }
