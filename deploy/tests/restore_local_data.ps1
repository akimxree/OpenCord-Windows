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

$projectRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$storageDir = Join-Path $projectRoot "storage"
$localContainer = "opencord-postgres"
$guid = [Guid]::NewGuid().ToString("N")
$restoreContainer = "opencord-stage12-restore-$($guid.Substring(0,8))"
$containerDump = "/tmp/opencord-stage12-$guid.dump"
$tempRoot = Join-Path $env:TEMP "OpenCord-Stage12-$guid"
$dumpPath = Join-Path $tempRoot "opencord-postgres.dump"
$storageArchive = Join-Path $tempRoot "opencord-storage.tar.gz"
$restoredStorage = Join-Path $tempRoot "restored-storage"
$dbName = "opencord_restore"
$dbUser = "opencord_restore"
$dbPassword = [Guid]::NewGuid().ToString("N") + [Guid]::NewGuid().ToString("N")
$containerCreated = $false
$sourceDumpCreated = $false

function Get-Counts {
    param([string]$Container, [string]$Database, [string]$User)
    $sql = "SELECT (SELECT count(*) FROM users), (SELECT count(*) FROM messages), (SELECT count(*) FROM attachments), (SELECT count(*) FROM conversations);"
    $line = (Invoke-Docker -Arguments @("exec", $Container, "psql", "-X", "-A", "-t", "-U", $User, "-d", $Database, "-c", $sql) | Select-Object -Last 1).Trim()
    return $line
}

try {
    if (-not (Test-Path $storageDir -PathType Container)) {
        throw "Storage directory not found: $storageDir"
    }

    $null = New-Item -ItemType Directory -Path $tempRoot
    $null = New-Item -ItemType Directory -Path $restoredStorage

    $containerState = (Invoke-Docker -Arguments @("inspect", "--format", "{{.State.Running}}", $localContainer) | Select-Object -Last 1).Trim()
    if ($containerState -ne "true") {
        throw "Local PostgreSQL container '$localContainer' is not running."
    }

    # Read only the non-secret database name/user from the running container.
    $dbUser = (Invoke-Docker -Arguments @("exec", $localContainer, "sh", "-c", 'printf "%s" "$POSTGRES_USER"') | Select-Object -Last 1).Trim()
    $dbName = (Invoke-Docker -Arguments @("exec", $localContainer, "sh", "-c", 'printf "%s" "$POSTGRES_DB"') | Select-Object -Last 1).Trim()
    if ([string]::IsNullOrWhiteSpace($dbUser) -or [string]::IsNullOrWhiteSpace($dbName)) {
        throw "Could not read local PostgreSQL database/user settings."
    }

    Write-Host "[1/7] Creating a real custom-format PostgreSQL dump..."
    $null = Invoke-Docker -Arguments @("exec", $localContainer, "pg_dump", "-U", $dbUser, "-d", $dbName, "-Fc", "-f", $containerDump)
    $sourceDumpCreated = $true
    $null = Invoke-Docker -Arguments @("cp", "${localContainer}:$containerDump", $dumpPath)
    if (-not (Test-Path $dumpPath) -or (Get-Item $dumpPath).Length -le 0) {
        throw "PostgreSQL dump is missing or empty."
    }

    Write-Host "[2/7] Creating an isolated, network-disabled restore container..."
    $null = Invoke-Docker -Arguments @(
        "run", "-d", "--name", $restoreContainer, "--network", "none",
        "-e", "POSTGRES_DB=$dbName", "-e", "POSTGRES_USER=$dbUser",
        "-e", "POSTGRES_PASSWORD=$dbPassword", "postgres:17-alpine"
    )
    $containerCreated = $true

    $ready = $false
    for ($i = 0; $i -lt 40; $i++) {
        & docker exec $restoreContainer pg_isready -U $dbUser -d $dbName *> $null
        if ($LASTEXITCODE -eq 0) {
            $ready = $true
            break
        }
        Start-Sleep -Seconds 2
    }
    if (-not $ready) {
        throw "Isolated PostgreSQL did not become ready."
    }

    Write-Host "[3/7] Restoring the dump into the isolated database..."
    $null = Invoke-Docker -Arguments @("cp", $dumpPath, "${restoreContainer}:/tmp/opencord-restore.dump")
    $null = Invoke-Docker -Arguments @(
        "exec", $restoreContainer, "pg_restore", "--exit-on-error",
        "--no-owner", "--no-privileges", "-U", $dbUser, "-d", $dbName,
        "/tmp/opencord-restore.dump"
    )

    Write-Host "[4/7] Comparing important table counts..."
    $sourceCounts = Get-Counts -Container $localContainer -Database $dbName -User $dbUser
    $restoredCounts = Get-Counts -Container $restoreContainer -Database $dbName -User $dbUser
    if ($sourceCounts -ne $restoredCounts) {
        throw "Table counts differ. Source=$sourceCounts; Restored=$restoredCounts"
    }
    Write-Host "    users | messages | attachments | conversations"
    Write-Host "    $sourceCounts"
    Write-Host "    Source and restored counts match."

    Write-Host "[5/7] Archiving and extracting the actual attachment storage..."
    $null = & tar.exe -czf $storageArchive -C $storageDir .
    if ($LASTEXITCODE -ne 0) {
        throw "tar.exe failed while creating the storage archive."
    }
    $null = & tar.exe -xzf $storageArchive -C $restoredStorage
    if ($LASTEXITCODE -ne 0) {
        throw "tar.exe failed while extracting the storage archive."
    }

    Write-Host "[6/7] Comparing every original/restored file by relative path and SHA-256..."
    $originalFiles = @(Get-ChildItem -LiteralPath $storageDir -File -Recurse)
    $restoredFiles = @(Get-ChildItem -LiteralPath $restoredStorage -File -Recurse)
    if ($originalFiles.Count -ne $restoredFiles.Count) {
        throw "File count differs. Original=$($originalFiles.Count); Restored=$($restoredFiles.Count)"
    }

    foreach ($file in $originalFiles) {
        $relative = $file.FullName.Substring($storageDir.Length).TrimStart('\','/')
        $copyPath = Join-Path $restoredStorage $relative
        if (-not (Test-Path -LiteralPath $copyPath -PathType Leaf)) {
            throw "Restored file missing: $relative"
        }
        $originalHash = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash
        $restoredHash = (Get-FileHash -LiteralPath $copyPath -Algorithm SHA256).Hash
        if ($originalHash -ne $restoredHash) {
            throw "SHA-256 mismatch: $relative"
        }
    }

    Write-Host "[7/7] Checking attachment metadata against restored files..."
    $manifestSql = "SELECT storage_key || '|' || size_bytes FROM attachments ORDER BY storage_key;"
    $manifest = @(Invoke-Docker -Arguments @("exec", $restoreContainer, "psql", "-X", "-A", "-t", "-U", $dbUser, "-d", $dbName, "-c", $manifestSql))
    foreach ($entry in $manifest) {
        $parts = $entry.Trim().Split('|')
        if ($parts.Count -ne 2) { continue }
        $key = $parts[0]
        $expectedSize = [Int64]$parts[1]
        $filePath = Join-Path $restoredStorage $key
        if (-not (Test-Path -LiteralPath $filePath -PathType Leaf)) {
            throw "Attachment row references missing file: $key"
        }
        if ((Get-Item -LiteralPath $filePath).Length -ne $expectedSize) {
            throw "Attachment size differs from DB metadata: $key"
        }
    }

    Write-Host ""
    Write-Host "SUCCESS: PostgreSQL restore, row counts, storage extraction, SHA-256, and attachment metadata all verified."
    Write-Host "The isolated restore container will now be removed. The original database and storage were read only."
}
finally {
    if ($containerCreated) {
        & docker rm -f $restoreContainer *> $null
    }
    if ($sourceDumpCreated) {
        & docker exec $localContainer rm -f $containerDump *> $null
    }
    if (Test-Path $tempRoot) {
        Remove-Item -LiteralPath $tempRoot -Recurse -Force
    }
}
