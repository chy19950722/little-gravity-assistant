---
name: morning-briefing
description: >-
  Use when the user asks for a daily briefing, morning/evening wrap-up, today's
  summary, or combined status across personal memory, notes, and active desktop
  work (e.g., "今日简报", "帮我做个早报/晚报", "总结今天在忙什么").
---

# Morning & Work Briefing（综合管家简报）

融合个人记忆、随手记与桌面动态采集的跨源总结技能，适合开工前或睡前一眼掌握全局：

## 执行步骤

1. **汇总个人上下文**：
   - 读取 `%USERPROFILE%\.gemini\config\personal-assistant-memory\profile.md`、`habits.md`、`notes.md`。
2. **采集实时桌面状态**：
   - 运行 `desktop-collector` 的 `collect-snapshot.ps1`（或调用桌宠面板 `☀️ 简报` / `/api/briefing`），捕获当前打开窗口以及桌面、下载、文档目录的最近变动。
3. **输出结构化简报**：
   - 用温柔自然的「小重力」口吻先给一句今日问候与重点提醒；
   - 分三块呈现：**当前桌面焦点**、**近期随手记/待办提示**、**建议今天优先交给 Antigravity 或 Codex 处理的 1-2 件事**。
