; Close a running TWECD before installing/updating (replaces the default "cannot be closed" check).
; TWECD is often run as administrator for FPS capture; a normal installer cannot close an elevated
; process, so in that case Windows is asked (UAC) for permission to close it. Nothing else is touched.
!macro customCheckAppRunning
  nsExec::ExecToStack 'taskkill /T /IM "${APP_EXECUTABLE_FILENAME}"'
  Pop $0
  Pop $1
  Sleep 1500
  nsExec::ExecToStack 'taskkill /F /T /IM "${APP_EXECUTABLE_FILENAME}"'
  Pop $0
  Pop $1
  Sleep 1000
  nsExec::ExecToStack 'cmd /c tasklist /FI "IMAGENAME eq ${APP_EXECUTABLE_FILENAME}" /NH | find /I "${APP_EXECUTABLE_FILENAME}"'
  Pop $0
  Pop $1
  StrCmp $0 "0" 0 twecd_closed
    MessageBox MB_OKCANCEL|MB_ICONINFORMATION "TWECD is running as administrator. Click OK and allow the Windows prompt so the installer can close it." IDCANCEL twecd_closed
    ExecShell "runas" "taskkill" '/F /T /IM "${APP_EXECUTABLE_FILENAME}"' SW_HIDE
    Sleep 3000
  twecd_closed:
!macroend
