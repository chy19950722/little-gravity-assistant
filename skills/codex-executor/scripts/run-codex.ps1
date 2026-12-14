param(
    [Parameter(Mandatory = $true)]
    [string]$Prompt,

    [string]$WorkDir = (Get-Location).Path,

    [ValidateSet("read-only", "workspace-write", "danger-full-access")]
    [string]$Sandbox = "workspace-write",

    [string]$Model = "gpt-6.3-astra",

    [ValidateSet("", "low", "medium", "high", "xhigh", "max")]
    [string]$ReasoningEffort = "high",

    [switch]$SkipGitRepoCheck,

    [switch]$Ephemeral,

    [string]$OutputFile = ""
)

$ErrorActionPreference = "Stop"
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

$codexJs = Join-Path $env:APPDATA "npm\node_modules\@openai\codex\bin\codex.js"
$nodeExe = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $nodeExe -or -not (Test-Path $codexJs)) {
    Write-Error "未找到 node 或 @openai/codex，请确认已全局安装 @openai/codex。"
    exit 1
}

$resolvedDir = (Resolve-Path -Path $WorkDir).Path
$tempOut = if ($OutputFile) { $OutputFile } else { [System.IO.Path]::GetTempFileName() }

try {
    $argsList = @(
        $codexJs,
        "exec",
        "-C", $resolvedDir,
        "-s", $Sandbox,
        "-c", 'approval_policy="never"',
        "-o", $tempOut
    )
    if ($Model) { $argsList += @("-m", $Model) }
    if ($ReasoningEffort) { $argsList += @("-c", "model_reasoning_effort=`"$ReasoningEffort`"") }
    if ($SkipGitRepoCheck) { $argsList += "--skip-git-repo-check" }
    if ($Ephemeral) { $argsList += "--ephemeral" }
    $argsList += "-"

    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $nodeExe
    $psi.WorkingDirectory = $resolvedDir
    $psi.UseShellExecute = $false
    $psi.RedirectStandardInput = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.StandardOutputEncoding = [System.Text.Encoding]::UTF8
    $psi.StandardErrorEncoding = [System.Text.Encoding]::UTF8

    # Properly quote arguments for CreateProcess without cmd.exe mangling
    $psi.Arguments = ($argsList | ForEach-Object {
        if ($_ -match '[\s"]') {
            '"' + ($_ -replace '(\\*)"', '$1$1\"' -replace '(\\+)$', '$1$1') + '"'
        } else {
            $_
        }
    }) -join ' '

    $proc = New-Object System.Diagnostics.Process
    $proc.StartInfo = $psi
    [void]$proc.Start()

    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    $sw = New-Object System.IO.StreamWriter($proc.StandardInput.BaseStream, $utf8NoBom)
    $sw.Write($Prompt)
    $sw.Flush()
    $sw.Close()

    $stdoutTask = $proc.StandardOutput.ReadToEndAsync()
    $stderrTask = $proc.StandardError.ReadToEndAsync()
    $proc.WaitForExit()

    $outText = $stdoutTask.Result
    $errText = $stderrTask.Result
    if ($outText) { Write-Output $outText.TrimEnd() }
    if ($errText) { Write-Output $errText.TrimEnd() }

    if (-not $OutputFile -and (Test-Path $tempOut)) {
        $finalMsg = [System.IO.File]::ReadAllText($tempOut, [System.Text.Encoding]::UTF8)
        if ($finalMsg) {
            Write-Output ""
            Write-Output "=== CODEX_FINAL_MESSAGE ==="
            Write-Output $finalMsg.Trim()
        }
    }

    exit $proc.ExitCode
}
finally {
    if (-not $OutputFile -and (Test-Path $tempOut)) {
        Remove-Item $tempOut -Force -ErrorAction SilentlyContinue
    }
}
