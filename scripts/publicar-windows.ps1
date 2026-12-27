# Publica el ejecutable autonomo y mantiene el menu si ya se instalo en esta copia.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$built = Join-Path $root 'src-tauri\target\debug\very-sticky-notes.exe'
$target = Join-Path $root 'Very Sticky Notes.exe'
$previous = Join-Path $root 'Very Sticky Notes.previous.exe'
$stage = Join-Path $root ('VSN-' + [guid]::NewGuid().ToString('N') + '.exe')
$version = (Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version

function Get-BinaryDigest($file) {
    $sha = [Security.Cryptography.SHA256]::Create()
    $stream = [IO.File]::OpenRead($file)
    try { [Convert]::ToBase64String($sha.ComputeHash($stream)) }
    finally { $stream.Dispose(); $sha.Dispose() }
}

function Get-InstalledInstance {
    Get-Process -Name 'Very Sticky Notes' -ErrorAction SilentlyContinue |
        Where-Object { $_.Path -eq $target }
}

function Request-LegacyExit($instance) {
    # Migracion unica de las versiones sin --prepare-update. Registrar solo
    # el PID exacto con su hora de inicio. No usar RmForceShutdown.
    Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
public static class VsnLegacyExit {
    [StructLayout(LayoutKind.Sequential)]
    struct ProcessId { public uint pid; public System.Runtime.InteropServices.ComTypes.FILETIME start; }

    [DllImport("rstrtmgr.dll", CharSet=CharSet.Unicode)]
    static extern int RmStartSession(out uint session, uint flags, StringBuilder key);
    [DllImport("rstrtmgr.dll")]
    static extern int RmRegisterResources(uint session, uint files, IntPtr names,
        uint count, [In] ProcessId[] pids, uint services, IntPtr serviceNames);
    [DllImport("rstrtmgr.dll")]
    static extern int RmShutdown(uint session, uint flags, IntPtr callback);
    [DllImport("rstrtmgr.dll")]
    static extern int RmEndSession(uint session);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
    static void Check(int result) {
        if (result != 0) throw new System.ComponentModel.Win32Exception(result);
    }
    public static void Close(Process p) {
        long t = p.StartTime.ToFileTimeUtc();
        ProcessId id = new ProcessId { pid=(uint)p.Id };
        id.start.dwHighDateTime=(int)(t >> 32);
        id.start.dwLowDateTime=(int)t;
        uint session, foreground;
        Check(RmStartSession(out session, 0, new StringBuilder(33)));
        try {
            Check(RmRegisterResources(session, 0, IntPtr.Zero, 1, new[]{id}, 0, IntPtr.Zero));
            for (int i=0, idle=0; i<120; i++) {
                if (p.WaitForExit(1000)) return;
                GetWindowThreadProcessId(GetForegroundWindow(), out foreground);
                idle = foreground == id.pid ? 0 : idle + 1;
                if (idle >= 5) {
                    Check(RmShutdown(session, 0, IntPtr.Zero));
                    if (p.WaitForExit(10000)) return;
                    break;
                }
            }
            throw new InvalidOperationException("Windows no pudo cerrar la app de forma segura.");
        } finally { RmEndSession(session); }
    }
}
'@
    [VsnLegacyExit]::Close($instance)
}

function Request-UpdateExit($instance) {
    if ($instance.HasExited) { return }
    if ([version]$instance.FileVersion -lt [version]'0.1.15') {
        Request-LegacyExit $instance
        return
    }
    $signal = Start-Process -FilePath $target -ArgumentList '--prepare-update',$instance.Id -WorkingDirectory $root -WindowStyle Hidden -PassThru
    if (!$signal.WaitForExit(15000) -or !$instance.WaitForExit(130000)) {
        throw 'La app sigue ocupada. Se conserva la version actual sin forzar el cierre.'
    }
}

function Start-InstalledInstance {
    $proc = Start-Process -FilePath $target -ArgumentList '--autostart' -WorkingDirectory $root -WindowStyle Hidden -PassThru
    if ($proc.WaitForExit(4500)) { throw 'La nueva instancia termino antes de estar lista.' }
    $proc.Refresh()
    if ($proc.Path -ne $target -or !$proc.Responding) { throw 'No se pudo confirmar el nuevo proceso.' }
    Write-Host "Very Sticky Notes $($proc.FileVersion) activa en la bandeja (PID $($proc.Id))."
}

$gate = [Threading.Mutex]::new($false, 'Local\VeryStickyNotes-Publicar')
if (!$gate.WaitOne(0)) { throw 'Ya hay una actualizacion en curso.' }
try {
    Copy-Item -LiteralPath $built -Destination $stage
    if ((Get-Item -LiteralPath $stage).VersionInfo.FileVersion -ne $version -or
        (Get-BinaryDigest $built) -ne (Get-BinaryDigest $stage)) {
        throw 'Ejecutable incompleto o de otra version.'
    }
    $running = @(Get-InstalledInstance)
    if ($running.Count -gt 1) { throw 'Hay varias instancias. No se ha cambiado el ejecutable.' }
    if ($running.Count) { Request-UpdateExit $running[0] }
    $replaced = $false
    try {
        if (Get-InstalledInstance) { throw 'Otra instancia se adelanto a la actualizacion.' }
        if (Test-Path -LiteralPath $target) {
            [IO.File]::Replace($stage, $target, $previous)
            $replaced = $true
        } else {
            [IO.File]::Move($stage, $target)
        }
        if ($running.Count) { Start-InstalledInstance }
        else { Write-Host "Ejecutable $version actualizado. La app estaba cerrada." }
    } catch {
        if (!(Get-InstalledInstance)) {
            if ($replaced) { [IO.File]::Replace($previous, $target, $stage) }
            if ($running.Count -and (Test-Path -LiteralPath $target)) { Start-InstalledInstance }
        }
        throw
    }
    if (Test-Path -LiteralPath "$root\.vsn-menu" -PathType Container) {
        try { & (Join-Path $PSScriptRoot 'menu-windows.ps1') -IfInstalled }
        catch { Write-Warning "La app se actualizo, pero no se pudo actualizar el menu. $_" }
    }
} finally {
    if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Force }
    $gate.ReleaseMutex()
    $gate.Dispose()
}
