# Registra solo el host local. Cada navegador pide al usuario cargar la extension.
param([switch]$Remove, [switch]$BuildOnly)
$ErrorActionPreference = 'Stop'
if ($Remove -and $BuildOnly) { throw 'Elige solo una operacion.' }
$name = 'dev.sebargith.verystickynotes'
$exe = Join-Path (Split-Path -Parent $PSScriptRoot) 'Very Sticky Notes.exe'
$src = Join-Path $PSScriptRoot 'extension'
$build = Join-Path $PSScriptRoot 'build'
$chromium = "$build\chromium\$name.json"
$firefox = "$build\mozilla\$name.json"
$geckoId = 'texto@verystickynotes.sebargith.dev'

function Write-Manifest($path, $config) {
    $json = ConvertTo-Json -InputObject $config -Depth 8
    [IO.File]::WriteAllText($path, $json, [Text.UTF8Encoding]::new($false))
}

if (!$Remove) {
    if (!$BuildOnly -and !(Test-Path -LiteralPath $exe -PathType Leaf)) {
        throw 'Primero genera el ejecutable de Windows.'
    }
    New-Item -ItemType Directory -Path "$build\chromium","$build\mozilla","$build\firefox" -Force | Out-Null
    $common = @{name=$name; description='Very Sticky Notes'; path=$exe; type='stdio'}
    Write-Manifest $chromium ($common + @{allowed_origins=@('chrome-extension://meojinlojkoiliiogekijjofekipcbbi/')})
    Write-Manifest $firefox ($common + @{allowed_extensions=@($geckoId)})
    $extension = Get-Content -LiteralPath "$src\manifest.json" -Raw -Encoding UTF8 | ConvertFrom-Json
    $extension.PSObject.Properties.Remove('key')
    $extension.background = @{scripts=@('menu.js')}
    $extension | Add-Member -NotePropertyName browser_specific_settings -NotePropertyValue @{gecko=@{id=$geckoId}}
    Write-Manifest "$build\firefox\manifest.json" $extension
    Copy-Item -LiteralPath "$src\menu.js","$src\icon.png" -Destination "$build\firefox" -Force
    if ($BuildOnly) { return }
}

$browsers = @{
    'Google\Chrome' = $chromium
    'Chromium' = $chromium
    'Microsoft\Edge' = $chromium
    'BraveSoftware\Brave-Browser' = $chromium
    'Mozilla' = $firefox
}
foreach ($browser in $browsers.Keys) {
    $key = "HKCU:\Software\$browser\NativeMessagingHosts\$name"
    $manifest = $browsers[$browser]
    $existing = Get-Item -LiteralPath $key -ErrorAction SilentlyContinue
    if ($Remove) {
        if ($existing -and $existing.GetValue('') -eq $manifest -and
            $existing.ValueCount -eq 1 -and $existing.SubKeyCount -eq 0) {
            Remove-Item -LiteralPath $key
        }
    } elseif ($existing -and $existing.GetValue('') -ne $manifest) {
        Write-Warning "Se conserva el registro de otra instalacion en $browser."
    } elseif (!$existing) {
        New-Item -Path $key -Force | Out-Null
        Set-Item -LiteralPath $key -Value $manifest
    }
}
if (!$Remove) {
    Write-Host "Carpeta para cargar en Brave, Edge o Chrome: $src"
    Write-Host "Extension temporal de Firefox: $build\firefox\manifest.json"
}
