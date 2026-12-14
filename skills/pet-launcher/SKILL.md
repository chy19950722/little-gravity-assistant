---
name: pet-launcher
description: >-
  Use when the user asks to launch, show, pop out, or interact with the 3D cute
  desktop pet ("小重力" / 桌宠 / 桌面宠物) either inside the Antigravity sidebar/aux pane
  or as a transparent floating Electron desktop pet.
---

# 3D Cute Desktop Pet Launcher（小重力三维桌宠）

「小重力」3D 伴侣提供三种形态协作工作：

1. **Antigravity 左侧伴侣插件台 (`/sidebar`)**：
   - 在左侧边栏提供精致小巧的 3D「小重力」、已安装插件工作台搜索与常用提示词一键派单、以及**一键「开启/关闭桌面宠」**开关。
2. **Antigravity 右侧 3D 交互面板 (`/pane`)**：
   - 在回复中附上 `[小重力 3D 桌宠](sidecar://personal-assistant/pet_3d/)` 链接，点击即可在右侧面板打开完整交互版，支持直连 Antigravity 指挥官或本地 Codex 执行者。
3. **Windows 桌面真·透明悬浮桌宠（Electron `desktop-runtime`）**：
   - **平时静息态**：无任何方框边框与按钮遮挡，仅可爱精致的 3D「小重力」悬浮在桌面并支持鼠标点击穿透。
   - **指向唤醒态**：鼠标指向小重力时，自动浮出顶部微控条（拖动、心情、三档大小、置顶、关闭）、右侧语音/桌面采集/互动/干活圆角按钮，以及底部透明语音/文字发送胶囊。
   - **直连发送**：从 Antigravity 侧边栏点「开启桌面宠」启动时，通过本地令牌桥同时直连 **Antigravity 指挥官** 与 **Codex 执行者**；纯脚本独立启动时默认直连 **Codex**（若通过 `pet_desktop.py` Python 回退窗口启动，则使用圆角玻璃卡片形态）。

手动从命令行独立唤醒桌面悬浮宠：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.gemini\config\plugins\personal-assistant\sidecars\pet_3d\launch-pet.ps1"
```
