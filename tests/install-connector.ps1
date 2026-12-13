param([int]$seconds=10)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
$screen=[Windows.Forms.Screen]::AllScreens | Where-Object {-not $_.Primary} | Select-Object -First 1
if (!$screen) {throw 'Sin pantalla secundaria'}
$keys=@('Software\Google\Chrome\NativeMessagingHosts\app.daleplay.connector','Software\Chromium\NativeMessagingHosts\app.daleplay.connector')
$current=[Microsoft.Win32.Registry]::CurrentUser
foreach($key in $keys){ if ($current.OpenSubKey($key)) { throw 'Registro existente, se conserva.' } }
$dir=(New-Item -ItemType Directory -Path ('target/installed-'+[guid]::NewGuid().ToString('N'))).FullName
$profile=Join-Path $dir 'BrowserTests/Chrome'
$previous=$env:LOCALAPPDATA
$exe = (node -p "require('playwright').chromium.executablePath()")
$root=Join-Path $dir 'DalePlay/Connector'
$null=New-Item -ItemType Directory -Path $root
$null=New-Item -ItemType File -Path (Join-Path $root 'test-only')
$manifest=Join-Path $root 'native.json'
try {
    $env:LOCALAPPDATA=$dir
    $env:WEBVIEW2_USER_DATA_FOLDER=Join-Path $dir 'webview'
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--disable-gpu --disable-background-networking'
    & ./desktop/target/debug/daleplay-desktop.exe --check-install-connector
    if ($LASTEXITCODE) { throw 'Registro fallido' }
    $env:DALEPLAY_DIR=(Get-ChildItem -LiteralPath $root -Filter 'probe.js' -Recurse | Select-Object -First 1).DirectoryName
    $env:DALEPLAY_EXE=$exe
    $env:DALEPLAY_MARK='127.0.0.1:0/daleplay-test'
    $env:DALEPLAY_PAGE='chrome://extensions/'
    $x=$screen.WorkingArea.X+20
    $y=$screen.WorkingArea.Y+20
    $proc=Start-Process -FilePath $exe -ArgumentList @("--user-data-dir=`"$profile`"",'--no-first-run','--no-default-browser-check','--mute-audio','--disable-gpu','--disable-background-networking',"--window-position=$x,$y",'--window-size=960,700','about:blank') -PassThru -WindowStyle Normal
    try {
        Start-Sleep -Milliseconds 1500
        $proc.Refresh()
        $original=$proc.MainWindowHandle
        if (!$original.ToInt64()) {throw "Ventana ausente"}
        $job=Start-ThreadJob -ScriptBlock {
            param($path,$browserId)
            $script=Get-Content -LiteralPath $path -Raw
            & "$env:SystemRoot/System32/WindowsPowerShell/v1.0/powershell.exe" -NoProfile -NonInteractive -Command "& { $script } -OnlyProcess $browserId"
        } -ArgumentList (Resolve-Path desktop/src/install.ps1).Path,$proc.Id
        if (!(Wait-Job $job -Timeout $seconds)) { Stop-Job $job; throw 'Tiempo de instalación agotado' }
        $result=Receive-Job $job
        if ($result -ne 'installed'){ throw 'No se confirmó instalación' }
        $proc.Refresh()
        if ($proc.MainWindowHandle -ne $original) { throw "Cambio de ventana" }
        Start-Sleep -Milliseconds 400
    } finally {
        $proc.Refresh()
        if (!$proc.HasExited) { $null=$proc.CloseMainWindow(); if (!$proc.WaitForExit(2500)) { $proc.Kill() } }
    }
    node tests/installed.cjs $profile
    if ($LASTEXITCODE) {throw 'No se confirmó la persistencia'}
    Start-Sleep -Seconds 4
} finally {
    foreach ($key in $keys) {
        $item=$current.OpenSubKey($key)
        if ($item) {
            $owned=$item.GetValue('') -eq $manifest
            $item.Dispose()
            if ($owned) { $current.DeleteSubKey($key,$false) }
        }
    }
    $env:LOCALAPPDATA=$previous
}
