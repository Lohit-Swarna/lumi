# Download Piper text-to-speech (rhasspy/piper 2023.11.14-2, MIT) for Windows x64 into
# src-tauri\binaries\piper-x86_64-pc-windows-msvc\ (see fetch-piper.sh for details and licences;
# espeak-ng inside the archive is GPL-3.0-or-later and shipped unmodified as a separate library).
#
# Usage: powershell -File scripts\fetch-piper.ps1 [-Target x86_64-pc-windows-msvc] [-Force]
param(
  [string]$Target = "x86_64-pc-windows-msvc",
  [string]$Out = "",
  [switch]$Force
)
$ErrorActionPreference = "Stop"
$Tag = "2023.11.14-2"
$Assets = @{ "x86_64-pc-windows-msvc" = @("piper_windows_amd64.zip", "f3c58906402b24f3a96d92145f58acba6d86c9b5db896d207f78dc80811efcea") }
if (-not $Assets.ContainsKey($Target)) { Write-Host "piper: no pinned Piper build for $Target; skipping"; exit 0 }
$Desktop = Split-Path -Parent $PSScriptRoot
if (-not $Out) { $Out = Join-Path $Desktop "src-tauri\binaries" }
$Asset, $Sha = $Assets[$Target]
$Dest = Join-Path $Out "piper-$Target"
$Stamp = Join-Path $Dest ".piper-build"
if (-not $Force -and (Test-Path $Stamp) -and ((Get-Content $Stamp -Raw).Trim() -eq "$Tag $Asset")) {
  Write-Host "piper: $Dest is up to date ($Tag)"; exit 0
}
$Work = Join-Path ([IO.Path]::GetTempPath()) ("piper-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $Work | Out-Null
try {
  $Zip = Join-Path $Work $Asset
  Write-Host "==> downloading $Asset ($Tag)"
  Invoke-WebRequest -Uri "https://github.com/rhasspy/piper/releases/download/$Tag/$Asset" -OutFile $Zip -UseBasicParsing
  $Got = (Get-FileHash -Algorithm SHA256 $Zip).Hash.ToLower()
  if ($Got -ne $Sha) { throw "checksum mismatch for ${Asset}: got $Got, want $Sha" }
  Expand-Archive -Path $Zip -DestinationPath (Join-Path $Work "x")
  if (Test-Path $Dest) { Remove-Item -Recurse -Force $Dest }
  New-Item -ItemType Directory -Force -Path $Out | Out-Null
  Move-Item (Join-Path $Work "x\piper") $Dest
  Remove-Item -Recurse -Force -ErrorAction SilentlyContinue (Join-Path $Dest "pkgconfig")
  @"
Piper (https://github.com/rhasspy/piper) - MIT licence.
espeak-ng (https://github.com/espeak-ng/espeak-ng) - GPL-3.0-or-later. Shipped unmodified as a
separate library used by Piper for pronunciation; source code is available from the project page.
onnxruntime (https://github.com/microsoft/onnxruntime) - MIT licence.
"@ | Set-Content (Join-Path $Dest "NOTICE.txt")
  "$Tag $Asset" | Set-Content $Stamp
  Write-Host "==> piper: $Dest"
} finally {
  Remove-Item -Recurse -Force $Work -ErrorAction SilentlyContinue
}
