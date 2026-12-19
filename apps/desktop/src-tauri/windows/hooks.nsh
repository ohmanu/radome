; RADOME · ganchos del instalador NSIS (ADR-0022). Tauri los incluye en su plantilla.

; El radomed de una instalación anterior tiene abierto sidecar\node.exe: se detiene ese, y solo ese,
; para poder sustituir los ficheros (también al actualizar).
!macro RADOME_STOP_DAEMON
  nsExec::Exec `powershell.exe -NoProfile -NonInteractive -Command "Get-Process node -ErrorAction SilentlyContinue | Where-Object { $$_.Path -eq '$INSTDIR\sidecar\node.exe' } | Stop-Process -Force"`
  Pop $0
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro RADOME_STOP_DAEMON
!macroend

; rad en cualquier terminal: %USERPROFILE%\.radome\bin\rad.cmd apunta al Node y al rad.mjs instalados
; (radomed lo reescribe igual al arrancar), y esa carpeta entra en el PATH del usuario.
!macro NSIS_HOOK_POSTINSTALL
  CreateDirectory "$PROFILE\.radome\bin"
  FileOpen $0 "$PROFILE\.radome\bin\rad.cmd" w
  FileWrite $0 `@"$INSTDIR\sidecar\node.exe" "$INSTDIR\sidecar\rad.mjs" %*$\r$\n`
  FileClose $0
  nsExec::Exec `powershell.exe -NoProfile -NonInteractive -Command "$$b = Join-Path $$env:USERPROFILE '.radome\bin'; $$p = [Environment]::GetEnvironmentVariable('Path', 'User'); if (-not (($$p -split ';') -contains $$b)) { [Environment]::SetEnvironmentVariable('Path', ((($$p, $$b) | Where-Object { $$_ }) -join ';'), 'User') }"`
  Pop $0
!macroend

; Al desinstalar: se detiene radomed y la carpeta sale del PATH. ~/.radome (sesiones, memoria,
; modelos) es del usuario y se queda.
!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro RADOME_STOP_DAEMON
  nsExec::Exec `powershell.exe -NoProfile -NonInteractive -Command "$$b = Join-Path $$env:USERPROFILE '.radome\bin'; $$p = [Environment]::GetEnvironmentVariable('Path', 'User'); [Environment]::SetEnvironmentVariable('Path', ((($$p -split ';') | Where-Object { $$_ -and $$_ -ne $$b }) -join ';'), 'User')"`
  Pop $0
  Delete "$PROFILE\.radome\bin\rad.cmd"
!macroend
