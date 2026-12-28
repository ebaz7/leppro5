param(
    [string]$InstallDir = "",
    [switch]$DryRun,
    [switch]$Force
)

$ErrorActionPreference = "SilentlyContinue"

if ([string]::IsNullOrWhiteSpace($InstallDir)) {
    $InstallDir = Split-Path -Parent $PSScriptRoot
}
$InstallDir = [System.IO.Path]::GetFullPath($InstallDir).TrimEnd('\', '/')
$InstallRoot = ([System.IO.Path]::GetPathRoot($InstallDir)).ToUpper() # e.g. "D:\"
$DriveLetter = $InstallRoot.TrimEnd('\', ':').ToUpper()               # e.g. "D"

# ==============================================================================
# HARD SAFETY GUARANTEE: NEVER delete or alter ANY path below!
# Preserves Delkam runtime, databases, downloads, backups, and OFFLINE caches.
# ==============================================================================
$ProtectedDirPaths = @(
    (Join-Path $InstallDir "pgdata"),
    (Join-Path $InstallDir "pgsql"),
    (Join-Path $InstallDir "pgsql_offline"),
    (Join-Path $InstallDir "pgarchive"),
    (Join-Path $InstallDir "uploads"),
    (Join-Path $InstallDir "downloads"),
    (Join-Path $InstallDir "models"),
    (Join-Path $InstallDir "data"),
    (Join-Path $InstallDir "backups"),
    (Join-Path $InstallDir "wauth"),
    (Join-Path $InstallDir "purchase_wa_auth"),
    (Join-Path $InstallDir "purchase_wa_data"),
    (Join-Path $InstallDir "bale_web_auth"),
    (Join-Path $InstallDir "bale_web_data"),
    (Join-Path $InstallDir "node_modules"),
    (Join-Path $InstallDir "dist"),
    (Join-Path $InstallDir "backend"),
    (Join-Path $InstallDir "components"),
    (Join-Path $InstallDir "src"),
    (Join-Path $InstallDir "android"),
    (Join-Path $InstallDir "electron"),
    (Join-Path $InstallDir "src-tauri"),
    (Join-Path $InstallDir ".puppeteer"),
    (Join-Path $InstallDir ".android_home"),
    (Join-Path $InstallDir ".electron_cache"),
    (Join-Path $InstallDir ".electron_builder_cache"),
    (Join-Path $InstallDir ".npm_cache\_cacache"),
    (Join-Path $InstallDir ".gradle_home\caches"),
    (Join-Path $InstallDir ".gradle_home\wrapper"),
    (Join-Path $InstallDir ".cache\pip"),
    (Join-Path $InstallDir ".cache\huggingface"),
    (Join-Path $InstallDir ".cache\whisper"),
    (Join-Path $InstallDir ".cache\faster-whisper")
) | ForEach-Object { ([System.IO.Path]::GetFullPath($_)).TrimEnd('\').ToLowerInvariant() + "\" }

$ProtectedExactFiles = @(
    ".env",
    "database.json",
    ".delkam-auth-secret",
    "vapid.json",
    "firebase-applet-config.json",
    "package.json",
    "package-lock.json",
    "bun.lock",
    "server.js",
    "manager.bat"
)

$ProtectedExtensions = @(".bak", ".trn", ".mdf", ".ldf", ".ndf", ".sqlite", ".db", ".pem", ".key", ".pfx", ".crt", ".env")

function Get-DriveFreeBytes {
    param([string]$Letter)
    try {
        $d = [System.IO.DriveInfo]::new($Letter)
        if ($d.IsReady) { return [int64]$d.AvailableFreeSpace }
    } catch {}
    return [int64]0
}

function Get-DriveTotalBytes {
    param([string]$Letter)
    try {
        $d = [System.IO.DriveInfo]::new($Letter)
        if ($d.IsReady) { return [int64]$d.TotalSize }
    } catch {}
    return [int64]0
}

function Format-Bytes {
    param([int64]$Bytes)
    if ($Bytes -ge 1GB) { return ("{0:N2} GB" -f ($Bytes / 1GB)) }
    if ($Bytes -ge 1MB) { return ("{0:N1} MB" -f ($Bytes / 1MB)) }
    if ($Bytes -ge 1KB) { return ("{0:N0} KB" -f ($Bytes / 1KB)) }
    return "$Bytes B"
}

function Get-SafeFolderBytes {
    param([string]$TargetPath)
    if (-not (Test-Path -LiteralPath $TargetPath)) { return [int64]0 }
    try {
        $sum = (Get-ChildItem -LiteralPath $TargetPath -Recurse -Force -File -ErrorAction SilentlyContinue |
            Measure-Object -Property Length -Sum).Sum
        if ($null -eq $sum) { return [int64]0 }
        return [int64]$sum
    } catch {
        return [int64]0
    }
}

function Test-IsSafeToDeleteFile {
    param([System.IO.FileInfo]$FileObj)
    if (-not $FileObj) { return $false }

    $fullNorm = ([System.IO.Path]::GetFullPath($FileObj.FullName)).ToLowerInvariant()
    $rootNorm = $InstallRoot.ToLowerInvariant()

    # Must stay strictly on the install drive (never touch C:\ or other drives here)
    if (-not $fullNorm.StartsWith($rootNorm)) { return $false }

    # Never touch protected directories (data, offline caches, downloads, uploads, backups, source)
    foreach ($p in $ProtectedDirPaths) {
        if ($fullNorm.StartsWith($p)) { return $false }
    }

    # Never touch critical exact filenames or database/key extensions
    $nameLower = $FileObj.Name.ToLowerInvariant()
    if ($ProtectedExactFiles -contains $nameLower) { return $false }
    $extLower = $FileObj.Extension.ToLowerInvariant()
    if ($ProtectedExtensions -contains $extLower) { return $false }

    return $true
}

function Test-FileLocked {
    param([string]$Path)
    try {
        $fs = [System.IO.File]::Open($Path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)
        $fs.Close()
        $fs.Dispose()
        return $false
    } catch {
        return $true
    }
}

function Collect-OldFiles {
    param(
        [string]$DirectoryPath,
        [int]$OlderThanDays,
        [string[]]$AllowedExtensions = @(),
        [string]$Label
    )
    $result = New-Object System.Collections.Generic.List[System.IO.FileInfo]
    if (-not (Test-Path -LiteralPath $DirectoryPath)) {
        return [PSCustomObject]@{ Label = $Label; Path = $DirectoryPath; Files = $result; Bytes = [int64]0 }
    }

    $cutoff = (Get-Date).AddDays(-$OlderThanDays)
    $totalBytes = [int64]0

    $items = Get-ChildItem -LiteralPath $DirectoryPath -Recurse -Force -File -ErrorAction SilentlyContinue
    foreach ($f in $items) {
        if ($f.LastWriteTime -ge $cutoff) { continue }
        if ($AllowedExtensions.Count -gt 0) {
            if ($AllowedExtensions -notcontains $f.Extension.ToLowerInvariant()) { continue }
        }
        if (-not (Test-IsSafeToDeleteFile -FileObj $f)) { continue }
        $result.Add($f)
        $totalBytes += [int64]$f.Length
    }

    return [PSCustomObject]@{ Label = $Label; Path = $DirectoryPath; Files = $result; Bytes = $totalBytes }
}

function Get-RecycleBinBytes {
    param([string]$Root)
    $rbPath = Join-Path $Root '$Recycle.Bin'
    return Get-SafeFolderBytes -TargetPath $rbPath
}

$BeforeFree = Get-DriveFreeBytes -Letter $DriveLetter
$TotalSize  = Get-DriveTotalBytes -Letter $DriveLetter

Write-Host "========================================================================" -ForegroundColor Cyan
Write-Host ("  Delkam Enterprise - Safe Drive {0}:\ Space Cleanup (Offline-Protected)" -f $DriveLetter) -ForegroundColor Cyan
Write-Host "========================================================================" -ForegroundColor Cyan
Write-Host ("  Install Dir     : {0}" -f $InstallDir)
Write-Host ("  Drive Capacity  : {0}  |  Free Now: {1}" -f (Format-Bytes $TotalSize), (Format-Bytes $BeforeFree))
Write-Host "  Mode            : $(if ($DryRun) { 'DRY-RUN (Analyze Only - Zero Deletes)' } else { 'SAFE CLEAN (With Y/N Confirmation)' })"
Write-Host "  Protected       : database.json, .env, pgdata, pgsql_offline, uploads,"
Write-Host "                    downloads, backups, models, .puppeteer, wauth, node_modules,"
Write-Host "                    .npm_cache\_cacache, .gradle_home\caches, .electron_cache"
Write-Host "------------------------------------------------------------------------"

if ($DriveLetter -eq "C") {
    Write-Host "[INFO] Delkam is installed on C:\ - please use option 7 (Free Up C:\ Drive Space)." -ForegroundColor Yellow
    exit 0
}

# ==============================================================================
# PHASE 1: SCAN SAFE DISPOSABLE TARGETS (ZERO DELETES YET)
# ==============================================================================
Write-Host "`n[1/3] Scanning ONLY disposable temp/log caches older than safe retention..." -ForegroundColor Yellow

$Candidates = @(
    (Collect-OldFiles -DirectoryPath (Join-Path $InstallDir "pgtemp")          -OlderThanDays 3  -Label "Delkam temp (pgtemp > 3d)"),
    (Collect-OldFiles -DirectoryPath (Join-Path $InstallDir "temp")            -OlderThanDays 3  -Label "Delkam temp (temp > 3d)"),
    (Collect-OldFiles -DirectoryPath (Join-Path $InstallDir ".temp")           -OlderThanDays 3  -Label "Delkam hidden temp (.temp > 3d)"),
    (Collect-OldFiles -DirectoryPath (Join-Path $InstallDir "chunk-temp")      -OlderThanDays 3  -Label "Upload chunk staging (chunk-temp > 3d)"),
    (Collect-OldFiles -DirectoryPath (Join-Path $InstallDir ".npm_cache\_logs") -OlderThanDays 3 -AllowedExtensions @(".log") -Label "npm debug logs ONLY (_logs > 3d)"),
    (Collect-OldFiles -DirectoryPath (Join-Path $InstallDir ".gradle_home\daemon") -OlderThanDays 7 -AllowedExtensions @(".log", ".txt") -Label "Gradle daemon logs ONLY (> 7d)"),
    (Collect-OldFiles -DirectoryPath (Join-Path $InstallDir "pglogs")          -OlderThanDays 14 -AllowedExtensions @(".log", ".csv") -Label "Old PostgreSQL logs (pglogs > 14d)"),
    (Collect-OldFiles -DirectoryPath (Join-Path $InstallDir "logs")            -OlderThanDays 14 -AllowedExtensions @(".log", ".out", ".err", ".txt") -Label "Old App logs (logs > 14d)"),
    (Collect-OldFiles -DirectoryPath (Join-Path $InstallDir "daemon")          -OlderThanDays 14 -AllowedExtensions @(".log", ".out", ".err") -Label "Old Windows Service logs (daemon > 14d)"),
    (Collect-OldFiles -DirectoryPath (Join-Path $InstallDir "erp_report_jobs") -OlderThanDays 14 -AllowedExtensions @(".tmp", ".json", ".pdf", ".xlsx") -Label "Expired report job cache (> 14d)"),
    (Collect-OldFiles -DirectoryPath (Join-Path $InstallRoot "Temp")           -OlderThanDays 7  -Label "Drive $($DriveLetter):\Temp (> 7d)"),
    (Collect-OldFiles -DirectoryPath (Join-Path $InstallRoot "tmp")            -OlderThanDays 7  -Label "Drive $($DriveLetter):\tmp (> 7d)"),
    (Collect-OldFiles -DirectoryPath (Join-Path $InstallDir "CrashDumps")      -OlderThanDays 7  -AllowedExtensions @(".dmp") -Label "Crash dumps (*.dmp > 7d)")
)

$RecycleBytes = Get-RecycleBinBytes -Root $InstallRoot
$TotalCandidateBytes = [int64]$RecycleBytes

foreach ($c in $Candidates) {
    $TotalCandidateBytes += [int64]$c.Bytes
    if ($c.Files.Count -gt 0 -and $c.Bytes -gt 0) {
        Write-Host ("  [FOUND {0,9}] {1} ({2} files)" -f (Format-Bytes $c.Bytes), $c.Label, $c.Files.Count) -ForegroundColor Cyan
    }
}
if ($RecycleBytes -gt 0) {
    Write-Host ("  [FOUND {0,9}] Drive {1}:\ Recycle Bin" -f (Format-Bytes $RecycleBytes), $DriveLetter) -ForegroundColor Cyan
}

# ==============================================================================
# PHASE 2: READ-ONLY SIZE REPORT OF PROTECTED / LARGE FOLDERS (NO DELETES!)
# ==============================================================================
Write-Host ("`n[2/3] Read-Only Disk Usage Report (NOT deleted - for your awareness):") -ForegroundColor Yellow

$ReportFolders = @(
    "backups", "pgdata", "pgsql_offline", "uploads", "downloads",
    "models", "node_modules", ".npm_cache", ".gradle_home", ".android_home",
    ".electron_cache", ".electron_builder_cache", ".puppeteer", "DockerData"
)
foreach ($name in $ReportFolders) {
    $p = Join-Path $InstallDir $name
    if (Test-Path -LiteralPath $p) {
        $sz = Get-SafeFolderBytes -TargetPath $p
        if ($sz -ge 50MB) {
            Write-Host ("  [KEEP  {0,9}] {1}\" -f (Format-Bytes $sz), $name) -ForegroundColor DarkGray
        }
    }
}

Write-Host "`n  Summary of Safe Recoverable Space on $($DriveLetter):\ : $(Format-Bytes $TotalCandidateBytes)" -ForegroundColor Green

if ($TotalCandidateBytes -le 0) {
    Write-Host "`n[OK] No safe disposable temp/log junk found to remove on $($DriveLetter):\." -ForegroundColor Green
    Write-Host "     All large folders above are protected app/data/offline files and were kept untouched." -ForegroundColor DarkGray
    exit 0
}

if ($DryRun) {
    Write-Host "`n[DRY-RUN] Preview complete. No files were deleted." -ForegroundColor Yellow
    exit 0
}

if (-not $Force) {
    Write-Host ""
    $ans = Read-Host "Proceed with SAFE cleanup of ONLY the [FOUND] disposable items above? (Y/N)"
    if ($ans -notin @("Y", "y", "YES", "yes")) {
        Write-Host "[CANCELLED] No files were deleted." -ForegroundColor Yellow
        exit 0
    }
}

# ==============================================================================
# PHASE 3: EXECUTE SAFE CLEANUP (SKIP LOCKED FILES, DOUBLE-CHECK EVERY FILE)
# ==============================================================================
Write-Host "`n[3/3] Cleaning verified disposable items (skipping locked/active files)..." -ForegroundColor Yellow
$TotalFreed = [int64]0
$SkippedLocked = 0

foreach ($c in $Candidates) {
    if ($c.Files.Count -eq 0) { continue }
    $freedHere = [int64]0
    $deletedCount = 0

    foreach ($f in $c.Files) {
        if (-not (Test-Path -LiteralPath $f.FullName)) { continue }
        # Double-check hard protection whitelist right before delete
        if (-not (Test-IsSafeToDeleteFile -FileObj $f)) { continue }
        if (Test-FileLocked -Path $f.FullName) {
            $SkippedLocked++
            continue
        }
        $sz = [int64]$f.Length
        try {
            Remove-Item -LiteralPath $f.FullName -Force -ErrorAction Stop
            $freedHere += $sz
            $deletedCount++
        } catch {
            $SkippedLocked++
        }
    }

    if ($freedHere -gt 0) {
        $TotalFreed += $freedHere
        Write-Host ("  [FREED {0,9}] {1} ({2} files deleted)" -f (Format-Bytes $freedHere), $c.Label, $deletedCount) -ForegroundColor Green
    }
}

# Empty Recycle Bin on Install Drive ONLY
if ($RecycleBytes -gt 0) {
    try {
        Clear-RecycleBin -DriveLetter $DriveLetter -Force -ErrorAction SilentlyContinue
        Write-Host ("  [DONE ] Drive {0}:\ Recycle Bin emptied." -f $DriveLetter) -ForegroundColor Green
    } catch {
        Write-Host ("  [SKIP ] Could not empty Drive {0}:\ Recycle Bin." -f $DriveLetter) -ForegroundColor DarkGray
    }
}

$AfterFree = Get-DriveFreeBytes -Letter $DriveLetter
$NetGain = [Math]::Max([int64]0, $AfterFree - $BeforeFree)

Write-Host "`n========================================================================" -ForegroundColor Cyan
Write-Host ("  {0}:\ Free Before   : {1}" -f $DriveLetter, (Format-Bytes $BeforeFree))
Write-Host ("  {0}:\ Free After    : {1}" -f $DriveLetter, (Format-Bytes $AfterFree)) -ForegroundColor Green
Write-Host ("  Net Space Gained : {0}  (Locked files skipped safely: {1})" -f (Format-Bytes $NetGain), $SkippedLocked) -ForegroundColor Green
Write-Host "  Offline & Core   : 100% Untouched" -ForegroundColor Green
Write-Host "========================================================================" -ForegroundColor Cyan
exit 0
