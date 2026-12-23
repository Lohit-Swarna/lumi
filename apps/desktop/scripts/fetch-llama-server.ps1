# Download the pinned llama.cpp release (ggml-org/llama.cpp, MIT) for Windows and place its llama-server
# where the Tauri app bundles it:
#
#   apps\desktop\src-tauri\binaries\llama-server-x86_64-pc-windows-msvc.exe   the Tauri `externalBin` sidecar
#   apps\desktop\src-tauri\binaries\llama-libs-x86_64-pc-windows-msvc\        its DLLs (+ LICENSE)
#
# The desktop app passes MA_LLAMA_SERVER_BINARY (the bundled exe) and MA_LLAMA_LIB_DIR (the bundled DLL
# folder) to the backend, which runs llama-server from that folder (ggml loads its CPU/GPU backend DLLs
# from the executable's folder or the working directory) and adds it to PATH.
#
# Usage: scripts\fetch-llama-server.ps1 [-Variant cpu|vulkan] [-Out <dir>] [-Force]
#   -Variant  cpu (default) or vulkan (GPU acceleration on most AMD/NVIDIA/Intel GPUs; falls back to
#             the CPU when no Vulkan driver is present)
#
# Every archive is checked against the SHA-256 pinned below before anything is extracted.
[CmdletBinding()]
param(
  [ValidateSet("cpu", "vulkan")] [string] $Variant = "cpu",
  [string] $Target = "x86_64-pc-windows-msvc",
  [string] $Out = "",
  [switch] $Force
)
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$LlamaTag = "b13000"
$BaseUrl = if ($env:LLAMA_RELEASE_BASE) { $env:LLAMA_RELEASE_BASE } else { "https://github.com/ggml-org/llama.cpp/releases/download" }
# SHA-256 of the release assets of $LlamaTag (recorded from the GitHub release on 2026-12-23).
$Pinned = @{
  "llama-b13000-bin-win-cpu-x64.zip"    = "1aede794052099e77726f36176073ed263c1dd266462ca65d677483db0d59555"
  "llama-b13000-bin-win-vulkan-x64.zip" = "4e78b39b8816fff9458b1ace49026b6a282512b73c6d813f4a2e7a95c0aba32b"
}

if ($Target -ne "x86_64-pc-windows-msvc") {
  throw "This script fetches the Windows build only; use fetch-llama-server.sh for $Target"
}
$Desktop = Split-Path -Parent $PSScriptRoot
if (-not $Out) { $Out = Join-Path $Desktop "src-tauri\binaries" }
$Asset = "llama-$LlamaTag-bin-win-$Variant-x64.zip"
$Sidecar = Join-Path $Out "llama-server-$Target.exe"
$Libs = Join-Path $Out "llama-libs-$Target"
$Stamp = Join-Path $Libs ".llama-build"

if (-not $Force -and (Test-Path $Sidecar) -and (Test-Path $Stamp) -and ((Get-Content $Stamp -Raw).Trim() -eq $Asset)) {
  Write-Host "llama-server $LlamaTag ($Asset) is already in place: $Sidecar"
  exit 0
}

$Work = Join-Path ([System.IO.Path]::GetTempPath()) ("llama-fetch-" + [System.Guid]::NewGuid().ToString("N"))
$Download = Join-Path $Work "download"
$Extract = Join-Path $Work "extract"
New-Item -ItemType Directory -Force -Path $Download, $Extract | Out-Null
try {
  $Archive = Join-Path $Download $Asset
  Write-Host "downloading $Asset ..."
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  Invoke-WebRequest -Uri "$BaseUrl/$LlamaTag/$Asset" -OutFile $Archive -UseBasicParsing

  $Actual = (Get-FileHash -Algorithm SHA256 -Path $Archive).Hash.ToLowerInvariant()
  $Expected = $Pinned[$Asset]
  if ($Expected) {
    if ($Actual -ne $Expected) { throw "SHA-256 mismatch for ${Asset}: expected $Expected, got $Actual" }
    Write-Host "SHA-256 verified ($Actual)"
  } else {
    Write-Warning "no pinned SHA-256 for ${Asset}; got $Actual"
  }

  Expand-Archive -Path $Archive -DestinationPath $Extract -Force
  $Server = Get-ChildItem -Path $Extract -Recurse -Filter "llama-server.exe" | Select-Object -First 1
  if (-not $Server) { throw "llama-server.exe not found in $Asset" }
  $SrcDir = $Server.DirectoryName

  New-Item -ItemType Directory -Force -Path $Out | Out-Null
  if (Test-Path $Libs) { Remove-Item -Recurse -Force $Libs }
  New-Item -ItemType Directory -Force -Path $Libs | Out-Null
  Copy-Item -Force $Server.FullName $Sidecar
  Get-ChildItem -Path $SrcDir -Filter "*.dll" | ForEach-Object { Copy-Item -Force $_.FullName $Libs }
  foreach ($doc in @("LICENSE", "LICENSE.txt", "licenses")) {
    $p = Join-Path $SrcDir $doc
    if (Test-Path $p) { Copy-Item -Recurse -Force $p $Libs }
  }
  if (-not (Test-Path (Join-Path $Libs "LICENSE")) -and -not (Test-Path (Join-Path $Libs "LICENSE.txt"))) {
    try {
      Invoke-WebRequest -Uri "https://raw.githubusercontent.com/ggml-org/llama.cpp/$LlamaTag/LICENSE" `
        -OutFile (Join-Path $Libs "LICENSE") -UseBasicParsing
    } catch { Write-Warning "could not fetch the llama.cpp LICENSE file" }
  }
  Set-Content -Path $Stamp -Value $Asset -NoNewline

  # check that it runs (from the library folder, where it finds its DLLs)
  Push-Location $Libs
  try {
    $env:PATH = "$Libs;$env:PATH"
    $Version = & $Sidecar --version 2>&1 | Select-String -Pattern "version" | Select-Object -First 1
    if ($Version) { Write-Host "runs: $Version" } else { Write-Warning "$Sidecar did not report a version" }
  } catch {
    Write-Warning "$Sidecar did not run on this machine: $_"
  } finally {
    Pop-Location
  }

  $Count = (Get-ChildItem -Path $Libs -Filter "*.dll").Count
  Write-Host "sidecar:   $Sidecar"
  Write-Host "libraries: $Libs ($Count DLLs)"
} finally {
  Remove-Item -Recurse -Force $Work -ErrorAction SilentlyContinue
}
