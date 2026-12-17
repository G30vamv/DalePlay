# Si hay varias ventanas, solo se usa la que el usuario active.
param([int]$OnlyProcess = 0)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
Add-Type -Namespace DalePlay -Name Window -MemberDefinition '
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern IntPtr GetForegroundWindow();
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
    throw ("Tiempo agotado en " + ($query.ToString().Trim() -replace "\s+", " "))
}
function Get-ManagerDocument {
    $docs = $window.FindAll($desc,[Windows.Automation.PropertyCondition]::new($ae::ControlTypeProperty,[Windows.Automation.ControlType]::Document))
    foreach ($doc in $docs) {
        $value = $null
        if (!$doc.Current.IsOffscreen -and $doc.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$value) -and
            $value.Current.Value -match '^(chrome|brave|edge|vivaldi|opera)://extensions/?$') { return $doc }
    }
}
function Get-AddressBar($win) {
    if ($env:DALEPLAY_PAGE -eq 'vivaldi://extensions/') {
        return Find-Control $win $ae::AutomationIdProperty 'urlFieldInput'
    }
    if ($env:DALEPLAY_PAGE -eq 'opera://extensions/') {
        return Find-Control $win $ae::ClassNameProperty 'AddressTextfieldView'
    }
    $address = Find-Control $win $ae::ClassNameProperty 'OmniboxViewViews'
    if ($address) { return $address }
    Find-Control $win $ae::AutomationIdProperty 'view_1012'
}
function Find-BrowserWindow([switch]$Marker) {
    $wins = $ae::RootElement.FindAll([Windows.Automation.TreeScope]::Children,
        [Windows.Automation.PropertyCondition]::new($ae::ClassNameProperty,'Chrome_WidgetWin_1'))
    foreach ($win in $wins) {
        try {
            if ($OnlyProcess -and $win.Current.ProcessId -ne $OnlyProcess) { continue }
            if ((Get-Process -Id $win.Current.ProcessId).Path -ne [IO.Path]::GetFullPath($env:DALEPLAY_EXE)) { continue }
            $address = Get-AddressBar $win
            if (!$address) { continue }
            if (!$Marker) { $win; continue }
            $url = $address.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value
            if ($url -eq $env:DALEPLAY_MARK -or $url -eq ('http://' + $env:DALEPLAY_MARK)) { return $win }
        } catch { continue }
    }
}
function Get-DevSwitch {
    $doc = Get-ManagerDocument
    $wrapper = Find-Control $doc $ae::AutomationIdProperty 'devMode'
    if (!$wrapper -and $env:DALEPLAY_PAGE -eq 'edge://extensions/') {
        $wrapper = Find-Control $doc $ae::AutomationIdProperty 'dev-switch'
    }
    if (!$wrapper -and $env:DALEPLAY_PAGE -ne 'edge://extensions/') {
        foreach ($label in 'Developer mode','Modo de desarrollador') {
            $wrapper = Find-Control (Get-ManagerDocument) $ae::NameProperty $label
            if ($wrapper) { break }
        }
    }
    if (!$wrapper -and $doc -and $env:DALEPLAY_PAGE -eq 'edge://extensions/' -and !$script:menuOpened) {
        foreach ($label in 'Extensions menu','Menú de extensiones') {
            $menu = Find-Control (Get-ManagerDocument) $ae::NameProperty $label
            if ($menu -and !$menu.Current.IsOffscreen -and $menu.Current.ControlType -eq [Windows.Automation.ControlType]::Button) {
                Invoke-ControlButton $menu
                $script:menuOpened = $true
                break
            }
        }
    }
    if (!$wrapper) { return }
    $pattern = $null
    if ($wrapper.TryGetCurrentPattern([Windows.Automation.TogglePattern]::Pattern,[ref]$pattern)) { return $pattern }
    $child = Find-Control $wrapper $ae::IsTogglePatternAvailableProperty $true
    if ($child) { return $child.GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern) }
    if ($wrapper.Current.AutomationId -eq 'dev-switch') {
        $aria = $wrapper.GetCurrentPropertyValue($ae::AriaPropertiesProperty)
        if ($aria -match '(?:^|;)(?:checked|pressed)=(true|false)(?:;|$)') {
            $state = if ($Matches[1] -eq 'true') { 'On' } else { 'Off' }
            $adapter = [pscustomobject]@{ Button=$wrapper; Current=@{ToggleState=$state} }
            $adapter | Add-Member ScriptMethod Toggle { Invoke-ControlButton $this.Button }
            return $adapter
        }
    }
}
function Invoke-ControlButton($button) {
    if (!$button.Current.IsEnabled -or $button.Current.IsOffscreen) { throw 'Control no disponible' }
    $button.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
}
function Get-OwnedDialog {
    $child = Find-Control $window $ae::ClassNameProperty '#32770'
    if ($child) { return $child }
    $dialogs = $ae::RootElement.FindAll([Windows.Automation.TreeScope]::Children,
        [Windows.Automation.PropertyCondition]::new($ae::ClassNameProperty,'#32770'))
    foreach ($item in $dialogs) {
        if ([DalePlay.Window]::GetWindow([IntPtr]$item.Current.NativeWindowHandle,4) -eq $handle) { return $item }
    }
}
function Get-DalePlayEntry {
    Find-Control (Get-ManagerDocument) $ae::NameProperty 'DalePlay Connector'
}

$tabClass = if ($env:DALEPLAY_PAGE -eq 'brave://extensions/') { 'BraveTab' } elseif ($env:DALEPLAY_PAGE -eq 'edge://extensions/') { 'EdgeTab' } else { 'Tab' }
function Get-BrowserTabs {
    if ($env:DALEPLAY_PAGE -eq 'vivaldi://extensions/') {
        return $window.FindAll($desc,[Windows.Automation.PropertyCondition]::new($ae::ControlTypeProperty,[Windows.Automation.ControlType]::TabItem)) |
            Where-Object { $_.Current.AutomationId -match '^tab-\d+$' }
    }
    return $window.FindAll($desc,[Windows.Automation.PropertyCondition]::new($ae::ClassNameProperty,$tabClass))
}
function Get-TabIds {
    foreach ($tab in (Get-BrowserTabs)) { Get-TabIdentity $tab }
}
function Get-TabIdentity($tab) {
    $tab.GetRuntimeId() -join '-'
}

$windows = @(Find-BrowserWindow)
if ($windows.Count -gt 1) {
    $timer = [Diagnostics.Stopwatch]::StartNew()
    do {
        $active = [DalePlay.Window]::GetForegroundWindow().ToInt64()
        $focused = $windows | Where-Object { $_.Current.NativeWindowHandle -eq $active }
        if ($focused) { break }
        Start-Sleep -Milliseconds 100
    } while ($timer.ElapsedMilliseconds -lt 6000)
    if (!$focused) { return 'ambiguous' }
    $window = $focused
} else { $window = $windows[0] }
if ($window) {
    $pattern = $window.GetCurrentPattern([Windows.Automation.WindowPattern]::Pattern)
    if ($pattern.Current.WindowVisualState -eq [Windows.Automation.WindowVisualState]::Minimized) {
        $pattern.SetWindowVisualState([Windows.Automation.WindowVisualState]::Normal)
    }
    $gx = $env:DALEPLAY_PAGE -eq 'opera://extensions/' -and (Find-Control $window $ae::ClassNameProperty 'GxAddTabButton')
    if ($gx) {
        # GX may reuse Speed Dial instead of exposing a new selected UIA tab.
        # Only navigate after seeing our unique marker in the chosen window.
        if ($windows.Count -ne 1) { return 'ambiguous' }
        $argsForTab = "http://$env:DALEPLAY_MARK"
        if ($OnlyProcess) {
            if (!$env:DALEPLAY_TEST_PROFILE) { throw 'Sin perfil aislado' }
            $argsForTab = '--user-data-dir="' + $env:DALEPLAY_TEST_PROFILE + '" ' + $argsForTab
        }
        $null = [Diagnostics.Process]::Start($env:DALEPLAY_EXE, $argsForTab)
        $target = Wait-Control { Find-BrowserWindow -Marker } 6500
        if ($target.Current.NativeWindowHandle -ne $window.Current.NativeWindowHandle) { throw 'Ventana incorrecta' }
        $window = $target
    } else {
        $newTab = Find-Control $window $ae::ClassNameProperty 'TabStripControlButton'
        if (!$newTab) { $newTab = Find-Control $window $ae::ClassNameProperty 'BraveNewTabButton' }
        if (!$newTab) { $newTab = Find-Control $window $ae::ClassNameProperty 'NewTabButton' }
        if (!$newTab) { $newTab = Find-Control $window $ae::ClassNameProperty 'EdgeNewTabButton' }
        if ($env:DALEPLAY_PAGE -eq 'opera://extensions/') {
            $newTab = Find-Control $window $ae::ClassNameProperty 'AddTabButton'
            $tabClass = 'TabView'
        }
        if ($env:DALEPLAY_PAGE -eq 'vivaldi://extensions/') {
            foreach ($label in 'New Tab','Nueva pestaña') {
                $newTab = Find-Control $window $ae::NameProperty $label
                if ($newTab -and $newTab.Current.ControlType -eq [Windows.Automation.ControlType]::Button) { break }
                $newTab = $null
            }
        }
        $old = @(Get-TabIds)
        if (!$newTab -or !$old.Count) { throw 'No se encontro la barra de pestanas' }
        Invoke-ControlButton $newTab
        $created = Wait-Control {
            $ids = @(Get-TabIds)
            if ($ids.Count -ne $old.Count+1 -and $env:DALEPLAY_PAGE -ne 'opera://extensions/') { return }
            foreach ($selected in (Get-BrowserTabs)) {
                if ((Get-TabIdentity $selected) -notin $old -and
                    $selected.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern).Current.IsSelected) { return $selected }
            }
        }
    }
} else {
    if ($OnlyProcess) { throw 'No se reutilizo la ventana' }
    $null = [Diagnostics.Process]::Start($env:DALEPLAY_EXE, "--force-renderer-accessibility http://$env:DALEPLAY_MARK")
    $window = Wait-Control { Find-BrowserWindow -Marker } 9000
}
$handle = [IntPtr]$window.Current.NativeWindowHandle
$bar = Get-AddressBar $window
$bar.SetFocus()
Start-Sleep -Milliseconds 300
if ($created -and !$created.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern).Current.IsSelected) { throw 'Cambio de pestana' }
if ($env:DALEPLAY_PAGE -eq 'opera://extensions/') {
    if (!$created -and $bar.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value -notin @($env:DALEPLAY_MARK, "http://$env:DALEPLAY_MARK")) { throw 'Cambio de pestana' }
    if (!$bar.Current.HasKeyboardFocus) { throw 'Activa la barra de Opera' }
    foreach ($letter in $env:DALEPLAY_PAGE.ToCharArray()) {
        if (![DalePlay.Window]::PostMessage($handle,258,[int]$letter,1)) { throw 'No se pudo introducir la direccion' }
    }
    Start-Sleep -Milliseconds 300
    if ($bar.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value -ne $env:DALEPLAY_PAGE) {
        throw 'Opera no acepto la direccion'
    }
} else {
    $bar.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue($env:DALEPLAY_PAGE)
}
Start-Sleep -Milliseconds 240
$null = [DalePlay.Window]::PostMessage($handle,256,13,0)
$null = [DalePlay.Window]::PostMessage($handle,257,13,0)
try {
    $switch = Wait-Control { Get-DevSwitch } 2500
} catch {
    # Algunos navegadores crean el arbol de accesibilidad despues de la primera navegacion.
    $current = $bar.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value
    if ($current -notmatch '^(chrome|brave|edge|vivaldi|opera)://extensions/?$') { throw }
    $bar.SetFocus()
    $script:menuOpened = $false
    $bar.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue($env:DALEPLAY_PAGE)
    Start-Sleep -Milliseconds 240
    $null = [DalePlay.Window]::PostMessage($handle,256,13,0)
    $null = [DalePlay.Window]::PostMessage($handle,257,13,0)
    $switch = Wait-Control { Get-DevSwitch }
}
Start-Sleep -Milliseconds 800
if (Get-DalePlayEntry) { return 'existing' }
$changed = $false
try {
    if ($switch.Current.ToggleState -eq [Windows.Automation.ToggleState]::Off) {
        $switch.Toggle()
        $changed = $true
    }
    if ($env:DALEPLAY_PAGE -eq 'edge://extensions/' -and $script:menuOpened) {
        $menu = Find-Control (Get-ManagerDocument) $ae::NameProperty 'Extensions menu'
        if ($menu -and !$menu.Current.IsOffscreen) { Invoke-ControlButton $menu }
    }
    $load = Wait-Control {
        $entry = Find-Control (Get-ManagerDocument) $ae::AutomationIdProperty 'loadUnpacked'
        if (!$entry) {
            foreach ($label in 'Load unpacked','Cargar descomprimida','Cargar extensión sin empaquetar') {
                $entry = Find-Control (Get-ManagerDocument) $ae::NameProperty $label
                if ($entry) { break }
            }
        }
        if ($entry -and !$entry.Current.IsOffscreen) {
            if ($entry.Current.ControlType -eq [Windows.Automation.ControlType]::Button) { return $entry }
            Find-Control $entry $ae::ControlTypeProperty ([Windows.Automation.ControlType]::Button)
        }
    }
    if (Get-OwnedDialog) { throw 'Dialogo previo' }
    Invoke-ControlButton $load
    $dialog = Wait-Control { Get-OwnedDialog } 6500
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