@echo off
setlocal enabledelayedexpansion
color 0B
title Sayan ERP - SQL Server TCP Timeout Auto-Repair

echo ============================================================================
echo   Sayan ERP SQL Server Auto-Repair ^& Network Diagnostics
echo   Fixes: "TCP Provider, error: 0 - The wait operation timed out"
echo ============================================================================
echo.

net session >nul 2>&1
if %errorlevel% neq 0 (
    echo [WARNING] Please right-click fix-sayan-sql-server.bat and select:
    echo           "Run as administrator"
    echo.
)

echo [1/4] Checking and starting SQL Server Windows Services...
for %%S in ("MSSQLSERVER" "SQLBrowser" "SQLSERVERAGENT" "MSSQL$SQLEXPRESS" "MSSQL$SAYAN") do (
    sc query %%~S >nul 2>&1
    if !errorlevel! equ 0 (
        echo   - Found service: %%~S -> Ensuring Startup=Auto and Running...
        sc config %%~S start= auto >nul 2>&1
        net start %%~S >nul 2>&1
    )
)

echo.
echo [2/4] Ensuring Windows Firewall allows SQL Server (TCP 1433, UDP 1434) and Sayan Gateway (TCP 5000)...
netsh advfirewall firewall delete rule name="Sayan_SQL_Server_TCP_1433" >nul 2>&1
netsh advfirewall firewall add rule name="Sayan_SQL_Server_TCP_1433" dir=in action=allow protocol=TCP localport=1433 profile=any >nul 2>&1
netsh advfirewall firewall delete rule name="Sayan_SQL_Browser_UDP_1434" >nul 2>&1
netsh advfirewall firewall add rule name="Sayan_SQL_Browser_UDP_1434" dir=in action=allow protocol=UDP localport=1434 profile=any >nul 2>&1
netsh advfirewall firewall delete rule name="Sayan_API_Gateway_TCP_5000" >nul 2>&1
netsh advfirewall firewall add rule name="Sayan_API_Gateway_TCP_5000" dir=in action=allow protocol=TCP localport=5000 profile=any >nul 2>&1
echo   - Firewall ports 1433 (TCP), 1434 (UDP), and 5000 (TCP) opened across all profiles.

echo.
echo [3/4] Checking active SQL Server TCP listener on port 1433 and 5000...
netstat -ano | findstr /R ":1433 :5000"

echo.
echo [4/4] Checking local IPv4 address for this server host...
ipconfig | findstr /I "IPv4"

echo.
echo ============================================================================
echo   Done! Now open Sayan ERP or click "Test Connection" in Delkam Settings.
echo ============================================================================
pause
