$ErrorActionPreference = 'Stop'
$aiDir = Split-Path -Parent $PSScriptRoot
$venv = Join-Path $aiDir '.venv'
$python = Join-Path $venv 'Scripts/python.exe'
$data = 'D:/Side_project/PocketVerse/.data/phase1/ai'
New-Item -ItemType Directory -Path $data -Force | Out-Null
$log = Join-Path $data 'setup-install.log'

if (-not (Test-Path -LiteralPath $python)) {
    py -3.11 -m venv "$venv"
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
}

& $python -m pip --disable-pip-version-check install --log "$log" 'torch==2.9.1+cu128' 'torchvision==0.24.1+cu128' --index-url 'https://download.pytorch.org/whl/cu128'
if ($LASTEXITCODE) { exit $LASTEXITCODE }

& $python -m pip --disable-pip-version-check install --log "$log" 'triton-windows==3.5.1.post24' -e "${aiDir}[test]"
if ($LASTEXITCODE) { exit $LASTEXITCODE }

& $python -m pip check
if ($LASTEXITCODE) { exit $LASTEXITCODE }

& $python (Join-Path $PSScriptRoot 'verify_env.py')
exit $LASTEXITCODE
