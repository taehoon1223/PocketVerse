$repo = Split-Path -Parent $PSScriptRoot
$backendPython = Join-Path $repo 'backend/.venv/Scripts/python.exe'
$gpuPython = Join-Path $repo '.venv/Scripts/python.exe'
$logs = Join-Path $repo '.data/logs'
$gpuLock = 'D:/Side_project/PocketVerse/.data/locks/gpu-benchmark'
$envFile = Join-Path $repo '.env'
$redisArgs = @('compose', '-f', (Join-Path $repo 'infra/docker-compose.yml'), '--env-file', (Join-Path $repo '.env.example'), '--env-file', $envFile)
$supabaseArgs = @('compose', '-p', 'pocketverse-supabase', '-f', (Join-Path $repo 'supabase/compose.yml'), '--env-file', $envFile)

function Save-ServiceLogs([ValidateSet('backend','gpu-worker','web')] [string]$name) {
    $archive = Join-Path $logs 'archive'
    New-Item -ItemType Directory -Path $archive -Force -ErrorAction Stop | Out-Null
    # Both streams share an archive creation time even when their last writes differ.
    $rotation = [DateTime]::UtcNow
    $moved = @{}
    try {
        foreach ($stream in 'out','err') {
            $source = Join-Path $logs "$name.$stream.log"
            if (-not (Test-Path -LiteralPath $source)) { continue }
            $stamp = [IO.File]::GetLastWriteTimeUtc($source).ToString("yyyyMMdd'T'HHmmss'Z'")
            $base = Join-Path $archive "$name.$stamp"
            $dest = "$base.$stream.log"
            for ($i = 1; [IO.File]::Exists($dest); $i++) { $dest = "$base-$i.$stream.log" }
            [IO.File]::Move($source, $dest)
            $moved[$source] = $dest
            [IO.File]::SetCreationTimeUtc($dest, $rotation)
        }
    } catch {
        $reason = $_.Exception.Message
        foreach ($original in $moved.Keys) { [IO.File]::Move($moved[$original], $original) }
        throw "Could not archive $source. $reason"
    }
    if ($moved.Count) {
        $pattern = "^$name\.\d{8}T\d{6}Z(?:-\d+)?\.(?:out|err)\.log$"
        Get-ChildItem -LiteralPath $archive -File | Where-Object Name -match $pattern |
            Group-Object { $_.CreationTimeUtc.Ticks } | Sort-Object { $_.Group[0].CreationTimeUtc } -Descending |
            Select-Object -Skip 10 | ForEach-Object { $_.Group | Remove-Item -ErrorAction Stop }
    }
}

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
