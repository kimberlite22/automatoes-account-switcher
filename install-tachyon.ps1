<#
.SYNOPSIS
Installs the unpacked Automatoes Account Switcher extension into Tachyon's extensions folder.
#>
param(
    [string]$ExtensionsDir = (Join-Path $env:LOCALAPPDATA 'Tachyon\extensions'),
    [string]$FolderName = ''
)
$ErrorActionPreference = 'Stop'

if (-not $FolderName) {
    $legacyDir = Join-Path $ExtensionsDir 'roblox-account-switcher'
    $defaultDir = Join-Path $ExtensionsDir 'automatoes-account-switcher'
    if ((Test-Path -LiteralPath $legacyDir -PathType Container) -and -not (Test-Path -LiteralPath $defaultDir -PathType Container)) {
        $FolderName = 'roblox-account-switcher'
    } else {
        $FolderName = 'automatoes-account-switcher'
    }
}

$sourceDir = $PSScriptRoot
$targetDir = Join-Path $ExtensionsDir $FolderName
New-Item -ItemType Directory -Path $targetDir -Force | Out-Null

$files = @(
    'manifest.json',
    'switcher-core.js',
    'background.js',
    'worker.js',
    'content.js',
    'styles.css',
    'icons\icon-16.png',
    'icons\icon-32.png',
    'icons\icon-48.png',
    'icons\icon-128.png'
)
foreach ($file in $files) {
    $src = Join-Path $sourceDir $file
    if (-not (Test-Path -LiteralPath $src -PathType Leaf)) {
        throw "Missing extension file: $src"
    }
    $dest = Join-Path $targetDir $file
    $destParent = Split-Path -Parent $dest
    if (-not (Test-Path -LiteralPath $destParent -PathType Container)) {
        New-Item -ItemType Directory -Path $destParent -Force | Out-Null
    }
    Copy-Item -LiteralPath $src -Destination $dest -Force
}

Write-Host "Installed Automatoes Account Switcher to $targetDir"
Write-Host "Restart Tachyon (or open Extensions) to load it."
