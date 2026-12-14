---
name: notebook-sync
description: Use when the user or the desktop pet "小重力" asks to save, sync, or upload notes, briefings, clipboard snippets, or research summaries into notebooks (local Markdown notebooks, Google Docs for NotebookLM Drive import, or Google NotebookLM via browser).
---

# Notebook Sync (本地笔记本 + Google Docs + NotebookLM 协同)

当用户或桌面宠「小重力」触发「上传到 notebooks / 存笔记本 / 同步到 Google 文档 / 发给 NotebookLM」时执行本流程：

## 1. 安全拦截与本地归档（必做）
- 严禁上传任何疑似 API Key、Token、私钥（如 `sk-`、`ghp_`、`github_pat_`、`AIza`、`BEGIN PRIVATE KEY` 等）。
- 将整理后的内容以时间戳段落追加到本地归档目录：
  `%USERPROFILE%\.gemini\config\personal-assistant-memory\notebooks\小重力笔记本-YYYY-MM-DD.md`

## 2. 同步到 Google 自家生态（两条合规路径）

### 路径 A：Google Docs / Drive 自动同步（推荐 · 已登录即用）
- 个人版 Google NotebookLM 原生支持直接从 Google Drive / Google Docs 导入来源并同步更新。
- 激活 `gdrive` 与 `gdocs` 技能，查找或新建名为 `小重力 · Notebooks 资料库` 的 Google 文档，将整理内容追加写入，并将文档链接返回给用户。
- 如果 `gdocs` 提示尚未登录或过期，提示用户在插件页点击 Sign in，不要尝试绕过认证。

### 路径 B：直接上传到 NotebookLM 网页端 (`https://notebooklm.google.com`)
- 当用户明确要求直接写入 NotebookLM 网页端笔记本时：
  - 使用内置 `browser` 子智能体（`Model: "flash"`）打开 `https://notebooklm.google.com`。
  - 若尚未登录 Google 账号，暂停并请用户在浏览器面板亲自完成登录后再继续。
  - 登录后选择目标笔记本或新建笔记本，通过「添加来源 → 复制的文本 / Google 文档 / 文件上传」导入内容并确认成功。

## 3. 给用户的透明说明
- 个人版 Google NotebookLM 目前未开放免登录的公开开发者写入 API（企业版通过 Google Cloud Discovery Engine / Vertex AI 提供），因此个人端最稳定合规的自动化方式即 **先同步至已登录的 Google Docs（NotebookLM 一键导入）** 或 **通过 Antigravity 浏览器助手操作网页端**；若用户希望终端直连，也可由用户自行安装社区工具 `notebooklm-mcp-cli`（`uv tool install notebooklm-mcp-cli && nlm login`）。
