---
name: codex-executor
description: >-
  Use when Antigravity (as commander) delegates coding, refactoring, file batch-processing,
  debugging, or repository execution tasks to the local Codex CLI executor.
---

# Codex Executor (Antigravity 指挥官 $\rightarrow$ Codex 执行者)

使用此技能通过本地已安装的 `codex` CLI 执行具体工程或文件任务。**Antigravity 负责理解意图、调研、拆解指令与验收；Codex 负责具体落地执行。**

## 为什么必须通过包装脚本调用

在 Windows 非交互环境下直接运行 `codex exec` 容易遇到两类坑：
1. stdin 管道未关闭会导致 `codex exec` 阻塞等待输入；
2. 中文长指令在 PowerShell / `cmd` 参数引号中容易被截断或乱码。

因此统一使用 [run-codex.ps1](./scripts/run-codex.ps1) 调用，它会把任务描述写入 UTF-8 临时文件并通过 stdin 传入，同时自动附带 `-c approval_policy="never"` 防止非交互审批卡死。

## 调用方法

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.gemini\config\plugins\personal-assistant\skills\codex-executor\scripts\run-codex.ps1" `
  -Prompt "你的清晰指令（含目标、约束、验证要求）" `
  -WorkDir "$PWD" `
  -Sandbox "workspace-write" `
  -SkipGitRepoCheck
```

### 常用参数选择

* `-Sandbox "read-only"`：只读分析、代码审查、方案评估（最安全）。
* `-Sandbox "workspace-write"`：在工作区内写代码、改文件、跑测试（默认）。
* `-SkipGitRepoCheck`：当 `-WorkDir` 不是 Git 仓库时必须加上。
* `-Ephemeral`：临时性一次性验证任务，不写入 Codex 本地会话历史。
* `-Model "<model>"`：默认使用 `gpt-6.3-astra`。
* `-ReasoningEffort "<effort>"`：默认使用 `high`（可选 `low` / `medium` / `high` / `xhigh` / `max`）。

## 指挥官协作标准流程

1. **派发前**：先梳理清楚上下文（文件路径、预期产出、验收命令），把口语化/语音指令翻译成结构化任务写进 `-Prompt`。
2. **派发中**：调用 `run-codex.ps1` 执行（预计耗时超过 10 秒时设置合理的 `NotificationTimeoutSeconds`，后台等待即可）。
3. **派发后验收**：不要直接盲信 Codex 输出，检查关键改动文件或运行测试确认无误后，再用自然、贴心的语言向用户汇报结果。
