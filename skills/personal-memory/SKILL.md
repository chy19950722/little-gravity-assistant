---
name: personal-memory
description: >-
  Use when reading, updating, or organizing the user's long-term personal profile,
  habits, preferences, persona settings, and ongoing notes stored outside the plugin directory.
---

# Personal Memory Manager（私人助理长期记忆管理）

用户的个人记忆档案保存在插件目录之外的持久化目录中（重装或更新插件不会丢失）：
`%USERPROFILE%\.gemini\config\personal-assistant-memory\`

## 档案文件分工

1. `profile.md`：核心个人画像与人设偏好
   - 用户的称呼、对助理的昵称/性格要求
   - 沟通风格偏好、工作/研究方向、作息与生活提醒偏好
2. `habits.md`：工作流习惯与环境索引
   - 常用软件（如豆包语音输入、Codex、浏览器等）
   - 常用工作目录、项目路径、工具习惯与避坑记录
3. `notes.md`：动态待办、灵感与信息采集摘要
   - 按日期记录近期关注事项、待办提醒或桌面采集简报

## 读写规范

1. **读取**：在需要结合用户背景、习惯或人设回复时，使用 `read_file` 读取 `profile.md`（必要时读取 `habits.md` 和 `notes.md`）。
2. **增量更新**：
   - 用户明确表达“记住这个习惯/以后叫我XX/把这里设为常用目录”时，直接用 `edit_file` 更新对应小节，并附上日期（`YYYY-MM-DD`）。
   - 如果新信息与旧记录冲突（例如更换了主力项目目录或修改了助理昵称），保留简洁的更新说明并告知用户已记住。
3. **安全底线**：**绝不记录**密码、API Key、Cookie、身份证号或个人隐私凭据；只记录习惯、偏好、路径与公开工作流信息。
