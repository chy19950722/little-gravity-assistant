$ErrorActionPreference = "Stop"
$petDir = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$electronExe = Join-Path $petDir "desktop-runtime\node_modules\electron\dist\electron.exe"
$electronMain = Join-Path $petDir "sidecars\pet_3d\electron_main.cjs"

if (Test-Path -LiteralPath $electronExe -PathType Leaf) {
  $previousMode = $env:ELECTRON_RUN_AS_NODE
  try {
    $env:ELECTRON_RUN_AS_NODE = $null
    Start-Process -FilePath $electronExe -ArgumentList "`"$electronMain`"" -WorkingDirectory $PSScriptRoot
  } finally {
    $env:ELECTRON_RUN_AS_NODE = $previousMode
  }
} else {
  $pythonw = Join-Path $petDir "pet-runtime\Scripts\pythonw.exe"
  $python = Join-Path $petDir "pet-runtime\Scripts\python.exe"
  $script = Join-Path $petDir "sidecars\pet_3d\pet_desktop.py"
  $exe = if (Test-Path -LiteralPath $pythonw) { $pythonw } else { $python }
  if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) {
    throw "Desktop runtime missing. Run install-runtime.ps1 from the repository root first."
  }
  Start-Process -FilePath $exe -ArgumentList "`"$script`"" -WorkingDirectory (Split-Path $script)
}
