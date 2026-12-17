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
$env:DALEPLAY_MARK='127.0.0.1:0/daleplay-'+[guid]::NewGuid().ToString('N')
$env:DALEPLAY_TEST_PROFILE=$profile
node scripts/connector.cjs $env:DALEPLAY_DIR
if ($LASTEXITCODE) {throw 'Error de preparación'}
$x=$screen.WorkingArea.X+20
$y=$screen.WorkingArea.Y+20
$passes=if ($Browser -eq 'Opera-GX') { 'startup','installed','existing' } else { 'installed','existing' }
foreach ($expected in $passes) {
    $extra=if ($Browser -eq 'Edge') { '--force-device-scale-factor=0.75' } else { '--disable-background-mode' }
    $proc=Start-Process -FilePath $exe -ArgumentList @("--user-data-dir=`"$profile`"",$extra,'--no-first-run','--no-default-browser-check','--mute-audio','--disable-gpu','--disable-background-networking','--force-renderer-accessibility',"--window-position=$x,$y",'--window-size=1360,860','about:blank') -PassThru -WindowStyle Normal
    try {
        $timer=[Diagnostics.Stopwatch]::StartNew()
        do {
            Start-Sleep -Milliseconds 250
            $proc.Refresh()
            if ($env:GITHUB_ACTIONS -eq 'true' -and $proc.HasExited) {
                $child=Get-CimInstance Win32_Process -Filter "Name='$([IO.Path]::GetFileName($exe))'" |
                    Where-Object { $_.CommandLine.Contains($profile) -and $_.CommandLine -notmatch '--type=' } |
                    Select-Object -First 1
                if ($child) { $proc=Get-Process -Id $child.ProcessId }
            }
            $original=$proc.MainWindowHandle
        } until ($original.ToInt64() -or $timer.Elapsed.TotalSeconds -gt 12)
        if (!$original.ToInt64()) {throw "Ventana ausente"}
        if ($expected -eq 'startup') {
            Start-Sleep -Seconds 4
            continue
        }
        Start-Sleep -Milliseconds 1600
        if ($env:GITHUB_ACTIONS -eq 'true') {
            Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
            $ae=[Windows.Automation.AutomationElement]
            $win=$ae::FromHandle($original)
            Write-Output "Window $($win.Current.ClassName)"
            $win.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition) |
                Where-Object { $_.Current.ControlType.ProgrammaticName -match 'Edit|TabItem' -or $_.Current.Name -match '^New tab' } |
                Select-Object -First 12 | ForEach-Object { Write-Output "UI $($_.Current.ClassName) $($_.Current.AutomationId)" }
        }
        $job=Start-ThreadJob -ScriptBlock {
            param($path,$browserId)
            $script=Get-Content -LiteralPath $path -Raw
            & "$env:SystemRoot/System32/WindowsPowerShell/v1.0/powershell.exe" -NoProfile -NonInteractive -Command "& { $script } -OnlyProcess $browserId"
        } -ArgumentList (Resolve-Path desktop/src/install.ps1).Path,$proc.Id
        try {
            if (!(Wait-Job $job -Timeout $Seconds)) { throw 'Tiempo de instalación agotado' }
            $result=Receive-Job $job
            if ($result -ne $expected) {throw "Se esperaba $expected y se obtuvo $result"}
        } finally { Remove-Job $job -Force }
        $proc.Refresh()
        if ($proc.MainWindowHandle -ne $original) { throw "Cambio de ventana" }
        if ($expected -eq 'installed') {
            # Wait for Chromium to persist our precise local ID before closing the test profile.
            $timer=[Diagnostics.Stopwatch]::StartNew()
            do {
                Start-Sleep -Milliseconds 300
                $saved=foreach ($file in 'Default/Preferences','Default/Secure Preferences','Preferences','Secure Preferences') {
                    $pref=Join-Path $profile $file
                    if (Test-Path -LiteralPath $pref) {
                        try {
                            $entry=(Get-Content -LiteralPath $pref -Raw | ConvertFrom-Json -AsHashtable).extensions.settings.bohoekagghnhfppfkiffjnehlogbdjek
                            if ($entry.path -eq $env:DALEPLAY_DIR) { $true }
                        } catch { continue }
                    }
                }
            } until ($saved -or $timer.Elapsed.TotalSeconds -ge 6)
            if ($saved) { Write-Output 'PASS ID y carpeta en el perfil' }
        }
        Write-Output "PASS $expected"
    } catch {
        if ($env:GITHUB_ACTIONS -eq 'true' -and $win) {
            $win.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition) |
                Where-Object { $_.Current.Name -match 'developer|unpacked|new tab|menu|extension|DalePlay|welcome|accept|continue|skip|start|agree' -or $_.Current.ControlType.ProgrammaticName -match 'Document|CheckBox' -or ($_.GetCurrentPropertyValue($ae::IsTogglePatternAvailableProperty)) } |
                Select-Object -First 40 | ForEach-Object { Write-Output "UI $($_.Current.ControlType.ProgrammaticName) $($_.GetCurrentPropertyValue($ae::AriaPropertiesProperty)) $($_.Current.ClassName) $($_.Current.AutomationId) $($_.Current.Name.Substring(0,[Math]::Min(40,$_.Current.Name.Length)))" }
        }
        throw
    } finally {
        $proc.Refresh()
        if (!$proc.HasExited) { $null=$proc.CloseMainWindow(); if (!$proc.WaitForExit(5500)) { $proc.Kill() } }
    }
}
