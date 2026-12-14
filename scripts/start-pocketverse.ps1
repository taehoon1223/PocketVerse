$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/pocketverse-processes.ps1"
if (-not (Test-Path -LiteralPath $backendPython) -or -not (Test-Path -LiteralPath $gpuPython) -or
    -not (Test-Path -LiteralPath $envFile)) { throw 'Run scripts/setup.ps1 first.' }
New-Item -ItemType Directory -Path $logs -Force | Out-Null
$started = [Collections.Generic.List[string]]::new()

function Assert-LocalPort([int]$port) {
    $listeners = @(Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue)
    if (-not $listeners -or ($listeners | Where-Object { $_.LocalAddress -ne '127.0.0.1' })) {
        throw "Port $port must listen exclusively on 127.0.0.1."
    }
}

function Assert-DockerPorts($composeArgs) {
    $ids = @(& docker @composeArgs ps -q --status running)
    if ($LASTEXITCODE -ne 0 -or -not $ids) { throw 'Could not identify the running Compose containers.' }
    $health = & docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}running{{end}}' @ids
    if ($LASTEXITCODE -ne 0 -or ($health | Where-Object { $_ -notin @('healthy','running') })) {
        throw 'A Compose service is not healthy.'
    }
    $ports = & docker inspect --format '{{json .NetworkSettings.Ports}}' @ids
    if ($LASTEXITCODE -ne 0) { throw 'Could not inspect Docker port bindings.' }
    foreach ($json in $ports) {
        $bindings = ($json | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $_.Value }
        foreach ($binding in $bindings) {
            if ($binding.HostIp -ne '127.0.0.1') { throw 'A Compose port is exposed beyond loopback.' }
            Assert-LocalPort $binding.HostPort
            Write-Host "Docker 127.0.0.1:$($binding.HostPort)"
        }
    }
}

function Acquire-GpuLock {
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $gpuLock) | Out-Null
    $deadline = (Get-Date).AddMinutes(15)
    $reported = $false
    while ($true) {
        try {
            New-Item -ItemType Directory -Path $gpuLock | Out-Null
            break
        } catch {
            if ($_.FullyQualifiedErrorId -notlike 'DirectoryExist,*') { throw }
            if ((Get-Date) -ge $deadline) { throw "Timed out waiting for the GPU startup lock at $gpuLock." }
            if (-not $reported) {
                Write-Host "Waiting for the shared GPU startup lock at $gpuLock."
                $reported = $true
            }
            Start-Sleep -Seconds 1
        }
    }
    $owner = Join-Path $gpuLock 'owner.txt'
    try {
        [IO.File]::WriteAllText($owner, $repo)
    } catch {
        if (Test-Path -LiteralPath $owner) { Remove-Item -LiteralPath $owner }
        Remove-Item -LiteralPath $gpuLock
        throw
    }
}

function Start-ManagedProcess($name, $executable, [string[]]$arguments, $directory) {
    Save-ServiceLogs $name
    $process = Start-Process -FilePath $executable -ArgumentList $arguments -WorkingDirectory $directory `
        -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $logs "$name.out.log") `
        -RedirectStandardError (Join-Path $logs "$name.err.log")
    $record = @{ id = $process.Id; started = $process.StartTime.ToUniversalTime().Ticks.ToString() }
    $record | ConvertTo-Json -Compress | Set-Content -LiteralPath (Join-Path $logs "$name.pid")
    $started.Add($name)
}

function Wait-Ready($name, $url, $port, [scriptblock]$check, [int]$seconds = 60) {
    $timer = [Diagnostics.Stopwatch]::StartNew()
    while ($timer.Elapsed.TotalSeconds -lt $seconds) {
        $remaining = [int][Math]::Ceiling($seconds - $timer.Elapsed.TotalSeconds)
        if ($remaining -lt 1) { break }
        try { $ready = & $check $remaining } catch { $ready = $false }
        if ($ready -and $timer.Elapsed.TotalSeconds -lt $seconds) {
            if ($port) { Assert-LocalPort $port }
            Write-Host "$name ready at $url"
            return
        }
        if ($name -in $started -and -not (Get-ManagedProcess $name)) { throw "$name exited. See $logs." }
        $remainingMs = [int][Math]::Floor(1000 * $seconds - $timer.Elapsed.TotalMilliseconds)
        if ($remainingMs -gt 0) { Start-Sleep -Milliseconds ([Math]::Min(1000, $remainingMs)) }
    }
    throw "$name did not become ready at $url within $seconds seconds. See $logs."
}

function Test-Web($url, [int]$timeout = 3) {
    (Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec $timeout).StatusCode -eq 200
}

function Test-Docker {
    $ErrorActionPreference = 'Continue'
    & docker info --format '{{.ServerVersion}}' 2>$null | Out-Null
    return $LASTEXITCODE -eq 0
}

if (-not (Test-Docker)) {
    & docker desktop start --detach
    if ($LASTEXITCODE) { throw 'Could not start Docker Desktop.' }
    $deadline = (Get-Date).AddMinutes(2)
    while (-not (Test-Docker)) {
        if ((Get-Date) -ge $deadline) { throw 'Docker Desktop did not become ready.' }
        Start-Sleep -Seconds 2
    }
}

# Reuse the Phase 4 stack by project name. Avoid replacing its bind mounts.
$stack = @(& docker @supabaseArgs ps -q --status running 2>$null)
if ($LASTEXITCODE -ne 0 -or $stack.Count -ne 4) {
    & "$PSScriptRoot/start-supabase.ps1"
}
Assert-DockerPorts $supabaseArgs
# Kong's process healthcheck can pass before the proxied Auth route responds.
$authHealth = 'http://127.0.0.1:54321/auth/v1/health'
Wait-Ready 'Supabase Auth' $authHealth 0 {
    param([int]$remaining)
    Test-Web $authHealth ([Math]::Min(3, $remaining))
}
Write-Host 'Supabase ready at http://127.0.0.1:54321 and 127.0.0.1:54322'
& "$PSScriptRoot/start-redis.ps1"
Assert-DockerPorts $redisArgs
Write-Host 'Redis ready (PONG)'

$api = 'http://127.0.0.1:8000'
$health = "$api/api/v1/health"
$acquiredGpuLock = $false
try {
    if (-not (Get-NetTCPConnection -State Listen -LocalPort 8000 -ErrorAction SilentlyContinue)) {
        Start-ManagedProcess 'backend' $backendPython @('-m','uvicorn','backend.app:app','--host','127.0.0.1','--port','8000','--no-access-log') $repo
    }
    Wait-Ready 'backend' $api 8000 { (Invoke-RestMethod $health -TimeoutSec 3).status -eq 'ok' }

    $state = (Invoke-RestMethod $health -TimeoutSec 3).gpuWorker
    if ($state -ne 'offline' -and -not (Get-ManagedProcess 'gpu-worker')) {
        $heartbeatPid = & $backendPython -c "import json; from backend.config import Settings; from backend.jobs import WORKER_KEY; redis = Settings.from_env().redis_connection(); print(json.loads(redis.get(WORKER_KEY) or '{}').get('pid') or 0)"
        if ($LASTEXITCODE) { throw 'Could not identify the GPU worker heartbeat.' }
        if ($heartbeatPid -eq '0' -or -not (Get-Process -Id $heartbeatPid -ErrorAction SilentlyContinue)) {
            Wait-Ready 'previous GPU lease' "$health (Redis heartbeat expiry)" 0 {
                (Invoke-RestMethod $health -TimeoutSec 3).gpuWorker -eq 'offline'
            } 35
            $state = 'offline'
        }
    }
    if ($state -eq 'offline' -and -not (Get-ManagedProcess 'gpu-worker')) {
        Acquire-GpuLock
        $acquiredGpuLock = $true
        Write-Host "GPU startup lock acquired at $gpuLock"
        if ((Invoke-RestMethod $health -TimeoutSec 3).gpuWorker -eq 'offline') {
            Start-ManagedProcess 'gpu-worker' $gpuPython @('-m','gpu_worker.worker') $repo
        }
    }
    Wait-Ready 'gpu-worker' "$health (Redis heartbeat)" 0 {
        (Invoke-RestMethod $health -TimeoutSec 3).gpuWorker -in @('ready','busy')
    } 180
    if ($acquiredGpuLock) {
        Release-GpuLock
        $acquiredGpuLock = $false
        Write-Host "GPU startup lock released."
    }

    if (-not (Get-NetTCPConnection -State Listen -LocalPort 5173 -ErrorAction SilentlyContinue)) {
        $vite = Join-Path $repo 'web/node_modules/vite/bin/vite.js'
        if (-not (Test-Path -LiteralPath $vite)) { throw 'Run scripts/setup.ps1 to install Vite.' }
        $frontend = & $backendPython -c "import json; from backend.config import Settings, REPO_ROOT; from dotenv import dotenv_values; print(json.dumps([Settings.from_env().supabase_url, dotenv_values(REPO_ROOT / '.env').get('POCKETVERSE_SUPABASE_ANON_KEY')]))" | ConvertFrom-Json
        if ($LASTEXITCODE -ne 0) { throw 'Could not read local web configuration.' }
        if (-not $env:VITE_SUPABASE_URL) { $env:VITE_SUPABASE_URL = $frontend[0] }
        if (-not $env:VITE_SUPABASE_ANON_KEY) { $env:VITE_SUPABASE_ANON_KEY = $frontend[1] }
        & npm.cmd run build --prefix (Join-Path $repo 'engine')
        if ($LASTEXITCODE) { throw 'Engine build failed.' }
        Start-ManagedProcess 'web' (Get-Command node).Source @(('"' + $vite + '"'),'--host','127.0.0.1','--port','5173','--strictPort') (Join-Path $repo 'web')
    }
    Wait-Ready 'web' 'http://127.0.0.1:5173' 5173 { Test-Web 'http://127.0.0.1:5173' }
    Write-Host "Logs $logs"
    Write-Host "Archived logs $(Join-Path $logs 'archive')"
} catch {
    $started.Reverse()
    foreach ($name in $started) { Stop-ManagedProcess $name }
    if ($acquiredGpuLock -and 'gpu-worker' -notin $started) { Stop-ManagedProcess 'gpu-worker' }
    throw
}
