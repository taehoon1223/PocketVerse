param([switch]$IncludeDocker)

$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/pocketverse-processes.ps1"
foreach ($name in @('web','gpu-worker','backend')) { Stop-ManagedProcess $name }
Write-Host 'Managed PocketVerse processes stopped.'
if ($IncludeDocker) {
    & docker @redisArgs stop
    if ($LASTEXITCODE) { throw 'Could not stop Redis.' }
    & docker @supabaseArgs stop
    if ($LASTEXITCODE) { throw 'Could not stop Supabase.' }
    Write-Host 'Redis and Supabase stopped. Compose volumes retained.'
}
