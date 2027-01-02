# Build the Lumi engine (services/api) into a single-file Windows executable with
# PyInstaller and place it where Tauri expects the sidecar:
#   apps\desktop\src-tauri\binaries\lumi-api-<target-triple>.exe
#
# Usage: powershell -ExecutionPolicy Bypass -File scripts\build-sidecar.ps1 [-Target x86_64-pc-windows-msvc] [-Python py] [-NoStt] [-WithPyAV] [-ReuseVenv]
# See build-sidecar.sh for what the switches do.
# Untested in the Linux build container this was written in; exercised by ci/desktop-release.yml.
param(
  [string]$Target = "",
  [string]$Python = "python",
  [switch]$NoStt,
  [switch]$WithPyAV,
  [switch]$ReuseVenv
)
$ErrorActionPreference = "Stop"

$Desktop = Resolve-Path (Join-Path $PSScriptRoot "..")
$Root = Resolve-Path (Join-Path $Desktop "..\..")
$ApiSrc = Join-Path $Root "services\api"
$Build = Join-Path $Desktop ".sidecar-build"

if (-not $Target) {
  $Target = (rustc -vV | Select-String "^host: ").ToString().Substring(6).Trim()
}
Write-Host "==> building lumi-api for $Target (stt=$(-not $NoStt))"

New-Item -ItemType Directory -Force -Path $Build, (Join-Path $Desktop "src-tauri\binaries") | Out-Null

# Copy the backend sources so that pip never writes build artefacts into services\api.
$Src = Join-Path $Build "src"
if (Test-Path $Src) { Remove-Item -Recurse -Force $Src }
New-Item -ItemType Directory -Force -Path $Src | Out-Null
robocopy $ApiSrc $Src /E /XD __pycache__ tests data build .venv /XF *.pyc | Out-Null
if ($LASTEXITCODE -ge 8) { throw "robocopy failed ($LASTEXITCODE)" }

$Venv = Join-Path $Build "venv"
if (-not $ReuseVenv -and (Test-Path $Venv)) { Remove-Item -Recurse -Force $Venv }
if (-not (Test-Path (Join-Path $Venv "Scripts\python.exe"))) { & $Python -m venv $Venv }
$Vpy = Join-Path $Venv "Scripts\python.exe"

& $Vpy -m pip install --upgrade --quiet pip wheel
$Pkg = if ($NoStt) { $Src } else { "$Src[stt]" }
& $Vpy -m pip install --quiet $Pkg "alembic>=1.13" "trafilatura>=1.8" "pyinstaller>=6.10" "pyinstaller-hooks-contrib>=2024.8"
if ($LASTEXITCODE -ne 0) { throw "pip install failed" }

$PyiArgs = @(
  "--noconfirm", "--clean", "--onefile",
  "--name", "lumi-api",
  "--distpath", (Join-Path $Build "dist"), "--workpath", (Join-Path $Build "work"), "--specpath", $Build,
  "--additional-hooks-dir", (Join-Path $Desktop "sidecar\hooks"),
  "--collect-submodules", "uvicorn",
  "--hidden-import", "app.main",
  "--collect-data", "trafilatura", "--collect-data", "justext",
  "--collect-data", "playwright",
  "--exclude-module", "tkinter", "--exclude-module", "matplotlib", "--exclude-module", "IPython", "--exclude-module", "pytest"
)
# Product name and version in the file's properties: code signing (SignPath) signs only files that
# carry them, and Windows shows them under Properties > Details. The version comes from tauri.conf.json,
# which the release workflow sets from the tag before this script runs.
$Version = (Get-Content (Join-Path $Desktop "src-tauri\tauri.conf.json") -Raw | ConvertFrom-Json).version
$Nums = @([regex]::Matches($Version, '\d+') | Select-Object -First 4 | ForEach-Object { [int]$_.Value })
while ($Nums.Count -lt 4) { $Nums += 0 }
$Tuple = $Nums -join ", "
$VersionFile = Join-Path $Build "version-info.txt"
@"
VSVersionInfo(
  ffi=FixedFileInfo(filevers=($Tuple), prodvers=($Tuple), mask=0x3f, flags=0x0, OS=0x40004, fileType=0x1, subtype=0x0, date=(0, 0)),
  kids=[
    StringFileInfo([StringTable('040904B0', [
      StringStruct('CompanyName', 'Lumi'),
      StringStruct('FileDescription', 'Lumi engine'),
      StringStruct('FileVersion', '$Version'),
      StringStruct('InternalName', 'lumi-api'),
      StringStruct('LegalCopyright', 'Lumi contributors'),
      StringStruct('OriginalFilename', 'lumi-api.exe'),
      StringStruct('ProductName', 'Lumi'),
      StringStruct('ProductVersion', '$Version')])]),
    VarFileInfo([VarStruct('Translation', [1033, 1200])])
  ]
)
"@ | Set-Content -Path $VersionFile -Encoding ascii
$PyiArgs += @("--version-file", $VersionFile)

if (-not $NoStt) {
  $PyiArgs += @("--collect-all", "faster_whisper", "--collect-all", "ctranslate2", "--collect-data", "tokenizers")
  if (-not $WithPyAV) {
    # PyAV wheels bundle FFmpeg with GPL parts; the backend never decodes audio files.
    & $Vpy -m pip uninstall --quiet -y av
    $PyiArgs += @("--paths", (Join-Path $Desktop "sidecar\stubs"))
  }
}
& $Vpy -m PyInstaller @PyiArgs (Join-Path $Desktop "sidecar\entry.py")
if ($LASTEXITCODE -ne 0) { throw "PyInstaller failed" }

$Out = Join-Path $Desktop "src-tauri\binaries\lumi-api-$Target.exe"
Copy-Item (Join-Path $Build "dist\lumi-api.exe") $Out -Force

Write-Host "==> smoke test"
$env:MA_DATA_DIR = Join-Path $Build "check-data"
$env:MA_LLM_BACKEND = "fake"; $env:MA_STT_BACKEND = "fake"; $env:MA_TTS_BACKEND = "fake"
& $Out --check
if ($LASTEXITCODE -ne 0) { throw "sidecar --check failed" }
if (-not $NoStt) {
  & $Out --check-stt
  if ($LASTEXITCODE -ne 0) { throw "sidecar --check-stt failed" }
}
& $Vpy (Join-Path $Desktop "sidecar\smoke_test.py") $Out --port 8765
if ($LASTEXITCODE -ne 0) { throw "sidecar smoke test failed" }

Get-Item $Out | Select-Object FullName, Length
Write-Host "==> done: $Out"
