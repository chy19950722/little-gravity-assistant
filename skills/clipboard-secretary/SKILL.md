---
name: clipboard-secretary
description: >-
  Use when the user asks to read, summarize, translate, explain, debug, or save
  whatever they just copied to the Windows clipboard (e.g., "看看我刚复制的",
  "读取剪贴板", "把剪贴板存到笔记", "翻译一下刚才复制的内容").
---

# Clipboard Secretary（剪贴板灵感秘书与随手记）

融合办公辅助类 Skill（如 office-skills / agent-toolkit）的无摩擦采集工作流，消除“复制 -> 切换窗口 -> 粘贴”的繁琐步骤：

## 核心能力

1. **一键读取 Windows 剪贴板**：
   - 在桌宠悬浮球、右侧面板或侧边栏点击 `📋 剪贴板`，即可将当前剪贴板文本抓取到预览与输入框中，随时交给 **Antigravity** 或 **Codex** 进行：
     - 代码报错诊断与修复
     - 学术英文翻译 / 中英润色
     - 长文要点提炼
2. **一键存入个人随手记**：
   - 确认内容后可一键追加保存到 `%USERPROFILE%\.gemini\config\personal-assistant-memory\notes.md`（带时间戳），方便日后检索回顾。
3. **命令行直接读取（指挥官兜底）**：
   ```powershell
   powershell -NoProfile -Command "Get-Clipboard -Raw"
   ```
   > 安全准则：若剪贴板疑似包含 API Key、密码、私钥或 Token，严禁写入记忆文件，只提醒用户妥善保管。
