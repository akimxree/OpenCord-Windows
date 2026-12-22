$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

function Invoke-Docker {
    param([Parameter(Mandatory=$true)][string[]]$Arguments)
    $output = & docker @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "Docker command failed (exit $LASTEXITCODE): docker $($Arguments -join ' ')"
    }
    return $output
}

function Get-Scalar {
    param([string]$Container, [string]$User, [string]$Database, [string]$Sql)
    $result = Invoke-Docker -Arguments @(
        "exec", $Container, "psql", "-X", "-A", "-t", "-U", $User, "-d", $Database, "-c", $Sql
    )
    return (($result | Select-Object -Last 1).ToString()).Trim()
}

$projectRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$container = "opencord-postgres"
$storageDir = Join-Path $projectRoot "storage"
$outputRoot = Join-Path $projectRoot "migration-out"
$stamp = (Get-Date).ToUniversalTime().ToString("yyyyMMddTHHmmssZ")
$bundleDir = Join-Path $outputRoot $stamp
$guid = [Guid]::NewGuid().ToString("N")
$containerDump = "/tmp/opencord-migration-$guid.dump"
$dumpPath = Join-Path $bundleDir "opencord-postgres.dump"
$storageArchive = Join-Path $bundleDir "opencord-storage.tar.gz"
$createdBundle = $false
$remoteDumpCreated = $false

try {
    if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
        throw "Docker CLI is required."
    }
    if (-not (Get-Command tar.exe -ErrorAction SilentlyContinue)) {
        throw "Windows tar.exe is required."
    }
    if (-not (Test-Path -LiteralPath $storageDir -PathType Container)) {
        throw "Local storage directory not found: $storageDir"
    }

    # The backend is a local process, not a Compose service. Refuse to snapshot
    # while anything is listening on its configured local port.
    $listeners = @(Get-NetTCPConnection -State Listen -LocalPort 3000 -ErrorAction SilentlyContinue)
    if ($listeners.Count -gt 0) {
        throw "Port 3000 has a listening process. Stop the OpenCord backend with Ctrl+C, then rerun. No process was stopped by this script."
    }

    $state = (Invoke-Docker -Arguments @("inspect", "--format", "{{.State.Running}}", $container) | Select-Object -Last 1).ToString().Trim()
    if ($state -ne "true") {
        throw "Local PostgreSQL container '$container' is not running."
    }

    # These are non-secret identifiers; no password is read or printed.
    $dbUser = (Invoke-Docker -Arguments @("exec", $container, "sh", "-c", 'printf "%s" "$POSTGRES_USER"') | Select-Object -Last 1).ToString().Trim()
    $dbName = (Invoke-Docker -Arguments @("exec", $container, "sh", "-c", 'printf "%s" "$POSTGRES_DB"') | Select-Object -Last 1).ToString().Trim()
    if ([string]::IsNullOrWhiteSpace($dbUser) -or [string]::IsNullOrWhiteSpace($dbName)) {
        throw "Could not read the local PostgreSQL database/user identifiers."
    }

    $null = New-Item -ItemType Directory -Path $bundleDir -Force
    $createdBundle = $true

    Write-Host "[1/6] Checking database readiness..."
    $null = Invoke-Docker -Arguments @("exec", $container, "pg_isready", "-U", $dbUser, "-d", $dbName)

    Write-Host "[2/6] Recording source database inventory..."
    $countSql = @"
SELECT
 (SELECT count(*) FROM users),
 (SELECT count(*) FROM messages),
 (SELECT count(*) FROM attachments),
 (SELECT count(*) FROM conversations),
 (SELECT count(*) FROM conversation_members),
 (SELECT count(*) FROM sessions),
 (SELECT count(*) FROM _sqlx_migrations);
"@ -replace "\s+", " "
    $countsLine = Get-Scalar -Container $container -User $dbUser -Database $dbName -Sql $countSql
    $countParts = $countsLine.Split('|')
    if ($countParts.Count -ne 7) { throw "Unexpected database inventory response." }
    $counts = [ordered]@{
        users = [int64]$countParts[0]
        messages = [int64]$countParts[1]
        attachments = [int64]$countParts[2]
        conversations = [int64]$countParts[3]
        conversation_members = [int64]$countParts[4]
        sessions = [int64]$countParts[5]
        sqlx_migrations = [int64]$countParts[6]
    }

    $attachmentSql = "SELECT storage_key || '|' || size_bytes FROM attachments ORDER BY storage_key;"
    $attachmentRows = @(Invoke-Docker -Arguments @(
        "exec", $container, "psql", "-X", "-A", "-t", "-U", $dbUser, "-d", $dbName, "-c", $attachmentSql
    ))
    $expectedFiles = @{}
    foreach ($row in $attachmentRows) {
        $line = $row.ToString().Trim()
        if ([string]::IsNullOrWhiteSpace($line)) { continue }
        $parts = $line.Split('|')
        if ($parts.Count -ne 2) { throw "Invalid attachment metadata row returned by PostgreSQL." }
        $key = $parts[0]
        if ([IO.Path]::GetFileName($key) -ne $key -or $key -match '[/\\]') {
            throw "Unsafe storage_key encountered; refusing to package files."
        }
        $expectedFiles[$key] = [int64]$parts[1]
    }
    if ($expectedFiles.Count -ne $counts.attachments) {
        throw "Attachment metadata inventory count does not match the attachments table count."
    }

    $actualFiles = @(Get-ChildItem -LiteralPath $storageDir -File -Recurse)
    if ($actualFiles.Count -ne $expectedFiles.Count) {
        throw "Storage file count ($($actualFiles.Count)) differs from attachment rows ($($expectedFiles.Count))."
    }

    $fileManifest = @()
    foreach ($file in $actualFiles) {
        $relative = $file.FullName.Substring($storageDir.Length).TrimStart('\','/')
        if ($relative.Contains('\') -or $relative.Contains('/')) {
            throw "Nested storage path found; expected flat UUID-keyed storage: $relative"
        }
        if (-not $expectedFiles.ContainsKey($relative)) {
            throw "Unreferenced storage file found: $relative"
        }
        if ($file.Length -ne $expectedFiles[$relative]) {
            throw "File size differs from DB metadata: $relative"
        }
        $hash = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
        $fileManifest += [ordered]@{
            storage_key = $relative
            size_bytes = [int64]$file.Length
            sha256 = $hash
        }
    }

    Write-Host "[3/6] Creating a PostgreSQL custom-format dump..."
    $remoteDumpCreated = $true
    $null = Invoke-Docker -Arguments @("exec", $container, "pg_dump", "-U", $dbUser, "-d", $dbName, "-Fc", "-f", $containerDump)
    $null = Invoke-Docker -Arguments @("cp", "${container}:$containerDump", $dumpPath)
    if (-not (Test-Path -LiteralPath $dumpPath) -or (Get-Item -LiteralPath $dumpPath).Length -le 0) {
        throw "Database dump is missing or empty."
    }

    Write-Host "[4/6] Creating attachment archive..."
    $null = & tar.exe -czf $storageArchive -C $storageDir .
    if ($LASTEXITCODE -ne 0) { throw "tar.exe failed while creating the storage archive." }
    $null = & tar.exe -tzf $storageArchive
    if ($LASTEXITCODE -ne 0) { throw "Storage archive validation failed." }

    Write-Host "[5/6] Writing migration manifest and checksums..."
    $manifest = [ordered]@{
        format_version = 1
        created_utc = (Get-Date).ToUniversalTime().ToString("o")
        source_database = $dbName
        source_database_user = $dbUser
        postgres_major = 17
        counts = $counts
        attachments = @($fileManifest | Sort-Object storage_key)
        notes = @(
            "This bundle contains a PostgreSQL custom-format dump and attachment storage archive.",
            "It does not contain production environment files, passwords, session tokens, or Caddy TLS state.",
            "Active sessions must be revoked on the destination after restore; source sessions are not modified.",
            "Keep this bundle private: it contains private messages and attachments."
        )
    }
    $manifestPath = Join-Path $bundleDir "MIGRATION-MANIFEST.json"
    $manifest | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $manifestPath -Encoding UTF8

    Push-Location $bundleDir
    try {
        $dumpHash = (Get-FileHash -LiteralPath $dumpPath -Algorithm SHA256).Hash.ToLowerInvariant()
        $storageHash = (Get-FileHash -LiteralPath $storageArchive -Algorithm SHA256).Hash.ToLowerInvariant()
        $manifestHash = (Get-FileHash -LiteralPath $manifestPath -Algorithm SHA256).Hash.ToLowerInvariant()
        @(
            "$dumpHash  opencord-postgres.dump"
            "$storageHash  opencord-storage.tar.gz"
            "$manifestHash  MIGRATION-MANIFEST.json"
        ) | Set-Content -LiteralPath (Join-Path $bundleDir "SHA256SUMS") -Encoding ASCII
    }
    finally {
        Pop-Location
    }

    Write-Host "[6/6] Migration package prepared."
    Write-Host "Database counts (users|messages|attachments|conversations|members|sessions|migrations): $countsLine"
    Write-Host "Attachment files verified: $($fileManifest.Count)"
    Write-Host "Bundle: $bundleDir"
    Write-Host "Keep this directory private and copy it to the VPS only over a secure channel."
}
catch {
    if ($createdBundle -and (Test-Path -LiteralPath $bundleDir)) {
        Remove-Item -LiteralPath $bundleDir -Recurse -Force
    }
    throw
}
finally {
    if ($remoteDumpCreated) {
        & docker exec $container rm -f $containerDump *> $null
    }
}
