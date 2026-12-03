$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$venv = Join-Path $root '.venv'
$python = Join-Path $venv 'Scripts/python.exe'
$data = if ($env:POCKETVERSE_DATA_DIR) { $env:POCKETVERSE_DATA_DIR } else { 'D:/Side_project/PocketVerse/.data' }
$logs = Join-Path $data 'phase4/gpu'
New-Item -ItemType Directory -Path $logs -Force | Out-Null
$log = Join-Path $logs 'setup-install.log'

if (-not (Test-Path -LiteralPath $python)) {
    py -3.11 -m venv "$venv"
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
}

& $python -m pip --disable-pip-version-check install --log "$log" 'torch==2.9.1+cu128' 'torchvision==0.24.1+cu128' --index-url 'https://download.pytorch.org/whl/cu128'
if ($LASTEXITCODE) { exit $LASTEXITCODE }

$ai = Join-Path $root 'ai'
& $python -m pip --disable-pip-version-check install --log "$log" -e "${ai}[test]" -e "${PSScriptRoot}[test]"
if ($LASTEXITCODE) { exit $LASTEXITCODE }

& $python -m pip check
exit $LASTEXITCODE
