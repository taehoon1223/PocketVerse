$repo = Split-Path -Parent $PSScriptRoot
$backendPython = Join-Path $repo 'backend/.venv/Scripts/python.exe'
$gpuPython = Join-Path $repo '.venv/Scripts/python.exe'
$logs = Join-Path $repo '.data/logs'
$gpuLock = 'D:/Side_project/PocketVerse/.data/locks/gpu-benchmark'
$envFile = Join-Path $repo '.env'
$redisArgs = @('compose', '-f', (Join-Path $repo 'infra/docker-compose.yml'), '--env-file', (Join-Path $repo '.env.example'), '--env-file', $envFile)
$supabaseArgs = @('compose', '-p', 'pocketverse-supabase', '-f', (Join-Path $repo 'supabase/compose.yml'), '--env-file', $envFile)

function Get-ManagedProcess($name) {
    $file = Join-Path $logs "$name.pid"
    if (Test-Path -LiteralPath $file) {
        $record = Get-Content -LiteralPath $file -Raw | ConvertFrom-Json
        $process = Get-Process -Id $record.id -ErrorAction SilentlyContinue
        if ($process -and $process.StartTime.ToUniversalTime().Ticks.ToString() -eq $record.started) { return $process }
    }
}

function Release-GpuLock {
    $owner = Join-Path $gpuLock 'owner.txt'
    if ((Get-Content -LiteralPath $owner -Raw -ErrorAction SilentlyContinue) -eq $repo) {
        Remove-Item -LiteralPath $owner
        Remove-Item -LiteralPath $gpuLock
    }
}

function Stop-ManagedProcess($name) {
    $process = Get-ManagedProcess $name
    if ($process) {
        # Windows venv launchers also have a child Python process.
        & taskkill.exe /PID $process.Id /T /F | Out-Null
        if ($LASTEXITCODE -ne 0 -and (Get-ManagedProcess $name)) { throw "Could not stop $name." }
        if (-not $process.WaitForExit(5000)) { throw "$name did not exit." }
        Write-Host "Stopped $name (PID $($process.Id))."
    }
    if ($name -eq 'gpu-worker') { Release-GpuLock }
    $file = Join-Path $logs "$name.pid"
    if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file }
}
