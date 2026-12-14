param([switch]$WithWindows,[switch]$ForSubmission)
$ErrorActionPreference='Stop'
Push-Location (Split-Path $PSScriptRoot)
try {
    $version=(Get-Content desktop/tauri.conf.json -Raw | ConvertFrom-Json).version
    $mv=(Get-Content connector/manifest.json -Raw | ConvertFrom-Json).version
    if ($version.Split('-')[0] -ne $mv) {throw 'Versiones incoherentes'}
    if ($ForSubmission -and (!$WithWindows -or $env:DALEPLAY_CHROME_ID -cnotmatch '^[a-p]{32}$' -or $env:DALEPLAY_EDGE_ID -cnotmatch '^[a-p]{32}$' -or $env:DALEPLAY_CHROME_ID -eq $env:DALEPLAY_EDGE_ID)) {throw 'Faltan IDs de las tiendas o la app'}
    $out=(New-Item -ItemType Directory -Force -Path "target/packages-$version").FullName
    $tmp=(New-Item -ItemType Directory -Path ('target/package-'+[guid]::NewGuid().ToString('N'))).FullName
    $archives=@()
    function Write-DalePlayArchive($name,$folder) {
        $zip=Join-Path $out "$name.zip"
        $files=Get-ChildItem -LiteralPath $folder -File
        foreach($file in $files) {
            $data=[IO.File]::ReadAllBytes($file.FullName)
            foreach ($encoding in [Text.Encoding]::UTF8,[Text.Encoding]::Unicode) {
                $text=$encoding.GetString($data)
                if ($file.Extension -eq '.exe' -and $text.Contains('libunwind.dll')) {
                    throw 'La app o su conector requiere libunwind.dll. Recompila con enlace estático.'
                }
                if ($text -match '(?i)[a-z]:[\\/]+Users[\\/]+|/(Users|home)/[^/]+/' -or ($env:USERNAME -and $env:USERNAME.Length -ge 5 -and $text.Contains($env:USERNAME))) {
                    throw "Ruta o usuario local en $($file.Name)"
                }
            }
        }
        $stage=Join-Path $tmp "$name.zip"
        [IO.Compression.ZipFile]::CreateFromDirectory($folder,$stage)
        $check=[IO.Compression.ZipFile]::OpenRead($stage)
        try {
            if ($check.Entries.Count -ne $files.Count -or ($check.Entries | Where-Object {$_.FullName -notin $files.Name -or !$_.Length})) {throw 'Contenido ZIP incorrecto'}
        } finally { $check.Dispose() }
        Copy-Item -LiteralPath $stage -Destination $zip -Force
        Get-Item -LiteralPath $zip
    }
    foreach($channel in 'chrome','edge','firefox','local') {
        $folder=Join-Path $tmp $channel
        node scripts/connector.cjs $folder $channel
        if ($LASTEXITCODE) {throw 'Error al preparar el conector'}
        foreach($file in Get-ChildItem -LiteralPath $folder -Filter *.js) {
            node --check $file.FullName
            if ($LASTEXITCODE) {throw 'JavaScript inválido'}
        }
        $archives+=Write-DalePlayArchive "DalePlay-Connector-$mv-$channel" $folder
    }
    if ($WithWindows) {
        $folder=(New-Item -ItemType Directory -Path "$tmp/windows").FullName
        Copy-Item desktop/target/release/daleplay-desktop.exe "$folder/DalePlay.exe"
        if (Test-Path desktop/target/release/WebView2Loader.dll) {
            Copy-Item desktop/target/release/WebView2Loader.dll $folder
        } elseif ([Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes("$folder/DalePlay.exe")) -match 'WebView2Loader\.dll') {
            throw 'El ejecutable requiere WebView2Loader.dll y no se encontró en la carpeta de compilación.'
        }
        $archives+=Write-DalePlayArchive "DalePlay-$version-Windows-x64" $folder
    }
    $hashes=foreach ($zip in $archives) {
        (Get-FileHash -LiteralPath $zip.FullName).Hash.ToLower()+'  '+$zip.Name
    }
    $hashes | Set-Content -Encoding ascii -Path "$out/SHA256SUMS.txt"
    $hashes
    if ($ForSubmission) {
        $binary=[Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes("$folder/DalePlay.exe"))
        foreach ($id in $env:DALEPLAY_CHROME_ID,$env:DALEPLAY_EDGE_ID) {
            if (!$binary.Contains($id)) { throw 'Recompila con los identificadores oficiales' }
        }
    }
} finally {Pop-Location}
