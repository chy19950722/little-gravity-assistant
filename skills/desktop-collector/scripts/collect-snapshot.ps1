param(
    [string[]]$ExtraDirs = @(),
    [int]$MaxFilesPerSection = 15,
    [int]$RecentDays = 7
)

$ErrorActionPreference = "SilentlyContinue"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

$cutoff = (Get-Date).AddDays(-$RecentDays)

function Format-FileList {
    param([string]$Path, [int]$Limit, [switch]$OnlyRecent)
    if (-not (Test-Path $Path)) { return @("  (目录不存在: $Path)") }
    $items = Get-ChildItem -Path $Path -Force | Where-Object { $_.Name -notmatch '^desktop\.ini$|^~\$' }
    if ($OnlyRecent) {
        $items = $items | Where-Object { $_.LastWriteTime -ge $cutoff }
    }
    $items = $items | Sort-Object LastWriteTime -Descending | Select-Object -First $Limit
    if (-not $items) { return @("  (暂无符合条件的项目)") }
    return $items | ForEach-Object {
        $type = if ($_.PSIsContainer) { "[DIR ]" } else { "[FILE]" }
        $size = if ($_.PSIsContainer) { "-" } else { "{0:N1} KB" -f ($_.Length / 1KB) }
        "  $type $($_.LastWriteTime.ToString('yyyy-MM-dd HH:mm')) | $size | $($_.Name)"
    }
}

Write-Output "=== 桌面与工作台信息快照 ($(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')) ==="
Write-Output ""

Write-Output "## 1. 当前打开的桌面窗口 (Running GUI Windows)"
$windows = Get-Process | Where-Object { $_.MainWindowTitle -and $_.MainWindowTitle.Trim().Length -gt 0 } |
    Select-Object ProcessName, MainWindowTitle -Unique | Sort-Object ProcessName
if ($windows) {
    $windows | ForEach-Object { Write-Output "  - [$($_.ProcessName)] $($_.MainWindowTitle)" }
} else {
    Write-Output "  (未检测到带标题的窗口)"
}
Write-Output ""

$desktopPath = [Environment]::GetFolderPath("Desktop")
Write-Output "## 2. 桌面文件概览 ($desktopPath, 最近 $MaxFilesPerSection 项)"
Format-FileList -Path $desktopPath -Limit $MaxFilesPerSection | ForEach-Object { Write-Output $_ }
Write-Output ""

$downloadsPath = Join-Path $env:USERPROFILE "Downloads"
Write-Output "## 3. 下载目录近期文件 ($downloadsPath, 近 $RecentDays 天)"
Format-FileList -Path $downloadsPath -Limit $MaxFilesPerSection -OnlyRecent | ForEach-Object { Write-Output $_ }
Write-Output ""

$docsPath = [Environment]::GetFolderPath("MyDocuments")
Write-Output "## 4. 文档目录近期改动 ($docsPath, 近 $RecentDays 天)"
Format-FileList -Path $docsPath -Limit $MaxFilesPerSection -OnlyRecent | ForEach-Object { Write-Output $_ }

foreach ($dir in $ExtraDirs) {
    if ($dir -and (Test-Path $dir)) {
        Write-Output ""
        Write-Output "## 附加目录近期改动 ($dir, 近 $RecentDays 天)"
        Format-FileList -Path $dir -Limit $MaxFilesPerSection -OnlyRecent | ForEach-Object { Write-Output $_ }
    }
}
