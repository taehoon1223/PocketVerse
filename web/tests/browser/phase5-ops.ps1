param(
    [Parameter(Mandatory=$true)][string]$Repo,
    [Parameter(Mandatory=$true)][string]$Evidence,
    [Parameter(Mandatory=$true)][ValidateSet('timeout','default','kill-worker','start','stop','resume')][string]$Action,
    [ValidateSet('redis','storage','db')][string]$Service
)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $Repo
. (Join-Path $Repo 'scripts/pocketverse-processes.ps1')
switch ($Action) {
    'kill-worker' {
        if (-not (Get-ManagedProcess 'gpu-worker')) { throw 'Managed worker PID is absent.' }
        Stop-ManagedProcess 'gpu-worker'
    }
    'start' {
        & (Join-Path $Repo 'scripts/start-pocketverse.ps1')
    }
    { $_ -in 'stop','resume' } {
        $verb = if ($Action -eq 'stop') { 'stop' } else { 'start' }
        $arguments = if ($Service -eq 'redis') { $redisArgs } else { $supabaseArgs }
        & docker @arguments $verb $Service
        if ($LASTEXITCODE) { throw 'Compose service command failed.' }
    }
    { $_ -in 'timeout','default' } {
        $case = if ($Action -eq 'timeout') { 'default-before-timeout' } else { 'timeout' }
        Stop-ManagedProcess 'backend'
        foreach ($stream in @('out','err')) {
            Copy-Item -LiteralPath (Join-Path $logs "backend.$stream.log") -Destination (Join-Path $Evidence "$case-backend.$stream.log")
        }
        if ($Action -eq 'timeout') { $env:POCKETVERSE_JOB_TIMEOUT_S='5' }
        else { Remove-Item Env:POCKETVERSE_JOB_TIMEOUT_S -ErrorAction SilentlyContinue }
        $backendLaunch = @{
            FilePath = $backendPython
            ArgumentList = '-m','uvicorn','backend.app:app','--host','127.0.0.1','--port','8000','--no-access-log'
            WorkingDirectory = $Repo
            PassThru = $true
            WindowStyle = 'Hidden'
            RedirectStandardOutput = Join-Path $logs 'backend.out.log'
            RedirectStandardError = Join-Path $logs 'backend.err.log'
        }
        $process = Start-Process @backendLaunch
        @{ id=$process.Id; started=$process.StartTime.ToUniversalTime().Ticks.ToString() } |
            ConvertTo-Json -Compress | Set-Content -LiteralPath (Join-Path $logs 'backend.pid')
        $deadline = (Get-Date).AddSeconds(30)
        while ((Get-Date) -lt $deadline) {
            try {
                if ((Invoke-RestMethod 'http://127.0.0.1:8000/api/v1/health' -TimeoutSec 2).status -eq 'ok') { return }
            } catch {}
            Start-Sleep -Seconds 1
        }
        throw 'Backend readiness timed out.'
    }
}
