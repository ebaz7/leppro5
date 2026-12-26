; NSIS Installer Script for Delkam Desktop & Offline Server (Windows 10/11 & Windows Server 2016-2025)
; Handles shortcut cleanup, offline VC++ Redistributable check, shared ASCII ProgramData ACLs for PostgreSQL, and Firewall rules.

!macro customInstall
  DetailPrint "Cleaning up previous and duplicate desktop shortcuts..."
  Delete "$DESKTOP\سامانه مدیریت انبار.lnk"
  Delete "$DESKTOP\Dlkam.lnk"
  Delete "$SMPROGRAMS\سامانه مدیریت انبار.lnk"
  Delete "$SMPROGRAMS\Dlkam.lnk"

  ; The following offline server setup steps execute automatically when bundled server resources exist
  IfFileExists "$INSTDIR\resources\prereqs\vc_redist.x64.exe" 0 __delkam_skip_vcredist
    IfFileExists "$SYSDIR\vcruntime140_1.dll" __delkam_skip_vcredist 0
      DetailPrint "Installing Microsoft Visual C++ 2015-2022 x64 Runtime (offline)..."
      nsExec::ExecToLog '"$INSTDIR\resources\prereqs\vc_redist.x64.exe" /install /quiet /norestart'
      Pop $0
  __delkam_skip_vcredist:

  IfFileExists "$INSTDIR\resources\postgres\bin\pg_ctl.exe" 0 __delkam_skip_pg
    DetailPrint "Preparing Windows Desktop & Windows Server PostgreSQL data directory & firewall..."
    Push $0
    Push $1
    ReadEnvStr $0 "ProgramData"
    StrCmp $0 "" 0 __delkam_progdata_ok
      StrCpy $0 "C:\ProgramData"
    __delkam_progdata_ok:
    CreateDirectory "$0\DlkamOfflineServer"
    CreateDirectory "$0\DlkamOfflineServer\server-data"
    nsExec::ExecToStack 'icacls "$0\DlkamOfflineServer" /grant *S-1-5-32-545:(OI)(CI)F /T /C /Q'
    Pop $1
    Pop $1
    nsExec::ExecToStack 'netsh advfirewall firewall delete rule name="Delkam Offline Server"'
    Pop $1
    Pop $1
    nsExec::ExecToStack 'netsh advfirewall firewall add rule name="Delkam Offline Server" dir=in action=allow program="$INSTDIR\سرور آفلاین دلکام.exe" enable=yes profile=any'
    Pop $1
    Pop $1
    nsExec::ExecToStack 'netsh advfirewall firewall add rule name="Delkam Offline Server Port 8080" dir=in action=allow protocol=TCP localport=8080 enable=yes profile=any'
    Pop $1
    Pop $1
    Pop $1
    Pop $0
  __delkam_skip_pg:
!macroend

!macro customUnInstall
  Delete "$DESKTOP\سامانه مدیریت انبار.lnk"
  Delete "$DESKTOP\Dlkam.lnk"
  Delete "$DESKTOP\سامانه دلکام.lnk"
  Delete "$DESKTOP\سرور آفلاین دلکام.lnk"
  Delete "$SMPROGRAMS\سامانه مدیریت انبار.lnk"
  Delete "$SMPROGRAMS\سامانه دلکام.lnk"
  Delete "$SMPROGRAMS\سرور آفلاین دلکام.lnk"
!macroend
