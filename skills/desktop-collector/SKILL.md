---
name: desktop-collector
description: >-
  Use when the user asks to collect, scan, or summarize current desktop files,
  recent downloads/documents, active workspace activity, or open windows to build a briefing.
---

# Desktop Collector（桌面信息采集与动态简报）

用于快速、安全（只读）采集用户当前 Windows 桌面、下载目录、文档目录及当前活跃窗口的概览，帮助指挥官掌握用户手头正在处理的事情。

## 使用方法

运行脚本 [collect-snapshot.ps1](./scripts/collect-snapshot.ps1)：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.gemini\config\plugins\personal-assistant\skills\desktop-collector\scripts\collect-snapshot.ps1"
```

如果用户指定了特定项目目录或想看更长时间范围，可附加参数：
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.gemini\config\plugins\personal-assistant\skills\desktop-collector\scripts\collect-snapshot.ps1" -ExtraDirs "$env:USERPROFILE\Projects" -RecentDays 14 -MaxFilesPerSection 20
```

## 采集后的处理原则

1. **提炼而不是照搬列表**：按“正在进行的事项 / 新增文件 / 待整理或提醒事项”帮用户梳理成简短易读的简报。
2. **配合记忆**：如有长期有效的发现（例如用户新建了主力项目目录），可调用 `personal-memory` 技能记录到 `habits.md` 或 `notes.md`。
3. **不擅自修改文件**：采集脚本本身严格只读；如需整理桌面或移动文件，先向用户说明方案再执行（或派发给 Codex 执行）。
