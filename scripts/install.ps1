# Toolbelt installer for Windows.
#   irm https://github.com/MattPChoy/toolbelt/releases/latest/download/install.ps1 | iex
# Downloads the latest release, installs it for the current user (no admin), and starts it.
# Run it again to update.

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$url = 'https://github.com/MattPChoy/toolbelt/releases/latest/download/Toolbelt-setup.exe'
$setup = Join-Path $env:TEMP 'Toolbelt-setup.exe'

Write-Host 'Downloading Toolbelt...'
Invoke-WebRequest -Uri $url -OutFile $setup -UseBasicParsing

# The installer can't replace the app while it is running (it lives in the tray).
Get-Process -Name 'Toolbelt', 'toolbelt' -ErrorAction SilentlyContinue | Stop-Process -Force

Write-Host 'Installing...'
$proc = Start-Process -FilePath $setup -ArgumentList '/S' -Wait -PassThru
# .NET delete, not Remove-Item: PowerShell's path provider chokes on 8.3 short
# TEMP paths like C:\Users\MATT~1.CHO\... and throws even with SilentlyContinue.
try { [System.IO.File]::Delete($setup) } catch { }
if ($proc.ExitCode -ne 0) { throw "Installer failed with exit code $($proc.ExitCode)" }

$dir = Join-Path $env:LOCALAPPDATA 'Toolbelt'
$exe = Get-ChildItem -Path $dir -Filter '*.exe' -ErrorAction SilentlyContinue |
  Where-Object { $_.Name -notmatch 'uninstall' } | Select-Object -First 1

if ($exe) {
  Start-Process -FilePath $exe.FullName
  Write-Host 'Toolbelt is running. Press Ctrl+Space to open it.' -ForegroundColor Green
} else {
  Write-Host 'Installed. Open Toolbelt from the Start menu, then press Ctrl+Space.' -ForegroundColor Green
}
