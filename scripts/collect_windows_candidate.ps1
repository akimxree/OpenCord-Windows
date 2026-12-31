[CmdletBinding()]
param(
    [switch]$SourceOnly,
    [string]$OutputDirectory
)

$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
$package = Get-Content package.json -Raw | ConvertFrom-Json
$version = [string]$package.version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Expected a semantic release version in package.json' }
$npmLock = Get-Content package-lock.json -Raw | ConvertFrom-Json -AsHashtable
$config = Get-Content src-tauri/tauri.conf.json -Raw | ConvertFrom-Json
$cargo = Get-Content src-tauri/Cargo.toml -Raw
$cargoLock = Get-Content src-tauri/Cargo.lock -Raw
$sourceVersions = @(
    $package.version
    $npmLock.version
    $npmLock['packages']['']['version']
    $config.version
    [regex]::Match($cargo, '(?m)^version\s*=\s*"([^"]+)"').Groups[1].Value
    [regex]::Match($cargoLock, '(?m)^\[\[package\]\]\r?\nname = "opencord"\r?\nversion = "([^"]+)"').Groups[1].Value
)
foreach ($actual in $sourceVersions) {
    if ($actual -ne $version) { throw "Expected $version in every client version source, got '$actual'" }
}
if ($config.productName -ne 'OpenCord' -or $package.name -ne 'opencord') {
    throw 'Unexpected application name'
}
Write-Host "All six client version sources agree on $version"
if ($SourceOnly) { return }
if (-not $OutputDirectory) { throw 'Specify an empty output directory for verified candidate files' }
if (Test-Path -LiteralPath $OutputDirectory) {
    throw 'Output directory already exists; use a new directory to prevent stale artifact upload'
}

$release = 'src-tauri/target/release'
$exeName = "OpenCord_${version}_x64-setup.exe"
$msiName = "OpenCord_${version}_x64_en-US.msi"
$native = Get-Item -LiteralPath (Join-Path $release 'opencord.exe')
$exe = Get-Item -LiteralPath (Join-Path $release "bundle/nsis/$exeName")
$msi = Get-Item -LiteralPath (Join-Path $release "bundle/msi/$msiName")

function Assert-WindowsVersion($actual, $label) {
    if ($actual -notin @($version, "$version.0")) {
        throw "$label has unexpected version '$actual'"
    }
}
Assert-WindowsVersion $native.VersionInfo.FileVersion 'Native binary FileVersion'
Assert-WindowsVersion $native.VersionInfo.ProductVersion 'Native binary ProductVersion'
Assert-WindowsVersion $exe.VersionInfo.ProductVersion 'NSIS installer ProductVersion'

# Read MSI metadata using the native installer API, without running the installer.
$installer = New-Object -ComObject WindowsInstaller.Installer
$db = $installer.GetType().InvokeMember('OpenDatabase', 'InvokeMethod', $null, $installer, @($msi.FullName, 0))
$query = 'SELECT `Value` FROM `Property` WHERE `Property` = ''ProductVersion'''
$view = $db.GetType().InvokeMember('OpenView', 'InvokeMethod', $null, $db, @($query))
$null = $view.GetType().InvokeMember('Execute', 'InvokeMethod', $null, $view, $null)
$record = $view.GetType().InvokeMember('Fetch', 'InvokeMethod', $null, $view, $null)
$msiVersion = $record.GetType().InvokeMember('StringData', 'GetProperty', $null, $record, @(1))
$null = $view.GetType().InvokeMember('Close', 'InvokeMethod', $null, $view, $null)
if ($msiVersion -ne $version) { throw "MSI ProductVersion '$msiVersion' is not $version" }

# Verify the native payload is x64 even if a filename was accidentally renamed.
$stream = [IO.File]::OpenRead($native.FullName)
$reader = [IO.BinaryReader]::new($stream)
try {
    if ($reader.ReadUInt16() -ne 0x5a4d) { throw 'Native binary is not a PE file' }
    $stream.Position = 0x3c
    $stream.Position = $reader.ReadUInt32()
    if ($reader.ReadUInt32() -ne 0x4550 -or $reader.ReadUInt16() -ne 0x8664) {
        throw 'Native binary is not x64 PE'
    }
} finally {
    $reader.Dispose()
    $stream.Dispose()
}

foreach ($file in @($native, $exe, $msi)) {
    if ($file.Length -le 0) { throw "Empty file: $($file.Name)" }
    $status = (Get-AuthenticodeSignature -LiteralPath $file.FullName).Status
    Write-Host "$($file.Name): $($file.Length) bytes; Authenticode: $status"
    if ($status -ne 'NotSigned') { throw 'Candidate workflow expected unsigned binaries' }
}
New-Item -ItemType Directory -Path $OutputDirectory | Out-Null
$checksums = foreach ($file in @($exe, $msi)) {
    $target = Join-Path $OutputDirectory $file.Name
    Copy-Item -LiteralPath $file.FullName -Destination $target
    $sourceHash = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    $copiedHash = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($sourceHash -ne $copiedHash) { throw "Checksum mismatch when copying $($file.Name)" }
    "$copiedHash  $($file.Name)"
}
[IO.File]::WriteAllText((Join-Path $OutputDirectory 'SHA256SUMS'), ($checksums -join "`n") + "`n", [Text.UTF8Encoding]::new($false))
Get-Content (Join-Path $OutputDirectory 'SHA256SUMS')
Write-Host 'Unsigned candidate verified. No update manifest generated; do not publish before release review.'
