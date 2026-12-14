$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/../pocketverse-processes.ps1"
$tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$logs = Join-Path $tempRoot ("pocketverse-log-fixture-" + [guid]::NewGuid())
$archive = Join-Path $logs 'archive'
New-Item -ItemType Directory -Path $logs | Out-Null
try {
    $stamp = [datetime]'2026-01-01T12:00:00Z'
    $before = Join-Path $logs 'backend.out.log'
    $errors = Join-Path $logs 'backend.err.log'
    $web = Join-Path $logs 'web.out.log'
    [IO.File]::WriteAllText($web, 'fixture web')
    Save-ServiceLogs 'web'
    for ($i = 0; $i -lt 12; $i++) {
        [IO.File]::WriteAllText($before, "fixture out $i")
        [IO.File]::SetLastWriteTimeUtc($before, $stamp.ToUniversalTime())
        if ($i -ne 8) {
            [IO.File]::WriteAllText($errors, "fixture err $i")
            [IO.File]::SetLastWriteTimeUtc($errors, $stamp.ToUniversalTime().AddSeconds(10))
        }
        Save-ServiceLogs 'backend'
        if ($i -eq 2) {
            foreach ($suffix in '', '-1', '-2') {
                if (-not [IO.File]::Exists("$archive/backend.20260101T120000Z$suffix.out.log") -or
                    -not [IO.File]::Exists("$archive/backend.20260101T120010Z$suffix.err.log")) { throw 'Collision naming failed' }
            }
            Write-Host 'PASS timestamp and collision suffixes'
        }
    }
    $contents = @(Get-ChildItem -LiteralPath $archive -File | ForEach-Object { [IO.File]::ReadAllText($_.FullName) })
    $expected = @('fixture web') + @(2..11 | ForEach-Object { "fixture out $_"; if ($_ -ne 8) { "fixture err $_" } })
    if (Compare-Object $contents $expected) { throw 'Unexpected retained log generations' }
    Write-Host 'PASS ten rotations per service with different timestamps and a missing stream'

    [IO.File]::WriteAllText($before, 'fixture current stdout')
    [IO.File]::WriteAllText($errors, 'fixture current stderr')
    $locked = [IO.File]::Open($errors, 'Open', 'Read', 'None')
    try {
        $failure = $null
        try { Save-ServiceLogs 'backend' } catch { $failure = $_.Exception.Message }
        if ($failure -notlike '*backend.err.log*') { throw 'Expected locked filename in error' }
    } finally { $locked.Dispose() }
    if ([IO.File]::ReadAllText($errors) -ne 'fixture current stderr' -or
        [IO.File]::ReadAllText($before) -ne 'fixture current stdout') { throw 'Current logs changed' }
    Write-Host 'PASS locked stream aborts and keeps both current logs'
} finally {
    $fixture = (Resolve-Path -LiteralPath $logs).Path
    if ([IO.Path]::GetDirectoryName($fixture) -eq $tempRoot.TrimEnd('\') -and
        [IO.Path]::GetFileName($fixture) -like 'pocketverse-log-fixture-*') {
        Remove-Item -LiteralPath $fixture -Recurse -Force
    }
}
