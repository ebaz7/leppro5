param(
    [Parameter(Mandatory = $false)]
    [string]$InstallDir = "D:\PaymentSystem",

    [Parameter(Mandatory = $false)]
    [ValidateSet("status", "setup", "deploy", "rollback", "stop-standby", "get-git-hint")]
    [string]$Action = "status",

    [Parameter(Mandatory = $false)]
    [string]$RepoUrl = "",

    [Parameter(Mandatory = $false)]
    [string]$Branch = "main",

    [Parameter(Mandatory = $false)]
    [int]$PublicPort = 0,

    [Parameter(Mandatory = $false)]
    [int]$BluePort = 3001,

    [Parameter(Mandatory = $false)]
    [int]$GreenPort = 3002,

    [Parameter(Mandatory = $false)]
    [int]$ControlPort = 3099,

    [Parameter(Mandatory = $false)]
    [int]$MaxHeapMb = 4096,

    [Parameter(Mandatory = $false)]
    [switch]$SkipBackup
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

# CRITICAL: Bypass Windows IE/System/VPN proxy for all localhost (127.0.0.1) health & control checks
try {
    [System.Net.WebRequest]::DefaultWebProxy = New-Object System.Net.WebProxy
} catch {}

# Normalize install directory and sibling slot paths
$InstallDir = $InstallDir.Trim().Trim('"').TrimEnd('\')
if (-not (Test-Path -LiteralPath $InstallDir)) {
    throw "Install directory does not exist: $InstallDir"
}

$ParentDir = Split-Path -Parent $InstallDir
$FolderName = Split-Path -Leaf $InstallDir
$BlueDir = Join-Path $ParentDir "$FolderName-blue"
$GreenDir = Join-Path $ParentDir "$FolderName-green"

$StateFile = Join-Path $InstallDir "bg-state.json"
$TokenFile = Join-Path $InstallDir ".bg-control-token"
$GitConfigFile = Join-Path $InstallDir "bg-git-config.json"
$EnvFile = Join-Path $InstallDir ".env"

$System32 = Join-Path $env:SystemRoot "System32"
$ScExe = Join-Path $System32 "sc.exe"
$NetExe = Join-Path $System32 "net.exe"
$RobocopyExe = Join-Path $System32 "robocopy.exe"
$NetshExe = Join-Path $System32 "netsh.exe"

# Protect C:\ drive during any npm/node/build operation
$PgTempDir = Join-Path $InstallDir "pgtemp"
$NpmCacheDir = Join-Path $InstallDir ".npm_cache"
$NpmLogsDir = Join-Path $NpmCacheDir "_logs"
foreach ($d in @($PgTempDir, $NpmCacheDir, $NpmLogsDir)) {
    if (-not (Test-Path -LiteralPath $d)) {
        New-Item -ItemType Directory -Path $d -Force | Out-Null
    }
}
$env:TEMP = $PgTempDir
$env:TMP = $PgTempDir
$env:npm_config_cache = $NpmCacheDir
$env:npm_config_logs_dir = $NpmLogsDir
$env:PUPPETEER_CACHE_DIR = Join-Path $InstallDir ".puppeteer"
$env:PUPPETEER_SKIP_DOWNLOAD = "true"

# Shared directories in $InstallDir that are mounted via NTFS junctions into both slots
$SharedDirs = @(
    "pgdata",
    "pgsql",
    "pglogs",
    "pgtemp",
    "pgarchive",
    "pgsql_offline",
    "uploads",
    "backups",
    "downloads",
    "models",
    ".puppeteer",
    "wauth",
    "purchase_wa_auth",
    "purchase_wa_data",
    "bale_web_auth",
    "bale_web_data",
    "erp_report_jobs",
    "chunk-temp",
    "logs"
)

function Write-Step([string]$Msg) {
    Write-Host ""
    Write-Host ("==> " + $Msg) -ForegroundColor Cyan
}

function Write-Info([string]$Msg) {
    Write-Host ("[INFO] " + $Msg) -ForegroundColor Gray
}

function Write-Ok([string]$Msg) {
    Write-Host ("[OK] " + $Msg) -ForegroundColor Green
}

function Write-Warn([string]$Msg) {
    Write-Host ("[WARN] " + $Msg) -ForegroundColor Yellow
}

function Write-Err([string]$Msg) {
    Write-Host ("[ERROR] " + $Msg) -ForegroundColor Red
}

function Get-SafeProp($Obj, [string]$PropName, $Default = $null) {
    if ($null -eq $Obj) { return $Default }
    $prop = $Obj.PSObject.Properties[$PropName]
    if ($null -eq $prop) { return $Default }
    return $prop.Value
}

function Write-Utf8NoBom([string]$Path, [string]$Content) {
    $enc = New-Object System.Text.UTF8Encoding($false)
    $tmp = "$Path.tmp-$PID"
    [System.IO.File]::WriteAllText($tmp, $Content, $enc)
    Move-Item -LiteralPath $tmp -Destination $Path -Force
}

function Get-FreeSpaceMB([string]$Path) {
    $root = [System.IO.Path]::GetPathRoot($Path)
    $di = New-Object System.IO.DriveInfo($root)
    return [int][Math]::Floor($di.AvailableFreeSpace / 1MB)
}

function Ensure-FreeSpaceMB([int]$MinMB, [string]$Label) {
    $free = Get-FreeSpaceMB -Path $InstallDir
    Write-Info ("Free disk space on {0}: {1} MB (minimum {2} MB)" -f ([System.IO.Path]::GetPathRoot($InstallDir)), $free, $MinMB)
    if ($free -lt $MinMB) {
        throw ("Insufficient disk space for {0}: {1} MB free, need at least {2} MB." -f $Label, $free, $MinMB)
    }
}

function Get-DotEnvValue([string]$FilePath, [string]$Key, [string]$DefaultValue) {
    if (-not (Test-Path -LiteralPath $FilePath)) { return $DefaultValue }
    $lines = Get-Content -LiteralPath $FilePath -ErrorAction SilentlyContinue
    foreach ($line in $lines) {
        if ($line -match ("^\s*" + [regex]::Escape($Key) + "\s*=(.*)$")) {
            $val = $Matches[1].Trim()
            if ($val.StartsWith('"') -and $val.EndsWith('"') -and $val.Length -ge 2) {
                $val = $val.Substring(1, $val.Length - 2)
            }
            if ($val -ne "") { return $val }
        }
    }
    return $DefaultValue
}

function Set-DotEnvKeys([string]$FilePath, [hashtable]$Updates) {
    $lines = New-Object System.Collections.Generic.List[string]
    if (Test-Path -LiteralPath $FilePath) {
        $rawLines = Get-Content -LiteralPath $FilePath -ErrorAction SilentlyContinue
        foreach ($l in $rawLines) {
            if ($null -ne $l) { [void]$lines.Add([string]$l) }
        }
    }
    foreach ($key in $Updates.Keys) {
        $val = [string]$Updates[$key]
        $pattern = "^\s*" + [regex]::Escape($key) + "\s*="
        $found = $false
        for ($i = 0; $i -lt $lines.Count; $i++) {
            if ($lines[$i] -match $pattern) {
                $lines[$i] = "$key=$val"
                $found = $true
            }
        }
        if (-not $found) {
            [void]$lines.Add("$key=$val")
        }
    }
    Write-Utf8NoBom -Path $FilePath -Content (($lines -join "`r`n") + "`r`n")
}

if ($PublicPort -le 0) {
    $envPortStr = Get-DotEnvValue -FilePath $EnvFile -Key "PORT" -DefaultValue "80"
    $parsedPort = 80
    if ([int]::TryParse($envPortStr, [ref]$parsedPort) -and $parsedPort -gt 0) {
        $PublicPort = $parsedPort
    } else {
        $PublicPort = 80
    }
}

function Get-SlotDir([string]$SlotName) {
    if ($SlotName -eq "green") { return $GreenDir }
    return $BlueDir
}

function Get-SlotPort([string]$SlotName) {
    if ($SlotName -eq "green") { return $GreenPort }
    return $BluePort
}

function Get-OppositeSlot([string]$SlotName) {
    if ($SlotName -eq "green") { return "blue" }
    return "green"
}

function Get-SlotServiceCandidates([string]$Role) {
    if ($Role -eq "proxy") { return @("paymentsystemproxy.exe", "PaymentSystem-Proxy") }
    if ($Role -eq "blue") { return @("paymentsystemblue.exe", "PaymentSystem-Blue") }
    if ($Role -eq "green") { return @("paymentsystemgreen.exe", "PaymentSystem-Green") }
    return @("paymentsystem.exe", "PaymentSystem")
}

function Find-WindowsService([string[]]$Candidates) {
    foreach ($name in $Candidates) {
        $out = & $ScExe query $name 2>$null
        if ($LASTEXITCODE -eq 0 -and $out) {
            return $name
        }
    }
    return $null
}

function Get-ServiceStateText([string]$ServiceName) {
    if (-not $ServiceName) { return "NOT_INSTALLED" }
    $out = (& $ScExe query $ServiceName 2>$null) -join " "
    if ($LASTEXITCODE -ne 0 -or -not $out) { return "NOT_INSTALLED" }
    if ($out -match "\bRUNNING\b") { return "RUNNING" }
    if ($out -match "\bSTOPPED\b") { return "STOPPED" }
    if ($out -match "\bSTART_PENDING\b") { return "START_PENDING" }
    if ($out -match "\bSTOP_PENDING\b") { return "STOP_PENDING" }
    return "UNKNOWN"
}

function Stop-ServiceAndWait([string]$ServiceName, [int]$TimeoutSec = 30) {
    if (-not $ServiceName) { return }
    $st = Get-ServiceStateText -ServiceName $ServiceName
    if ($st -eq "STOPPED" -or $st -eq "NOT_INSTALLED") { return }
    Write-Info ("Stopping service '{0}'..." -f $ServiceName)
    & $NetExe stop $ServiceName 2>$null | Out-Null
    if ($LASTEXITCODE -ne 0) {
        & $ScExe stop $ServiceName 2>$null | Out-Null
    }
    $deadline = (Get-Date).AddSeconds($TimeoutSec)
    while ((Get-Date) -lt $deadline) {
        Start-Sleep -Seconds 1
        $cur = Get-ServiceStateText -ServiceName $ServiceName
        if ($cur -eq "STOPPED") {
            Write-Ok ("Service '{0}' stopped." -f $ServiceName)
            return
        }
    }
    Write-Warn ("Service '{0}' did not report STOPPED within {1}s." -f $ServiceName, $TimeoutSec)
}

function Start-ServiceAndWait([string]$ServiceName, [int]$TimeoutSec = 20) {
    if (-not $ServiceName) { throw "Service name is empty." }
    $st = Get-ServiceStateText -ServiceName $ServiceName
    if ($st -eq "RUNNING") {
        Write-Info ("Service '{0}' is already RUNNING." -f $ServiceName)
        return
    }
    Write-Info ("Starting service '{0}'..." -f $ServiceName)
    & $NetExe start $ServiceName 2>$null | Out-Null
    if ($LASTEXITCODE -ne 0) {
        & $ScExe start $ServiceName 2>$null | Out-Null
    }
    $deadline = (Get-Date).AddSeconds($TimeoutSec)
    while ((Get-Date) -lt $deadline) {
        Start-Sleep -Seconds 1
        $cur = Get-ServiceStateText -ServiceName $ServiceName
        if ($cur -eq "RUNNING") {
            Write-Ok ("Service '{0}' is RUNNING." -f $ServiceName)
            return
        }
    }
    Write-Warn ("Service '{0}' state is {1} after {2}s." -f $ServiceName, (Get-ServiceStateText -ServiceName $ServiceName), $TimeoutSec)
}

function Ensure-ControlToken {
    if (Test-Path -LiteralPath $TokenFile) {
        $existing = ([System.IO.File]::ReadAllText($TokenFile)).Trim()
        if ($existing.Length -ge 24) { return $existing }
    }
    $bytes = New-Object byte[] 32
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $rng.GetBytes($bytes)
    } finally {
        $rng.Dispose()
    }
    $hex = -join ($bytes | ForEach-Object { $_.ToString("x2") })
    Write-Utf8NoBom -Path $TokenFile -Content $hex
    return $hex
}

function Read-BgState {
    if (Test-Path -LiteralPath $StateFile) {
        try {
            $raw = [System.IO.File]::ReadAllText($StateFile)
            return ($raw | ConvertFrom-Json)
        } catch {
            Write-Warn ("Could not parse bg-state.json: " + $_.Exception.Message)
        }
    }
    return $null
}

function Write-InitialBgState([string]$ActiveSlot, [string]$PreviousSlot) {
    $obj = [ordered]@{
        activeSlot = $ActiveSlot
        previousSlot = $PreviousSlot
        slots = [ordered]@{
            blue = [ordered]@{
                host = "127.0.0.1"
                port = $BluePort
                version = ""
                updatedAt = $null
            }
            green = [ordered]@{
                host = "127.0.0.1"
                port = $GreenPort
                version = ""
                updatedAt = $null
            }
        }
        lastSwitchAt = (Get-Date).ToUniversalTime().ToString("o")
        lastSwitchReason = "setup"
        history = @()
    }
    $json = $obj | ConvertTo-Json -Depth 6
    Write-Utf8NoBom -Path $StateFile -Content $json
}

function Invoke-ProxyStatus {
    try {
        return Invoke-RestMethod -Uri ("http://127.0.0.1:{0}/status" -f $ControlPort) -Method Get -TimeoutSec 5
    } catch {
        return $null
    }
}

function Invoke-ProxyControl([string]$Path, [hashtable]$Body) {
    $token = Ensure-ControlToken
    $jsonBody = $Body | ConvertTo-Json -Compress
    $headers = @{ "x-bg-control-token" = $token }
    return Invoke-RestMethod -Uri ("http://127.0.0.1:{0}{1}" -f $ControlPort, $Path) -Method Post -Headers $headers -ContentType "application/json" -Body $jsonBody -TimeoutSec 15
}

function Invoke-SlotControl([string]$SlotName, [string]$CtrlAction, [int]$TimeoutSec = 15, [hashtable]$ExtraBody = @{}) {
    $token = Ensure-ControlToken
    $port = Get-SlotPort -SlotName $SlotName
    $payload = @{ action = $CtrlAction }
    if ($ExtraBody) {
        foreach ($k in $ExtraBody.Keys) {
            $payload[$k] = $ExtraBody[$k]
        }
    }
    $jsonBody = $payload | ConvertTo-Json -Compress
    $headers = @{ "x-bg-control-token" = $token }
    try {
        return Invoke-RestMethod -Uri ("http://127.0.0.1:{0}/internal/bg/control" -f $port) -Method Post -Headers $headers -ContentType "application/json" -Body $jsonBody -TimeoutSec $TimeoutSec
    } catch {
        Write-Warn ("Slot '{0}' control '{1}' failed: {2}" -f $SlotName, $CtrlAction, $_.Exception.Message)
        return $null
    }
}

function Show-SlotDiagnostics([string]$SlotName, [string]$SlotDir) {
    $svc = Find-WindowsService -Candidates (Get-SlotServiceCandidates -Role $SlotName)
    $svcState = Get-ServiceStateText -ServiceName $svc
    Write-Warn ("--- Diagnostics for {0} (Service={1}, State={2}) ---" -f $SlotName.ToUpper(), $(if ($svc) { $svc } else { "NONE" }), $svcState)
    $xmlBase = if ($SlotName -eq "proxy") { "paymentsystemproxy" } elseif ($SlotName -eq "green") { "paymentsystemgreen" } else { "paymentsystemblue" }
    $daemonDir = Join-Path $SlotDir "daemon"
    foreach ($suffix in @("err.log", "out.log", "wrapper.log")) {
        $lf = Join-Path $daemonDir ("{0}.{1}" -f $xmlBase, $suffix)
        if (Test-Path -LiteralPath $lf) {
            $tail = @(Get-Content -LiteralPath $lf -Tail 20 -ErrorAction SilentlyContinue)
            if ($tail.Count -gt 0) {
                Write-Warn ("Last lines of {0}:" -f $lf)
                foreach ($line in $tail) {
                    if ($line -and $line.Trim() -ne "") {
                        Write-Host ("  " + $line) -ForegroundColor DarkYellow
                    }
                }
            }
        }
    }
}

function Wait-HttpHealth([string]$Url, [int]$TimeoutSec = 90, [string]$ExpectedSlot = "") {
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $deadline = (Get-Date).AddSeconds($TimeoutSec)
    $lastErr = ""
    $lastReportSec = -10
    while ((Get-Date) -lt $deadline) {
        try {
            $resp = Invoke-RestMethod -Uri $Url -Method Get -TimeoutSec 5
            if ($resp -and $resp.ok -eq $true) {
                if ($ExpectedSlot -eq "" -or ($resp.PSObject.Properties["slot"] -and $resp.slot -eq $ExpectedSlot)) {
                    return $resp
                } else {
                    $gotSlot = if ($resp.PSObject.Properties["slot"]) { [string]$resp.slot } else { "missing" }
                    $lastErr = ("Unexpected slot '{0}' (expected '{1}')" -f $gotSlot, $ExpectedSlot)
                }
            } else {
                $lastErr = "Response did not have ok=true"
            }
        } catch {
            $lastErr = $_.Exception.Message
        }
        $elapsed = [int]$sw.Elapsed.TotalSeconds
        if ($elapsed -ge ($lastReportSec + 10)) {
            $lastReportSec = $elapsed
            Write-Info ("Waiting for {0} ({1}s/{2}s) - {3}" -f $Url, $elapsed, $TimeoutSec, $lastErr)
        }
        Start-Sleep -Milliseconds 500
    }
    if ($lastErr -ne "") {
        Write-Warn ("Last health check error for {0}: {1}" -f $Url, $lastErr)
    }
    return $null
}

function Is-JunctionOrReparsePoint([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path)) { return $false }
    $item = Get-Item -LiteralPath $Path -Force
    return (($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0)
}

function Ensure-Junction([string]$LinkPath, [string]$TargetPath) {
    if (-not (Test-Path -LiteralPath $TargetPath)) {
        New-Item -ItemType Directory -Path $TargetPath -Force | Out-Null
    }
    $linkParent = Split-Path -Parent $LinkPath
    if (-not (Test-Path -LiteralPath $linkParent)) {
        New-Item -ItemType Directory -Path $linkParent -Force | Out-Null
    }
    if (Test-Path -LiteralPath $LinkPath) {
        if (Is-JunctionOrReparsePoint -Path $LinkPath) {
            return
        }
        throw ("Cannot create junction at '{0}' because a real directory/file already exists there. Remove or inspect it manually." -f $LinkPath)
    }
    $cmdLine = "mklink /J `"$LinkPath`" `"$TargetPath`""
    cmd.exe /c $cmdLine | Out-Null
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $LinkPath)) {
        throw ("Failed creating NTFS junction: {0} -> {1}" -f $LinkPath, $TargetPath)
    }
}

function Remove-JunctionPointerOnly([string]$LinkPath) {
    if (-not (Test-Path -LiteralPath $LinkPath)) { return }
    if (-not (Is-JunctionOrReparsePoint -Path $LinkPath)) { return }
    # On Windows, rmdir WITHOUT /S on an NTFS junction deletes ONLY the link pointer, never target data
    cmd.exe /c "rmdir `"$LinkPath`"" | Out-Null
}

function Detach-SlotJunctions([string]$SlotDir) {
    foreach ($dirName in $SharedDirs) {
        $dst = Join-Path $SlotDir $dirName
        if (Is-JunctionOrReparsePoint -Path $dst) {
            Remove-JunctionPointerOnly -LinkPath $dst
        }
    }
    $dstPubDl = Join-Path $SlotDir "public\downloads"
    if (Is-JunctionOrReparsePoint -Path $dstPubDl) {
        Remove-JunctionPointerOnly -LinkPath $dstPubDl
    }
}

function Convert-ToStrictBool($Val) {
    if ($null -eq $Val) { return $false }
    if ($Val -is [bool]) { return $Val }
    if ($Val -is [System.Array]) {
        foreach ($item in $Val) {
            if ($item -is [bool] -and $item -eq $true) { return $true }
        }
        return $false
    }
    return [bool]$Val
}

function Ensure-SlotJunctions([string]$SlotDir, [object]$ReplaceGitPlaceholderDirs = $false) {
    $shouldReplace = Convert-ToStrictBool $ReplaceGitPlaceholderDirs
    if (-not (Test-Path -LiteralPath $SlotDir)) {
        New-Item -ItemType Directory -Path $SlotDir -Force | Out-Null
    }
    $alwaysMount = @("uploads", "backups", "downloads", "models", "logs", "pgtemp", "erp_report_jobs", "chunk-temp")
    foreach ($dirName in $SharedDirs) {
        $src = Join-Path $InstallDir $dirName
        $dst = Join-Path $SlotDir $dirName
        if ((Test-Path -LiteralPath $src) -or ($dirName -in $alwaysMount)) {
            if ($shouldReplace -and (Test-Path -LiteralPath $dst) -and (-not (Is-JunctionOrReparsePoint -Path $dst))) {
                # Only ever remove a non-junction folder strictly inside the standby slot (never $InstallDir)
                if ($dst.StartsWith($SlotDir + "\", [System.StringComparison]::OrdinalIgnoreCase)) {
                    Remove-Item -LiteralPath $dst -Recurse -Force -ErrorAction SilentlyContinue
                }
            }
            Ensure-Junction -LinkPath $dst -TargetPath $src
        }
    }
    # Nested shared folder: public\downloads
    $srcPubDl = Join-Path $InstallDir "public\downloads"
    $dstPubDl = Join-Path $SlotDir "public\downloads"
    if (-not (Test-Path -LiteralPath $srcPubDl)) {
        New-Item -ItemType Directory -Path $srcPubDl -Force | Out-Null
    }
    if ($shouldReplace -and (Test-Path -LiteralPath $dstPubDl) -and (-not (Is-JunctionOrReparsePoint -Path $dstPubDl))) {
        if ($dstPubDl.StartsWith($SlotDir + "\", [System.StringComparison]::OrdinalIgnoreCase)) {
            Remove-Item -LiteralPath $dstPubDl -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
    Ensure-Junction -LinkPath $dstPubDl -TargetPath $srcPubDl
}

function Quote-WinArg([string]$Arg) {
    if ($null -eq $Arg) { return '""' }
    if ($Arg -match '[\s"]') {
        return ('"' + ($Arg -replace '"', '\"') + '"')
    }
    return $Arg
}

function Is-NodeModulesComplete([string]$SlotDir) {
    $nm = Join-Path $SlotDir "node_modules"
    if (-not (Test-Path -LiteralPath $nm)) { return $false }
    if (-not (Test-Path -LiteralPath (Join-Path $nm "express\package.json"))) { return $false }
    if (-not (Test-Path -LiteralPath (Join-Path $nm "pg\package.json"))) { return $false }
    if (-not (Test-Path -LiteralPath (Join-Path $nm ".package-lock.json"))) { return $false }
    return $true
}

function Get-DepsHash([string]$SlotDir) {
    $parts = @()
    foreach ($fn in @("package.json", "package-lock.json")) {
        $fp = Join-Path $SlotDir $fn
        if (Test-Path -LiteralPath $fp) {
            try {
                $h = (Get-FileHash -LiteralPath $fp -Algorithm SHA256).Hash
                $parts += "${fn}:$h"
            } catch {}
        }
    }
    return ($parts -join "|")
}

function Save-DepsHash([string]$SlotDir) {
    $h = Get-DepsHash -SlotDir $SlotDir
    if ($h -ne "") {
        Write-Utf8NoBom -Path (Join-Path $SlotDir ".bg-deps-hash") -Content $h
    }
}

function Invoke-RobocopyWithProgress([string]$SourceDir, [string]$DestDir, [string[]]$ExcludeDirs, [string[]]$ExcludeFiles, [string]$Label, [int]$Threads = 2) {
    $logFile = Join-Path $PgTempDir ("bg-robo-{0}-{1}.log" -f $PID, ([DateTime]::UtcNow.Ticks))
    $roboArgs = New-Object System.Collections.Generic.List[string]
    [void]$roboArgs.Add((Quote-WinArg $SourceDir))
    [void]$roboArgs.Add((Quote-WinArg $DestDir))
    [void]$roboArgs.Add("/E")
    [void]$roboArgs.Add("/XJ")
    [void]$roboArgs.Add("/FFT")
    [void]$roboArgs.Add("/R:1")
    [void]$roboArgs.Add("/W:1")
    [void]$roboArgs.Add("/MT:$Threads")
    [void]$roboArgs.Add("/NDL")
    [void]$roboArgs.Add("/NJH")
    [void]$roboArgs.Add("/NJS")
    [void]$roboArgs.Add("/NP")
    [void]$roboArgs.Add("/NC")
    [void]$roboArgs.Add("/NS")
    [void]$roboArgs.Add(("/LOG:" + (Quote-WinArg $logFile)))
    if ($ExcludeDirs -and $ExcludeDirs.Count -gt 0) {
        [void]$roboArgs.Add("/XD")
        foreach ($xd in $ExcludeDirs) { [void]$roboArgs.Add((Quote-WinArg $xd)) }
    }
    if ($ExcludeFiles -and $ExcludeFiles.Count -gt 0) {
        [void]$roboArgs.Add("/XF")
        foreach ($xf in $ExcludeFiles) { [void]$roboArgs.Add((Quote-WinArg $xf)) }
    }

    $argLine = $roboArgs -join " "
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $proc = Start-Process -FilePath $RobocopyExe -ArgumentList $argLine -NoNewWindow -PassThru
    # Required in Windows PowerShell 5.1 so $proc.ExitCode is populated after process exit
    $null = $proc.Handle
    try {
        $lastPrintSec = -5
        while (-not $proc.HasExited) {
            Start-Sleep -Seconds 2
            $sec = [int]$sw.Elapsed.TotalSeconds
            $curFreeMB = Get-FreeSpaceMB -Path $InstallDir
            if ($curFreeMB -lt 1024) {
                try { $proc.Kill() } catch {}
                throw ("SAFETY ABORT: Free space on D:\ dropped to {0} MB (< 1024 MB) during {1}. Killed robocopy immediately to protect live PostgreSQL!" -f $curFreeMB, $Label)
            }
            if ($sec -ge ($lastPrintSec + 3)) {
                $lastPrintSec = $sec
                $lineCount = 0
                $lastItem = ""
                if (Test-Path -LiteralPath $logFile) {
                    try {
                        $fs = [System.IO.File]::Open($logFile, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
                        try {
                            $sr = New-Object System.IO.StreamReader($fs)
                            $line = $null
                            while ($null -ne ($line = $sr.ReadLine())) {
                                $t = $line.Trim()
                                if ($t -ne "") {
                                    $lineCount++
                                    $lastItem = $t
                                }
                            }
                            $sr.Dispose()
                        } finally {
                            $fs.Dispose()
                        }
                    } catch {}
                }
                if ($lastItem.Length -gt 48) {
                    $lastItem = "..." + $lastItem.Substring($lastItem.Length - 45)
                }
                Write-Host ("[COPY] {0} | {1}s | files:{2} | free:{3}MB | {4}" -f $Label, $sec, $lineCount, $curFreeMB, $lastItem) -ForegroundColor DarkCyan
            }
        }
        $proc.WaitForExit()
        $rc = if ($null -eq $proc.ExitCode) { 0 } else { [int]$proc.ExitCode }
        $sw.Stop()
        if ($rc -ge 8) {
            if (Test-Path -LiteralPath $logFile) {
                $tail = Get-Content -LiteralPath $logFile -Tail 15 -ErrorAction SilentlyContinue
                foreach ($tl in $tail) { Write-Warn ("robocopy: " + $tl) }
            }
            throw ("robocopy failed ({0}) with exit code {1} while syncing to {2}" -f $Label, $rc, $DestDir)
        }
        Write-Ok ("{0} complete in {1}s (robocopy exit code {2})." -f $Label, [int]$sw.Elapsed.TotalSeconds, $rc)
    } finally {
        if (Test-Path -LiteralPath $logFile) {
            Remove-Item -LiteralPath $logFile -Force -ErrorAction SilentlyContinue
        }
    }
}

function Sync-CodeToSlot([string]$SlotDir, [bool]$IncludeNodeModules) {
    if (-not (Test-Path -LiteralPath $SlotDir)) {
        New-Item -ItemType Directory -Path $SlotDir -Force | Out-Null
    }

    # STRICT ALLOWLIST: Only copy directories actually needed to run/build the Node.js ERP web server.
    # This guarantees huge non-runtime folders (pgdata, backups, uploads, android, src-tauri, release-*, backup_*, *.mdf/*.ldf)
    # can NEVER be copied into a Blue/Green slot or fill up D:\.
    $AllowDirs = @(
        "backend",
        "components",
        "hooks",
        "scripts",
        "services",
        "src",
        "utils",
        "assets",
        "dist",
        "public"
    )

    Write-Info ("[1/3] Syncing root config/entry files to {0}..." -f $SlotDir)
    $rootExclude = @(
        ".env",
        "bg-state.json",
        "bg-git-config.json",
        ".bg-control-token",
        ".bg-deps-hash",
        "database.json",
        "database.json.bak",
        "database.json.tmp"
    )
    $rootFiles = @(Get-ChildItem -LiteralPath $InstallDir -File -Force -ErrorAction SilentlyContinue)
    foreach ($rf in $rootFiles) {
        $n = $rf.Name
        if ($rootExclude -contains $n) { continue }
        $ext = $rf.Extension.ToLowerInvariant()
        $keep = ($ext -in @(".js", ".mjs", ".cjs", ".ts", ".tsx", ".json", ".css", ".html", ".png", ".svg", ".ico", ".webp")) -or
                ($n -in @(".npmrc", ".puppeteerrc.cjs", ".delkam-auth-secret", ".gitignore", ".gitattributes"))
        if (-not $keep) { continue }
        # Skip multi-MB root dumps/data files accidentally dropped in root
        if ($rf.Length -gt 50MB) {
            Write-Warn ("Skipping oversized root file (>50MB): {0} ({1} MB)" -f $n, [int]($rf.Length / 1MB))
            continue
        }
        Copy-Item -LiteralPath $rf.FullName -Destination (Join-Path $SlotDir $n) -Force
    }

    Write-Info ("[2/3] Syncing runtime/build folders (strict allowlist) to {0}..." -f $SlotDir)
    foreach ($dirName in $AllowDirs) {
        $srcSub = Join-Path $InstallDir $dirName
        if (-not (Test-Path -LiteralPath $srcSub)) { continue }
        $dstSub = Join-Path $SlotDir $dirName
        $subExcl = @()
        if ($dirName -eq "public") {
            $subExcl = @(
                (Join-Path $srcSub "downloads"),
                (Join-Path $dstSub "downloads")
            )
        }
        Invoke-RobocopyWithProgress -SourceDir $srcSub -DestDir $dstSub -ExcludeDirs $subExcl -ExcludeFiles @("*.mdf", "*.ldf", "*.bak", "*.dump", "*.tmp") -Label $dirName -Threads 2
    }

    if ($IncludeNodeModules) {
        $srcNm = Join-Path $InstallDir "node_modules"
        $dstNm = Join-Path $SlotDir "node_modules"
        if (Test-Path -LiteralPath $srcNm) {
            Write-Info "[3/3] Syncing node_modules with gentle I/O (/MT:2) and 1024MB safety guard..."
            $nmExcludes = @(
                (Join-Path $srcNm ".cache"),
                (Join-Path $srcNm ".vite"),
                (Join-Path $dstNm ".cache"),
                (Join-Path $dstNm ".vite")
            )
            Invoke-RobocopyWithProgress -SourceDir $srcNm -DestDir $dstNm -ExcludeDirs $nmExcludes -ExcludeFiles @("*.log") -Label "node_modules" -Threads 2
            Save-DepsHash -SlotDir $SlotDir
        }
    }
}

function Sync-SlotEnv([string]$SlotName, [string]$SlotDir, [bool]$WorkersEnabled) {
    $slotEnv = Join-Path $SlotDir ".env"
    if (Test-Path -LiteralPath $EnvFile) {
        Copy-Item -LiteralPath $EnvFile -Destination $slotEnv -Force
    }
    $slotPort = Get-SlotPort -SlotName $SlotName
    $workersStr = if ($WorkersEnabled) { "true" } else { "false" }
    Set-DotEnvKeys -FilePath $slotEnv -Updates @{
        PORT = "$slotPort"
        APP_PORT = "$slotPort"
        DELKAM_DATA_DIR = $InstallDir
        BG_SLOT = $SlotName
        BACKGROUND_WORKERS_ENABLED = $workersStr
    }
}

function Write-ReleaseVersion([string]$SlotName, [string]$SlotDir, [string]$SourceLabel) {
    $pkgVer = "0.0.0"
    $pkgPath = Join-Path $SlotDir "package.json"
    if (Test-Path -LiteralPath $pkgPath) {
        try {
            $pkg = Get-Content -LiteralPath $pkgPath -Raw | ConvertFrom-Json
            if ($pkg.version) { $pkgVer = [string]$pkg.version }
        } catch {}
    }
    $stamp = (Get-Date).ToString("yyyyMMdd-HHmmss")
    $gitSha = ""
    if (Test-Path -LiteralPath (Join-Path $SlotDir ".git")) {
        try {
            $shaOut = (& git -C $SlotDir rev-parse --short HEAD 2>$null)
            if ($LASTEXITCODE -eq 0 -and $shaOut) { $gitSha = ([string]$shaOut).Trim() }
        } catch {}
    }
    $ver = if ($gitSha -ne "") { "$pkgVer+$gitSha ($stamp)" } else { "$pkgVer+$stamp" }
    $meta = [ordered]@{
        version = $ver
        slot = $SlotName
        source = $SourceLabel
        builtAt = (Get-Date).ToUniversalTime().ToString("o")
    }
    Write-Utf8NoBom -Path (Join-Path $SlotDir "release-version.json") -Content ($meta | ConvertTo-Json -Depth 4)
    return $ver
}

function Get-SavedGitConfig {
    $url = ""
    $br = "main"
    if (Test-Path -LiteralPath $GitConfigFile) {
        try {
            $cfg = Get-Content -LiteralPath $GitConfigFile -Raw | ConvertFrom-Json
            $u = [string](Get-SafeProp $cfg "repoUrl" "")
            $b = [string](Get-SafeProp $cfg "branch" "main")
            if ($u) { $url = $u.Trim() }
            if ($b) { $br = $b.Trim() }
        } catch {}
    }
    if ($url -eq "" -and (Test-Path -LiteralPath (Join-Path $InstallDir ".git"))) {
        try {
            $gitExe = Get-Command git -ErrorAction SilentlyContinue
            if ($gitExe) {
                $remoteOut = (& git -C $InstallDir remote get-url origin 2>$null)
                if ($LASTEXITCODE -eq 0 -and $remoteOut) {
                    $url = ([string]$remoteOut).Trim()
                }
            }
        } catch {}
    }
    return [ordered]@{ repoUrl = $url; branch = $br }
}

function Save-GitConfig([string]$Url, [string]$BranchName) {
    if ($Url -eq "") { return }
    $cleanBr = if ($BranchName -and $BranchName.Trim() -ne "") { $BranchName.Trim() } else { "main" }
    $obj = [ordered]@{
        repoUrl = $Url.Trim()
        branch = $cleanBr
        updatedAt = (Get-Date).ToUniversalTime().ToString("o")
    }
    Write-Utf8NoBom -Path $GitConfigFile -Content ($obj | ConvertTo-Json -Depth 3)
}

function Show-GitHint {
    $cfg = Get-SavedGitConfig
    if ($cfg.repoUrl -ne "") {
        Write-Output ("{0}|{1}" -f $cfg.repoUrl, $cfg.branch)
    } else {
        Write-Output ("|{0}" -f $cfg.branch)
    }
}

function Invoke-PreActionBotBackup([string]$Tag, [string]$ActiveSlotToFlush = "") {
    $botScript = Join-Path $InstallDir "send-pre-action-backup.js"
    if (-not (Test-Path -LiteralPath $botScript)) {
        Write-Warn "send-pre-action-backup.js not found; skipping Telegram/Bale bot backup."
        return
    }
    if ($ActiveSlotToFlush -ne "") {
        Write-Info ("Flushing pending saves on active slot {0} before bot backup..." -f $ActiveSlotToFlush.ToUpper())
        Invoke-SlotControl -SlotName $ActiveSlotToFlush -CtrlAction "flush" -TimeoutSec 20 | Out-Null
    }
    Write-Step "Creating & sending automatic Telegram/Bale backup (Smart Management + All Accounting Companies)"
    $prevDataDir = $env:DELKAM_DATA_DIR
    Push-Location $InstallDir
    try {
        $env:DELKAM_DATA_DIR = $InstallDir
        $backupAction = if ($Tag -eq "setup") { "update" } else { $Tag }
        & node $botScript $backupAction
        $bExit = $LASTEXITCODE
        if ($bExit -eq 2) {
            throw "Pre-action backup aborted due to critically low disk space (< 300 MB). Update cancelled to protect live database!"
        }
        if ($bExit -ne 0) {
            Write-Warn ("send-pre-action-backup.js exited with code {0}. Local backup files remain intact." -f $bExit)
        } else {
            Write-Ok "Pre-action Telegram/Bale bot backup step completed."
        }
    } finally {
        $env:DELKAM_DATA_DIR = $prevDataDir
        Pop-Location
    }
}

function Run-LiveBackup([string]$Tag, [string]$ActiveSlotToFlush = "") {
    if ($SkipBackup) {
        Write-Info "Skipping pre-deploy backup (-SkipBackup)."
        return
    }
    if ($ActiveSlotToFlush -ne "") {
        Invoke-SlotControl -SlotName $ActiveSlotToFlush -CtrlAction "flush" -TimeoutSec 20 | Out-Null
    }
    Write-Step "Creating live backup (.env, database.json, PostgreSQL pg_dump)"
    $ts = Get-Date -Format "yyyyMMdd_HHmmss"
    $bakDir = Join-Path $InstallDir ("backup_bg_{0}_{1}" -f $Tag, $ts)
    New-Item -ItemType Directory -Path $bakDir -Force | Out-Null

    foreach ($f in @("database.json", ".env", "bg-state.json")) {
        $src = Join-Path $InstallDir $f
        if (Test-Path -LiteralPath $src) {
            Copy-Item -LiteralPath $src -Destination (Join-Path $bakDir $f) -Force
        }
    }

    # Back up persistent Agent API keys, OAuth clients, WhatsApp line configs & Bale Web configs on every deploy
    foreach ($relJson in @("purchase_wa_data\store.json", "purchase_wa_data\oauth_store.json", "bale_web_data\store.json")) {
        $srcJson = Join-Path $InstallDir $relJson
        if (Test-Path -LiteralPath $srcJson) {
            $destSub = Join-Path $bakDir (Split-Path -Parent $relJson)
            if (-not (Test-Path -LiteralPath $destSub)) {
                New-Item -ItemType Directory -Path $destSub -Force | Out-Null
            }
            Copy-Item -LiteralPath $srcJson -Destination (Join-Path $bakDir $relJson) -Force
        }
    }

    $pgDump = Join-Path $InstallDir "pgsql\bin\pg_dump.exe"
    $pgVer = Join-Path $InstallDir "pgdata\PG_VERSION"
    if ((Test-Path -LiteralPath $pgDump) -and (Test-Path -LiteralPath $pgVer)) {
        $sqlPort = Get-DotEnvValue -FilePath $EnvFile -Key "SQL_PORT" -DefaultValue "5439"
        $sqlDb = Get-DotEnvValue -FilePath $EnvFile -Key "SQL_DB_NAME" -DefaultValue "delkam_erp"
        $sqlUser = Get-DotEnvValue -FilePath $EnvFile -Key "SQL_ADMIN_USER" -DefaultValue "postgres"
        $sqlPass = Get-DotEnvValue -FilePath $EnvFile -Key "SQL_ADMIN_PASSWORD" -DefaultValue ""
        $dumpFile = Join-Path $bakDir ("{0}_{1}.dump" -f $sqlDb, $ts)
        $prevPass = $env:PGPASSWORD
        try {
            $env:PGPASSWORD = $sqlPass
            & $pgDump -h 127.0.0.1 -p $sqlPort -U $sqlUser -d $sqlDb -Fc -Z 6 -f $dumpFile 2>$null
            if ($LASTEXITCODE -eq 0 -and (Test-Path -LiteralPath $dumpFile)) {
                Write-Ok ("Live PostgreSQL backup saved: " + $dumpFile)
            } else {
                Write-Warn "pg_dump returned non-zero; continuing with file backup saved."
            }
        } finally {
            $env:PGPASSWORD = $prevPass
        }
    } else {
        Write-Info "Local embedded PostgreSQL not found; file backup saved in $bakDir"
    }

    # Always dispatch automatic Telegram/Bale backup (Smart Management + ALL Accounting companies) BEFORE update begins
    Invoke-PreActionBotBackup -Tag $Tag -ActiveSlotToFlush ""
}

function Invoke-AtomicSlotSwitch([string]$FromSlot, [string]$ToSlot, [string]$ControlPath, [string]$Reason) {
    Write-Step ("Atomic zero-overlap switch: {0} -> {1} (pre-warm -> brief quiesce -> flush -> delta-check -> switch)" -f $FromSlot.ToUpper(), $ToSlot.ToUpper())

    # 1. Warm target cache AND verify target health BEFORE quiescing users (zero user pause!)
    Invoke-SlotControl -SlotName $ToSlot -CtrlAction "reload_cache" -TimeoutSec 20 -ExtraBody @{ ifChanged = $true } | Out-Null
    $preHealth = Wait-HttpHealth -Url ("http://127.0.0.1:{0}/api/health" -f (Get-SlotPort -SlotName $ToSlot)) -TimeoutSec 5 -ExpectedSlot $ToSlot
    if (-not $preHealth) {
        throw ("Target slot '{0}' failed pre-switch health check; aborting without interrupting live traffic." -f $ToSlot)
    }

    $quiesceStarted = $false
    $switchResp = $null
    $freezeSw = [System.Diagnostics.Stopwatch]::StartNew()
    try {
        try {
            $qResp = Invoke-ProxyControl -Path "/quiesce" -Body @{ maxDrainMs = 2000 }
            $quiesceStarted = $true
            Write-Info ("Proxy quiesced: drained={0}, remainingNonSse={1}, queued={2}, waitedMs={3}" -f `
                (Get-SafeProp $qResp "drained" $false), `
                (Get-SafeProp $qResp "remainingNonSse" 0), `
                (Get-SafeProp $qResp "queuedRequests" 0), `
                (Get-SafeProp $qResp "waitedMs" 0))
        } catch {
            Write-Warn ("Proxy /quiesce unavailable ({0}); continuing with flush+reload+switch." -f $_.Exception.Message)
        }

        # Guaranteed flush of old slot AFTER brief drain
        Invoke-SlotControl -SlotName $FromSlot -CtrlAction "flush" -TimeoutSec 10 | Out-Null

        # Conditional reload on target slot: skips full PG dump (~5-10ms) if unchanged since pre-warm!
        $reloadRes = Invoke-SlotControl -SlotName $ToSlot -CtrlAction "reload_cache" -TimeoutSec 20 -ExtraBody @{ ifChanged = $true }
        if (-not $reloadRes -or -not (Get-SafeProp $reloadRes "ok" $false)) {
            throw ("Target slot '{0}' failed cache reload before switch; aborting switch to protect data consistency." -f $ToSlot)
        }
        $skippedCore = [bool](Get-SafeProp $reloadRes "skippedCoreReload" $false)

        # Atomically switch proxy (health already verified pre-quiesce) & release queued requests straight into target slot
        $switchBody = @{ reason = $Reason; skipHealthCheck = $true }
        if ($ControlPath -eq "/switch") {
            $switchBody["targetSlot"] = $ToSlot
        }
        $switchResp = Invoke-ProxyControl -Path $ControlPath -Body $switchBody
        if (-not $switchResp -or -not (Get-SafeProp $switchResp "ok" $false)) {
            throw ("Proxy {0} failed; active slot remains unchanged." -f $ControlPath)
        }
        $quiesceStarted = $false
        $freezeSw.Stop()
        Write-Ok ("Traffic switched atomically: {0} -> {1} in {2}ms (deltaReloadSkipped={3}, releasedQueued={4})" -f `
            $FromSlot.ToUpper(), $ToSlot.ToUpper(), [int]$freezeSw.ElapsedMilliseconds, $skippedCore, (Get-SafeProp $switchResp "releasedRequests" 0))
    } finally {
        if ($quiesceStarted) {
            try { Invoke-ProxyControl -Path "/release" -Body @{} | Out-Null } catch {}
        }
    }
    return $switchResp
}

function Ensure-FirewallPort([int]$PortNum, [string]$RuleName) {
    & $NetshExe advfirewall firewall add rule name="$RuleName" dir=in action=allow protocol=TCP localport=$PortNum 2>$null | Out-Null
}

$script:LastGitUpdateSucceeded = $false

function Invoke-GitUpdateInSlot([string]$SlotDir, [string]$Url, [string]$BranchName) {
    $script:LastGitUpdateSucceeded = $false
    if ($Url -eq "") { return $false }
    Write-Step ("Fetching Git updates into standby slot: {0} ({1})" -f $Url, $BranchName)
    $gitExe = Get-Command git -ErrorAction SilentlyContinue
    if (-not $gitExe) {
        Write-Warn "Git is not installed; falling back to local/offline sync."
        return $false
    }
    # CRITICAL: Detach NTFS junction pointers BEFORE git reset --hard so tracked repo folders
    # (e.g. uploads/, downloads/, logs/) can NEVER touch live data in $InstallDir!
    Detach-SlotJunctions -SlotDir $SlotDir | Out-Null
    $didReset = $false
    $prevEap = $ErrorActionPreference
    Push-Location $SlotDir
    try {
        # Pipe all git stdout to Out-Host/Out-Null so PowerShell never pollutes the boolean return value
        $ErrorActionPreference = "Continue"
        if (-not (Test-Path -LiteralPath (Join-Path $SlotDir ".git"))) {
            & git init | Out-Null
        }
        $remotes = @(& git remote 2>$null)
        if ($remotes -contains "origin") {
            & git remote set-url origin $Url | Out-Null
        } else {
            & git remote add origin $Url | Out-Null
        }
        & git fetch origin | Out-Host
        if ($LASTEXITCODE -ne 0) {
            Write-Warn "Git fetch failed (offline or unreachable). Falling back to local files already in slot."
            return $false
        }
        & git reset --hard ("origin/" + $BranchName) | Out-Host
        if ($LASTEXITCODE -ne 0) {
            $ErrorActionPreference = $prevEap
            throw ("git reset --hard origin/{0} failed." -f $BranchName)
        }
        $didReset = $true
        $script:LastGitUpdateSucceeded = $true
        & git branch -M $BranchName 2>$null | Out-Null
        $ErrorActionPreference = $prevEap
        Save-GitConfig -Url $Url -BranchName $BranchName | Out-Null
        Write-Ok ("Git updated standby slot to origin/{0} (saved URL for future updates)." -f $BranchName)
        return $true
    } finally {
        $ErrorActionPreference = $prevEap
        Pop-Location
        Ensure-SlotJunctions -SlotDir $SlotDir -ReplaceGitPlaceholderDirs $didReset | Out-Null
    }
}

function Build-Slot([string]$SlotDir) {
    Write-Step ("Installing dependencies and building frontend in {0}" -f $SlotDir)
    Push-Location $SlotDir
    try {
        $hasNm = Is-NodeModulesComplete -SlotDir $SlotDir
        $npmCmd = Get-Command npm.cmd -ErrorAction SilentlyContinue
        if (-not $npmCmd) { $npmCmd = Get-Command npm -ErrorAction SilentlyContinue }
        if (-not $npmCmd) { throw "npm command not found in PATH." }

        $hashFile = Join-Path $SlotDir ".bg-deps-hash"
        $currentHash = Get-DepsHash -SlotDir $SlotDir
        $savedHash = ""
        if (Test-Path -LiteralPath $hashFile) {
            try { $savedHash = ([System.IO.File]::ReadAllText($hashFile)).Trim() } catch {}
        }

        if ($hasNm -and $currentHash -ne "" -and $currentHash -eq $savedHash) {
            Write-Ok "Dependencies unchanged (package hash match); skipping npm install."
        } else {
            & $npmCmd.Source install --prefer-offline --no-audit --no-fund
            if ($LASTEXITCODE -ne 0) {
                if (Test-Path -LiteralPath (Join-Path $SlotDir "node_modules")) {
                    Write-Warn "npm install reported a warning/offline error; continuing with existing node_modules."
                } else {
                    throw "npm install failed and node_modules does not exist."
                }
            } else {
                Save-DepsHash -SlotDir $SlotDir
            }
        }

        $patchScript = Join-Path $SlotDir "patch-dependencies.js"
        if (Test-Path -LiteralPath $patchScript) {
            Write-Info "Running patch-dependencies.js..."
            & node $patchScript
        }

        # Automatically download & install Telegram TinyASR (~39 MB) + ffmpeg into shared models/stt/tinyasr
        $slotModelsDir = Join-Path $SlotDir "models"
        if (-not (Test-Path -LiteralPath $slotModelsDir)) {
            Ensure-SlotJunctions -SlotDir $SlotDir -ReplaceGitPlaceholderDirs $false | Out-Null
        }
        $sttScript = Join-Path $SlotDir "scripts\download-stt-model.mjs"
        if (Test-Path -LiteralPath $sttScript) {
            Write-Info "Ensuring offline Persian Telegram TinyASR model (~39 MB) and ffmpeg..."
            $prevEapStt = $ErrorActionPreference
            $ErrorActionPreference = "Continue"
            try {
                & node $sttScript --auto --tinyasr
                if ($LASTEXITCODE -ne 0) {
                    Write-Warn "TinyASR auto-download reported a warning (offline or unreachable). Continuing update safely; server will retry in background."
                }
            } catch {
                Write-Warn ("TinyASR auto-download skipped: {0}" -f $_.Exception.Message)
            } finally {
                $ErrorActionPreference = $prevEapStt
            }
        }

        # Automatically detect & install delkam-tinyocr-fa.zip if placed in models/ocr/ or project root
        $ocrScript = Join-Path $SlotDir "scripts\install-ocr-bundle.mjs"
        if (Test-Path -LiteralPath $ocrScript) {
            Write-Info "Checking for Delkam TinyOCR offline bundle (delkam-tinyocr-fa.zip)..."
            $prevEapOcr = $ErrorActionPreference
            $ErrorActionPreference = "Continue"
            try {
                & node $ocrScript --auto
            } catch {
                Write-Warn ("TinyOCR auto-install skipped: {0}" -f $_.Exception.Message)
            } finally {
                $ErrorActionPreference = $prevEapOcr
            }
        }

        # Automatically install & activate native Persian offline OCR helpers (Bina-0.4-Rizeh INT4 ONNX + ketab-ocr + Sayadi layout anchors)
        $ocrHelpersScript = Join-Path $SlotDir "scripts\install-ocr-helpers.mjs"
        if (Test-Path -LiteralPath $ocrHelpersScript) {
            Write-Info "Ensuring & activating native Persian offline OCR helpers (Bina-0.4-Rizeh INT4 ONNX + ketab-ocr + Sayadi layout anchors)..."
            $prevEapHelpers = $ErrorActionPreference
            $ErrorActionPreference = "Continue"
            try {
                & node $ocrHelpersScript --auto
                if ($LASTEXITCODE -ne 0) {
                    Write-Warn "OCR helpers auto-install reported a warning (offline or unreachable). Continuing update safely."
                }
            } catch {
                Write-Warn ("OCR helpers auto-install skipped: {0}" -f $_.Exception.Message)
            } finally {
                $ErrorActionPreference = $prevEapHelpers
            }
        }

        $buildFreeMb = $null
        try {
            $osInfo = Get-CimInstance Win32_OperatingSystem -ErrorAction SilentlyContinue
            if ($osInfo) { $buildFreeMb = [math]::Floor([double]$osInfo.FreePhysicalMemory / 1024) }
        } catch {}
        if ($null -ne $buildFreeMb -and $buildFreeMb -lt 1600) {
            Write-Warn ("Low free RAM ({0} MB) detected while live server is running. Build will run with adaptive heap and reduced thread pool; ensure Windows pagefile is enabled or consider >= 6 GB RAM for smooth zero-downtime builds." -f $buildFreeMb)
        }

        & $npmCmd.Source run build
        if ($LASTEXITCODE -ne 0) {
            throw ("Frontend build (npm run build) failed in {0}." -f $SlotDir)
        }
        Write-Ok ("Frontend build succeeded in {0}." -f $SlotDir)
    } finally {
        Pop-Location
    }
}

function Install-SlotService([string]$Role, [string]$SlotDir, [int]$PortNum, [bool]$WorkersEnabled, [bool]$NoStart) {
    $installer = Join-Path $InstallDir "install-blue-green-service.js"
    if (-not (Test-Path -LiteralPath $installer)) {
        throw "install-blue-green-service.js not found in $InstallDir"
    }
    $workersStr = if ($WorkersEnabled) { "true" } else { "false" }
    $nodeArgs = New-Object System.Collections.Generic.List[string]
    [void]$nodeArgs.Add($installer)
    [void]$nodeArgs.Add("--role")
    [void]$nodeArgs.Add($Role)
    [void]$nodeArgs.Add("--dir")
    [void]$nodeArgs.Add($SlotDir)
    [void]$nodeArgs.Add("--data-dir")
    [void]$nodeArgs.Add($InstallDir)
    [void]$nodeArgs.Add("--port")
    [void]$nodeArgs.Add("$PortNum")
    [void]$nodeArgs.Add("--blue-port")
    [void]$nodeArgs.Add("$BluePort")
    [void]$nodeArgs.Add("--green-port")
    [void]$nodeArgs.Add("$GreenPort")
    [void]$nodeArgs.Add("--control-port")
    [void]$nodeArgs.Add("$ControlPort")
    [void]$nodeArgs.Add("--workers")
    [void]$nodeArgs.Add($workersStr)
    [void]$nodeArgs.Add("--max-heap")
    [void]$nodeArgs.Add("$MaxHeapMb")
    if ($NoStart) { [void]$nodeArgs.Add("--no-start") }

    & node $nodeArgs.ToArray()
    if ($LASTEXITCODE -ne 0) {
        throw ("Failed installing/updating Windows Service for role '{0}'." -f $Role)
    }
}

function Patch-SlotServiceWorkersFlag([string]$SlotName, [string]$SlotDir, [bool]$WorkersEnabled) {
    $installer = Join-Path $InstallDir "install-blue-green-service.js"
    if (-not (Test-Path -LiteralPath $installer)) { return }
    $slotPort = Get-SlotPort -SlotName $SlotName
    $workersStr = if ($WorkersEnabled) { "true" } else { "false" }
    & node $installer --role $SlotName --dir $SlotDir --data-dir $InstallDir --port $slotPort --workers $workersStr --patch-workers | Out-Null
}

function Show-Status {
    Write-Host "========================================================" -ForegroundColor Cyan
    Write-Host "         BLUE-GREEN DEPLOYMENT STATUS (DELKAM)" -ForegroundColor Cyan
    Write-Host "========================================================" -ForegroundColor Cyan
    $free = Get-FreeSpaceMB -Path $InstallDir
    Write-Host ("Install Dir : {0} (Free: {1} MB)" -f $InstallDir, $free)
    Write-Host ("Public Port : {0} (ParsPack CDN / Reverse Proxy)" -f $PublicPort)
    Write-Host ("Blue Dir    : {0} (Port {1})" -f $BlueDir, $BluePort)
    Write-Host ("Green Dir   : {0} (Port {1})" -f $GreenDir, $GreenPort)

    $proxySvc = Find-WindowsService -Candidates (Get-SlotServiceCandidates -Role "proxy")
    $blueSvc = Find-WindowsService -Candidates (Get-SlotServiceCandidates -Role "blue")
    $greenSvc = Find-WindowsService -Candidates (Get-SlotServiceCandidates -Role "green")
    $legacySvc = Find-WindowsService -Candidates (Get-SlotServiceCandidates -Role "legacy")

    $proxyLabel = if ($proxySvc) { $proxySvc } else { "-" }
    $blueLabel = if ($blueSvc) { $blueSvc } else { "-" }
    $greenLabel = if ($greenSvc) { $greenSvc } else { "-" }

    Write-Host ""
    Write-Host ("Services    : Proxy={0} ({1}) | Blue={2} ({3}) | Green={4} ({5})" -f `
        $proxyLabel, (Get-ServiceStateText $proxySvc), `
        $blueLabel, (Get-ServiceStateText $blueSvc), `
        $greenLabel, (Get-ServiceStateText $greenSvc))
    if ($legacySvc) {
        Write-Host ("Legacy Svc  : {0} ({1})" -f $legacySvc, (Get-ServiceStateText $legacySvc))
    }

    $pStatus = Invoke-ProxyStatus
    if ($pStatus -and (Get-SafeProp $pStatus "ok" $false)) {
        Write-Host ""
        $actStr = ([string](Get-SafeProp $pStatus "activeSlot" "")).ToUpper()
        $prvStr = ([string](Get-SafeProp $pStatus "previousSlot" "")).ToUpper()
        Write-Host ("Active Slot   : {0}" -f $actStr) -ForegroundColor Green
        Write-Host ("Previous Slot : {0}" -f $prvStr) -ForegroundColor Yellow
        Write-Host ("Last Switch   : {0} ({1})" -f (Get-SafeProp $pStatus "lastSwitchAt" "-"), (Get-SafeProp $pStatus "lastSwitchReason" "-"))
        $slotsObj = Get-SafeProp $pStatus "slots" $null
        $inFlightObj = Get-SafeProp $pStatus "inFlightBySlot" $null
        foreach ($sn in @("blue", "green")) {
            $sObj = Get-SafeProp $slotsObj $sn $null
            $inF = Get-SafeProp $inFlightObj $sn 0
            $liveInfo = Get-SafeProp $sObj "liveInfo" $null
            $ver = Get-SafeProp $liveInfo "version" ""
            if (-not $ver) { $ver = Get-SafeProp $sObj "version" "-" }
            if (-not $ver) { $ver = "-" }
            $wk = Get-SafeProp $liveInfo "workersActive" "-"
            if ($null -eq $wk) { $wk = "-" }
            $isHealthy = [bool](Get-SafeProp $sObj "healthy" $false)
            $hText = if ($isHealthy) { "HEALTHY" } else { "DOWN" }
            $color = if ($isHealthy) { "Green" } else { "DarkGray" }
            Write-Host ("  [{0}] port={1} | {2} | inFlight={3} | workers={4} | ver={5}" -f $sn.ToUpper(), (Get-SafeProp $sObj "port" "-"), $hText, $inF, $wk, $ver) -ForegroundColor $color
        }
    } else {
        Write-Host ""
        Write-Warn ("Proxy control plane on 127.0.0.1:{0} is not reachable." -f $ControlPort)
        $diskState = Read-BgState
        if ($diskState) {
            Write-Host ("Disk State    : active={0} | previous={1} | lastSwitch={2}" -f (Get-SafeProp $diskState "activeSlot" "-"), (Get-SafeProp $diskState "previousSlot" "-"), (Get-SafeProp $diskState "lastSwitchAt" "-"))
        } else {
            Write-Info "Blue-Green is not initialized yet. Run Option 10 to perform one-time setup."
        }
    }
    Write-Host "========================================================" -ForegroundColor Cyan
}

function Invoke-Setup {
    Write-Host "========================================================" -ForegroundColor Cyan
    Write-Host "   BLUE-GREEN ONE-TIME SETUP (PARSPACK / PORT $PublicPort) [bg-v2.4]" -ForegroundColor Cyan
    Write-Host "========================================================" -ForegroundColor Cyan
    Ensure-FreeSpaceMB -MinMB 2048 -Label "Blue-Green initial setup"
    Run-LiveBackup -Tag "setup"

    Ensure-ControlToken | Out-Null

    # Stop any leftover Blue/Green services from an earlier incomplete setup (NEVER touches legacy live service!)
    foreach ($preSlot in @("blue", "green")) {
        $preSvc = Find-WindowsService -Candidates (Get-SlotServiceCandidates -Role $preSlot)
        if ($preSvc -and (Get-ServiceStateText -ServiceName $preSvc) -eq "RUNNING") {
            Stop-ServiceAndWait -ServiceName $preSvc -TimeoutSec 20
        }
    }

    # 1. Sync code and shared NTFS junctions into BOTH slots (100% offline-capable!)
    foreach ($slot in @("blue", "green")) {
        $sDir = Get-SlotDir -SlotName $slot
        Write-Step ("Preparing slot {0} at {1}" -f $slot.ToUpper(), $sDir)
        $hasNm = Is-NodeModulesComplete -SlotDir $sDir
        Sync-CodeToSlot -SlotDir $sDir -IncludeNodeModules (-not $hasNm)
        $didGit = $false
        if ($RepoUrl -ne "") {
            Invoke-GitUpdateInSlot -SlotDir $sDir -Url $RepoUrl -BranchName $Branch | Out-Null
            $didGit = ($script:LastGitUpdateSucceeded -eq $true)
        }
        Ensure-SlotJunctions -SlotDir $sDir -ReplaceGitPlaceholderDirs $didGit
        # Start BOTH slots with workers disabled initially so BLUE never conflicts with the still-running legacy service!
        Sync-SlotEnv -SlotName $slot -SlotDir $sDir -WorkersEnabled $false
        if ($didGit) {
            Build-Slot -SlotDir $sDir
        } elseif ($slot -eq "blue") {
            # Even on local/offline initial setup, activate shared offline Persian OCR bundle/helpers + Sayadi layout anchors once
            $setupOcrBundle = Join-Path $sDir "scripts\install-ocr-bundle.mjs"
            $setupOcrHelpers = Join-Path $sDir "scripts\install-ocr-helpers.mjs"
            $prevEapInitOcr = $ErrorActionPreference
            $ErrorActionPreference = "Continue"
            try {
                if (Test-Path -LiteralPath $setupOcrBundle) { & node $setupOcrBundle --auto }
                if (Test-Path -LiteralPath $setupOcrHelpers) { & node $setupOcrHelpers --auto }
            } catch {
                Write-Warn ("Initial OCR activation skipped: {0}" -f $_.Exception.Message)
            } finally {
                $ErrorActionPreference = $prevEapInitOcr
            }
        }
        $setupSrc = if ($didGit) { "git:$Branch" } else { "setup-local" }
        Write-ReleaseVersion -SlotName $slot -SlotDir $sDir -SourceLabel $setupSrc | Out-Null
    }

    if (-not (Test-Path -LiteralPath $StateFile)) {
        Write-InitialBgState -ActiveSlot "blue" -PreviousSlot "green"
    }

    # 2. Register Blue (standby first!), Green (standby), Proxy (do NOT start until Blue is healthy!)
    Write-Step "Registering Windows Services (Blue, Green, Proxy)"
    Install-SlotService -Role "blue" -SlotDir $BlueDir -PortNum $BluePort -WorkersEnabled $false -NoStart $true
    Install-SlotService -Role "green" -SlotDir $GreenDir -PortNum $GreenPort -WorkersEnabled $false -NoStart $true
    Install-SlotService -Role "proxy" -SlotDir $InstallDir -PortNum $PublicPort -WorkersEnabled $false -NoStart $true

    $blueSvc = Find-WindowsService -Candidates (Get-SlotServiceCandidates -Role "blue")
    if (-not $blueSvc) {
        throw "PaymentSystem-Blue Windows Service was not found after installation."
    }
    Start-ServiceAndWait -ServiceName $blueSvc -TimeoutSec 25

    # 3. Verify Blue slot is healthy on 127.0.0.1:3001 BEFORE touching old Port 80 service!
    Write-Step ("Waiting for BLUE slot health on http://127.0.0.1:{0}/api/health" -f $BluePort)
    $blueHealth = Wait-HttpHealth -Url ("http://127.0.0.1:{0}/api/health" -f $BluePort) -TimeoutSec 90 -ExpectedSlot "blue"
    if (-not $blueHealth) {
        Show-SlotDiagnostics -SlotName "blue" -SlotDir $BlueDir
        throw "BLUE slot did not become healthy on port $BluePort. Legacy single-instance service was NOT stopped!"
    }
    Write-Ok ("BLUE slot is healthy! Version={0}" -f (Get-SafeProp $blueHealth "version" "-"))

    # 4. One-time sub-second cutover: stop legacy single-instance service and start Proxy on Port 80
    Write-Step ("Switching Port {0} from legacy single service to Blue-Green Proxy" -f $PublicPort)
    $legacySvc = Find-WindowsService -Candidates (Get-SlotServiceCandidates -Role "legacy")
    if ($legacySvc) {
        Stop-ServiceAndWait -ServiceName $legacySvc -TimeoutSec 30
        & $ScExe config $legacySvc start= demand 2>$null | Out-Null
        Write-Info ("Set legacy service '{0}' to Manual (preserved safely; NOT deleted)." -f $legacySvc)
    }

    # Reload BLUE cache cleanly now that legacy service stopped flushing writes
    Invoke-SlotControl -SlotName "blue" -CtrlAction "reload_cache" -TimeoutSec 20 | Out-Null

    $proxySvc = Find-WindowsService -Candidates (Get-SlotServiceCandidates -Role "proxy")
    if (-not $proxySvc) {
        throw "PaymentSystem-Proxy service was not found after installation."
    }
    Start-ServiceAndWait -ServiceName $proxySvc -TimeoutSec 20
    Ensure-FirewallPort -PortNum $PublicPort -RuleName "PaymentSystem"

    $pubHealth = Wait-HttpHealth -Url ("http://127.0.0.1:{0}/api/health" -f $PublicPort) -TimeoutSec 30 -ExpectedSlot "blue"
    if (-not $pubHealth) {
        Show-SlotDiagnostics -SlotName "proxy" -SlotDir $InstallDir
        Write-Err ("Proxy did not respond healthy on port {0}. Attempting immediate fallback to legacy service!" -f $PublicPort)
        Stop-ServiceAndWait -ServiceName $proxySvc -TimeoutSec 15
        if ($legacySvc) {
            Start-ServiceAndWait -ServiceName $legacySvc -TimeoutSec 20
        }
        throw "Setup cutover rolled back to legacy service."
    }

    # 5. Now that legacy service is stopped and Proxy is LIVE on BLUE, activate background workers on BLUE!
    Write-Step "Activating background workers (WhatsApp, bots, schedulers) on live BLUE slot"
    Invoke-SlotControl -SlotName "blue" -CtrlAction "promote_workers" -TimeoutSec 20 | Out-Null
    Sync-SlotEnv -SlotName "blue" -SlotDir $BlueDir -WorkersEnabled $true
    Patch-SlotServiceWorkersFlag -SlotName "blue" -SlotDir $BlueDir -WorkersEnabled $true

    Write-Ok ("Blue-Green setup complete! Port {0} is LIVE on BLUE (GREEN standby ready)." -f $PublicPort)
    Show-Status
}

function Invoke-Deploy {
    Ensure-FreeSpaceMB -MinMB 1024 -Label "Blue-Green zero-downtime deploy"

    $pStatus = Invoke-ProxyStatus
    $activeSlot = ""
    if ($pStatus -and (Get-SafeProp $pStatus "ok" $false)) {
        $activeSlot = [string](Get-SafeProp $pStatus "activeSlot" "")
    } else {
        $diskState = Read-BgState
        if (-not $diskState) {
            throw "Blue-Green is not set up yet. Run setup first."
        }
        $activeSlot = [string](Get-SafeProp $diskState "activeSlot" "")
        Write-Warn "Proxy control plane unreachable; using bg-state.json active slot: $activeSlot"
    }

    $targetSlot = Get-OppositeSlot -SlotName $activeSlot
    $targetDir = Get-SlotDir -SlotName $targetSlot
    $activeDir = Get-SlotDir -SlotName $activeSlot
    $targetPort = Get-SlotPort -SlotName $targetSlot

    Write-Host "========================================================" -ForegroundColor Cyan
    Write-Host ("   ZERO-DOWNTIME DEPLOY: {0} (LIVE) -> {1} (NEW) [bg-v2.4]" -f $activeSlot.ToUpper(), $targetSlot.ToUpper()) -ForegroundColor Cyan
    Write-Host "========================================================" -ForegroundColor Cyan

    Run-LiveBackup -Tag "deploy" -ActiveSlotToFlush $activeSlot

    # 1. Prepare target (standby) slot without touching active users!
    Write-Step ("Syncing latest code into standby slot {0} ({1})" -f $targetSlot.ToUpper(), $targetDir)
    $hasNm = Is-NodeModulesComplete -SlotDir $targetDir
    Sync-CodeToSlot -SlotDir $targetDir -IncludeNodeModules (-not $hasNm)

    $usedGit = $false
    if ($RepoUrl -ne "") {
        Invoke-GitUpdateInSlot -SlotDir $targetDir -Url $RepoUrl -BranchName $Branch | Out-Null
        $usedGit = ($script:LastGitUpdateSucceeded -eq $true)
    }
    Ensure-SlotJunctions -SlotDir $targetDir -ReplaceGitPlaceholderDirs $usedGit

    # Always keep workers disabled on standby while booting and testing
    Sync-SlotEnv -SlotName $targetSlot -SlotDir $targetDir -WorkersEnabled $false
    $sourceLabel = if ($usedGit) { "git:$Branch" } else { "local-offline" }

    # 2. Build standby slot
    Build-Slot -SlotDir $targetDir
    $newVersion = Write-ReleaseVersion -SlotName $targetSlot -SlotDir $targetDir -SourceLabel $sourceLabel

    # 3. Restart ONLY standby slot service (active slot stays 100% online!)
    Write-Step ("Starting standby slot {0} on port {1}" -f $targetSlot.ToUpper(), $targetPort)
    Install-SlotService -Role $targetSlot -SlotDir $targetDir -PortNum $targetPort -WorkersEnabled $false -NoStart $true
    $targetSvc = Find-WindowsService -Candidates (Get-SlotServiceCandidates -Role $targetSlot)
    if (-not $targetSvc) {
        throw ("Standby service for slot '{0}' not found." -f $targetSlot)
    }
    Patch-SlotServiceWorkersFlag -SlotName $targetSlot -SlotDir $targetDir -WorkersEnabled $false
    Stop-ServiceAndWait -ServiceName $targetSvc -TimeoutSec 25
    Start-ServiceAndWait -ServiceName $targetSvc -TimeoutSec 20

    # 4. Health check standby BEFORE flipping traffic
    Write-Step ("Verifying standby slot {0} health on http://127.0.0.1:{1}/api/health" -f $targetSlot.ToUpper(), $targetPort)
    $hc = Wait-HttpHealth -Url ("http://127.0.0.1:{0}/api/health" -f $targetPort) -TimeoutSec 90 -ExpectedSlot $targetSlot
    if (-not $hc) {
        Show-SlotDiagnostics -SlotName $targetSlot -SlotDir $targetDir
        Write-Err ("Standby slot {0} failed health check! ABORTING without switching live traffic." -f $targetSlot.ToUpper())
        throw "Zero-downtime deploy aborted safely; active slot remains untouched."
    }
    Write-Ok ("Standby slot {0} is healthy (version={1})." -f $targetSlot.ToUpper(), $newVersion)

    # 5. Atomic zero-overlap switch: quiesce -> drain -> flush old -> reload new -> switch & release
    Invoke-AtomicSlotSwitch -FromSlot $activeSlot -ToSlot $targetSlot -ControlPath "/switch" -Reason ("deploy:" + $newVersion) | Out-Null

    $pubCheck = Wait-HttpHealth -Url ("http://127.0.0.1:{0}/api/health" -f $PublicPort) -TimeoutSec 15 -ExpectedSlot $targetSlot
    if (-not $pubCheck) {
        Write-Err "Public health check did not confirm new slot; rolling back immediately!"
        Invoke-ProxyControl -Path "/rollback" -Body @{ reason = "auto-rollback-public-health-fail"; skipHealthCheck = $true } | Out-Null
        throw "Auto-rolled back to $activeSlot because public health verification failed."
    }

    # 6. Hand over background workers cleanly (prevents duplicate WhatsApp/bots/crons!)
    Write-Step ("Handing over background workers: {0} -> {1}" -f $activeSlot.ToUpper(), $targetSlot.ToUpper())
    Invoke-SlotControl -SlotName $activeSlot -CtrlAction "demote_workers" -TimeoutSec 20 | Out-Null
    Start-Sleep -Milliseconds 500
    Invoke-SlotControl -SlotName $targetSlot -CtrlAction "promote_workers" -TimeoutSec 20 | Out-Null

    # Persist reboot-safe worker ownership flags
    Sync-SlotEnv -SlotName $activeSlot -SlotDir $activeDir -WorkersEnabled $false
    Sync-SlotEnv -SlotName $targetSlot -SlotDir $targetDir -WorkersEnabled $true
    Patch-SlotServiceWorkersFlag -SlotName $activeSlot -SlotDir $activeDir -WorkersEnabled $false
    Patch-SlotServiceWorkersFlag -SlotName $targetSlot -SlotDir $targetDir -WorkersEnabled $true

    # Keep base-directory builder wrappers up to date so running APK/Tauri/Electron builds from $InstallDir auto-delegates to active slot
    foreach ($builderFile in @("build-android.js", "build-electron.cjs", "setup-desktop-icons.cjs", "build-tauri.cjs")) {
        try {
            $srcBuilder = Join-Path $targetDir $builderFile
            $dstBuilder = Join-Path $InstallDir $builderFile
            if (Test-Path -LiteralPath $srcBuilder) {
                Copy-Item -LiteralPath $srcBuilder -Destination $dstBuilder -Force -ErrorAction SilentlyContinue
            }
        } catch {}
    }

    # Preserve canonical Android release signing pair from $InstallDir into the active slot (git reset overwrites tracked keystore)
    try {
        $baseSignProps = Join-Path $InstallDir "android\signing.properties"
        $baseKeystore = Join-Path $InstallDir "android\app\release-key.keystore"
        if ((Test-Path -LiteralPath $baseSignProps) -and (Test-Path -LiteralPath $baseKeystore)) {
            $dstAndroidDir = Join-Path $targetDir "android"
            $dstAndroidAppDir = Join-Path $targetDir "android\app"
            if (Test-Path -LiteralPath $dstAndroidAppDir) {
                Copy-Item -LiteralPath $baseSignProps -Destination (Join-Path $dstAndroidDir "signing.properties") -Force -ErrorAction SilentlyContinue
                Copy-Item -LiteralPath $baseKeystore -Destination (Join-Path $dstAndroidAppDir "release-key.keystore") -Force -ErrorAction SilentlyContinue
            }
        }
    } catch {}

    # Preserve Android Gradle wrapper files & local.properties from $InstallDir when missing in the target slot
    foreach ($gradleRel in @(
        "android\gradlew.bat",
        "android\gradlew",
        "android\gradle\wrapper\gradle-wrapper.jar",
        "android\gradle\wrapper\gradle-wrapper.properties",
        "android\local.properties"
    )) {
        try {
            $srcGradleFile = Join-Path $InstallDir $gradleRel
            $dstGradleFile = Join-Path $targetDir $gradleRel
            if ((Test-Path -LiteralPath $srcGradleFile) -and -not (Test-Path -LiteralPath $dstGradleFile)) {
                $dstParent = Split-Path -Parent $dstGradleFile
                if (-not (Test-Path -LiteralPath $dstParent)) {
                    New-Item -ItemType Directory -Path $dstParent -Force | Out-Null
                }
                Copy-Item -LiteralPath $srcGradleFile -Destination $dstGradleFile -Force -ErrorAction SilentlyContinue
            }
        } catch {}
    }

    Write-Ok ("Zero-downtime deploy COMPLETE! Live={0} (ver={1}) | Standby/Rollback={2}" -f $targetSlot.ToUpper(), $newVersion, $activeSlot.ToUpper())
    Show-Status
}

function Invoke-Rollback {
    Write-Host "========================================================" -ForegroundColor Yellow
    Write-Host "   OFFLINE INSTANT ROLLBACK (NO INTERNET / NO BUILD)" -ForegroundColor Yellow
    Write-Host "========================================================" -ForegroundColor Yellow

    $pStatus = Invoke-ProxyStatus
    if (-not ($pStatus -and (Get-SafeProp $pStatus "ok" $false))) {
        $proxySvc = Find-WindowsService -Candidates (Get-SlotServiceCandidates -Role "proxy")
        if ($proxySvc -and (Get-ServiceStateText $proxySvc) -ne "RUNNING") {
            Write-Info ("Proxy service '{0}' is stopped; starting it before rollback..." -f $proxySvc)
            Start-ServiceAndWait -ServiceName $proxySvc -TimeoutSec 20
            Start-Sleep -Seconds 2
            $pStatus = Invoke-ProxyStatus
        }
    }
    $activeSlot = ""
    $prevSlot = ""
    if ($pStatus -and (Get-SafeProp $pStatus "ok" $false)) {
        $activeSlot = [string](Get-SafeProp $pStatus "activeSlot" "")
        $prevSlot = [string](Get-SafeProp $pStatus "previousSlot" "")
    } else {
        $diskState = Read-BgState
        if (-not $diskState) {
            throw "Blue-Green state file (bg-state.json) not found. Nothing to roll back."
        }
        $activeSlot = [string](Get-SafeProp $diskState "activeSlot" "")
        $prevSlot = [string](Get-SafeProp $diskState "previousSlot" "")
    }

    if (-not $prevSlot -or $prevSlot -eq $activeSlot) {
        $prevSlot = Get-OppositeSlot -SlotName $activeSlot
    }

    $prevDir = Get-SlotDir -SlotName $prevSlot
    $activeDir = Get-SlotDir -SlotName $activeSlot
    $prevPort = Get-SlotPort -SlotName $prevSlot

    Write-Step ("Checking previous slot {0} on port {1} before rollback" -f $prevSlot.ToUpper(), $prevPort)
    $hc = Wait-HttpHealth -Url ("http://127.0.0.1:{0}/api/health" -f $prevPort) -TimeoutSec 6 -ExpectedSlot $prevSlot
    if (-not $hc) {
        $prevSvc = Find-WindowsService -Candidates (Get-SlotServiceCandidates -Role $prevSlot)
        if (-not $prevSvc) {
            throw ("Previous slot service for '{0}' is not installed." -f $prevSlot)
        }
        Start-ServiceAndWait -ServiceName $prevSvc -TimeoutSec 20
        $hc = Wait-HttpHealth -Url ("http://127.0.0.1:{0}/api/health" -f $prevPort) -TimeoutSec 45 -ExpectedSlot $prevSlot
        if (-not $hc) {
            throw ("Previous slot '{0}' did not become healthy on port {1}. Rollback aborted to prevent outage." -f $prevSlot, $prevPort)
        }
    }

    # Atomic zero-overlap rollback: quiesce -> drain -> flush current -> reload previous -> switch & release
    Invoke-AtomicSlotSwitch -FromSlot $activeSlot -ToSlot $prevSlot -ControlPath "/rollback" -Reason "manual-offline-rollback" | Out-Null

    # Hand over background workers cleanly
    Invoke-SlotControl -SlotName $activeSlot -CtrlAction "demote_workers" -TimeoutSec 15 | Out-Null
    Start-Sleep -Milliseconds 500
    Invoke-SlotControl -SlotName $prevSlot -CtrlAction "promote_workers" -TimeoutSec 20 | Out-Null

    Sync-SlotEnv -SlotName $activeSlot -SlotDir $activeDir -WorkersEnabled $false
    Sync-SlotEnv -SlotName $prevSlot -SlotDir $prevDir -WorkersEnabled $true
    Patch-SlotServiceWorkersFlag -SlotName $activeSlot -SlotDir $activeDir -WorkersEnabled $false
    Patch-SlotServiceWorkersFlag -SlotName $prevSlot -SlotDir $prevDir -WorkersEnabled $true

    Write-Ok ("Offline rollback COMPLETE! Live={0} (port {1})" -f $prevSlot.ToUpper(), $prevPort)
    Show-Status
}

function Invoke-StopStandby {
    $pStatus = Invoke-ProxyStatus
    $activeSlot = ""
    if ($pStatus -and (Get-SafeProp $pStatus "ok" $false)) {
        $activeSlot = [string](Get-SafeProp $pStatus "activeSlot" "")
    } else {
        $diskState = Read-BgState
        if (-not $diskState) { throw "bg-state.json not found." }
        $activeSlot = [string](Get-SafeProp $diskState "activeSlot" "")
    }
    $standbySlot = Get-OppositeSlot -SlotName $activeSlot
    $standbySvc = Find-WindowsService -Candidates (Get-SlotServiceCandidates -Role $standbySlot)
    if (-not $standbySvc) {
        Write-Info "Standby service not installed."
        return
    }
    Write-Step ("Stopping standby slot {0} ({1}) to free RAM (active {2} untouched)" -f $standbySlot.ToUpper(), $standbySvc, $activeSlot.ToUpper())
    Stop-ServiceAndWait -ServiceName $standbySvc -TimeoutSec 25
    Show-Status
}

try {
    switch ($Action) {
        "status"       { Show-Status }
        "setup"        { Invoke-Setup }
        "deploy"       { Invoke-Deploy }
        "rollback"     { Invoke-Rollback }
        "stop-standby" { Invoke-StopStandby }
        "get-git-hint" { Show-GitHint }
    }
    exit 0
} catch {
    Write-Err $_.Exception.Message
    exit 1
}
