# Solo maneja la ventana del navegador identificada por la URL de inicio de DalePlay.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
Add-Type -Namespace DalePlay -Name Window -MemberDefinition '
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern bool PostMessage(IntPtr h, uint message, int key, int flags);
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern IntPtr GetDlgItem(IntPtr h, int id);
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern bool IsWindowEnabled(IntPtr h);
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern IntPtr GetWindow(IntPtr h, uint cmd);
[System.Runtime.InteropServices.DllImport("user32.dll", CharSet=System.Runtime.InteropServices.CharSet.Unicode)]
public static extern IntPtr SendMessageTimeout(IntPtr h, uint msg, IntPtr w, string text, uint flags, uint timeout, out IntPtr result);'

$desc = [Windows.Automation.TreeScope]::Descendants
$ae = [Windows.Automation.AutomationElement]
function Find-Control($parent,$property,$value) {
    if ($parent) { $parent.FindFirst($desc,[Windows.Automation.PropertyCondition]::new($property,$value)) }
}
function Wait-Control([scriptblock]$query,$limit=3000) {
    $timer = [Diagnostics.Stopwatch]::StartNew()
    do {
        $result = & $query
        if ($result) { return $result }
        Start-Sleep -Milliseconds 100
    } while ($timer.ElapsedMilliseconds -lt $limit)
    throw "Tiempo agotado en $query"
}
function Get-ManagerDocument {
    $docs = $window.FindAll($desc,[Windows.Automation.PropertyCondition]::new($ae::ControlTypeProperty,[Windows.Automation.ControlType]::Document))
    foreach ($doc in $docs) {
        $value = $null
        if (!$doc.Current.IsOffscreen -and $doc.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$value) -and
            $value.Current.Value -match '^(chrome|brave|edge|vivaldi)://extensions/?$') { return $doc }
    }
}
function Find-BrowserWindow {
    $wins = $ae::RootElement.FindAll([Windows.Automation.TreeScope]::Children,
        [Windows.Automation.PropertyCondition]::new($ae::ClassNameProperty,'Chrome_WidgetWin_1'))
    foreach ($win in $wins) {
        try {
            if ((Get-Process -Id $win.Current.ProcessId).Path -ne [IO.Path]::GetFullPath($env:DALEPLAY_EXE)) { continue }
            $address = Find-Control $win $ae::AutomationIdProperty 'view_1012'
            if (!$address) { continue }
            $url = $address.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value
            if ($url -eq $env:DALEPLAY_MARK -or $url -eq ('http://' + $env:DALEPLAY_MARK)) { return $win }
        } catch { continue }
    }
}
function Get-DevSwitch {
    $wrapper = Find-Control (Get-ManagerDocument) $ae::AutomationIdProperty 'devMode'
    if (!$wrapper) { return }
    $pattern = $null
    if ($wrapper.TryGetCurrentPattern([Windows.Automation.TogglePattern]::Pattern,[ref]$pattern)) { return $pattern }
    $child = Find-Control $wrapper $ae::IsTogglePatternAvailableProperty $true
    if ($child) { return $child.GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern) }
}
function Invoke-ControlButton($button) {
    if (!$button.Current.IsEnabled -or $button.Current.IsOffscreen) { throw 'Control no disponible' }
    $button.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
}
function Get-DalePlayEntry {
    Find-Control (Get-ManagerDocument) $ae::NameProperty 'DalePlay Connector'
}

$window = Wait-Control { Find-BrowserWindow } 9000
$handle = [IntPtr]$window.Current.NativeWindowHandle
$bar = Find-Control $window $ae::AutomationIdProperty 'view_1012'
$bar.SetFocus()
$bar.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue($env:DALEPLAY_PAGE)
Start-Sleep -Milliseconds 240
$null = [DalePlay.Window]::PostMessage($handle,256,13,0)
$null = [DalePlay.Window]::PostMessage($handle,257,13,0)
try {
    $switch = Wait-Control { Get-DevSwitch } 1500
} catch {
    # Algunos navegadores crean el arbol de accesibilidad despues de la primera navegacion.
    $current = $bar.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value
    if ($current -notmatch '^(chrome|brave|edge|vivaldi)://extensions/?$') { throw }
    $bar.SetFocus()
    $bar.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue($env:DALEPLAY_PAGE)
    Start-Sleep -Milliseconds 240
    $null = [DalePlay.Window]::PostMessage($handle,256,13,0)
    $null = [DalePlay.Window]::PostMessage($handle,257,13,0)
    $switch = Wait-Control { Get-DevSwitch }
}
Start-Sleep -Milliseconds 350
if (Get-DalePlayEntry) { return 'existing' }
$changed = $false
try {
    if ($switch.Current.ToggleState -eq [Windows.Automation.ToggleState]::Off) {
        $switch.Toggle()
        $changed = $true
    }
    $load = Wait-Control {
        $entry = Find-Control (Get-ManagerDocument) $ae::AutomationIdProperty 'loadUnpacked'
        if ($entry -and !$entry.Current.IsOffscreen) {
            if ($entry.Current.ControlType -eq [Windows.Automation.ControlType]::Button) { return $entry }
            Find-Control $entry $ae::ControlTypeProperty ([Windows.Automation.ControlType]::Button)
        }
    }
    if (Find-Control $window $ae::ClassNameProperty '#32770') { throw 'Dialogo previo' }
    Invoke-ControlButton $load
    $dialog = Wait-Control { Find-Control $window $ae::ClassNameProperty '#32770' } 4500
    $hwnd = [IntPtr]$dialog.Current.NativeWindowHandle
    if ($hwnd -eq [IntPtr]::Zero -or [DalePlay.Window]::GetWindow($hwnd,4) -ne $handle) { throw 'Ventana incorrecta' }
    $field = Wait-Control {
        $edit = [DalePlay.Window]::GetDlgItem($hwnd,1152)
        if ($edit -ne [IntPtr]::Zero -and [DalePlay.Window]::IsWindowEnabled($edit)) { $edit }
    }
    $result = [IntPtr]::Zero
    $sent = [DalePlay.Window]::SendMessageTimeout($field,12,[IntPtr]::Zero,$env:DALEPLAY_DIR,2,1200,[ref]$result)
    if ($sent -eq [IntPtr]::Zero -or $result -eq [IntPtr]::Zero) { throw 'Ruta rechazada' }
    $ok = [DalePlay.Window]::GetDlgItem($hwnd,1)
    if (!$ok.ToInt64() -or [DalePlay.Window]::GetWindow($hwnd,4) -ne $handle) { throw 'Dialogo incorrecto' }
    $null = [DalePlay.Window]::PostMessage($ok,245,0,0)
    $null = Wait-Control { Get-DalePlayEntry } 5500
    # Al desactivar este modo Chromium inhabilita la extension local.
    $changed = $false
    'installed'
} finally {
    if ($changed -and [DalePlay.Window]::IsWindowEnabled($handle)) {
        $restore = Get-DevSwitch
        if ($restore -and $restore.Current.ToggleState -eq [Windows.Automation.ToggleState]::On) { $restore.Toggle() }
    }
}
