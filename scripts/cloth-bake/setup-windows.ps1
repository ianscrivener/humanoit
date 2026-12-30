# For source checkouts. The portable distribution has its own launcher.
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') {
    throw 'Use this setup on Windows.'
}
& node.exe (Join-Path $PSScriptRoot '..\..\companion\windows\setup.mjs')
if ($LASTEXITCODE -ne 0) {
    throw 'Windows cloth setup failed. Review the errors above.'
}
