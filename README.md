# Little Gravity（小重力）

**v1.3.1 · Windows 透明 3D 桌宠与 Antigravity 插件**

把鼠标移到小重力身上，选择接收任务的智能体，再打字或用豆包语音输入。**Antigravity 指挥官**负责调研、拆解任务和验收，**Codex CLI 执行者**负责改代码、运行脚本和测试。执行脚本的默认模型是 `gpt-6.3-astra`，可用性取决于你的账号。

## 快速开始

准备 Windows PowerShell、Node.js **22.12.0+** 和 npm。要使用左侧工作台与双智能体协作，请先安装 Antigravity IDE。要派单给 Codex，请按 Windows 默认 npm 全局路径安装并登录 Codex CLI。

```powershell
npm.cmd install -g @openai/codex
codex.cmd login
```

在仓库根目录打开 PowerShell，选择一种启动方式。

### 独立桌宠

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install-runtime.ps1
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\sidecars\pet_3d\launch-pet.ps1
```

悬停后点击输入框左侧的目标按钮，切到 **Codex**。桌宠派单的默认工作目录是 `%USERPROFILE%\.gemini\antigravity\scratch`。首次使用时，若目录尚不存在，可运行 `New-Item -ItemType Directory -Force "$env:USERPROFILE\.gemini\antigravity\scratch"`。

### Antigravity 插件

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install-runtime.ps1 -InstallPlugin
```

重启 Antigravity，在左侧「小重力伴侣 · 插件台」点击「开启桌面宠」。如果已启动独立桌宠，先将它关闭。通过工作台启动后，可在 Antigravity 和 Codex 之间切换。

- 两种安装方式都在 `desktop-runtime` 下执行 `npm install`。需要国内镜像时，给安装命令追加 `-UseChinaMirror`，本次安装会使用 npmmirror 的 npm 和 Electron 镜像。
- `-InstallPlugin` 将插件文件复制到 `%USERPROFILE%\.gemini\config\plugins\personal-assistant`，通过 Windows 目录联接共享运行时，避免重复复制 `node_modules`。请保留仓库位置。更新时先退出插件，将旧插件目录移到插件目录之外备份，再重新安装。脚本遇到已有目录会停止。

## 桌面操作

| 功能 | 用法 |
| --- | --- |
| 透明 3D 桌宠 | 悬停显示控件，按住鼠标左键直接拖动角色。用滚轮或拖动窗口角落在 **24%–180%** 之间缩放。 |
| 豆包语音输入 | 配好豆包输入法后点击麦克风，开始听写。悬浮窗默认勾选「自发」，停顿约 1.5 秒会发送。希望先核对文字时取消勾选。 |
| 左侧工作台 | 搜索已安装的插件、选用提示词、开关桌宠。工作台与桌宠实时双向同步缩放比例，侧栏显示运行和连接状态。 |
| 番茄钟 | 点击「专注」依次切换 25、45、15 分钟或停止，到时提醒休息。 |
| 剪贴板秘书 | 点击读取剪贴板文本，核对后保存为随手记，或发送给选中的智能体。 |
| 桌面快照与简报 | 查看窗口标题、桌面文件和近期下载、文档变动。简报会结合习惯和最近的笔记。 |
| 笔记同步 | 「传Notebooks」先归档到本地 Markdown。插件模式会向 Antigravity 提交 Google Docs 同步请求，需登录并授权，在主对话核对结果。可在 NotebookLM 导入文档，独立模式也可复制正文后手动添加来源。 |

## 安全与隐私

- 桌面桥接服务只监听 `127.0.0.1`，检查 Host 和 Origin。正常启动时，受保护的 API 通过 `x-pet-token` 请求头验证运行时令牌。开发参数 `--smoke-ui` 会放开部分只读接口，包括个人资料预览，请勿在真实数据环境使用。
- 剪贴板文本先检查常见密钥和私钥格式，再截短预览。随手记和笔记本也在截短前检查，命中就拒绝写入。规则无法识别所有隐私信息，发送、保存或同步前请检查内容。
- 个人资料、习惯、笔记和桌宠偏好保存在仓库外的 `%USERPROFILE%\.gemini\config\personal-assistant-memory\`。这里的 Markdown 是本地明文。不要把该目录复制进仓库。
- Codex 桌宠派单使用 `workspace-write`，以非交互方式执行，可能修改工作区文件。发给智能体的内容以及同步到 Google 的笔记会交由相应服务处理。请留意发送目标和语音自动发送设置。

## 项目结构

```text
├── plugin.json              插件入口与版本
├── install-runtime.ps1      Windows 安装脚本
├── desktop-runtime/         Electron 依赖清单与锁文件
├── sidecars/pet_3d/
│   ├── main.mjs             Antigravity 接口与本地桥接服务
│   ├── electron_*.cjs       透明窗口与预加载接口
│   ├── launch-pet.ps1       独立启动入口
│   ├── pet.src.js           3D 场景与交互源码
│   ├── pet.bundle.js        界面实际加载的构建产物
│   └── vendor/              Three.js 与 OrbitControls
├── assets/                  桌宠图标
├── rules/                   指挥官行为规则
└── skills/                  8 个技能与 PowerShell 脚本
```

## English summary

**Little Gravity v1.3.1** is a transparent 3D Windows companion and Antigravity plugin. Antigravity is the Commander for planning and review. The Codex CLI Executor handles code and tests using `gpt-6.3-astra` by default.

With Node.js 22.12+ and npm, run `.\install-runtime.ps1` and then `.\sidecars\pet_3d\launch-pet.ps1` from PowerShell. Select Codex for standalone tasks. For both agents, install with `-InstallPlugin`, restart Antigravity and launch from the left sidebar. Keep the checkout in place because the plugin shares its Electron runtime.

Hover to reveal controls, drag the mascot or resize it from 24% to 180%. The sidebar and desktop sync size changes both ways. Doubao dictation supports auto-send. Other tools include a Pomodoro timer, clipboard notes, desktop briefings and Markdown notebooks. Plugin mode can request Google Docs sync for NotebookLM import. Review sensitive content before sending it to an agent or cloud service.

## License

[MIT](LICENSE) © 2026 Little Gravity Contributors. Bundled Three.js code © 2010–2026 Three.js Authors, MIT.
