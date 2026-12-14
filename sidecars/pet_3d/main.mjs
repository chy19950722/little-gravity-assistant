import { execFile, execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, "..", "..");
const PLUGINS_DIR = path.resolve(PLUGIN_ROOT, "..");
const MEMORY_DIR = path.join(os.homedir(), ".gemini", "config", "personal-assistant-memory");
const DEFAULT_WORKDIR = path.join(os.homedir(), ".gemini", "antigravity", "scratch");
const ALLOWED_WORKDIR_ROOTS = [
  path.resolve(DEFAULT_WORKDIR),
  path.resolve(PLUGIN_ROOT),
  path.resolve(MEMORY_DIR),
];
const SNAPSHOT_SCRIPT = path.join(PLUGIN_ROOT, "skills", "desktop-collector", "scripts", "collect-snapshot.ps1");
const CODEX_SCRIPT = path.join(PLUGIN_ROOT, "skills", "codex-executor", "scripts", "run-codex.ps1");
const ELECTRON_EXE = path.join(PLUGIN_ROOT, "desktop-runtime", "node_modules", "electron", "dist", "electron.exe");
const ELECTRON_MAIN = path.join(__dirname, "electron_main.cjs");
const PET_PYTHONW = path.join(PLUGIN_ROOT, "pet-runtime", "Scripts", "pythonw.exe");
const PET_PYTHON = path.join(PLUGIN_ROOT, "pet-runtime", "Scripts", "python.exe");
const PET_DESKTOP_PY = path.join(__dirname, "pet_desktop.py");
const PET_PID_FILE = path.join(os.tmpdir(), "little_gravity_pet.pid");
const PET_META_FILE = path.join(os.tmpdir(), "little_gravity_pet.meta.json");
const PREFS_FILE = path.join(MEMORY_DIR, "pet-prefs.json");
const MANIFEST_FILE = path.join(PLUGIN_ROOT, "plugin.json");
const UI_FILES = [
  fileURLToPath(import.meta.url),
  path.join(__dirname, "pet.bundle.js"),
  path.join(__dirname, "styles.css"),
  path.join(__dirname, "index.html"),
  MANIFEST_FILE,
];
const CACHE_CONTROL = "no-store, no-cache, must-revalidate";
const NO_CACHE = { "Cache-Control": CACHE_CONTROL };

const BRIDGE_TOKEN = String(process.env.PET_BRIDGE_TOKEN || "").trim() || crypto.randomBytes(24).toString("hex");
let activeCodexCount = 0;

const STATIC_ROUTES = {
  "/styles.css": { file: path.join(__dirname, "styles.css"), type: "text/css; charset=utf-8" },
  "/pet.bundle.js": { file: path.join(__dirname, "pet.bundle.js"), type: "application/javascript; charset=utf-8" },
  "/pet.js": { file: path.join(__dirname, "pet.bundle.js"), type: "application/javascript; charset=utf-8" },
  "/assets/mascot.jpg": { file: path.join(PLUGIN_ROOT, "assets", "mascot.jpg"), type: "image/jpeg" },
};

function readFileSafe(filePath, encoding = "utf8") {
  return fs.readFileSync(filePath, encoding);
}

function readJsonObject(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    if (data && typeof data === "object" && !Array.isArray(data)) return data;
  } catch {}
  return {};
}

function getPluginVersionInfo() {
  const { version } = readJsonObject(MANIFEST_FILE);
  let skillsCount = 0;
  try {
    skillsCount = fs.readdirSync(path.join(PLUGIN_ROOT, "skills"), { withFileTypes: true })
      .filter(entry => entry.isDirectory()).length;
  } catch {}
  return { pluginVersion: typeof version === "string" ? version.trim() : "", skillsCount };
}

function getUiSignature() {
  return UI_FILES.map(file => {
    try {
      const stat = fs.statSync(file, { bigint: true });
      return [stat.mtimeNs, stat.size].join(":");
    } catch {
      return "missing";
    }
  }).join("|");
}

function getUiAssetTag() {
  return crypto.createHash("sha256").update(getPluginVersionInfo().pluginVersion)
    .update(getUiSignature()).digest("hex").slice(0, 12);
}

function renderIndexHtml(viewName = "pane") {
  const safeView = ["pane", "sidebar", "floating"].includes(viewName) ? viewName : "pane";
  const tag = getUiAssetTag();
  const html = readFileSafe(path.join(__dirname, "index.html"), "utf8")
    .replace('href="/styles.css"', `href="/styles.css?v=${tag}"`)
    .replace('src="/pet.bundle.js"', `src="/pet.bundle.js?v=${tag}"`);
  return html.replace(/<html([^>]*)>/i, (full, attrs) => {
    const cleaned = String(attrs || "").replace(/\sdata-pet-view=(?:"[^"]*"|'[^']*')/i, "");
    return `<html${cleaned} data-pet-view="${safeView}">`;
  });
}

function runPowerShell(scriptPath, args = [], timeoutMs = 120000) {
  return new Promise((resolve) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", scriptPath, ...args],
      { encoding: "utf8", timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        resolve({
          ok: !err,
          code: err?.code ?? 0,
          stdout: (stdout || "").trim(),
          stderr: (stderr || "").trim(),
        });
      }
    );
  });
}

function getProfileSummary() {
  let profile = "";
  let notes = "";
  try {
    profile = fs.readFileSync(path.join(MEMORY_DIR, "profile.md"), "utf8");
  } catch {}
  try {
    notes = fs.readFileSync(path.join(MEMORY_DIR, "notes.md"), "utf8");
  } catch {}

  const nickMatch = profile.match(/助理昵称\*\*[:：]\s*([^\n（(]+)/);
  const userMatch = profile.match(/用户称呼\*\*[:：]\s*([^\n（(]+)/);
  const assistantName = nickMatch ? nickMatch[1].trim() : "小重力";
  const userName = userMatch && !userMatch[1].includes("待设定") ? userMatch[1].trim() : "主人";
  const hour = new Date().getHours();
  let greeting = `嗨 ${userName}！小重力随时待命~`;
  if (hour >= 23 || hour < 5) {
    greeting = `夜深了 ${userName}，早点休息哦，杂活交给小重力和 Codex 就行！`;
  } else if (hour >= 5 && hour < 11) {
    greeting = `早安 ${userName}！今天也要元气满满~`;
  } else if (hour >= 11 && hour < 14) {
    greeting = `中午好 ${userName}，记得按时吃饭休息呀~`;
  } else if (hour >= 18 && hour < 23) {
    greeting = `晚上好 ${userName}，想先整理桌面还是派个任务给 Codex？`;
  }

  return {
    ok: true,
    assistantName,
    userName,
    greeting,
    hasProfile: Boolean(profile),
    notesPreview: notes.split(/\r?\n/).slice(-6).join("\n"),
  };
}

function listInstalledPlugins() {
  const plugins = [];
  try {
    const dirs = fs.readdirSync(PLUGINS_DIR, { withFileTypes: true });
    for (const d of dirs) {
      if (!d.isDirectory()) continue;
      const dirPath = path.join(PLUGINS_DIR, d.name);
      const manifestPath = path.join(dirPath, "plugin.json");
      const manifest = readJsonObject(manifestPath);

      let skills = [];
      const skillsDir = path.join(dirPath, "skills");
      if (fs.existsSync(skillsDir)) {
        try {
          skills = fs
            .readdirSync(skillsDir, { withFileTypes: true })
            .filter((s) => s.isDirectory())
            .map((s) => s.name);
        } catch {}
      }

      const sidecars = [];
      const sidecarsDir = path.join(dirPath, "sidecars");
      if (fs.existsSync(sidecarsDir)) {
        try {
          for (const sc of fs.readdirSync(sidecarsDir, { withFileTypes: true })) {
            if (!sc.isDirectory()) continue;
            const scJsonPath = path.join(sidecarsDir, sc.name, "sidecar.json");
            if (fs.existsSync(scJsonPath)) {
              try {
                const scMeta = JSON.parse(fs.readFileSync(scJsonPath, "utf8"));
                if (scMeta && typeof scMeta === "object") {
                  sidecars.push({
                    id: `${d.name}/${sc.name}`,
                    displayName: String(scMeta.display_name || sc.name),
                    views: Array.isArray(scMeta?.ui_config?.views) ? scMeta.ui_config.views : [],
                  });
                }
              } catch {}
            }
          }
        } catch {}
      }

      const safePrompts = Array.isArray(manifest.suggestedPrompts)
        ? manifest.suggestedPrompts.filter((p) => typeof p === "string" || (p && typeof p === "object"))
        : [];

      plugins.push({
        id: String(manifest.name || d.name),
        displayName: String(manifest.displayName || d.name),
        description: String(manifest.description || ""),
        version: String(manifest.version || ""),
        skillsCount: skills.length,
        skills: skills.slice(0, 8),
        sidecars,
        suggestedPrompts: safePrompts,
      });
    }
  } catch (err) {
    return { ok: false, plugins: [], error: err?.message || String(err) };
  }

  plugins.sort((a, b) => {
    const rank = (p) => (p.id === "personal-assistant" ? 0 : p.sidecars.length > 0 ? 1 : 2);
    const ra = rank(a);
    const rb = rank(b);
    return ra !== rb ? ra - rb : a.displayName.localeCompare(b.displayName, "zh-CN");
  });

  return { ok: true, plugins };
}

function isPidAlive(pid) {
  if (!pid || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function splitWinArgs(cmdLine) {
  const args = [];
  let cur = "";
  let inQuotes = false;
  let inToken = false;
  for (let i = 0; i < cmdLine.length; i++) {
    const ch = cmdLine[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      inToken = true;
    } else if (!inQuotes && /\s/.test(ch)) {
      if (inToken) { args.push(cur); cur = ""; inToken = false; }
    } else {
      cur += ch;
      inToken = true;
    }
  }
  if (inToken) args.push(cur);
  return args;
}

function verifyPetProcess(pid) {
  if (!isPidAlive(pid)) return false;
  try {
    const raw = execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-Command",
        `Get-CimInstance Win32_Process -Filter "ProcessId = ${pid}" -ErrorAction SilentlyContinue | Select-Object ExecutablePath,CommandLine | ConvertTo-Json -Compress`,
      ],
      { encoding: "utf8", timeout: 2500, windowsHide: true }
    ).trim();
    if (!raw) return false;
    const info = JSON.parse(raw);
    const exePath = fs.realpathSync(String(info?.ExecutablePath || ""));
    const cmdArgs = splitWinArgs(String(info?.CommandLine || ""));
    const scriptArg = cmdArgs[1] ? fs.realpathSync(path.resolve(cmdArgs[1])) : "";

    const elExe = fs.existsSync(ELECTRON_EXE) ? fs.realpathSync(ELECTRON_EXE).toLowerCase() : "";
    const elMain = fs.existsSync(ELECTRON_MAIN) ? fs.realpathSync(ELECTRON_MAIN).toLowerCase() : "";
    const pyW = fs.existsSync(PET_PYTHONW) ? fs.realpathSync(PET_PYTHONW).toLowerCase() : "";
    const pyExe = fs.existsSync(PET_PYTHON) ? fs.realpathSync(PET_PYTHON).toLowerCase() : "";
    const pyMain = fs.existsSync(PET_DESKTOP_PY) ? fs.realpathSync(PET_DESKTOP_PY).toLowerCase() : "";

    const exeLow = exePath.toLowerCase();
    const argLow = scriptArg.toLowerCase();
    const isElectronPet = Boolean(elExe && elMain && exeLow === elExe && argLow === elMain);
    const isPyPet = Boolean(pyMain && argLow === pyMain && (exeLow === pyW || exeLow === pyExe));
    return isElectronPet || isPyPet;
  } catch {
    return false;
  }
}

function clampScale(value) {
  return Number.isFinite(value) ? Math.min(1.80, Math.max(0.24, value)) : 0.36;
}

function handleSavePetPrefs(body = {}) {
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      !Object.hasOwn(body, "petScale") || !Number.isFinite(body.petScale)) {
    return { httpStatus: 400, ok: false, error: "petScale must be a finite number" };
  }
  const petScale = clampScale(body.petScale);
  const prefs = { ...readJsonObject(PREFS_FILE), petScale, updatedAt: new Date().toISOString() };
  fs.mkdirSync(MEMORY_DIR, { recursive: true });
  fs.writeFileSync(PREFS_FILE, JSON.stringify(prefs, null, 2), "utf8");
  return { ok: true, petScale };
}

function getFloatingStatus(expectedBridgeUrl = "") {
  let pid = null;
  try {
    if (fs.existsSync(PET_PID_FILE)) {
      const raw = fs.readFileSync(PET_PID_FILE, "utf8").trim();
      const parsed = Number(raw);
      if (isPidAlive(parsed)) {
        pid = parsed;
      } else {
        fs.unlinkSync(PET_PID_FILE);
      }
    }
  } catch {}
  const meta = pid ? readJsonObject(PET_META_FILE) : {};
  const matchesPid = Boolean(pid && Number(meta.pid) === Number(pid));
  return {
    ok: true, running: Boolean(pid), pid,
    hasBridge: Boolean(meta.bridgeUrl && matchesPid),
    sameBridge: Boolean(expectedBridgeUrl && meta.bridgeUrl === expectedBridgeUrl && matchesPid),
    petScale: clampScale(readJsonObject(PREFS_FILE).petScale),
    ...getPluginVersionInfo(),
  };
}

function writeFloatingMeta(pid, bridgeUrl) {
  try {
    if (pid) fs.writeFileSync(PET_PID_FILE, String(pid), "utf8");
    fs.writeFileSync(PET_META_FILE, JSON.stringify({ pid, bridgeUrl, ts: Date.now() }), "utf8");
  } catch {}
}

function clearFloatingMeta() {
  try {
    if (fs.existsSync(PET_PID_FILE)) fs.unlinkSync(PET_PID_FILE);
  } catch {}
  try {
    if (fs.existsSync(PET_META_FILE)) fs.unlinkSync(PET_META_FILE);
  } catch {}
}

function closeFloating(status) {
  if (!status.running) {
    clearFloatingMeta();
    return { ok: true, running: false, message: "桌面悬浮宠已经是关闭状态。" };
  }
  if (!verifyPetProcess(status.pid)) {
    clearFloatingMeta();
    return { ok: false, running: false, error: "PID 校验未通过（可能已过期或被复用），已清理记录。" };
  }
  try {
    process.kill(status.pid);
  } catch (err) {
    return { ok: false, running: isPidAlive(status.pid), error: `关闭桌宠失败: ${err?.message || err}` };
  }
  clearFloatingMeta();
  return { ok: true, running: false, message: "已收起桌面悬浮小重力~" };
}

function launchFloating(bridgeUrl = "") {
  const status = getFloatingStatus();
  if (status.running) {
    return { ok: true, running: true, pid: status.pid, message: "桌面透明小重力已经在运行中啦~" };
  }

  if (fs.existsSync(ELECTRON_EXE) && fs.existsSync(ELECTRON_MAIN)) {
    const args = [ELECTRON_MAIN];
    if (bridgeUrl) {
      args.push("--url", bridgeUrl);
    }
    const env = { ...process.env, PET_BRIDGE_TOKEN: BRIDGE_TOKEN };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(ELECTRON_EXE, args, {
      cwd: __dirname,
      env,
      detached: true,
      stdio: "ignore",
      windowsHide: false,
    });
    child.unref();
    writeFloatingMeta(child.pid, bridgeUrl);
    return {
      ok: true,
      running: true,
      pid: child.pid,
      engine: "electron",
      message: "透明桌面悬浮宠「小重力」已弹出！指向我即可唤醒互动菜单~",
    };
  }

  const py = fs.existsSync(PET_PYTHONW) ? PET_PYTHONW : PET_PYTHON;
  if (!fs.existsSync(py)) {
    return { ok: false, running: false, error: "未找到 Electron 或 Python 桌宠运行环境" };
  }
  const args = [PET_DESKTOP_PY];
  if (bridgeUrl) {
    args.push("--url", bridgeUrl);
  }
  const child = spawn(py, args, {
    cwd: __dirname,
    env: { ...process.env, PET_BRIDGE_TOKEN: BRIDGE_TOKEN },
    detached: true,
    stdio: "ignore",
    windowsHide: false,
  });
  child.unref();
  writeFloatingMeta(child.pid, bridgeUrl);
  return { ok: true, running: true, pid: child.pid, engine: "pywebview", message: "小重力已弹出到桌面！" };
}

let restarting = false;
async function toggleFloating(bridgeUrl, action) {
  if (!["toggle", "start", "stop", "restart"].includes(action)) {
    return { httpStatus: 400, ok: false, error: "Expected action: start, stop, toggle or restart" };
  }
  if (restarting) return { httpStatus: 409, ok: false, error: "桌面宠正在重连，请稍候。" };
  const status = getFloatingStatus(bridgeUrl);
  if (action === "stop" || (action === "toggle" && status.running)) return closeFloating(status);
  if (status.running && (action === "restart" || (bridgeUrl && !status.sameBridge))) {
    // closeFloating verifies the executable and script before terminating the PID.
    const closed = closeFloating(status);
    if (!closed.ok) return closed;
    restarting = true;
    try {
      await new Promise(resolve => setTimeout(resolve, 120));
      if (isPidAlive(status.pid)) {
        return { ok: false, running: true, error: "桌面宠尚未退出，请稍后重试。" };
      }
    } finally {
      restarting = false;
    }
  }
  return launchFloating(bridgeUrl);
}

function resolveSafeWorkDir(requested) {
  let targetStr;
  if (requested === undefined) {
    targetStr = DEFAULT_WORKDIR;
  } else if (typeof requested !== "string" || !requested.trim()) {
    throw Object.assign(new Error("workDir must be a non-empty directory string"), { httpStatus: 400 });
  } else {
    targetStr = requested;
  }
  let realTarget;
  try {
    realTarget = fs.realpathSync(path.resolve(targetStr));
  } catch {
    throw Object.assign(new Error("Invalid or non-existent workDir"), { httpStatus: 400 });
  }
  let st;
  try {
    st = fs.statSync(realTarget);
  } catch {
    throw Object.assign(new Error("workDir stat failed"), { httpStatus: 400 });
  }
  if (!st.isDirectory()) {
    throw Object.assign(new Error("workDir must be a directory"), { httpStatus: 400 });
  }
  const ok = ALLOWED_WORKDIR_ROOTS.some((root) => {
    try {
      const realRoot = fs.realpathSync(root);
      return realTarget === realRoot || realTarget.startsWith(realRoot + path.sep);
    } catch {
      return false;
    }
  });
  if (!ok) {
    throw Object.assign(new Error("workDir is outside allowed workspace directories"), { httpStatus: 400 });
  }
  return realTarget;
}

async function handleSnapshot(body = {}) {
  const rawDays = Number(body?.recentDays ?? 7);
  const rawFiles = Number(body?.maxFiles ?? 8);
  const days = String(Number.isFinite(rawDays) ? Math.min(30, Math.max(1, Math.trunc(rawDays))) : 7);
  const maxFiles = String(Number.isFinite(rawFiles) ? Math.min(20, Math.max(1, Math.trunc(rawFiles))) : 8);
  const res = await runPowerShell(SNAPSHOT_SCRIPT, ["-RecentDays", days, "-MaxFilesPerSection", maxFiles], 20000);
  return {
    ok: res.ok,
    snapshot: res.stdout || res.stderr || "未采集到内容",
  };
}

function looksSensitiveSecret(text) {
  return /(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|AIza[0-9A-Za-z\-_]{30,}|xox[baprs]-[0-9A-Za-z-]{10,}|AKIA[0-9A-Z]{16})/i.test(
    String(text || "")
  );
}

function redactLines(text) {
  return String(text || "")
    .split(/\r?\n/)
    .map((line) => (looksSensitiveSecret(line) ? "[已脱敏疑似凭据]" : line))
    .join("\n");
}

async function handleClipboard() {
  return new Promise((resolve) => {
    const ps = "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; for ($i=0;$i -lt 3;$i++) { try { $c = Get-Clipboard -Raw -ErrorAction Stop; if ($c) { Write-Output $c }; break } catch { Start-Sleep -Milliseconds 60 } }";
    execFile(
      "powershell.exe",
      ["-Sta", "-NoProfile", "-Command", ps],
      { encoding: "utf8", timeout: 5000, windowsHide: true, maxBuffer: 1024 * 1024 },
      (err, stdout) => {
        if (err) {
          resolve({ ok: true, empty: true, text: "", message: "当前无法访问桌面剪贴板（可在透明桌面宠点 📋 直接读取）~" });
          return;
        }
        const raw = String(stdout || "").trim();
        if (!raw) {
          resolve({ ok: true, empty: true, text: "", message: "剪贴板目前是空的（或内容是图片/文件）~" });
          return;
        }
        const sensitive = looksSensitiveSecret(raw);
        resolve({
          ok: true,
          empty: false,
          sensitive,
          truncated: !sensitive && raw.length > 8000,
          text: sensitive ? "[检测到疑似密钥/私钥，已出于安全拦截展示与入库，请勿粘贴至记忆文件]" : raw.slice(0, 8000),
        });
      }
    );
  });
}

function handleSaveNote(body = {}) {
  const rawText = body?.text;
  if (typeof rawText !== "string" || !rawText.trim()) {
    throw Object.assign(new Error("Note text must be a non-empty string"), { httpStatus: 400 });
  }
  const trimmed = rawText.trim();
  if (looksSensitiveSecret(trimmed)) {
    throw Object.assign(new Error("Refused to store suspected secret or API key in memory notes"), { httpStatus: 400 });
  }
  const clean = trimmed.slice(0, 2000);
  fs.mkdirSync(MEMORY_DIR, { recursive: true });
  const notesPath = path.join(MEMORY_DIR, "notes.md");
  const stamp = new Date().toLocaleString("zh-CN", { hour12: false });
  const entry = `\n- [${stamp}] ${clean.replace(/\r?\n/g, " / ")}\n`;
  fs.appendFileSync(notesPath, entry, "utf8");
  return { ok: true, message: "已保存到个人随手记 notes.md~" };
}

async function handleUploadNotebook(sidecarApp, body = {}) {
  const trimmed = typeof body?.text === "string" ? body.text.trim() : "";
  const title = typeof body?.title === "string" ? body.title.trim() : "";
  if (!trimmed || looksSensitiveSecret(trimmed) || looksSensitiveSecret(title)) {
    throw Object.assign(new Error("笔记为空或含疑似凭据，无法归档。"), { httpStatus: 400 });
  }
  const clean = trimmed.slice(0, 16000);
  const heading = title.replace(/\s+/g, " ").slice(0, 120);
  const now = new Date();
  const day = now.toLocaleDateString("sv-SE");
  const stamp = now.toLocaleTimeString("zh-CN", { hour12: false });
  const dir = path.join(MEMORY_DIR, "notebooks");
  const filename = `小重力笔记本-${day}.md`;
  const localPath = path.join(dir, filename);
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(localPath, `\n## ${stamp} ${heading}\n\n${clean}\n`, "utf8");
  const summary = heading || clean.replace(/\s+/g, " ").slice(0, 80);
  fs.appendFileSync(path.join(MEMORY_DIR, "notes.md"), `\n- [${day} ${stamp}] [${filename}](notebooks/${filename}) · ${summary}\n`, "utf8");

  const result = { ok: true, localPath, cloudSynced: false, reply: "" };
  if (!sidecarApp) return { ...result, openNotebookLMHint: true, message: "已归档本地笔记本，可点击打开 Google NotebookLM 粘贴或通过 Antigravity 一键同步至 Google Docs~" };
  if (body.syncCloud === false) return { ...result, message: "已归档本地笔记本。" };
  const instruction = `请将以下笔记原文追加至 Google Docs（gdocs）《小重力 · Notebooks 资料库》。标题：${heading || day + " " + stamp}\n\n`;
  const prompt = instruction.length + clean.length <= 16000
    ? instruction + clean
    : `请读取本地 Markdown 文件 ${localPath}，将 ${stamp} 的完整条目追加至 Google Docs（gdocs）《小重力 · Notebooks 资料库》。\n条目开头：${clean.slice(0, 160)}`;
  const sent = await handleAntigravitySend(sidecarApp, { prompt });
  try {
    await sent.raw;
  } catch {
    return { ...result, message: "已归档本地，同步请求发送失败。" };
  }
  return { ...result, reply: sent.reply || sent.error, message: sent.ok ? "已归档本地，已提交 Google Docs 同步请求，等待指挥官确认。" : "已归档本地，同步请求发送失败。" };
}

async function handleBriefing() {
  const profile = getProfileSummary();
  let habitsPreview = "";
  try {
    habitsPreview = fs.readFileSync(path.join(MEMORY_DIR, "habits.md"), "utf8")
      .split(/\r?\n/)
      .filter((l) => l.trim() && !l.startsWith("#"))
      .slice(0, 6)
      .join("\n");
  } catch {}
  const snapRes = await handleSnapshot({ recentDays: 3, maxFiles: 4 });
  const notes = redactLines((profile.notesPreview || "").trim()) || "（暂无近期随手记）";
  const habits = redactLines(habitsPreview) || "（暂无记录习惯）";
  const briefing = [
    `【${profile.assistantName} · 综合工作简报】`,
    `问候：${profile.greeting}`,
    ``,
    `📌 习惯参考：`,
    habits,
    ``,
    `📝 近期随手记：`,
    notes,
    ``,
    `🖥️ 桌面与近期文件动态：`,
    snapRes.snapshot || "（未能采集桌面）",
  ].join("\n");
  return { ok: true, briefing };
}

async function handleCodex(body = {}) {
  let sandbox = "workspace-write";
  if (body?.sandbox !== undefined) {
    if (!["read-only", "workspace-write"].includes(body.sandbox)) {
      throw Object.assign(new Error("Invalid sandbox mode (allowed: read-only, workspace-write)"), { httpStatus: 400 });
    }
    sandbox = body.sandbox;
  }
  const workDir = resolveSafeWorkDir(body?.workDir);
  const prompt = String(body?.prompt || "").trim();
  if (!prompt) {
    return { ok: false, error: "指令不能为空" };
  }
  if (prompt.length > 16000) {
    return { ok: false, error: "指令过长（上限 16000 字符）" };
  }
  if (activeCodexCount >= 2) {
    return { ok: false, error: "Codex 正在忙着处理上一条任务，请稍等片刻~" };
  }
  activeCodexCount += 1;
  try {
    const res = await runPowerShell(
      CODEX_SCRIPT,
      ["-Prompt", prompt, "-WorkDir", workDir, "-Sandbox", sandbox, "-SkipGitRepoCheck"],
      180000
    );
    const marker = "=== CODEX_FINAL_MESSAGE ===";
    let reply = res.stdout;
    const idx = res.stdout.indexOf(marker);
    if (idx >= 0) {
      reply = res.stdout.slice(idx + marker.length).trim();
    }
    return {
      ok: res.ok,
      reply: reply || res.stderr || "Codex 执行完成（无文本输出）",
      raw: res.stdout,
    };
  } finally {
    activeCodexCount = Math.max(0, activeCodexCount - 1);
  }
}

async function listRecentAntigravityConversations(projectId = "") {
  const lsAddr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
  if (!lsAddr || !csrf) return [];
  try {
    const payload = { pageSize: 10, includeArchived: false };
    if (projectId) payload.projectId = projectId;
    const resp = await fetch(`http://${lsAddr}/product.v1.ConversationService/ListConversations`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Connect-Protocol-Version": "1",
        "x-antigravity-csrf-token": csrf,
      },
      body: JSON.stringify(payload),
    });
    if (!resp.ok) return [];
    const data = await resp.json();
    return Array.isArray(data?.conversations) ? data.conversations : [];
  } catch {
    return [];
  }
}

async function handleAntigravitySend(sidecarApp, body = {}) {
  const prompt = String(body?.prompt || "").trim();
  if (!prompt) {
    return { ok: false, error: "指令不能为空" };
  }
  if (prompt.length > 16000) {
    return { ok: false, error: "指令过长（上限 16000 字符）" };
  }

  if (!sidecarApp) {
    return {
      ok: false,
      needsSidecarBridge: true,
      error: "当前桌宠是以独立进程启动的，尚未连接到 Antigravity 主窗口。请在 Antigravity 左右侧边栏点「开启桌面宠」，即可直连 Antigravity 对话；或者直接切换到「执行者 Codex」立即执行！",
    };
  }

  try {
    const hostProjectId = sidecarApp.config?.projectId || "";
    let targetConvId = String(sidecarApp.config?.conversationId || "").trim();
    let targetTitle = "当前主对话";

    if (!targetConvId) {
      let list = await listRecentAntigravityConversations(hostProjectId);
      if (list.length === 0 && hostProjectId) {
        list = await listRecentAntigravityConversations("");
      }
      if (list.length > 0) {
        targetConvId = list[0].id;
        targetTitle = list[0]?.annotations?.title || list[0]?.state?.summary || "最近活跃对话";
      }
    }

    if (targetConvId) {
      const out = sidecarApp.sendMessage(targetConvId, prompt, {
        projectId: hostProjectId || undefined,
      });
      return {
        ok: true,
        mode: "sendMessage",
        conversationId: targetConvId,
        reply: `已把你的指令发送给 Antigravity 指挥官（${targetTitle}），请看 Antigravity 主对话区回复~`,
        raw: out,
      };
    }

    const created = sidecarApp.startConversation(prompt, {
      model: "flash",
      projectId: hostProjectId || undefined,
    });
    return {
      ok: true,
      mode: "newConversation",
      reply: "已为你在 Antigravity 新建对话并派发指令，请查看主窗口回复~",
      raw: created,
    };
  } catch (err) {
    return {
      ok: false,
      error: `发送给 Antigravity 失败: ${err?.message || String(err)}`,
    };
  }
}

function isLocalRequest(req, listenPort = 0) {
  const hostHdr = String(req.headers.host || "").toLowerCase();
  const hostRe = listenPort > 0
    ? new RegExp(`^(?:127\\.0\\.0\\.1|localhost):${listenPort}$`)
    : /^(?:127\.0\.0\.1|localhost)(?::\d+)?$/;
  const hostOk = Boolean(hostHdr) && hostRe.test(hostHdr);
  const originHdr = String(req.headers.origin || "").trim();
  const originRe = listenPort > 0
    ? new RegExp(`^http:\\/\\/(?:127\\.0\\.0\\.1|localhost):${listenPort}$`, "i")
    : /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/i;
  const originOk = !originHdr || originRe.test(originHdr);
  return hostOk && originOk;
}

async function readJsonBody(req, maxBytes = 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw Object.assign(new Error("Payload Too Large"), { httpStatus: 413 });
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw Object.assign(new Error("Invalid JSON payload"), { httpStatus: 400 });
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw Object.assign(new Error("JSON body must be an object"), { httpStatus: 400 });
  }
  return parsed;
}

function floatingUrlForPort(port) {
  return port ? `http://127.0.0.1:${port}/floating?mode=floating` : "";
}

function createLoopbackServer({ sidecarApp = null, requireToken = true, smokeReadOnly = false } = {}) {
  const server = http.createServer(async (req, res) => {
    try {
      res.setHeader("Cache-Control", CACHE_CONTROL);
      const listenPort = server.address()?.port || 0;
      if (!isLocalRequest(req, listenPort)) {
        res.writeHead(403, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: false, error: "Forbidden" }));
        return;
      }

      const url = new URL(req.url || "/", "http://127.0.0.1");
      if (url.pathname === "/" || url.pathname === "/pane" || url.pathname === "/index.html") {
        const view = url.searchParams.get("mode") === "floating" ? "floating" : "pane";
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(renderIndexHtml(view));
        return;
      }
      if (url.pathname === "/sidebar" || url.pathname === "/global") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(renderIndexHtml("sidebar"));
        return;
      }
      if (url.pathname === "/floating") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(renderIndexHtml("floating"));
        return;
      }
      if (url.pathname === "/preload.js") {
        res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
        res.end("/* desktop loopback mode */");
        return;
      }
      if (Object.hasOwn(STATIC_ROUTES, url.pathname)) {
        const meta = STATIC_ROUTES[url.pathname];
        const isBinary = meta.type.startsWith("image/");
        res.writeHead(200, { "Content-Type": meta.type });
        res.end(readFileSafe(meta.file, isBinary ? null : "utf8"));
        return;
      }

      const isProtectedApi = url.pathname.startsWith("/api/");
      const isSmokePublicGet = smokeReadOnly && req.method === "GET" && (url.pathname === "/api/profile" || url.pathname === "/api/plugins" || url.pathname === "/api/pet-status");
      if (isProtectedApi && requireToken && !isSmokePublicGet) {
        const supplied = req.headers["x-pet-token"];
        if (supplied !== BRIDGE_TOKEN) {
          res.writeHead(401, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ ok: false, error: "Unauthorized" }));
          return;
        }
      }

      if (req.method === "GET" && url.pathname === "/api/profile") {
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify(getProfileSummary()));
        return;
      }
      if (req.method === "GET" && url.pathname === "/api/plugins") {
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify(listInstalledPlugins()));
        return;
      }
      const floatingUrl = floatingUrlForPort(listenPort);
      if (req.method === "GET" && url.pathname === "/api/pet-status") {
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ...getFloatingStatus(floatingUrl), hasAntigravityBridge: Boolean(sidecarApp) }));
        return;
      }

      if (req.method === "POST") {
        const rawType = String(req.headers["content-type"] || "");
        const mediaType = rawType.split(";")[0].trim().toLowerCase();
        if (mediaType !== "application/json") {
          res.writeHead(415, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ ok: false, error: "Content-Type must be application/json" }));
          return;
        }
        const body = await readJsonBody(req);
        let result = { ok: false, error: "Not found" };
        let status = 404;

        if (url.pathname === "/api/snapshot") {
          status = 200;
          result = await handleSnapshot(body);
        } else if (url.pathname === "/api/clipboard") {
          status = 200;
          result = await handleClipboard();
        } else if (url.pathname === "/api/notebook") {
          status = 200;
          result = await handleUploadNotebook(sidecarApp, body);
        } else if (url.pathname === "/api/note") {
          status = 200;
          result = handleSaveNote(body);
        } else if (url.pathname === "/api/briefing") {
          status = 200;
          result = await handleBriefing();
        } else if (url.pathname === "/api/codex") {
          status = 200;
          result = await handleCodex(body);
        } else if (url.pathname === "/api/antigravity") {
          status = 200;
          result = await handleAntigravitySend(sidecarApp, body);
        } else if (url.pathname === "/api/pet-prefs") {
          result = handleSavePetPrefs(body);
          status = result.httpStatus || 200;
        } else if (url.pathname === "/api/launch-floating" || url.pathname === "/api/toggle-floating") {
          result = await toggleFloating(floatingUrl, url.pathname === "/api/launch-floating" ? "start" : body.action);
          status = result.httpStatus || 200;
        }
        res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify(result));
        return;
      }

      res.writeHead(404);
      res.end("Not found");
    } catch (err) {
      const code = err?.httpStatus || 500;
      if (!res.headersSent) {
        res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" });
      }
      res.end(JSON.stringify({ ok: false, error: err?.message || "Internal error" }));
    }
  });

  return server;
}

const isStandalone = process.argv.includes("--standalone") || !process.env.ANTIGRAVITY_SIDECAR_WEB_PORT;

if (!isStandalone) {
  const bootSig = getUiSignature();
  const watchTimer = setInterval(() => {
    if (getUiSignature() !== bootSig) process.exit(0);
  }, 1000);
  watchTimer.unref();

  const { SidecarApp, Response } = await import("sidecar_sdk");
  const app = new SidecarApp();

  const bridgeServer = createLoopbackServer({ sidecarApp: app, requireToken: true });
  let bridgePort = 0;
  await new Promise((resolve) => {
    bridgeServer.listen(0, "127.0.0.1", () => {
      bridgePort = bridgeServer.address()?.port || 0;
      resolve();
    });
  });
  const bridgeUrl = floatingUrlForPort(bridgePort);
  const jsonResponse = result => new Response(JSON.stringify(result), {
    contentType: "application/json; charset=utf-8", status: result.httpStatus || 200, headers: NO_CACHE,
  });

  const pages = { "/": "pane", "/pane": "pane", "/sidebar": "sidebar", "/global": "sidebar", "/floating": "floating" };
  for (const [route, view] of Object.entries(pages)) {
    app.page(route, () => new Response(renderIndexHtml(view), {
      contentType: "text/html; charset=utf-8", headers: NO_CACHE,
    }));
  }

  for (const [route, meta] of Object.entries(STATIC_ROUTES)) {
    const isBinary = meta.type.startsWith("image/");
    app.api(route, () => new Response(readFileSafe(meta.file, isBinary ? null : "utf8"), {
      contentType: meta.type, headers: NO_CACHE,
    }), "GET");
  }

  app.api("/api/profile", () => getProfileSummary(), "GET");
  app.api("/api/plugins", () => listInstalledPlugins(), "GET");
  app.api("/api/pet-status", () => jsonResponse({ ...getFloatingStatus(bridgeUrl), hasAntigravityBridge: true }), "GET");
  app.api("/api/pet-prefs", data => jsonResponse(handleSavePetPrefs(data)), "POST");
  app.api("/api/snapshot", async (data) => await handleSnapshot(data || {}), "POST");
  app.api("/api/clipboard", async () => await handleClipboard(), "POST");
  app.api("/api/notebook", (data) => handleUploadNotebook(app, data || {}), "POST");
  app.api("/api/note", (data) => handleSaveNote(data || {}), "POST");
  app.api("/api/briefing", async () => await handleBriefing(), "POST");
  app.api("/api/codex", async (data) => await handleCodex(data || {}), "POST");
  app.api("/api/antigravity", async (data) => await handleAntigravitySend(app, data || {}), "POST");
  app.api("/api/launch-floating", async () => jsonResponse(await toggleFloating(bridgeUrl, "start")), "POST");
  app.api("/api/toggle-floating", async data => jsonResponse(await toggleFloating(bridgeUrl, data?.action)), "POST");

  // The SDK registers its own /preload.js inside run(), outside STATIC_ROUTES.
  const sdkServer = await app.run();
  sdkServer?.prependListener?.("request", (req, res) => {
    if (req.url?.split("?")[0] === "/preload.js") res.setHeader("Cache-Control", CACHE_CONTROL);
  });
} else {
  const portArgIdx = process.argv.indexOf("--port");
  const port = portArgIdx >= 0 ? Number(process.argv[portArgIdx + 1]) || 0 : 0;
  // All mutating/privileged POST /api/* endpoints ALWAYS enforce token; --smoke-ui only permits read-only GET UI preview routes!
  const smokeReadOnly = process.argv.includes("--smoke-ui");
  const server = createLoopbackServer({ sidecarApp: null, requireToken: true, smokeReadOnly });

  server.listen(port, "127.0.0.1", () => {
    const addr = server.address();
    console.log(`PET_3D_URL=http://127.0.0.1:${addr.port}/`);
  });
}
