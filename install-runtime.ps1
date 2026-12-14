# Windows PowerShell 5.1 or PowerShell 7. Run from a local checkout.
[CmdletBinding()]
param(
    [switch]$UseChinaMirror,
    [switch]$InstallPlugin
)

$ErrorActionPreference = 'Stop'
$runtime = Join-Path $PSScriptRoot 'desktop-runtime'
$electron = Join-Path $runtime 'node_modules\electron\dist\electron.exe'
$plugin = Join-Path $env:USERPROFILE '.gemini\config\plugins\personal-assistant'

if ($InstallPlugin -and (Test-Path -LiteralPath $plugin)) {
    throw "Plugin already exists at $plugin. Back it up and move it aside before installing."
}

$node = (Get-Command node.exe).Source
$npm = (Get-Command npm.cmd).Source
if ([version](& $node -p 'process.versions.node') -lt [version]'22.12.0') {
    throw 'Node.js 22.12.0 or newer is required.'
}

$previousMirror = $env:ELECTRON_MIRROR
Push-Location -LiteralPath $runtime
try {
    $npmArgs = @('install')
    if ($UseChinaMirror) {
        $env:ELECTRON_MIRROR = 'https://npmmirror.com/mirrors/electron/'
        $npmArgs += '--registry=https://registry.npmmirror.com'
    }
    & $npm @npmArgs
    if ($LASTEXITCODE -ne 0) { throw "npm install failed ($LASTEXITCODE)." }

    # Some Electron versions defer binary installation until first use.
    if (-not (Test-Path -LiteralPath $electron -PathType Leaf)) {
        & $node '.\node_modules\electron\install.js'
        if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $electron -PathType Leaf)) {
            throw 'Electron binary installation failed. Check the download settings and retry.'
        }
    }
} finally {
    $env:ELECTRON_MIRROR = $previousMirror
    Pop-Location
}

Write-Host 'Desktop ready. Run .\sidecars\pet_3d\launch-pet.ps1 from the repository root.'
if (-not $InstallPlugin) { return }

# Stage only the published plugin files. Share the runtime without copying node_modules.
$parent = Split-Path -Parent $plugin
$stage = Join-Path $parent ('.little-gravity-' + [guid]::NewGuid().ToString('N'))
$files = @(
    'plugin.json', 'LICENSE', 'assets\mascot.jpg', 'rules\AGENTS.md',
    'skills\codex-executor\scripts\run-codex.ps1',
    'skills\desktop-collector\scripts\collect-snapshot.ps1',
    'sidecars\pet_3d\electron_main.cjs', 'sidecars\pet_3d\electron_preload.cjs',
    'sidecars\pet_3d\index.html', 'sidecars\pet_3d\styles.css',
    'sidecars\pet_3d\launch-pet.ps1', 'sidecars\pet_3d\main.mjs',
    'sidecars\pet_3d\package.json', 'sidecars\pet_3d\sidecar.json',
    'sidecars\pet_3d\pet.bundle.js', 'sidecars\pet_3d\pet_desktop.py'
)
$skills = @(
    'clipboard-secretary', 'codex-executor', 'desktop-collector', 'focus-pomodoro',
    'morning-briefing', 'notebook-sync', 'personal-memory', 'pet-launcher'
)
foreach ($skill in $skills) { $files += "skills\$skill\SKILL.md" }
foreach ($file in $files) {
    $source = Join-Path $PSScriptRoot $file
    if (-not (Test-Path -LiteralPath $source -PathType Leaf)) { throw "Missing plugin file: $file" }
}
foreach ($file in $files) {
    $dest = Join-Path $stage $file
    [void][IO.Directory]::CreateDirectory((Split-Path -Parent $dest))
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot $file) -Destination $dest
}
New-Item -ItemType Junction -Path (Join-Path $stage 'desktop-runtime') -Target $runtime | Out-Null
[IO.Directory]::Move($stage, $plugin)
Write-Host "Plugin installed at $plugin. Keep this checkout in place and restart Antigravity."
