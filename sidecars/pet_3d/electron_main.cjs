const { app, BrowserWindow, clipboard, ipcMain, screen, shell } = require("electron");
const { execFile, spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const { promisify } = require("node:util");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const PID_FILE = path.join(os.tmpdir(), "little_gravity_pet.pid");
const LOG_FILE = path.join(os.tmpdir(), "little_gravity_pet.log");
const MEMORY_DIR = path.join(os.homedir(), ".gemini", "config", "personal-assistant-memory");
const PREFS_FILE = path.join(MEMORY_DIR, "pet-prefs.json");

const MIN_SCALE = 0.24;
const MAX_SCALE = 1.80;
const DEFAULT_SCALE = 0.36;

function getArg(flag, fallback = "") {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < process.argv.length) {
    return String(process.argv[idx + 1] || "").trim();
  }
  return fallback;
}

const HAS_FLAG = (flag) => process.argv.includes(flag);
const RAW_ARG_URL = getArg("--url");
const ARG_CAPTURE = getArg("--capture");
const IS_SMOKE = HAS_FLAG("--smoke-test");
const IS_DEMO_HOVER = HAS_FLAG("--demo-hover");
const temporaryProfile = IS_SMOKE || Boolean(ARG_CAPTURE);
const profileDir = temporaryProfile
  ? path.join(os.tmpdir(), `pet_smoke_${process.pid}_${Date.now()}`)
  : path.join(MEMORY_DIR, "electron-profile");
fs.mkdirSync(profileDir, { recursive: true });
app.setPath("userData", profileDir);

let runtimeToken = String(process.env.PET_BRIDGE_TOKEN || "").trim();
let mainWindow = null;
let serverProc = null;
let dragTimer = null;
let resizeTimer = null;
let savePrefsTimer = null;
let prefsWatchTimer = null;
let lastSeenPrefsUpdatedAt = "";
let scaleChangedLocally = false;
let isInteractive = false;
let trustedOrigin = "";
let currentScale = DEFAULT_SCALE;

function clampScale(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return DEFAULT_SCALE;
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round(n * 100) / 100));
}

function dimsForScale(scale, workArea = null) {
  const s = clampScale(scale);
  let width = Math.round(Math.min(620, Math.max(255, 160 + s * 250)));
  let height = Math.round(Math.min(640, Math.max(238, 142 + s * 255)));
  if (workArea && Number.isFinite(workArea.width) && Number.isFinite(workArea.height)) {
    width = Math.min(width, Math.max(220, workArea.width));
    height = Math.min(height, Math.max(220, workArea.height));
  }
  return { width, height };
}

function loadPrefs() {
  try {
    if (fs.existsSync(PREFS_FILE)) {
      const raw = fs.readFileSync(PREFS_FILE, "utf8").replace(/^\uFEFF/, "");
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return {};
}

function syncExternalScale(prefs) {
  if (!prefs.updatedAt || prefs.updatedAt === lastSeenPrefsUpdatedAt || !Number.isFinite(prefs.petScale)) return;
  lastSeenPrefsUpdatedAt = prefs.updatedAt;
  if (clampScale(prefs.petScale) === currentScale) return;
  applyPetScale(prefs.petScale, false, false);
  mainWindow.webContents.send("pet:scale-changed", currentScale);
}

function savePrefsNow() {
  if (!mainWindow || mainWindow.isDestroyed() || temporaryProfile) return;
  try {
    const prefs = loadPrefs();
    // A position-only save must not undo a sidebar edit between polls.
    if (!scaleChangedLocally && !dragTimer && !resizeTimer) syncExternalScale(prefs);
    fs.mkdirSync(MEMORY_DIR, { recursive: true });
    const bounds = mainWindow.getBounds();
    const payload = {
      ...prefs,
      petScale: currentScale,
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      updatedAt: new Date().toISOString(),
    };
    // Keep the polling sidecar from observing partially written JSON.
    const tmp = PREFS_FILE + "." + process.pid + ".tmp";
    try {
      fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), "utf8");
      fs.renameSync(tmp, PREFS_FILE);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
    lastSeenPrefsUpdatedAt = payload.updatedAt;
    scaleChangedLocally = false;
  } catch {}
}

function scheduleSavePrefs() {
  clearTimeout(savePrefsTimer);
  savePrefsTimer = setTimeout(() => {
    savePrefsTimer = null;
    if (!dragTimer && !resizeTimer) savePrefsNow();
  }, 300);
}

function parseTrustedLoopbackUrl(rawUrl) {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" || (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost")) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writePid() {
  try {
    fs.writeFileSync(PID_FILE, String(process.pid), "utf8");
  } catch {}
}

function clearPid() {
  try {
    if (fs.existsSync(PID_FILE)) {
      const cur = fs.readFileSync(PID_FILE, "utf8").trim();
      if (cur === String(process.pid)) {
        fs.unlinkSync(PID_FILE);
      }
    }
  } catch {}
}

function logError(err) {
  try {
    fs.appendFileSync(LOG_FILE, `[${new Date().toISOString()}] ${String(err?.stack || err)}\n`, "utf8");
  } catch {}
}

function startLocalServer() {
  return new Promise((resolve, reject) => {
    const mainMjs = path.join(__dirname, "main.mjs");
    if (!runtimeToken) {
      runtimeToken = crypto.randomBytes(24).toString("hex");
    }
    const proc = spawn("node.exe", [mainMjs, "--standalone", "--port", "0"], {
      cwd: __dirname,
      env: { ...process.env, PET_BRIDGE_TOKEN: runtimeToken },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    serverProc = proc;
    let settled = false;
    let stdoutBuf = "";
    const logs = [];

    const fail = (msg) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      try { proc.kill(); } catch {}
      reject(new Error(msg));
    };

    const timeout = setTimeout(() => {
      fail(`pet_3d HTTP server startup timeout: ${logs.join("; ")}`);
    }, 10000);

    const processChunk = (buf, isStdout) => {
      const text = buf.toString("utf8");
      if (!isStdout) {
        for (const l of text.split(/\r?\n/)) {
          if (l) logs.push(l);
        }
        return;
      }
      stdoutBuf += text;
      let nlIdx;
      while ((nlIdx = stdoutBuf.indexOf("\n")) >= 0) {
        const line = stdoutBuf.slice(0, nlIdx).replace(/\r$/, "").trim();
        stdoutBuf = stdoutBuf.slice(nlIdx + 1);
        if (!line) continue;
        logs.push(line);
        if (!settled && line.startsWith("PET_3D_URL=")) {
          settled = true;
          clearTimeout(timeout);
          const base = line.split("=", 2)[1].trim();
          const parsed = parseTrustedLoopbackUrl(base);
          if (!parsed) {
            reject(new Error("Untrusted PET_3D_URL"));
            return;
          }
          parsed.pathname = "/floating";
          parsed.searchParams.set("mode", "floating");
          resolve(parsed.toString());
        }
      }
    };

    proc.stdout.on("data", (buf) => processChunk(buf, true));
    proc.stderr.on("data", (buf) => processChunk(buf, false));
    proc.on("error", (err) => fail(`Failed to spawn node.exe: ${err?.message || err}`));
    proc.on("exit", (code) => {
      if (!settled) fail(`pet_3d HTTP server exited early (${code}): ${logs.join("; ")}`);
    });
  });
}

function setMouseInteractive(next) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (IS_SMOKE) return;
  if (isInteractive === next) return;
  isInteractive = next;
  if (next) {
    mainWindow.setIgnoreMouseEvents(false);
  } else {
    mainWindow.setIgnoreMouseEvents(true, { forward: true });
  }
}

function applyPetScale(nextScale, anchorTopLeft = false, persist = true) {
  const s = clampScale(nextScale);
  currentScale = s;
  if (!mainWindow || mainWindow.isDestroyed()) return s;
  const bounds = mainWindow.getBounds();
  const display = screen.getDisplayMatching(bounds);
  const wa = display.workArea;
  const nextDims = dimsForScale(s, wa);

  let nextX = bounds.x;
  let nextY = bounds.y;
  if (!anchorTopLeft) {
    nextX = bounds.x + bounds.width - nextDims.width;
    nextY = bounds.y + bounds.height - nextDims.height;
  }
  nextX = Math.max(wa.x, Math.min(wa.x + wa.width - nextDims.width, nextX));
  nextY = Math.max(wa.y, Math.min(wa.y + wa.height - nextDims.height, nextY));
  const x = Math.round(nextX), y = Math.round(nextY);
  const matches = bounds.x === x && bounds.y === y &&
    Math.abs(bounds.width - nextDims.width) <= 1 && Math.abs(bounds.height - nextDims.height) <= 1;
  if (!matches) mainWindow.setBounds({ x, y, ...nextDims }, false);
  if (persist) {
    scaleChangedLocally = true;
    scheduleSavePrefs();
  }
  return s;
}

function stopWindowDrag() {
  if (dragTimer) {
    clearInterval(dragTimer);
    dragTimer = null;
    scheduleSavePrefs();
  }
}

function startWindowDrag() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  stopWindowDrag();
  stopWindowResize();
  const startCursor = screen.getCursorScreenPoint();
  const startBounds = mainWindow.getBounds();

  dragTimer = setInterval(() => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      stopWindowDrag();
      return;
    }
    const cur = screen.getCursorScreenPoint();
    const dx = cur.x - startCursor.x;
    const dy = cur.y - startCursor.y;
    const display = screen.getDisplayNearestPoint(cur);
    const wa = display.workArea;
    const nextX = Math.max(wa.x - 100, Math.min(wa.x + wa.width - 120, startBounds.x + dx));
    const nextY = Math.max(wa.y - 60, Math.min(wa.y + wa.height - 120, startBounds.y + dy));
    mainWindow.setPosition(Math.round(nextX), Math.round(nextY), false);
  }, 16);
}

function stopWindowResize() {
  if (resizeTimer) {
    clearInterval(resizeTimer);
    resizeTimer = null;
    scheduleSavePrefs();
  }
}

function startWindowResize() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  stopWindowResize();
  stopWindowDrag();
  const startCursor = screen.getCursorScreenPoint();
  const startBounds = mainWindow.getBounds();

  resizeTimer = setInterval(() => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      stopWindowResize();
      return;
    }
    const cur = screen.getCursorScreenPoint();
    const dx = cur.x - startCursor.x;
    const dy = cur.y - startCursor.y;
    const delta = Math.abs(dx) >= Math.abs(dy) ? dx : dy;
    const targetW = startBounds.width + delta;
    const derivedScale = clampScale((targetW - 160) / 250);
    if (Math.abs(derivedScale - currentScale) >= 0.015) {
      applyPetScale(derivedScale, true);
      if (!mainWindow.isDestroyed()) {
        mainWindow.webContents.send("pet:scale-changed", currentScale);
      }
    }
  }, 24);
}

function isTrustedSender(event) {
  if (!trustedOrigin || !mainWindow || mainWindow.isDestroyed()) return false;
  if (event?.sender !== mainWindow.webContents) return false;
  if (event?.senderFrame && event.senderFrame !== mainWindow.webContents.mainFrame) return false;
  const senderUrl = String(event?.senderFrame?.url || event?.sender?.getURL?.() || "");
  try {
    return new URL(senderUrl).origin === trustedOrigin;
  } catch {
    return false;
  }
}

ipcMain.on("pet:get-token", (evt) => {
  evt.returnValue = isTrustedSender(evt) ? runtimeToken : "";
});

ipcMain.on("pet:set-interactive", (evt, interactive) => {
  if (!isTrustedSender(evt)) return;
  setMouseInteractive(Boolean(interactive));
});

ipcMain.handle("pet:set-always-on-top", (evt, onTop) => {
  if (!isTrustedSender(evt) || !mainWindow || mainWindow.isDestroyed()) return false;
  const flag = Boolean(onTop);
  mainWindow.setAlwaysOnTop(flag, "screen-saver");
  return mainWindow.isAlwaysOnTop();
});

ipcMain.handle("pet:get-always-on-top", (evt) => {
  if (!isTrustedSender(evt) || !mainWindow || mainWindow.isDestroyed()) return true;
  return mainWindow.isAlwaysOnTop();
});

ipcMain.handle("pet:get-scale", (evt) => {
  if (!isTrustedSender(evt)) return currentScale;
  return currentScale;
});

ipcMain.handle("pet:set-scale", (evt, scale) => {
  if (!isTrustedSender(evt)) return currentScale;
  return applyPetScale(scale, false);
});

function looksSensitiveSecret(text) {
  return /(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|AIza[0-9A-Za-z\-_]{30,}|xox[baprs]-[0-9A-Za-z-]{10,}|AKIA[0-9A-Z]{16})/i.test(
    String(text || "")
  );
}

ipcMain.handle("pet:open-notebooklm", async (evt) => {
  if (!isTrustedSender(evt)) throw new Error("Untrusted IPC sender");
  await shell.openExternal("https://notebooklm.google.com/");
});

ipcMain.handle("pet:read-clipboard", (evt) => {
  if (!isTrustedSender(evt)) return { ok: false, sensitive: false, text: "" };
  try {
    const raw = String(clipboard.readText() || "").trim();
    if (!raw) return { ok: true, sensitive: false, text: "", message: "剪贴板目前是空的（或非文本）~" };
    if (looksSensitiveSecret(raw)) {
      return { ok: true, sensitive: true, text: "[检测到疑似密钥/私钥，已出于安全拦截展示与入库]" };
    }
    return { ok: true, sensitive: false, text: raw.slice(0, 8000) };
  } catch {
    return { ok: true, sensitive: false, text: "", message: "剪贴板当前不可读" };
  }
});

const VK_RMENU = 0xA5, VK_LMENU = 0xA4, VK_SPACE = 0x20;
const canTriggerVoice = process.platform === "win32" && !temporaryProfile;
const queryRegistry = promisify(execFile);

// Doubao stores the Alt bit (1) plus a side flag (0x800 for right Alt).
// Accept only the voice shortcuts we can reproduce safely.
function voiceShortcut(shortcut) {
  if (!shortcut) return null;
  const item = Array.isArray(shortcut) ? { modifiers: shortcut, keyCode: 0 } : shortcut;
  if (typeof item !== "object" || item.enabled === false) return null;
  const key = Number(item.keyCode ?? 0);
  const rawFlags = item.modifiers ?? item.modifierFlags ?? 0;
  const side = String(Array.isArray(rawFlags) ? rawFlags.join(",") : rawFlags).replace(/[_ -]/g, "").toLowerCase();
  let alt;
  if (key === VK_RMENU || key === VK_LMENU) alt = key;
  else if (key !== 0 && key !== VK_SPACE && key !== 0x12 && key !== -2) return null;
  else if (["leftalt", "lalt", "1025", "1024", "0xa4", "164"].includes(side)) alt = VK_LMENU;
  else if (["rightalt", "ralt", "alt", "2049", "2048", "1", "0xa5", "165", "0x12", "18"].includes(side) || key === 0x12) alt = VK_RMENU;
  else return null;
  return { alt, space: key === VK_SPACE };
}

function voiceSettings(state) {
  const single = voiceShortcut(state?.singleClick ?? state?.voiceShortcut);
  const hold = state?.longPress ?? state?.voiceLongPressShortcut;
  const long = voiceShortcut(hold);
  if (!single && !long) return null;
  const holdMs = Number(hold?.holdMs);
  return { single, long, holdMs: Number.isInteger(holdMs) && holdMs > 0 ? Math.min(2000, holdMs) : 180 };
}

async function detectDoubaoVoiceHotkey() {
  try {
    const { stdout } = await queryRegistry("reg.exe", ["query",
      "HKCU\\Software\\DoubaoIme\\Interop\\Voice\\v1\\Sessions", "/s"],
      { windowsHide: true, timeout: 2000, maxBuffer: 1024 * 1024 });
    const sessions = [];
    for (const line of stdout.split(/\r?\n/)) {
      const json = line.match(/\bREG_(?:EXPAND_)?SZ\s+(\{.*\})/);
      if (!json) continue;
      try {
        const session = JSON.parse(json[1]);
        const settings = voiceSettings(session.state ?? session);
        if (!settings) continue;
        const stamp = session.updatedAt ?? session.updatedAtMs ?? session.timestamp ?? session.state?.updatedAt;
        sessions.unshift({ settings, active: Boolean(session.active ?? session.isActive ?? session.state?.active),
          time: Number(stamp) || Date.parse(stamp) || 0 });
      } catch { /* Ignore malformed or expired session records. */ }
    }
    sessions.sort((a, b) => b.active - a.active || b.time - a.time);
    if (sessions.length) return sessions[0].settings;
  } catch { /* No live IME session. */ }
  if (process.env.APPDATA) {
    try {
      const file = path.join(process.env.APPDATA, "DoubaoIME", "conf", "config.json");
      const config = JSON.parse((await fs.promises.readFile(file, "utf8")).replace(/^\uFEFF/, ""));
      const settings = voiceSettings(config.voice ?? config);
      if (settings) return settings;
    } catch { /* First run or missing config. */ }
  }
  return { single: { alt: VK_RMENU, space: false }, holdMs: 180 };
}

let detection, detectedAt = 0;
async function getVoiceConfig() {
  const pref = loadPrefs().doubaoTriggerMode;
  const mode = ["right-alt-tap", "right-alt-hold", "left-alt-tap", "focus-only"].includes(pref) ? pref : "auto";
  if (!canTriggerVoice || mode === "focus-only") return { mode: "focus-only", toggle: false };
  if (!detection || Date.now() - detectedAt > 12000) {
    detectedAt = Date.now();
    detection = detectDoubaoVoiceHotkey();
  }
  const { single, long, holdMs } = await detection;
  const auto = mode === "auto";
  const shortcut = auto ? single || long : { alt: mode === "left-alt-tap" ? VK_LMENU : VK_RMENU, space: false };
  const hold = mode === "right-alt-hold" || (auto && !single);
  const label = (hold ? "长按" : "") + (shortcut.alt === VK_RMENU ? "右Alt" : "左Alt") + (shortcut.space ? "+空格" : "");
  return { mode, ...shortcut, holdMs: hold ? holdMs : 0, toggle: !hold, label };
}

// The mouse member gives the native INPUT union its correct size on x86 and x64.
const sendInputSource = `
using System;
using System.Runtime.InteropServices;
using System.Threading;
public static class PetVoice {
  [StructLayout(LayoutKind.Sequential)] struct Keyboard {
    public ushort vk, scan; public uint flags, time; public UIntPtr extra;
  }
  [StructLayout(LayoutKind.Sequential)] struct Mouse {
    public int x, y; public uint data, flags, time; public UIntPtr extra;
  }
  [StructLayout(LayoutKind.Explicit)] struct Payload {
    [FieldOffset(0)] public Keyboard key; [FieldOffset(0)] public Mouse mouse;
  }
  [StructLayout(LayoutKind.Sequential)] struct Input { public uint type; public Payload data; }
  [DllImport("user32.dll")] static extern uint SendInput(uint count, Input[] input, int size);
  [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint type);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  const uint KEYEVENTF_EXTENDEDKEY = 0x0001, KEYEVENTF_KEYUP = 0x0002;
  static Input Key(ushort vk, bool up) {
    Input i = new Input();
    i.type = 1;
    i.data.key.vk = vk;
    i.data.key.scan = (ushort)MapVirtualKey(vk, 0);
    i.data.key.flags = (vk == 0xA5 ? KEYEVENTF_EXTENDEDKEY : 0u) | (up ? KEYEVENTF_KEYUP : 0u);
    return i;
  }
  static bool Send(params Input[] keys) {
    return SendInput((uint)keys.Length, keys, Marshal.SizeOf(typeof(Input))) == keys.Length;
  }
  public static bool Trigger(long hwnd, ushort alt, bool space, int hold) {
    if (GetForegroundWindow().ToInt64() != hwnd) return false;
    Input[] down = space ? new Input[]{Key(alt,false),Key(32,false)} : new Input[]{Key(alt,false)};
    Input[] up = space ? new Input[]{Key(32,true),Key(alt,true)} : new Input[]{Key(alt,true)};
    bool ok = false;
    try {
      ok = Send(down);
      if (ok) Thread.Sleep(hold > 0 ? hold : 16);
    } finally { ok = Send(up) && ok; }
    return ok;
  }
}
`.replace(/\s+/g, " ").trim();

let voiceWorker, voiceReady, voiceBusy = false, openedToggle, quitting = false, voiceSuppressUntil = 0;
function startVoiceWorker() {
  if (!canTriggerVoice || quitting) throw Error("Voice worker unavailable");
  if (voiceWorker) return voiceReady;
  const proc = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "-"],
    { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
  voiceWorker = proc;
  const output = createInterface({ input: proc.stdout });
  let closed = false;
  function stop() {
    if (closed) return;
    closed = true;
    if (voiceWorker === proc) voiceWorker = null;
    try { output.close(); } catch {}
    if (!proc.killed) try { proc.kill(); } catch {}
  }
  proc.once("exit", stop);
  proc.once("error", stop);
  proc.stdin.on("error", stop);
  function request(command) {
    if (closed || !proc.stdin.writable) return Promise.reject(Error("语音助手已退出"));
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => { stop(); fail(Error("豆包快捷键超时")); }, 6000);
      const cleanup = () => {
        clearTimeout(timer);
        output.off("close", onClose);
        output.off("line", onLine);
        proc.off("exit", onClose);
        proc.off("error", onClose);
      };
      const fail = (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };
      const onClose = () => fail(Error("豆包快捷键工作进程已关闭"));
      const onLine = line => {
        if (settled) return;
        settled = true;
        cleanup();
        if (line === "True") resolve();
        else reject(Error("豆包快捷键未发送，请确认桌宠窗口已聚焦。"));
      };
      output.once("line", onLine);
      output.once("close", onClose);
      proc.once("exit", onClose);
      proc.once("error", onClose);
      try {
        proc.stdin.write(command + "\r\n");
      } catch (err) {
        fail(err);
      }
    });
  }
  // Commands are single lines, with only native window handles and validated numbers as arguments.
  voiceReady = request("try { Add-Type -ErrorAction Stop -TypeDefinition '" + sendInputSource +
    "'; $true } catch { $false }").then(() => request).catch(err => { stop(); throw err; });
  return voiceReady;
}

ipcMain.handle("pet:get-voice-config", async evt => {
  if (!isTrustedSender(evt)) throw Error("Untrusted IPC sender");
  const config = await getVoiceConfig();
  if (!quitting && config.mode !== "focus-only") startVoiceWorker().catch(() => {});
  return config;
});

ipcMain.handle("pet:trigger-doubao-voice", async (evt, action) => {
  if (!isTrustedSender(evt) || !["open", "close"].includes(action)) throw Error("Invalid voice request");
  if (!canTriggerVoice || voiceBusy) return { ok: false, toggle: false };
  voiceBusy = true;
  try {
    const config = action === "close" ? openedToggle : await getVoiceConfig();
    openedToggle = null;
    if (!config || config.mode === "focus-only") return { ok: true, toggle: false, mode: "focus-only" };
    const request = await startVoiceWorker();
    if (!mainWindow || mainWindow.isDestroyed()) return { ok: false };
    setMouseInteractive(true);
    mainWindow.show();
    mainWindow.moveTop();
    mainWindow.focus();
    if (typeof app.focus === "function") app.focus({ steal: true });
    for (let i = 0; i < 10 && !mainWindow.isFocused(); i++) {
      await new Promise((r) => setTimeout(r, 15));
    }
    if (mainWindow.isDestroyed() || !mainWindow.isFocused()) return { ok: false };
    await new Promise((r) => setTimeout(r, 25));
    const handle = mainWindow.getNativeWindowHandle();
    const hwnd = handle.length === 8 ? handle.readBigInt64LE() : handle.readInt32LE();
    voiceSuppressUntil = Date.now() + (config.holdMs || 0) + 450;
    await request("[PetVoice]::Trigger(" + hwnd + ", " + config.alt + ", $" + config.space + ", " + config.holdMs + ")");
    if (action === "open" && config.toggle) openedToggle = config;
    return { ok: true, ...config };
  } finally {
    voiceBusy = false;
  }
});

ipcMain.on("pet:focus-window", (evt) => {
  if (!isTrustedSender(evt) || !mainWindow || mainWindow.isDestroyed()) return;
  setMouseInteractive(true);
  mainWindow.show();
  mainWindow.focus();
});

ipcMain.on("pet:drag-start", (evt) => {
  if (!isTrustedSender(evt)) return;
  startWindowDrag();
});
ipcMain.on("pet:drag-stop", (evt) => {
  if (!isTrustedSender(evt)) return;
  stopWindowDrag();
});
ipcMain.on("pet:resize-start", (evt) => {
  if (!isTrustedSender(evt)) return;
  startWindowResize();
});
ipcMain.on("pet:resize-stop", (evt) => {
  if (!isTrustedSender(evt)) return;
  stopWindowResize();
});
ipcMain.on("pet:minimize", (evt) => {
  if (!isTrustedSender(evt)) return;
  stopWindowDrag();
  stopWindowResize();
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.minimize();
});
ipcMain.on("pet:close", (evt) => {
  if (!isTrustedSender(evt)) return;
  stopWindowDrag();
  stopWindowResize();
  app.quit();
});

app.on("child-process-gone", (_evt, details) => {
  logError("child-process-gone: " + JSON.stringify(details));
});

function failLaunch(err) {
  logError(err);
  console.error(err);
  process.exitCode = 1;
  app.quit();
}

const gotLock = temporaryProfile || app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    if (!temporaryProfile) writePid();
    let parsedUrl = parseTrustedLoopbackUrl(RAW_ARG_URL);
    if (RAW_ARG_URL && !parsedUrl) {
      throw new Error("Rejected non-loopback --url argument");
    }
    if (!parsedUrl) {
      const generated = await startLocalServer();
      parsedUrl = new URL(generated);
    }
    if (IS_DEMO_HOVER) {
      parsedUrl.searchParams.set("demoHover", "1");
    }
    trustedOrigin = parsedUrl.origin;

    const prefs = loadPrefs();
    currentScale = Number.isFinite(prefs.petScale) ? clampScale(prefs.petScale) : DEFAULT_SCALE;
    lastSeenPrefsUpdatedAt = prefs.updatedAt || "";
    const workArea = screen.getPrimaryDisplay().workArea;
    const { width: winW, height: winH } = dimsForScale(currentScale, workArea);
    let x = Math.max(workArea.x, workArea.x + workArea.width - winW - 12);
    let y = Math.max(workArea.y, workArea.y + workArea.height - winH - 6);
    if (!IS_SMOKE && Number.isFinite(Number(prefs.x)) && Number.isFinite(Number(prefs.y))) {
      x = Math.max(workArea.x, Math.min(workArea.x + workArea.width - winW, Number(prefs.x)));
      y = Math.max(workArea.y, Math.min(workArea.y + workArea.height - winH, Number(prefs.y)));
    }

    mainWindow = new BrowserWindow({
      width: winW,
      height: winH,
      x,
      y,
      transparent: true,
      frame: false,
      hasShadow: false,
      resizable: false,
      maximizable: false,
      minimizable: true,
      alwaysOnTop: true,
      skipTaskbar: false,
      backgroundColor: "#00000000",
      title: "小重力 3D 伴侣",
      webPreferences: {
        preload: path.join(__dirname, "electron_preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });

    mainWindow.setMenuBarVisibility(false);
    mainWindow.removeMenu?.();
    mainWindow.webContents.on("before-input-event", (evt, input) => {
      if (Date.now() <= voiceSuppressUntil && (input.alt || input.key === "Alt") && (input.key === " " || input.code === "Space" || input.key === "Alt")) {
        evt.preventDefault();
      }
    });
    mainWindow.setAlwaysOnTop(true, "screen-saver");
    if (!IS_SMOKE) {
      mainWindow.setIgnoreMouseEvents(true, { forward: true });
    }

    mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    mainWindow.webContents.on("will-navigate", (evt, navUrl) => {
      const p = parseTrustedLoopbackUrl(navUrl);
      if (!p || p.origin !== trustedOrigin) {
        evt.preventDefault();
      }
    });

    mainWindow.on("close", () => {
      stopWindowDrag();
      stopWindowResize();
      clearTimeout(savePrefsTimer);
      savePrefsNow();
    });
    mainWindow.on("blur", () => {
      stopWindowDrag();
      stopWindowResize();
      setMouseInteractive(false);
    });
    mainWindow.webContents.on("did-start-loading", () => {
      stopWindowDrag();
      stopWindowResize();
      setMouseInteractive(false);
    });
    mainWindow.webContents.on("render-process-gone", (_evt, details) => {
      logError("render-process-gone: " + JSON.stringify(details));
      if (IS_SMOKE) return failLaunch(new Error("Renderer exited during smoke test"));
      stopWindowDrag();
      stopWindowResize();
      setMouseInteractive(false);
    });

    mainWindow.webContents.on("did-finish-load", async () => {
      if (!mainWindow.isDestroyed()) {
        mainWindow.webContents.send("pet:scale-changed", currentScale);
      }
      if (temporaryProfile) try {
        await new Promise((r) => setTimeout(r, IS_DEMO_HOVER ? 1800 : 3300));
        if (mainWindow.isDestroyed()) throw new Error("Window closed before capture");
        if (ARG_CAPTURE) {
          const img = await mainWindow.webContents.capturePage();
          if (img.isEmpty()) throw new Error("Empty pet capture");
          fs.mkdirSync(path.dirname(ARG_CAPTURE), { recursive: true });
          fs.writeFileSync(ARG_CAPTURE, img.toPNG());
        }
        if (IS_SMOKE) {
          console.log("SMOKE_OK");
          app.quit();
        }
      } catch (err) {
        failLaunch(err);
      }
    });

    await mainWindow.loadURL(parsedUrl.toString());
    if (!temporaryProfile) {
      prefsWatchTimer = setInterval(() => {
        if (dragTimer || resizeTimer || savePrefsTimer || !mainWindow || mainWindow.isDestroyed()) return;
        syncExternalScale(loadPrefs());
      }, 1500);
      prefsWatchTimer.unref();
    }
  }).catch(failLaunch);

  app.on("will-quit", () => {
    quitting = true;
    voiceWorker?.kill();
    clearInterval(prefsWatchTimer);
    stopWindowDrag();
    stopWindowResize();
    clearTimeout(savePrefsTimer);
    if (!temporaryProfile) clearPid();
    if (serverProc && !serverProc.killed) {
      try { serverProc.kill(); } catch {}
    }
    if (temporaryProfile) {
      try { fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 2 }); }
      catch (err) { logError(err); }
    }
  });

  app.on("window-all-closed", () => {
    app.quit();
  });
}
