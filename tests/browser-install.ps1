param(
    [ValidateSet('Brave','Chrome','Chromium','Edge','Opera','Opera-GX','Vivaldi')]
    [string]$Browser='Brave',
    [ValidateRange(5,30)][int]$Seconds=12
)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
$screen=[Windows.Forms.Screen]::AllScreens | Where-Object {-not $_.Primary} | Select-Object -First 1
if (!$screen -and $env:GITHUB_ACTIONS -eq 'true') { $screen=[Windows.Forms.Screen]::PrimaryScreen }
if (!$screen) {throw 'Sin pantalla secundaria'}
$relative = switch ($Browser) {
    Brave {'BraveSoftware/Brave-Browser/Application/brave.exe'}
    Edge {'Microsoft/Edge/Application/msedge.exe'}
    Chrome {'Google/Chrome/Application/chrome.exe'}
    Chromium {'Chromium/Application/chrome.exe'}
    Vivaldi {'Vivaldi/Application/vivaldi.exe'}
    default {
        $product=$Browser.Replace('-',' ')
        "Programs/$product/opera.exe"
        "$product/opera.exe"
    }
}
$exe=foreach ($base in $env:ProgramFiles,${env:ProgramFiles(x86)},$env:LOCALAPPDATA) {
    foreach ($file in $relative) {
        $path=Join-Path $base $file
        if (Test-Path -LiteralPath $path) { $path }
    }
}
$exe=$exe | Select-Object -First 1
if (!$exe) {throw "Navegador ausente $Browser"}
Write-Output "$Browser $((Get-Item $exe).VersionInfo.ProductVersion)"
$env:DALEPLAY_EXE=$exe
$scheme=$Browser.ToLower().Split('-')[0].Replace('chromium','chrome')
$env:DALEPLAY_PAGE="${scheme}://extensions/"
$dir=(New-Item -ItemType Directory -Path ('target/browser-install-'+[guid]::NewGuid().ToString('N'))).FullName
$profile=Join-Path $dir 'profile'
$env:DALEPLAY_DIR=Join-Path $dir 'extension'
node scripts/connector.cjs $env:DALEPLAY_DIR
if ($LASTEXITCODE) {throw 'Error de preparación'}
$x=$screen.WorkingArea.X+20
$y=$screen.WorkingArea.Y+20
foreach ($expected in 'installed','existing') {
    $proc=Start-Process -FilePath $exe -ArgumentList @("--user-data-dir=`"$profile`"",'--no-first-run','--no-default-browser-check','--mute-audio','--disable-gpu','--disable-background-networking','--force-renderer-accessibility',"--window-position=$x,$y",'--window-size=960,700','about:blank') -PassThru -WindowStyle Normal
    try {
        Start-Sleep -Seconds 2
        $proc.Refresh()
        $original=$proc.MainWindowHandle
        if (!$original.ToInt64()) {throw "Ventana ausente"}
        $job=Start-ThreadJob -ScriptBlock {
            param($path,$browserId)
            $script=Get-Content -LiteralPath $path -Raw
            & "$env:SystemRoot/System32/WindowsPowerShell/v1.0/powershell.exe" -NoProfile -NonInteractive -Command "& { $script } -OnlyProcess $browserId"
        } -ArgumentList (Resolve-Path desktop/src/install.ps1).Path,$proc.Id
        try {
            if (!(Wait-Job $job -Timeout $Seconds)) { throw 'Tiempo de instalación agotado' }
            $result=Receive-Job $job
            if ($result -ne $expected) {throw "No se confirmó $expected"}
        } finally { Remove-Job $job -Force }
        $proc.Refresh()
        if ($proc.MainWindowHandle -ne $original) { throw "Cambio de ventana" }
        Start-Sleep -Milliseconds 700
        Write-Output "PASS $expected"
    } finally {
        $proc.Refresh()
        if (!$proc.HasExited) { $null=$proc.CloseMainWindow(); if (!$proc.WaitForExit(2500)) { $proc.Kill() } }
    }
}
