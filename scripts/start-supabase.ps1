param(
    [switch]$Reset,
    [switch]$Status,
    [switch]$ConfigureOnly
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$envFile = Join-Path $repo '.env'
$composeFile = Join-Path $repo 'supabase/compose.yml'
$composeArgs = @('compose', '--progress', 'quiet', '-p', 'pocketverse-supabase', '-f', $composeFile, '--env-file', $envFile)

function New-HexSecret {
    $bytes = New-Object byte[] 32
    $random = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $random.GetBytes($bytes) } finally { $random.Dispose() }
    [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
}

function ConvertTo-Base64Url([byte[]]$Bytes) {
    [Convert]::ToBase64String($Bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_')
}

function New-LocalJwt([string]$Role, [string]$SigningSecret) {
    $header = ConvertTo-Base64Url ([Text.Encoding]::UTF8.GetBytes('{"alg":"HS256","typ":"JWT"}'))
    $claims = @{ role = $Role; iss = 'pocketverse-local'; exp = [DateTimeOffset]::UtcNow.AddYears(5).ToUnixTimeSeconds() }
    $payload = ConvertTo-Base64Url ([Text.Encoding]::UTF8.GetBytes(($claims | ConvertTo-Json -Compress)))
    $inputText = "$header.$payload"
    $hmac = [Security.Cryptography.HMACSHA256]::new([Text.Encoding]::UTF8.GetBytes($SigningSecret))
    try { $signature = ConvertTo-Base64Url ($hmac.ComputeHash([Text.Encoding]::UTF8.GetBytes($inputText))) }
    finally { $hmac.Dispose() }
    "$inputText.$signature"
}

if (@($Reset, $Status, $ConfigureOnly).Where({ $_ }).Count -gt 1) { throw 'Choose one Supabase mode.' }
if (-not $ConfigureOnly) {
    docker info --format '{{.ServerVersion}}' | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Start Docker Desktop before starting Supabase.' }
}

if (-not $Status) {
    $content = if (Test-Path -LiteralPath $envFile) { [IO.File]::ReadAllText($envFile) } else { '' }
    if ($content -notmatch '(?m)^POCKETVERSE_SUPABASE_DB_PASSWORD=[^\r\n]+') {
        $dbPassword = New-HexSecret
        $jwtSecret = New-HexSecret
        $anonKey = New-LocalJwt 'anon' $jwtSecret
        $serviceKey = New-LocalJwt 'service_role' $jwtSecret
        $values = @(
            "POCKETVERSE_SUPABASE_URL=http://127.0.0.1:54321",
            "POCKETVERSE_SUPABASE_DB_PASSWORD=$dbPassword",
            "POCKETVERSE_SUPABASE_DB_URL=postgresql://postgres:${dbPassword}@127.0.0.1:54322/postgres",
            "POCKETVERSE_SUPABASE_JWT_SECRET=$jwtSecret",
            "POCKETVERSE_SUPABASE_ANON_KEY=$anonKey",
            "POCKETVERSE_SUPABASE_SERVICE_ROLE_KEY=$serviceKey"
        )
        [IO.File]::AppendAllText($envFile, "`n" + ($values -join "`n") + "`n")
    }

    if ($ConfigureOnly) { return }

    if ($Reset) {
        docker @composeArgs down --volumes
        if ($LASTEXITCODE -ne 0) { throw 'Could not reset the PocketVerse Supabase project.' }
    }

    docker @composeArgs up -d --wait --wait-timeout 150
    if ($LASTEXITCODE -ne 0) { throw 'Supabase services did not become healthy.' }
    docker @composeArgs exec -T db sh /pocketverse/apply-migrations.sh
    if ($LASTEXITCODE -ne 0) { throw 'Supabase migrations failed.' }
}

docker @composeArgs ps
if ($LASTEXITCODE -ne 0) { throw 'Could not read the Compose project status.' }
Write-Output 'Supabase API http://127.0.0.1:54321 and PostgreSQL 127.0.0.1:54322'
Write-Output 'Connection credentials are in the repository .env. Copy only the anon key to web/.env.local.'
