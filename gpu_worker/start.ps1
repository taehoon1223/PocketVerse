$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$python = Join-Path $root '.venv/Scripts/python.exe'
if (-not (Test-Path -LiteralPath $python)) {
    throw 'Run gpu_worker/setup.ps1 first.'
}

Push-Location -LiteralPath $root
try {
    & $python -m gpu_worker.worker
    exit $LASTEXITCODE
} finally {
    Pop-Location
}
