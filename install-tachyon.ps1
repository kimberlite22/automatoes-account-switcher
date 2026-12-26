<#
.SYNOPSIS
Installs the unpacked Roblox Extended Account Switcher extension into Tachyon's extensions folder.
#>
param(
    [string]$ExtensionsDir = (Join-Path $env:LOCALAPPDATA 'Tachyon\extensions'),
    [string]$FolderName = 'roblox-account-switcher'
)
$ErrorActionPreference = 'Stop'

$sourceDir = $PSScriptRoot
$targetDir = Join-Path $ExtensionsDir $FolderName
New-Item -ItemType Directory -Path $targetDir -Force | Out-Null

$files = @('manifest.json', 'switcher-core.js', 'background.js', 'worker.js', 'content.js', 'styles.css')
foreach ($file in $files) {
    $src = Join-Path $sourceDir $file
    if (-not (Test-Path -LiteralPath $src -PathType Leaf)) {
        throw "Missing extension file: $src"
    }
    Copy-Item -LiteralPath $src -Destination (Join-Path $targetDir $file) -Force
}

Write-Host "Installed Roblox Extended Account Switcher to $targetDir"
Write-Host "Restart Tachyon (or open Extensions) to load it."
