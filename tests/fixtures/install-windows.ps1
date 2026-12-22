# Exercise per-user setup, upgrades, removal and the portable ZIP on a fresh runner.
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
    throw 'This test installs and uninstalls Rillo. Use a disposable GitHub runner.'
}
$target = Join-Path $env:LOCALAPPDATA 'Programs\Folio'
$shortcut = Join-Path ([Environment]::GetFolderPath('Programs')) 'Rillo.lnk'
$oldShortcut = Join-Path ([Environment]::GetFolderPath('Programs')) 'Folio.lnk'
$application = 'HKCU:\Software\Classes\Applications\Folio.exe'
$association = Join-Path $application 'shell\open\command'
foreach ($path in @($target, $shortcut, $oldShortcut, $application)) {
    if (Test-Path -LiteralPath $path) { throw "Expected a clean runner, found $path" }
}

function Invoke-FolioSetup([string] $File) {
    $result = Start-Process -FilePath $File -ArgumentList '/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART','/SP-' -Wait -PassThru
    if ($result.ExitCode -ne 0) { throw "$File exited with code $($result.ExitCode)" }
}

function Test-FolioBuild([string] $Folder) {
    $env:FOLIO_TEST_APP = $Folder
    npm run test:package
    if ($LASTEXITCODE -ne 0) { throw "Package tests failed in $Folder" }
}

$setup = (Get-Item release/files/*-Setup.exe).FullName
$exe = Join-Path $target 'Folio.exe'
Invoke-FolioSetup $setup
if (-not (Test-Path -LiteralPath $shortcut)) { throw 'Missing Start menu shortcut' }
if ((Get-Item -LiteralPath $exe).VersionInfo.ProductName -ne 'Rillo') { throw 'Unexpected app name' }
if ((Get-Item -LiteralPath $application).GetValue('FriendlyAppName') -ne 'Rillo') {
    throw 'Unexpected Open With name'
}
if ((Get-Item -LiteralPath $association).GetValue('') -ne ('"' + $exe + '" "%1"')) {
    throw 'Unexpected Open With command'
}
foreach ($file in @($setup, $exe)) {
    $signature = Get-AuthenticodeSignature -LiteralPath $file
    Write-Host "$file Authenticode status: $($signature.Status)"
    if ($signature.Status -notin @('Valid','NotSigned')) { throw 'Invalid Authenticode signature' }
}
# A previous release used this name for the same shortcut.
Copy-Item -LiteralPath $shortcut -Destination $oldShortcut
Invoke-FolioSetup $setup
if (Test-Path -LiteralPath $oldShortcut) { throw 'Duplicate shortcut after upgrade' }
if (-not (Test-Path -LiteralPath $shortcut)) { throw 'Upgrade lost the Start menu shortcut' }
Test-FolioBuild $target
$hash = (Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash
Invoke-FolioSetup (Join-Path $target 'unins000.exe')
foreach ($path in @($exe, $shortcut, $association)) {
    if (Test-Path -LiteralPath $path) { throw "Uninstall left $path behind" }
}

$portable = Join-Path $env:RUNNER_TEMP 'Portable app'
Expand-Archive -LiteralPath (Get-Item release/files/*.zip).FullName -DestinationPath $portable
if (-not (Test-Path -LiteralPath (Join-Path $portable 'Folio\INSTALL.txt'))) { throw 'Missing ZIP instructions' }
if ((Get-FileHash -LiteralPath (Join-Path $portable 'Folio\Folio.exe')).Hash -ne $hash) {
    throw 'The ZIP and installer contain different executables.'
}
Test-FolioBuild (Join-Path $portable 'Folio')
