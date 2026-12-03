$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$compose = Join-Path $repo 'infra/docker-compose.yml'
$envFile = Join-Path $repo '.env'

function Test-DockerReady {
    $ErrorActionPreference = 'Continue'
    & docker info --format '{{.ServerVersion}}' 2>$null | Out-Null
    return $LASTEXITCODE -eq 0
}

function Assert-RedisPortAvailable($port, $ownIds) {
    $addresses = @('127.0.0.1', '0.0.0.0', '::')
    $runningIds = @(& docker ps --quiet --no-trunc)
    if ($LASTEXITCODE -ne 0) { throw 'Could not list running Docker containers.' }
    if ($runningIds.Count -gt 0) {
        $containers = & docker inspect --format '{{.Id}} {{.Name}} {{json .NetworkSettings.Ports}}' @runningIds
        if ($LASTEXITCODE -ne 0) { throw 'Could not inspect Docker port bindings.' }
        foreach ($container in $containers) {
            $id, $name, $portsJson = $container -split ' ', 3
            $ports = $portsJson | ConvertFrom-Json
            $bindings = $ports.PSObject.Properties | ForEach-Object { $_.Value }
            $owner = $bindings | Where-Object { $_.HostPort -eq $port -and $_.HostIp -in $addresses }
            if ($owner) {
                if ($id -in $ownIds) { return }
                throw "127.0.0.1:${port} is already in use by Docker container '$($name.TrimStart('/'))'. Choose another POCKETVERSE_REDIS_HOST_PORT."
            }
        }
    }

    $listener = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue |
        Where-Object { $_.LocalAddress -in $addresses } | Select-Object -First 1
    if ($listener) {
        $process = Get-Process -Id $listener.OwningProcess -ErrorAction SilentlyContinue
        $ownerName = if ($process) { $process.ProcessName } else { 'unknown' }
        throw "127.0.0.1:${port} is already in use by process '$ownerName' (PID $($listener.OwningProcess)). Choose another POCKETVERSE_REDIS_HOST_PORT."
    }
}

if (-not (Test-DockerReady)) {
    & docker desktop start --detach
    if ($LASTEXITCODE -ne 0) { throw 'Could not start Docker Desktop.' }
    $deadline = (Get-Date).AddMinutes(2)
    while (-not (Test-DockerReady)) {
        if ((Get-Date) -ge $deadline) { throw 'Docker Desktop did not become ready.' }
        Start-Sleep -Seconds 2
    }
}

# The first env file supplies defaults; the root .env and process env override them.
$composeArgs = @('compose', '-f', $compose, '--env-file', (Join-Path $repo '.env.example'))
if (Test-Path -LiteralPath $envFile) { $composeArgs += @('--env-file', $envFile) }
$config = & docker @composeArgs config --format json
if ($LASTEXITCODE -ne 0) { throw 'Could not resolve the Redis Docker Compose configuration.' }
$redisPort = ($config | ConvertFrom-Json).services.redis.ports[0].published
$ownIds = @(& docker @composeArgs ps -q --status running redis)
if ($LASTEXITCODE -ne 0) { throw 'Could not check the Compose Redis container.' }
Assert-RedisPortAvailable $redisPort $ownIds

& docker @composeArgs up --detach --wait --wait-timeout 45 redis
if ($LASTEXITCODE -ne 0) { throw 'Redis did not start or become healthy.' }
& docker @composeArgs exec -T redis redis-cli ping
if ($LASTEXITCODE -ne 0) { throw 'Redis ping failed.' }
