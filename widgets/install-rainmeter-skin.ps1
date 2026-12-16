# Instala / enlaza la skin de Rainmeter en Documents\Rainmeter\Skins\AIUsage
$RootDir   = Split-Path $PSScriptRoot -Parent
$SourceDir = Join-Path $RootDir "rainmeter\AIUsage"
$SkinsDir  = Join-Path ([Environment]::GetFolderPath('MyDocuments')) "Rainmeter\Skins"
$TargetDir = Join-Path $SkinsDir "AIUsage"

New-Item -ItemType Directory -Path $SkinsDir -Force | Out-Null
if (Test-Path $TargetDir) {
  Remove-Item -Path $TargetDir -Recurse -Force
}
New-Item -ItemType Junction -Path $TargetDir -Target $SourceDir | Out-Null
Write-Host "Skin de Rainmeter enlazada en: $TargetDir -> $SourceDir"
