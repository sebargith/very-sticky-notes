# Ejecuta la CLI de Tauri para Android con las rutas del SDK que instala Android Studio,
# sin tocar las variables de entorno del sistema.
#   .\scripts\android.ps1 init | dev | build ...
$ErrorActionPreference = "Stop"

if (-not $env:ANDROID_HOME) { $env:ANDROID_HOME = Join-Path $env:LOCALAPPDATA "Android\Sdk" }
if (-not $env:JAVA_HOME) { $env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr" }
if (-not $env:NDK_HOME) {
  $ndk = Get-ChildItem (Join-Path $env:ANDROID_HOME "ndk") -Directory | Sort-Object Name -Descending | Select-Object -First 1
  if (-not $ndk) { throw "No hay NDK en $env:ANDROID_HOME\ndk. Instálalo desde Android Studio (SDK Manager > SDK Tools)." }
  $env:NDK_HOME = $ndk.FullName
}
$env:PATH = "$env:JAVA_HOME\bin;$env:ANDROID_HOME\platform-tools;$env:PATH"

Set-Location (Join-Path $PSScriptRoot "..")
# La CLI escribe su progreso en stderr; en PowerShell 5.1 eso no debe cortar el script.
$ErrorActionPreference = "Continue"
npx tauri android @args
exit $LASTEXITCODE
