@echo off
setlocal EnableDelayedExpansion
color 0B
title Payment System Deployment Manager

:: Change to the directory of this script to avoid running in System32 when launched as Admin
cd /d "%~dp0"

:: Redirect temp and ALL build/package caches to the installation drive so C:\ is NEVER filled
if not exist "%cd%\pgtemp" mkdir "%cd%\pgtemp" >nul 2>&1
if not exist "%cd%\.npm_cache\_logs" mkdir "%cd%\.npm_cache\_logs" >nul 2>&1
if not exist "%cd%\.gradle_home" mkdir "%cd%\.gradle_home" >nul 2>&1
if not exist "%cd%\.android_home" mkdir "%cd%\.android_home" >nul 2>&1
if not exist "%cd%\.electron_cache" mkdir "%cd%\.electron_cache" >nul 2>&1
if not exist "%cd%\.electron_builder_cache" mkdir "%cd%\.electron_builder_cache" >nul 2>&1
if not exist "%cd%\.cache" mkdir "%cd%\.cache" >nul 2>&1
set "TEMP=%cd%\pgtemp"
set "TMP=%cd%\pgtemp"
set "npm_config_cache=%cd%\.npm_cache"
set "npm_config_logs_dir=%cd%\.npm_cache\_logs"
set "GRADLE_USER_HOME=%cd%\.gradle_home"
set "ANDROID_USER_HOME=%cd%\.android_home"
set "ELECTRON_CACHE=%cd%\.electron_cache"
set "ELECTRON_BUILDER_CACHE=%cd%\.electron_builder_cache"
set "XDG_CACHE_HOME=%cd%\.cache"

:: Check for Administrator privileges
net session >nul 2>&1
if %errorLevel% neq 0 (
    echo =======================================================
    echo ERROR: ADMINISTRATOR PRIVILEGES REQUIRED
    echo =======================================================
    echo Please right-click on this script and select
    echo "Run as administrator".
    echo =======================================================
    pause
    exit /b
)

:MENU
cls
echo ========================================================
echo         Payment System - Deployment Manager
echo         Install Drive: %cd:~0,3%  (C:\ Protected)
echo ========================================================
echo 1. Install (Setup App + Install-Drive PostgreSQL + Service)
echo 2. Update (Backup DB/Env, Offline-Safe Pull, Sync SQL, Restart)
echo 3. Uninstall (Backup DB/Env, Stop Services Safely)
echo 4. View Error Logs (Check why it didn't start)
echo 5. Install / Start ONLYOFFICE Document Server (Offline Docker)
echo 6. Setup / Check Local PostgreSQL (Same Install Drive, Offline)
echo 7. Free Up Windows C:\ Drive Space (Safe Cleanup + Redirect Caches)
echo 8. Restart Service Only (Offline, Single Safe Restart - No Internet/Build)
echo 9. Free Up Install Drive Space (Safe D:\ Cleanup - Offline/Data Protected)
echo 10. Blue-Green Zero-Downtime Update / Setup (Auto-Install Persian Offline OCR)
echo 11. Blue-Green Instant Rollback (Offline, Switch to Previous Slot)
echo 12. Blue-Green Status (Active / Standby Slots ^& Proxy)
echo 13. Exit
echo ========================================================
set "choice="
set /p "choice=Select an option (1-13): "
if not defined choice goto MENU
set "choice=!choice: =!"
set "choice=!choice:"=!"

if "!choice!"=="1" goto INSTALL
if "!choice!"=="2" goto UPDATE
if "!choice!"=="3" goto UNINSTALL
if "!choice!"=="4" goto LOGS
if "!choice!"=="5" goto ONLYOFFICE
if "!choice!"=="6" goto POSTGRES
if "!choice!"=="7" goto CLEAN_C
if "!choice!"=="8" goto RESTART_OFFLINE
if "!choice!"=="9" goto CLEAN_D
if "!choice!"=="10" goto BG_DEPLOY
if "!choice!"=="11" goto BG_ROLLBACK
if "!choice!"=="12" goto BG_STATUS
if "!choice!"=="13" goto :eof

goto MENU

:CLEAN_C
cls
if exist "%cd%\scripts\free-c-drive.ps1" (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%cd%\scripts\free-c-drive.ps1" -InstallDir "%cd%"
) else (
    echo [ERROR] scripts\free-c-drive.ps1 not found.
)
pause
goto MENU

:CLEAN_D
cls
if exist "%cd%\scripts\free-d-drive.ps1" (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%cd%\scripts\free-d-drive.ps1" -InstallDir "%cd%"
) else (
    echo [ERROR] scripts\free-d-drive.ps1 not found.
)
pause
goto MENU

:BG_DEPLOY
cls
echo ========================================================
echo    BLUE-GREEN ZERO-DOWNTIME UPDATE / SETUP (MODE 2)
echo ========================================================
echo NOTE: Classic Option 2 (Update) remains completely intact.
echo - Automatic local + Telegram/Bale bot backup runs FIRST
echo   (Smart Management + ALL Accounting companies).
echo - Atomic quiesce/drain/flush/reload prevents overlapping
echo   or stale writes on PostgreSQL and accounting data.
echo - Uses local Node.js reverse proxy on Port 80 (BLUE:3001 / GREEN:3002).
echo - Auto-downloads, installs ^& activates offline Persian OCR engines
echo   (Bina-0.4-Rizeh INT4 ONNX, ketab-ocr, delkam-tinyocr-fa.zip ^& Sayadi layout).
echo.
if not exist "%cd%\scripts\blue-green.ps1" (
    echo [ERROR] scripts\blue-green.ps1 not found.
    pause
    goto MENU
)
set "_BG_HAS_STATE=0"
if exist "%cd%\bg-state.json" set "_BG_HAS_STATE=1"
set "_BG_PROXY_RUNNING=0"
"%SystemRoot%\System32\sc.exe" query "paymentsystemproxy.exe" 2>nul | findstr /C:"RUNNING" >nul 2>&1 && set "_BG_PROXY_RUNNING=1"
"%SystemRoot%\System32\sc.exe" query "PaymentSystem-Proxy" 2>nul | findstr /C:"RUNNING" >nul 2>&1 && set "_BG_PROXY_RUNNING=1"

set "_BG_SAVED_URL="
set "_BG_SAVED_BR=main"
for /f "tokens=1,2 delims=|" %%A in ('powershell -NoProfile -ExecutionPolicy Bypass -File "%cd%\scripts\blue-green.ps1" -InstallDir "%cd%" -Action get-git-hint 2^>nul') do (
    set "_BG_SAVED_URL=%%A"
    if not "%%B"=="" set "_BG_SAVED_BR=%%B"
)

if "!_BG_HAS_STATE!"=="0" (
    goto BG_SETUP_CONFIRM
)
if "!_BG_PROXY_RUNNING!"=="0" (
    goto BG_SETUP_CONFIRM
)

echo Blue-Green is already active. Current status:
powershell -NoProfile -ExecutionPolicy Bypass -File "%cd%\scripts\blue-green.ps1" -InstallDir "%cd%" -Action status
echo.
if defined _BG_SAVED_URL if not "!_BG_SAVED_URL!"=="" (
    echo Saved GitHub URL   : !_BG_SAVED_URL!
    echo Saved Branch       : !_BG_SAVED_BR!
    set "bg_repo="
    set /p "bg_repo=Enter GitHub URL (ENTER=offline/local, K=use saved, or paste NEW URL): "
    if /I "!bg_repo!"=="K" set "bg_repo=!_BG_SAVED_URL!"
) else (
    set "bg_repo="
    set /p "bg_repo=Enter Git repository URL (or press ENTER for offline/local update): "
)
set "bg_branch="
set /p "bg_branch=Enter branch name (default: !_BG_SAVED_BR!): "
if "!bg_branch!"=="" set "bg_branch=!_BG_SAVED_BR!"
echo.
if not "!bg_repo!"=="" (
    call :BG_REFRESH_SCRIPTS
    powershell -NoProfile -ExecutionPolicy Bypass -File "%cd%\scripts\blue-green.ps1" -InstallDir "%cd%" -Action deploy -RepoUrl "!bg_repo!" -Branch "!bg_branch!"
) else (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%cd%\scripts\blue-green.ps1" -InstallDir "%cd%" -Action deploy -Branch "!bg_branch!"
)
echo.
pause
goto MENU

:BG_SETUP_CONFIRM
echo [ONE-TIME SETUP REQUIRED]
echo This will:
echo  1. Create ^& send automatic local + Telegram/Bale backup FIRST.
echo  2. Prepare sibling BLUE and GREEN folders (shared data via NTFS junctions).
echo  3. Start BLUE on 127.0.0.1:3001 and verify health BEFORE touching Port 80.
echo  4. Stop old single service (~1s cutover) and start Proxy on Port 80.
echo  5. Keep old single service installed in Manual mode (NOT deleted).
echo.
set "bg_confirm="
set /p "bg_confirm=Proceed with one-time Blue-Green setup? (Y/N): "
if /I not "!bg_confirm!"=="Y" goto MENU
echo.
if defined _BG_SAVED_URL if not "!_BG_SAVED_URL!"=="" (
    echo Saved GitHub URL   : !_BG_SAVED_URL!
    echo Saved Branch       : !_BG_SAVED_BR!
    set "bg_repo="
    set /p "bg_repo=Optional GitHub URL for setup (ENTER=use local files, K=use saved, or paste NEW URL): "
    if /I "!bg_repo!"=="K" set "bg_repo=!_BG_SAVED_URL!"
) else (
    set "bg_repo="
    set /p "bg_repo=Optional GitHub URL for setup (press ENTER for offline/local files): "
)
set "bg_branch="
set /p "bg_branch=Enter branch name (default: !_BG_SAVED_BR!): "
if "!bg_branch!"=="" set "bg_branch=!_BG_SAVED_BR!"
echo.
if not "!bg_repo!"=="" (
    call :BG_REFRESH_SCRIPTS
    powershell -NoProfile -ExecutionPolicy Bypass -File "%cd%\scripts\blue-green.ps1" -InstallDir "%cd%" -Action setup -RepoUrl "!bg_repo!" -Branch "!bg_branch!"
) else (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%cd%\scripts\blue-green.ps1" -InstallDir "%cd%" -Action setup -Branch "!bg_branch!"
)
echo.
pause
goto MENU

:BG_REFRESH_SCRIPTS
if "!bg_repo!"=="" exit /b 0
where git >nul 2>&1
if errorlevel 1 exit /b 0
echo [INFO] Refreshing Blue-Green scripts from GitHub ^(live app untouched^)...
if not exist .git git init >nul 2>&1
git remote remove origin >nul 2>&1
git remote add origin "!bg_repo!" >nul 2>&1
git fetch origin >nul 2>&1
if !errorlevel! equ 0 (
    for %%F in (scripts/blue-green.ps1 scripts/blue-green-proxy.mjs scripts/install-ocr-helpers.mjs scripts/install-ocr-bundle.mjs scripts/tinyocr-runner.py install-blue-green-service.js send-pre-action-backup.js) do (
        git checkout "origin/!bg_branch!" -- "%%F" >nul 2>&1
    )
    echo [OK] Blue-Green scripts updated from origin/!bg_branch!.
) else (
    echo [NOTE] Offline or GitHub unreachable - using local Blue-Green scripts.
)
exit /b 0

:BG_ROLLBACK
cls
echo ========================================================
echo    BLUE-GREEN INSTANT OFFLINE ROLLBACK (PREVIOUS SLOT)
echo ========================================================
echo No internet, no Git pull, no npm install, no build.
echo Switches live traffic back to the previous slot safely.
echo.
if not exist "%cd%\scripts\blue-green.ps1" (
    echo [ERROR] scripts\blue-green.ps1 not found.
    pause
    goto MENU
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%cd%\scripts\blue-green.ps1" -InstallDir "%cd%" -Action status
echo.
set "bg_rb_confirm="
set /p "bg_rb_confirm=Switch traffic back to the PREVIOUS slot now? (Y/N): "
if /I not "!bg_rb_confirm!"=="Y" goto MENU
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%cd%\scripts\blue-green.ps1" -InstallDir "%cd%" -Action rollback
echo.
pause
goto MENU

:BG_STATUS
cls
if not exist "%cd%\scripts\blue-green.ps1" (
    echo [ERROR] scripts\blue-green.ps1 not found.
    pause
    goto MENU
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%cd%\scripts\blue-green.ps1" -InstallDir "%cd%" -Action status
echo.
pause
goto MENU

:ONLYOFFICE
cls
call install_onlyoffice.bat
goto MENU

:POSTGRES
cls
echo ========================================================
echo    LOCAL POSTGRESQL SETUP / CHECK (INSTALL DRIVE ONLY)
echo ========================================================
echo Install Directory: %cd%
echo No files or data will be placed on Windows C:\ drive.
echo.
if exist "%cd%\scripts\setup-local-postgres.ps1" (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%cd%\scripts\setup-local-postgres.ps1" -InstallDir "%cd%" -Mode update
    call :RESOLVE_SERVICE_NAME
    if defined SVC_NAME (
        sc query "!SVC_NAME!" | findstr "RUNNING" >nul 2>&1
        if !errorlevel! neq 0 (
            echo [INFO] Starting !SVC_NAME! Windows Service...
            net start "!SVC_NAME!"
        )
    )
) else (
    echo [ERROR] scripts\setup-local-postgres.ps1 not found.
)
pause
goto MENU

:INSTALL
cls
echo ========================================================
echo                      INSTALLATION
echo ========================================================
echo WARNING: This will install into the CURRENT directory.
call :BACKUP

echo.
set /p repo="Enter GitHub repository URL (e.g. https://github.com/user/repo.git): "
if "!repo!"=="" goto MENU
set /p branch="Enter branch name (default: main): "
if "!branch!"=="" set branch=main

echo.
echo [1/7] Cloning repository...
taskkill /F /IM chrome.exe >nul 2>&1
taskkill /F /IM node.exe >nul 2>&1
git init
git remote add origin !repo!
git fetch origin
git reset --hard origin/!branch!
git branch -M !branch!
git branch --set-upstream-to=origin/!branch! !branch!
if errorlevel 1 (
    echo [ERROR] Git clone/fetch failed. Make sure git is installed and repo URL is correct.
    pause
    goto MENU
)
git rm -r --cached wauth 2>nul
git rm -r --cached purchase_wa_auth 2>nul
git rm -r --cached purchase_wa_data 2>nul
git rm -r --cached backups 2>nul
git rm -r --cached extracted_excel 2>nul
git rm -r --cached temp 2>nul
git rm -r --cached pgsql 2>nul
git rm -r --cached pgdata 2>nul
git rm -r --cached pglogs 2>nul
git rm -r --cached pgtemp 2>nul
git rm -r --cached pgarchive 2>nul
git rm -r --cached pgsql_offline 2>nul
git rm -r --cached .npm_cache 2>nul
git rm -r --cached .gradle_home 2>nul
git rm -r --cached .android_home 2>nul
git rm -r --cached .electron_cache 2>nul
git rm -r --cached .electron_builder_cache 2>nul
git rm -r --cached .temp 2>nul
git rm -r --cached .cache 2>nul
git rm -r --cached models 2>nul

echo.
echo [2/8] Configuring Port and Proxy (Preserving existing .env if present)...
set /p APP_PORT="Enter Port (Default 80): "
if "!APP_PORT!"=="" set APP_PORT=80
set /p APP_PROXY="Enter Proxy URL (Optional, leave blank for offline/LAN): "

if not exist .env (
    echo PORT=!APP_PORT! > .env
    if not "!APP_PROXY!"=="" echo PROXY_URL=!APP_PROXY! >> .env
    echo Configuration saved to .env
) else (
    echo Existing .env detected and preserved safely ^(not overwritten^).
)

echo.
echo [3/8] Installing Node.js dependencies (Offline-compatible)...
set "PUPPETEER_CACHE_DIR=%cd%\.puppeteer"
set "PUPPETEER_SKIP_DOWNLOAD=true"
call npm install --prefer-offline --no-audit --no-fund
if errorlevel 1 (
    if exist node_modules (
        echo [WARNING] npm install returned an error ^(likely offline^). Checking core SQL drivers...
        if not exist "node_modules\pg" (
            call npm install pg drizzle-orm --no-save --prefer-offline --no-audit --no-fund >nul 2>&1
        ) else if not exist "node_modules\drizzle-orm" (
            call npm install pg drizzle-orm --no-save --prefer-offline --no-audit --no-fund >nul 2>&1
        )
        echo [WARNING] Continuing safely with existing node_modules.
    ) else (
        echo [ERROR] node_modules missing and npm install failed offline.
        pause
        goto MENU
    )
)

echo.
echo [4/8] Patching dependencies (if required)...
if exist patch-dependencies.js node patch-dependencies.js

if exist "%cd%\scripts\download-stt-model.mjs" (
    echo [4.5/8] Ensuring offline Persian Speech-to-Text model ^(Telegram TinyASR ~39 MB^)...
    node "%cd%\scripts\download-stt-model.mjs" --auto --tinyasr
)

echo.
echo [5/8] Setting up Local PostgreSQL inside Install Drive (%cd%\pgdata)...
if exist "%cd%\scripts\setup-local-postgres.ps1" (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%cd%\scripts\setup-local-postgres.ps1" -InstallDir "%cd%" -Mode install -OfflineOnly
    if !errorlevel! equ 2 (
        echo [NOTE] Offline PostgreSQL archive not in pgsql_offline\ yet. Continuing safely with database.json.
    )
)

echo.
echo [6/8] Building Frontend...
call npm run build

echo.
echo [7/8] Setting up the Windows Service...
if exist install-service.js (
    node install-service.js
) else (
    echo [ERROR] install-service.js not found.
)

echo.
echo [8/8] Configuring Windows Firewall...
if exist .env (
    for /f "tokens=2 delims==" %%a in ('findstr "^PORT=" .env') do set APP_PORT=%%a
    if not "!APP_PORT!"=="" (
        echo Opening port !APP_PORT! in Windows Firewall...
        netsh advfirewall firewall add rule name="PaymentSystem" dir=in action=allow protocol=TCP localport=!APP_PORT! >nul 2>&1
    )
)

echo.
echo Checking and activating ONLYOFFICE Offline Document Server...
where docker >nul 2>&1
if %errorlevel% equ 0 (
    docker info >nul 2>&1
    if !errorlevel! equ 0 (
        echo [INFO] Docker is running. Ensuring ONLYOFFICE container is active on port 8088...
        docker ps -a --filter "name=onlyoffice-documentserver" --format "{{.Names}}" 2>nul | findstr /r "onlyoffice-documentserver" >nul 2>&1
        if !errorlevel! equ 0 (
            docker start onlyoffice-documentserver >nul 2>&1
        ) else (
            docker run -i -t -d -p 8088:80 --name onlyoffice-documentserver --restart=always -e JWT_ENABLED=false -e ALLOW_PRIVATE_IP_ADDRESS=true -e USE_UNAUTHORIZED_STORAGE=true onlyoffice/documentserver >nul 2>&1
        )
        netsh advfirewall firewall add rule name="ONLYOFFICE_8088" dir=in action=allow protocol=TCP localport=8088 >nul 2>&1
        echo [OK] ONLYOFFICE Document Server is active on port 8088.
    ) else (
        echo [NOTE] Docker Desktop is installed but not currently running. Skipping ONLYOFFICE container check.
    )
) else (
    echo [NOTE] Docker not detected. To enable offline ONLYOFFICE, install Docker Desktop and choose option 5.
)

echo ========================================================
echo Installation finished!
echo ========================================================
pause
goto MENU

:UPDATE
cls
echo ========================================================
echo              OFFLINE-SAFE UPDATE (C:\ PROTECTED)
echo ========================================================
set "_UPD_FREE_MB="
for /f %%F in ('powershell -NoProfile -NonInteractive -Command "try { $d = [System.IO.DriveInfo]::new((Split-Path -Qualifier '%cd%')); Write-Output ([math]::Floor($d.AvailableFreeSpace / 1MB)) } catch { Write-Output -1 }"') do set "_UPD_FREE_MB=%%F"
if defined _UPD_FREE_MB if !_UPD_FREE_MB! GEQ 0 if !_UPD_FREE_MB! LSS 500 (
    echo.
    echo [ERROR] Insufficient disk space on install drive: !_UPD_FREE_MB! MB free ^(minimum 500 MB required^).
    echo [ERROR] Update ABORTED to protect the live PostgreSQL database from ENOSPC / corruption!
    echo [ACTION] Please free up disk space first ^(e.g. old backups in backups\ or old installers in downloads\^), then retry.
    echo.
    pause
    goto MENU
)
call :BACKUP update

echo.
set "repo="
set /p "repo=Enter Git repository URL (or press ENTER for offline/local update): "
set "branch="
set /p "branch=Enter branch name (default: main): "
if "!branch!"=="" set "branch=main"

echo.
echo Stopping Windows Service and releasing file locks...
call :RESOLVE_SERVICE_NAME
if defined SVC_NAME (
    "%SystemRoot%\System32\net.exe" stop "!SVC_NAME!" >nul 2>&1
) else (
    "%SystemRoot%\System32\net.exe" stop paymentsystem.exe >nul 2>&1
    "%SystemRoot%\System32\net.exe" stop PaymentSystem >nul 2>&1
)
REM Gracefully close ONLY WhatsApp Chrome sessions so Cookies/IndexedDB flush cleanly before stopping
powershell -NoProfile -NonInteractive -Command "Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'chrome|msedge' -and ($_.CommandLine -like '*wauth*' -or $_.CommandLine -like '*session-main_session*' -or $_.CommandLine -like '*session-purchase_line_session*') } | ForEach-Object { try { (Get-Process -Id $_.ProcessId -ErrorAction Stop).CloseMainWindow() | Out-Null } catch {} }" >nul 2>&1
timeout /t 4 /nobreak >nul 2>&1
powershell -NoProfile -NonInteractive -Command "Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'chrome|msedge' -and ($_.CommandLine -like '*wauth*' -or $_.CommandLine -like '*session-main_session*' -or $_.CommandLine -like '*session-purchase_line_session*') } | Stop-Process -Force -ErrorAction SilentlyContinue" >nul 2>&1
taskkill /F /IM node.exe >nul 2>&1
timeout /t 3 /nobreak >nul 2>&1

set "WAUTH_BACKED_UP=0"
if exist wauth (
    if not exist _wauth_temp (
        ren wauth _wauth_temp >nul 2>&1
        if exist _wauth_temp set "WAUTH_BACKED_UP=1"
    ) else (
        echo [WARN] _wauth_temp already exists - keeping existing folder untouched to protect session!
    )
)

set "PWA_AUTH_BACKED_UP=0"
if exist purchase_wa_auth (
    if not exist _purchase_wa_auth_temp (
        ren purchase_wa_auth _purchase_wa_auth_temp >nul 2>&1
        if exist _purchase_wa_auth_temp set "PWA_AUTH_BACKED_UP=1"
    ) else (
        echo [WARN] _purchase_wa_auth_temp already exists - keeping existing folder untouched!
    )
)

set "PWA_DATA_BACKED_UP=0"
if exist purchase_wa_data (
    if not exist _purchase_wa_data_temp (
        ren purchase_wa_data _purchase_wa_data_temp >nul 2>&1
        if exist _purchase_wa_data_temp set "PWA_DATA_BACKED_UP=1"
    ) else (
        echo [WARN] _purchase_wa_data_temp already exists - keeping existing folder untouched!
    )
)

echo.
echo [1/7] Checking Git updates (Offline-safe; existing DB ^& PGDATA never overwritten)...
if exist .git (
    if not "!repo!"=="" (
        git remote remove origin 2>nul
        git remote add origin !repo!
        git fetch origin
        if !errorlevel! equ 0 (
            git reset --hard origin/!branch!
            git branch -M !branch!
            git branch --set-upstream-to=origin/!branch! !branch!
        ) else (
            echo [NOTE] Offline mode or repo unreachable - skipping git reset to protect local files!
        )
    ) else (
        echo [NOTE] No repo URL entered - running local/offline update without remote fetch.
    )
) else (
    if not "!repo!"=="" (
        git init
        git remote add origin !repo!
        git fetch origin
        if !errorlevel! equ 0 (
            git reset --hard origin/!branch!
            git branch -M !branch!
            git branch --set-upstream-to=origin/!branch! !branch!
        ) else (
            echo [NOTE] Offline mode - skipping git reset cleanly.
        )
    ) else (
        echo [NOTE] Running local offline update cleanly.
    )
)

REM Untrack volatile and install-drive database folders from git index
git rm -r --cached wauth 2>nul
git rm -r --cached purchase_wa_auth 2>nul
git rm -r --cached purchase_wa_data 2>nul
git rm -r --cached backups 2>nul
git rm -r --cached extracted_excel 2>nul
git rm -r --cached temp 2>nul
git rm -r --cached pgsql 2>nul
git rm -r --cached pgdata 2>nul
git rm -r --cached pglogs 2>nul
git rm -r --cached pgtemp 2>nul
git rm -r --cached pgarchive 2>nul
git rm -r --cached pgsql_offline 2>nul
git rm -r --cached .npm_cache 2>nul
git rm -r --cached .gradle_home 2>nul
git rm -r --cached .android_home 2>nul
git rm -r --cached .electron_cache 2>nul
git rm -r --cached .electron_builder_cache 2>nul
git rm -r --cached .temp 2>nul
git rm -r --cached .cache 2>nul
git rm -r --cached models 2>nul

REM Restore Dispatch and Purchasing WhatsApp session/data directories safely
if "!WAUTH_BACKED_UP!"=="1" if exist _wauth_temp (
    if not exist wauth ren _wauth_temp wauth >nul 2>&1
)
if "!PWA_AUTH_BACKED_UP!"=="1" if exist _purchase_wa_auth_temp (
    if not exist purchase_wa_auth ren _purchase_wa_auth_temp purchase_wa_auth >nul 2>&1
)
if "!PWA_DATA_BACKED_UP!"=="1" if exist _purchase_wa_data_temp (
    if not exist purchase_wa_data ren _purchase_wa_data_temp purchase_wa_data >nul 2>&1
)

echo.
echo [2/7] Installing/Updating dependencies (Offline-compatible)...
if exist "node_modules\whatsapp-web.js" (
    powershell -NoProfile -NonInteractive -Command "$c='node_modules\whatsapp-web.js\src\Client.js'; $u='node_modules\whatsapp-web.js\src\util\Injected\Utils.js'; if (-not (Test-Path $c) -or (Get-Item $c).Length -lt 1000 -or -not (Test-Path $u) -or (Get-Item $u).Length -lt 1000) { exit 1 } else { exit 0 }" >nul 2>&1
    if errorlevel 1 (
        echo [REPAIR] Detected damaged/empty whatsapp-web.js inside node_modules - removing for clean reinstall...
        rmdir /s /q "node_modules\whatsapp-web.js" >nul 2>&1
    )
)
set "PUPPETEER_CACHE_DIR=%cd%\.puppeteer"
set "PUPPETEER_SKIP_DOWNLOAD=true"
call npm install --prefer-offline --no-audit --no-fund
if errorlevel 1 (
    if exist node_modules (
        echo [NOTE] Offline/partial npm install warning - checking core SQL drivers...
        if not exist "node_modules\pg" (
            call npm install pg drizzle-orm --no-save --prefer-offline --no-audit --no-fund >nul 2>&1
        ) else if not exist "node_modules\drizzle-orm" (
            call npm install pg drizzle-orm --no-save --prefer-offline --no-audit --no-fund >nul 2>&1
        )
        echo [NOTE] Continuing safely with existing node_modules.
    ) else (
        echo [ERROR] Dependency installation failed and node_modules folder does not exist.
        pause
        goto MENU
    )
)

echo.
echo [3/7] Patching dependencies (if required)...
if exist patch-dependencies.js node patch-dependencies.js

if exist "%cd%\scripts\download-stt-model.mjs" (
    echo [3.5/7] Ensuring offline Persian Speech-to-Text model ^(Telegram TinyASR ~39 MB^) - Auto-download, offline-safe...
    node "%cd%\scripts\download-stt-model.mjs" --auto --tinyasr
)

echo.
echo [4/7] Setting up / Verifying Local PostgreSQL inside Install Drive (Never touches C:\)...
if exist "%cd%\scripts\setup-local-postgres.ps1" (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%cd%\scripts\setup-local-postgres.ps1" -InstallDir "%cd%" -Mode update -OfflineOnly
    if !errorlevel! equ 2 (
        echo [NOTE] Local PostgreSQL offline archive not present yet; existing system ^& database.json remain active and safe.
    ) else if errorlevel 1 (
        echo [WARNING] Local PostgreSQL check reported a warning. Your existing organizational database.json remains untouched.
    )
)

echo.
echo [5/7] Building Frontend...
call npm run build
if errorlevel 1 (
    echo [ERROR] Frontend build failed!
    pause
    goto MENU
)

echo.
echo [6/7] Updating ^& Restarting Windows Service...
call :RESOLVE_SERVICE_NAME
if defined SVC_NAME (
    if exist install-service.js (
        node install-service.js --patch-xml-only >nul 2>&1
    )
) else (
    if exist install-service.js (
        node install-service.js
        timeout /t 4 /nobreak >nul 2>&1
    )
    call :RESOLVE_SERVICE_NAME
    if not defined SVC_NAME set "SVC_NAME=paymentsystem.exe"
)
"%SystemRoot%\System32\sc.exe" query "!SVC_NAME!" | findstr /R "RUNNING START_PENDING" >nul 2>&1
if !errorlevel! neq 0 (
    "%SystemRoot%\System32\net.exe" start "!SVC_NAME!"
    if !errorlevel! neq 0 "%SystemRoot%\System32\sc.exe" start "!SVC_NAME!" >nul 2>&1
) else (
    echo [OK] !SVC_NAME! Windows Service is running.
)

echo.
echo [7/7] Configuring Windows Firewall and ONLYOFFICE...
if exist .env (
    for /f "tokens=2 delims==" %%a in ('findstr "^PORT=" .env') do set APP_PORT=%%a
    if not "!APP_PORT!"=="" (
        echo Opening port !APP_PORT! in Windows Firewall...
        netsh advfirewall firewall add rule name="PaymentSystem" dir=in action=allow protocol=TCP localport=!APP_PORT! >nul 2>&1
    )
)

where docker >nul 2>&1
if %errorlevel% equ 0 (
    docker info >nul 2>&1
    if !errorlevel! equ 0 (
        echo [INFO] Docker is running. Ensuring ONLYOFFICE container is active on port 8088...
        docker ps -a --filter "name=onlyoffice-documentserver" --format "{{.Names}}" 2>nul | findstr /r "onlyoffice-documentserver" >nul 2>&1
        if !errorlevel! equ 0 (
            docker start onlyoffice-documentserver >nul 2>&1
        ) else (
            docker run -i -t -d -p 8088:80 --name onlyoffice-documentserver --restart=always -e JWT_ENABLED=false -e ALLOW_PRIVATE_IP_ADDRESS=true -e USE_UNAUTHORIZED_STORAGE=true onlyoffice/documentserver >nul 2>&1
        )
        netsh advfirewall firewall add rule name="ONLYOFFICE_8088" dir=in action=allow protocol=TCP localport=8088 >nul 2>&1
        echo [OK] ONLYOFFICE Document Server is active on port 8088.
    ) else (
        echo [NOTE] Docker Desktop is installed but not currently running. Skipping ONLYOFFICE container check.
    )
) else (
    echo [NOTE] Docker not detected. If you wish to use ONLYOFFICE offline, install Docker Desktop and choose option 5.
)

echo ========================================================
echo Update finished!
echo ========================================================
pause
goto MENU

:UNINSTALL
cls
echo ========================================================
echo                      UNINSTALL
echo ========================================================
call :BACKUP uninstall

echo.
echo Stopping Delkam Local PostgreSQL safely (pgdata kept intact)...
if exist "%cd%\scripts\setup-local-postgres.ps1" (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%cd%\scripts\setup-local-postgres.ps1" -InstallDir "%cd%" -Mode stop >nul 2>&1
)

echo.
echo Removing Windows Service...
if exist uninstall-service.js (
    node uninstall-service.js
) else (
    echo [ERROR] uninstall-service.js not found.
)

echo.
echo Removing Firewall Rule...
netsh advfirewall firewall delete rule name="PaymentSystem" >nul 2>&1

echo ========================================================
echo Uninstallation finished!
echo ========================================================
pause
goto MENU

:RESTART_OFFLINE
cls
echo ========================================================
echo      OFFLINE SINGLE SAFE RESTART (NO INTERNET / BUILD)
echo ========================================================
echo This option performs ONE clean restart of PaymentSystem.
echo - No internet access, no Git pull, no npm install, no build.
echo - Your database, .env, files, and browsers stay untouched.
echo.

:: Step 1: Ensure local PostgreSQL is running ONLY if installed locally and stopped
if exist "%cd%\pgsql\bin\pg_ctl.exe" if exist "%cd%\pgdata\PG_VERSION" (
    echo [1/3] Checking Local PostgreSQL status...
    "%cd%\pgsql\bin\pg_ctl.exe" -D "%cd%\pgdata" status >nul 2>&1
    if !errorlevel! neq 0 (
        echo [INFO] Local PostgreSQL is stopped. Starting it safely...
        "%cd%\pgsql\bin\pg_ctl.exe" -D "%cd%\pgdata" -l "%cd%\pgdata\postgresql.log" start >nul 2>&1
        timeout /t 2 /nobreak >nul 2>&1
    ) else (
        echo [OK] Local PostgreSQL is already running.
    )
) else (
    echo [1/3] Local embedded PostgreSQL not detected in this folder; skipping DB check.
)

:: Step 2: Auto-detect exact Windows service name (node-windows registers paymentsystem.exe) and stop cleanly once
echo.
echo [2/3] Detecting ^& stopping PaymentSystem service cleanly...
call :RESOLVE_SERVICE_NAME
if not defined SVC_NAME (
    echo [ERROR] No PaymentSystem Windows Service was found ^(checked: paymentsystem.exe, PaymentSystem^).
    echo Please run Option 1 ^(Install^) first, or verify service name in services.msc.
    pause
    goto MENU
)
echo [INFO] Detected Windows Service: "!SVC_NAME!"

"%SystemRoot%\System32\sc.exe" query "!SVC_NAME!" | findstr "STOPPED" >nul 2>&1
if !errorlevel! neq 0 (
    "%SystemRoot%\System32\net.exe" stop "!SVC_NAME!" >nul 2>&1
    if !errorlevel! neq 0 "%SystemRoot%\System32\sc.exe" stop "!SVC_NAME!" >nul 2>&1
    set "_WAIT_CNT=0"
    :WAIT_STOP_LOOP
    "%SystemRoot%\System32\sc.exe" query "!SVC_NAME!" | findstr "STOPPED" >nul 2>&1
    if !errorlevel! equ 0 goto SERVICE_STOPPED_OK
    set /a _WAIT_CNT+=1
    if !_WAIT_CNT! geq 20 goto SERVICE_STOPPED_OK
    timeout /t 1 /nobreak >nul 2>&1
    goto WAIT_STOP_LOOP
)
:SERVICE_STOPPED_OK
echo [OK] Service "!SVC_NAME!" stopped cleanly.
if exist install-service.js (
    node install-service.js --patch-xml-only >nul 2>&1
)
timeout /t 2 /nobreak >nul 2>&1

:: Step 3: Start service once and verify
echo.
echo [3/3] Starting "!SVC_NAME!" service once...
"%SystemRoot%\System32\net.exe" start "!SVC_NAME!"
if !errorlevel! neq 0 "%SystemRoot%\System32\sc.exe" start "!SVC_NAME!" >nul 2>&1
timeout /t 3 /nobreak >nul 2>&1
"%SystemRoot%\System32\sc.exe" query "!SVC_NAME!" | findstr /R "RUNNING START_PENDING" >nul 2>&1
if !errorlevel! equ 0 (
    echo.
    echo ========================================================
    echo [OK] Service "!SVC_NAME!" restarted cleanly and is RUNNING!
    echo ========================================================
) else (
    echo.
    echo ========================================================
    echo [WARNING] Service "!SVC_NAME!" did not report RUNNING immediately.
    echo Recent error log tail:
    echo ========================================================
    if exist daemon\paymentsystem.err.log (
        powershell -NoProfile -Command "Get-Content daemon\paymentsystem.err.log -Tail 25"
    )
    if exist logs\system-diagnostics.log (
        echo --- Recent Diagnostic Events ---
        powershell -NoProfile -Command "Get-Content logs\system-diagnostics.log -Tail 15"
    )
)
echo.
pause
goto MENU

:RESOLVE_SERVICE_NAME
set "SVC_NAME="
"%SystemRoot%\System32\sc.exe" query "paymentsystem.exe" >nul 2>&1
if !errorlevel! equ 0 (
    set "SVC_NAME=paymentsystem.exe"
    exit /b 0
)
"%SystemRoot%\System32\sc.exe" query "PaymentSystem" >nul 2>&1
if !errorlevel! equ 0 (
    set "SVC_NAME=PaymentSystem"
    exit /b 0
)
for /f "usebackq delims=" %%S in (`powershell -NoProfile -Command "try { (Get-Service | Where-Object { $_.Name -match 'paymentsystem' -or $_.DisplayName -match 'PaymentSystem' } | Select-Object -First 1 -ExpandProperty Name) } catch {}" 2^>nul`) do (
    if not "%%S"=="" set "SVC_NAME=%%S"
)
exit /b 0

:LOGS
cls
echo ========================================================
echo                   SERVICE ERROR LOGS
echo ========================================================
if exist daemon\paymentsystem.err.log (
    powershell -command "Get-Content daemon\paymentsystem.err.log -Tail 50"
) else (
    echo No error logs found. The service might be running fine or hasn't started yet.
)
echo.
echo ========================================================
echo         SYSTEM DIAGNOSTICS (CRASH / SLOW DB / API)
echo ========================================================
if exist logs\system-diagnostics.log (
    powershell -NoProfile -Command "Get-Content logs\system-diagnostics.log -Tail 40"
) else (
    echo No diagnostic events logged yet.
)
echo.
echo ========================================================
echo                  SERVICE OUTPUT LOGS
echo ========================================================
if exist daemon\paymentsystem.out.log (
    powershell -command "Get-Content daemon\paymentsystem.out.log -Tail 50"
) else (
    echo No output logs found.
)
echo ========================================================
pause
goto MENU

:BACKUP
echo.
echo Creating backup of critical files ^(database.json, .env, local SQL^)...
set "timestamp="
for /f "usebackq delims=" %%I in (`powershell -NoProfile -Command "Get-Date -Format 'yyyyMMdd_HHmmss'" 2^>nul`) do set "timestamp=%%I"
if "!timestamp!"=="" (
    for /f "tokens=2 delims==" %%I in ('wmic os get localdatetime /value 2^>nul') do (
        set "datetime=%%I"
        set "timestamp=!datetime:~0,4!!datetime:~4,2!!datetime:~6,2!_!datetime:~8,2!!datetime:~10,2!!datetime:~12,2!"
    )
)
if "!timestamp!"=="" set "timestamp=manual_%RANDOM%"
set "backup_dir=backup_!timestamp!"
if not exist "!backup_dir!" mkdir "!backup_dir!" >nul 2>&1
if exist database.json copy /y database.json "!backup_dir!\" >nul 2>&1
if exist .env copy /y .env "!backup_dir!\" >nul 2>&1

if exist "%cd%\pgsql\bin\pg_dump.exe" if exist "%cd%\pgdata\PG_VERSION" (
    set "_BK_PORT="
    set "_BK_DB="
    set "_BK_USER="
    set "_BK_PASS="
    for /f "tokens=1,* delims==" %%A in ('findstr "^SQL_PORT=" .env 2^>nul') do set "_BK_PORT=%%B"
    for /f "tokens=1,* delims==" %%A in ('findstr "^SQL_DB_NAME=" .env 2^>nul') do set "_BK_DB=%%B"
    for /f "tokens=1,* delims==" %%A in ('findstr "^SQL_ADMIN_USER=" .env 2^>nul') do set "_BK_USER=%%B"
    for /f "tokens=1,* delims==" %%A in ('findstr "^SQL_ADMIN_PASSWORD=" .env 2^>nul') do set "_BK_PASS=%%B"
    if "!_BK_PORT!"=="" set "_BK_PORT=5439"
    if "!_BK_DB!"=="" set "_BK_DB=delkam_erp"
    if "!_BK_USER!"=="" set "_BK_USER=postgres"
    set "PGPASSWORD=!_BK_PASS!"
    "%cd%\pgsql\bin\pg_dump.exe" -h 127.0.0.1 -p !_BK_PORT! -U !_BK_USER! -d !_BK_DB! -Fc -Z 9 -f "!backup_dir!\!_BK_DB!_!timestamp!.dump" >nul 2>&1
    set "PGPASSWORD="
)

echo Backup saved in !backup_dir! folder.

if not "%~1"=="" (
    if exist "%cd%\send-pre-action-backup.js" (
        where node >nul 2>&1
        if !errorlevel! equ 0 (
            echo Sending local/Bale/Telegram backup safely...
            node send-pre-action-backup.js "%~1"
        )
    )
)
exit /b 0
