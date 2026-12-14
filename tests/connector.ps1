param([switch]$Brave)
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'Se requiere Windows' }
$root = Split-Path $PSScriptRoot
Push-Location $root
$registered = @()
try {
    $id = 'app.daleplay.preview_' + [guid]::NewGuid().ToString('N')
    $dir = New-Item -ItemType Directory -Path "target/$id"
    node tests/connector.cjs prepare $dir.FullName $id
    if ($LASTEXITCODE) { throw 'Falló la preparación' }
    $manifest = Join-Path $dir.FullName 'host.json'
    $vendors = @('Google\Chrome','Chromium','Mozilla')
    if ($Brave) {
        $vendors = @('Google\Chrome')
        $exe = @($env:ProgramFiles,${env:ProgramFiles(x86)},$env:LOCALAPPDATA) | ForEach-Object {
            Join-Path $_ 'BraveSoftware/Brave-Browser/Application/brave.exe'
        } | Where-Object {Test-Path $_} | Select-Object -First 1
        if (!$exe) {throw 'No se encontró Brave'}
        $env:DALEPLAY_TEST_BRAVE=$exe
    }
    foreach ($vendor in $vendors) {
        $path = "Software\$vendor\NativeMessagingHosts\$id"
        $current = [Microsoft.Win32.Registry]::CurrentUser
        if ($current.OpenSubKey($path)) { throw 'Registro ya existente' }
        $key = $current.CreateSubKey($path, $true, [Microsoft.Win32.RegistryOptions]::Volatile)
        $registered += $path
        try { $key.SetValue('', $manifest) } finally { $key.Dispose() }
    }
    node tests/connector.cjs test $dir.FullName $id
    if ($LASTEXITCODE) { throw 'Falló la prueba local' }
} finally {
    if ($Brave) { $env:DALEPLAY_TEST_BRAVE=$null }
    foreach ($path in $registered) {
        $entry=$current.OpenSubKey($path)
        if (!$entry) {continue}
        $ours=$entry.GetValue('') -eq $manifest
        $entry.Dispose()
        if (!$ours) {throw 'El registro cambió durante la prueba.'}
        $current.DeleteSubKey($path, $false)
        if ($current.OpenSubKey($path)) { throw 'Registro temporal pendiente' }
    }
    Pop-Location
}
