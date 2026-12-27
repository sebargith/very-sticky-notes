# Identidad local de la extension. No modifica la confianza ni el modo de desarrollador.
param([switch]$Remove, [switch]$IfInstalled)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$source = Join-Path $root 'windows-menu'
[xml]$manifest = Get-Content -LiteralPath "$source\AppxManifest.xml" -Raw -Encoding UTF8
$id = $manifest.Package.Identity.Name
$version = $manifest.Package.Identity.Version
$menuRoot = Join-Path $root '.vsn-menu'
$external = Join-Path $menuRoot $version
$package = Join-Path $external 'identity'
$registered = Get-AppxPackage -Name $id
$here = $registered -and $registered.InstallLocation.StartsWith("$menuRoot\", [StringComparison]::OrdinalIgnoreCase)
if ($IfInstalled -and !$here) { return }
if ($Remove) {
    if ($here) {
        Remove-AppxPackage -Package $registered.PackageFullName
    }
    return
}
if ($registered -and !$here) { throw 'Ya hay un menu registrado desde otra instalacion.' }
if ([Environment]::OSVersion.Version.Build -lt 22000 -or $env:PROCESSOR_ARCHITECTURE -ne 'AMD64') {
    throw 'Esta extension requiere Windows 11 x64.'
}
if (!(Test-Path -LiteralPath "$root\Very Sticky Notes.exe" -PathType Leaf)) {
    throw 'Primero genera la app con npm run ejecutable.'
}
if ($registered -and $registered.InstallLocation -eq $package -and $registered.Status -eq 'Ok' -and
    (Test-Path -LiteralPath "$external\SendToPhone.dll") -and (Test-Path -LiteralPath "$external\MenuHost.exe")) {
    Write-Host "Menu $version ya registrado."
    return
}
$dev = Get-ItemPropertyValue -LiteralPath 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\AppModelUnlock' -Name AllowDevelopmentWithoutDevLicense -ErrorAction SilentlyContinue
if ($dev -ne 1) { throw 'Este registro local requiere un entorno de desarrollo habilitado. Se conserva el menu clasico.' }
$vs = & "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (!$vs) { throw 'Faltan las herramientas de C++ de Visual Studio.' }
$build = Join-Path $root 'src-tauri\target\menu-build'
$test = Join-Path $build ([guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $test | Out-Null
Push-Location $build
try {
    & "$source\build.cmd" $vs
    if ($LASTEXITCODE -ne 0) { throw 'Fallo la compilacion de la extension.' }
} finally { Pop-Location }
Copy-Item -LiteralPath "$build\MenuTest.exe","$build\SendToPhone.dll" -Destination $test
Push-Location $test
try {
    & "$test\MenuTest.exe"
    if ($LASTEXITCODE -ne 0) { throw "Fallo la prueba del menu ($LASTEXITCODE)." }
} finally { Pop-Location }

# Limitar la ubicacion externa al componente del menu. El EXE de notas queda aparte.
New-Item -ItemType Directory -Force -Path $package | Out-Null
Copy-Item -LiteralPath "$build\SendToPhone.dll","$build\MenuHost.exe" -Destination $external -Force
Copy-Item -LiteralPath "$source\AppxManifest.xml" -Destination $package -Force
foreach ($logo in 'StoreLogo.png','Square150x150Logo.png','Square44x44Logo.png') {
    Copy-Item -LiteralPath "$root\src-tauri\icons\$logo" -Destination $package -Force
}
Add-AppxPackage -Register -Path "$package\AppxManifest.xml" -ExternalLocation $external
$registered = Get-AppxPackage -Name $id
if (!$registered -or $registered.Status -ne 'Ok' -or $registered.InstallLocation -ne $package) {
    throw 'Windows no confirmo la identidad del menu.'
}
Push-Location $test
try {
    & "$test\MenuTest.exe" --registered
    if ($LASTEXITCODE -ne 0) { throw "Windows no pudo activar el comando ($LASTEXITCODE)." }
} finally { Pop-Location }
Write-Host "Menu de Very Sticky Notes $version registrado para este usuario."
