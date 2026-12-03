$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$compose = Join-Path $repo 'infra/docker-compose.yml'
$envFile = Join-Path $repo '.env'

function Test-DockerReady {
    $ErrorActionPreference = 'Continue'
    & docker info --format '{{.ServerVersion}}' 2>$null | Out-Null
    return $LASTEXITCODE -eq 0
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
& docker @composeArgs up --detach --wait --wait-timeout 45 redis
if ($LASTEXITCODE -ne 0) { throw 'Redis did not start or become healthy.' }
& docker @composeArgs exec -T redis redis-cli ping
if ($LASTEXITCODE -ne 0) { throw 'Redis ping failed.' }
