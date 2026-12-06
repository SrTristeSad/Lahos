# Local debug installation only. No download, uninstall or server configuration.
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)]
    [string]$ArtifactFolder,
    [string]$Serial
)
$ErrorActionPreference = 'Stop'

function Invoke-Adb {
    param([string[]]$Arguments)
    & $script:adbPath @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "ADB failed (exit $LASTEXITCODE). Check the device and retry."
    }
}

$adbPath = (Get-Command adb -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
$folder = (Resolve-Path -LiteralPath $ArtifactFolder).ProviderPath
$apk = Join-Path $folder 'lahos-local-debug.apk'
$manifest = Join-Path $folder 'SHA256SUMS'
$build = Join-Path $folder 'BUILD.txt'
foreach ($file in @($apk,$manifest,$build)) {
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw "Missing file: $file" }
}
$lines = @(Get-Content -LiteralPath $manifest)
if ($lines.Count -ne 1 -or $lines[0] -notmatch '^([0-9a-fA-F]{64})  lahos-local-debug\.apk$') {
    throw 'Unexpected SHA256SUMS format.'
}
$expected = $Matches[1]
$actual = (Get-FileHash -LiteralPath $apk -Algorithm SHA256).Hash
if ($actual -ine $expected) { throw 'APK checksum mismatch. Download the trusted GitHub artifact again.' }
$metadata = Get-Content -LiteralPath $build -Raw
if ($metadata -notmatch '(?m)^Gateway: http://127\.0\.0\.1:4100\r?$' -or
    $metadata -notmatch '(?m)^Media upload: disabled\r?$' -or
    $metadata -notmatch '(?m)^Build: debug, local synthetic testing only\r?$' -or
    $metadata -notmatch '(?m)^Commit: [a-f0-9]{40}\r?$') {
    throw 'Not the expected Lahos local debug build.'
}
Write-Host "Checksum OK: $actual"
# The trusted source matters: a hash from the same ZIP is not independent proof of origin.
$health = Invoke-RestMethod -Uri 'http://127.0.0.1:4100/v1/health' -TimeoutSec 5 -ErrorAction Stop
if ($health.status -ne 'ok' -or $health.service -ne 'identity') {
    throw 'Identity health check failed. Start Lahos or establish the local SSH tunnel.'
}
Write-Host 'Gateway and Identity responded.'
$deviceOutput = @(& $adbPath devices)
if ($LASTEXITCODE -ne 0) { throw 'adb devices failed.' }
$devices = @()
foreach ($line in $deviceOutput) {
    if ($line -match '^(\S+)\s+device\s*$') { $devices += $Matches[1] }
}
if ([string]::IsNullOrWhiteSpace($Serial)) {
    if ($devices.Count -ne 1) { throw 'Connect and authorize exactly one device, or specify -Serial from adb devices.' }
    $Serial = $devices[0]
}
if ($Serial -notin $devices) { throw 'Selected device is not authorized or is offline.' }
Write-Host "Selected device: $Serial"
if ((Read-Host 'Install the debug APK and replace the local port 4100 mapping? Type SIM to continue') -cne 'SIM') {
    Write-Host 'Cancelled. No APK installed or reverse mapping changed.'
    return
}
Invoke-Adb -Arguments @('-s',$Serial,'reverse','tcp:4100','tcp:4100')
try {
    Invoke-Adb -Arguments @('-s',$Serial,'install','-r',$apk)
} catch {
    Write-Warning 'Install failed. No automatic uninstall was performed. A different debug certificate may require manual removal (deletes local data). The reverse mapping remains active.'
    throw
}
Write-Host 'Installation completed. Open Lahos Dev and choose Testar conexao.'
Write-Host "After testing: adb -s $Serial reverse --remove tcp:4100"
