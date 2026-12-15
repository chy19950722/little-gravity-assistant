import * as THREE from "./vendor/three.module.js";
import { OrbitControls } from "./vendor/OrbitControls.js";

const $ = id => document.getElementById(id);
const params = new URLSearchParams(window.__ANTIGRAVITY_SIDECAR_SEARCH__ || location.search);
const electron = window.electronPet;
const initialToken = (typeof electron?.getBridgeToken === "function" ? electron.getBridgeToken() : "") || window.__PET_RUNTIME_TOKEN__ || "";
async function resolveToken() {
  if (initialToken) return initialToken;
  if (window.__PET_RUNTIME_TOKEN__) return window.__PET_RUNTIME_TOKEN__;
  if (typeof window.pywebview?.api?.get_bridge_token === "function") {
    try {
      const pyTok = await window.pywebview.api.get_bridge_token();
      if (pyTok) { window.__PET_RUNTIME_TOKEN__ = pyTok; return pyTok; }
    } catch {}
  }
  return "";
}
function detectViewMode() {
  const mode = document.documentElement.dataset.petView;
  if (["sidebar", "pane", "floating"].includes(mode)) return mode;
  const viewParam = params.get("view");
  if (viewParam === "sidebar") return "sidebar";
  if (params.get("mode") === "floating" || location.pathname === "/floating") return "floating";
  if (location.pathname === "/sidebar" || location.pathname === "/global") return "sidebar";
  return "pane";
}
const mode = detectViewMode();
const isFloatingMode = mode === "floating";
for (const el of [document.documentElement, document.body]) el.classList.add(mode + "-mode");
const canvas = $("petCanvas"), stageWrap = $("stageWrap"), speechText = $("speechText");
const assistantTitle = $("assistantTitle"), cmdInput = $("cmdInput"), btnSend = $("btnSend");
const petFallbackImg = $("petFallbackImg"), petHint = $("petHint"), btnToggleFloat = $("btnToggleFloat");
const resultWrap = $("resultWrap"), resultBox = $("resultBox");
const demoHover = [params, new URLSearchParams(location.search)].some(query => query.get("demoHover") === "1");
if (demoHover) document.body.classList.add("pet-hovered", "speech-visible");
let target = initialToken || window.sidecar ? "antigravity" : "codex";
let speechTimer;
let modelHit = false, zoneHit = false, dragging = false, listening = false, voiceArmed = false, speechFinalized = false;
let releaseTimer, interactive, autoTimer, recognition, composing = false;
let lastSentGuard = null, placeholderTimer, lastVoiceTriggerAt = 0, voiceToggle = false, triggeringVoice = false;
let voiceEpoch = 0, blurDisarmTimer = null, sendSeq = 0;
let petScale = 0.36, resizing = false, speakingUntil = 0;
let scaleTimer = null, scaleRevision = 0;
// Match the visible model height to the window's 255 px per scale unit.
// The minimum window still leaves space for controls at the smallest sizes.
function petHeight(hover) {
  const h = stageWrap.clientHeight, w = stageWrap.clientWidth;
  if (!isFloatingMode) return Math.max(1, Math.min(h - 32, w * 1.32));
  const desired = 255 * petScale + 74 - 30 * hover;
  return Math.max(1, Math.min(desired, h - 54 - 44 * hover, (w - 82 * hover) * 1.32));
}
function updateScaleDisplay(scale) {
  $("petScaleLabel").textContent = Math.round(scale * 100) + "%";
  $("petScaleSlider").value = scale.toFixed(2);
  if (isFloatingMode) petFallbackImg.style.width = petFallbackImg.style.height =
    Math.max(64, petHeight(document.body.classList.contains("pet-hovered") ? 1 : 0)) + "px";
}
function applyScale(scale) {
  if (!Number.isFinite(scale)) return;
  scaleRevision++;
  petScale = THREE.MathUtils.clamp(Math.round(scale * 100) / 100, 0.24, 1.80);
  updateScaleDisplay(petScale);
}
function persistScale() {
  clearTimeout(scaleTimer);
  scaleTimer = null;
  electron?.setPetScale?.(petScale);
}
$("petScaleSlider").step = "0.01";
updateScaleDisplay(petScale);
electron?.getPetScale?.().then(scale => {
  if (!scaleRevision) applyScale(scale);
}).catch(() => {});
electron?.onScaleChanged?.(applyScale);

async function apiJson(url, options = {}) {
  const client = window.sidecar?.fetch ? window.sidecar : window;
  const headers = { "Content-Type": "application/json", ...options.headers };
  const activeTok = await resolveToken();
  if (activeTok) headers["x-pet-token"] = activeTok;
  const res = await client.fetch(url, { ...options, headers });
  const data = typeof res?.json === "function" ? await res.json() : res;
  if (res?.ok === false || data?.ok === false) throw Error(data?.error || "请求失败 " + (res.status || ""));
  return data;
}

function syncHover() {
  if (!isFloatingMode) return;
  const wanted = demoHover || zoneHit || modelHit || dragging || resizing || listening || voiceArmed || (document.hasFocus() && document.activeElement === cmdInput);
  function apply(value) {
    if (interactive === value) return;
    interactive = value;
    document.body.classList.toggle("pet-hovered", value);
    if (!value) {
      $("petScalePopover").classList.add("hidden");
      if (!document.hasFocus()) cmdInput.blur();
    }
    updateScaleDisplay(petScale);
    electron?.setInteractive(value);
  }
  if (wanted) {
    clearTimeout(releaseTimer);
    releaseTimer = null;
    apply(true);
  } else if (!releaseTimer) {
    releaseTimer = setTimeout(() => { releaseTimer = null; apply(false); }, 380);
  }
}
function say(text) {
  speechText.textContent = speechText.title = String(text ?? "");
  clearTimeout(speechTimer);
  document.body.classList.add("speech-visible");
  if (!demoHover) speechTimer = setTimeout(() => document.body.classList.remove("speech-visible"), 2600);
  speakingUntil = performance.now() + Math.min(2600, speechText.textContent.length * 95);
}
let notebookCopy = "";
function showResult(text) {
  notebookCopy = "";
  $("btnOpenNotebookLM").classList.add("hidden");
  resultBox.textContent = text;
  resultWrap.classList.remove("hidden");
  syncHover();
}
$("btnOpenNotebookLM").onclick = async () => {
  try {
    if (electron) await electron.openNotebookLM();
    else window.open("https://notebooklm.google.com/", "_blank", "noopener,noreferrer");
  } catch (err) { say(err.message); }
};
$("btnHideResult").onclick = () => { resultWrap.classList.add("hidden"); syncHover(); };
$("btnCopyResult").onclick = async () => {
  try { await navigator.clipboard.writeText(notebookCopy || resultBox.textContent); say("复制好了。"); }
  catch { say("请选中反馈文字复制。"); }
};
function renderTarget() {
  $("btnTargetToggle").classList.toggle("codex", target === "codex");
  $("targetIcon").textContent = target === "codex" ? "⚡" : "🧭";
  $("targetLabel").textContent = target === "codex" ? "Codex" : "Antigravity";
}
renderTarget();
$("btnTargetToggle").onclick = () => {
  disarmVoice();
  target = target === "codex" ? "antigravity" : "codex";
  renderTarget();
};
document.querySelectorAll(".interactive-zone").forEach(zone => {
  zone.onmouseenter = () => { zoneHit = true; syncHover(); };
  zone.onmouseleave = () => { zoneHit = false; syncHover(); };
});
cmdInput.onfocus = syncHover;
function handleVoiceBlur() {
  clearTimeout(blurDisarmTimer);
  if (!voiceArmed) return syncHover();
  const wait = 1500 - (Date.now() - lastVoiceTriggerAt);
  if (wait <= 0) {
    disarmVoice({ closeNative: true });
  } else {
    blurDisarmTimer = setTimeout(() => {
      if (voiceArmed && (!document.hasFocus() || document.activeElement !== cmdInput)) disarmVoice({ closeNative: true });
    }, wait + 60);
  }
  syncHover();
}
cmdInput.onblur = handleVoiceBlur;
$("btnFloatScale").onclick = () => $("petScalePopover").classList.toggle("hidden");
$("petScaleSlider").oninput = e => {
  applyScale(e.target.valueAsNumber);
  if (scaleTimer === null) scaleTimer = setTimeout(persistScale, 40);
};
$("btnScaleReset").onclick = () => { applyScale(0.36); persistScale(); };
$("btnFloatMood").onclick = () => $("btnModeCycle").click();
$("btnFloatDrag").onpointerdown = event => {
  if (event.button !== 0 || !electron) return;
  startDrag(event);
};
function startDrag(event) {
  event.currentTarget.setPointerCapture(event.pointerId);
  dragging = true; electron?.startDrag?.(); syncHover();
}
let dragCandidate = null;
let canvasHit = () => false;
let bouncePet = () => {};
const pulseTimers = new WeakMap();
function pulseButton(el) {
  clearTimeout(pulseTimers.get(el));
  el.classList.remove("btn-pop", "btn-success-flash");
  void el.offsetWidth;
  el.classList.add("btn-pop", "btn-success-flash");
  pulseTimers.set(el, setTimeout(() => el.classList.remove("btn-pop", "btn-success-flash"), 440));
  bouncePet(1.55);
}
// Capture clicks before async actions disable controls. Includes dynamic plugin buttons.
document.addEventListener("click", event => {
  const el = event.target.closest("button");
  if (el && !el.disabled && el.getClientRects().length) pulseButton(el);
}, true);
if (isFloatingMode) cmdInput.placeholder = "说点什么…";
const defaultPlaceholder = cmdInput.placeholder;
function patPet() {
  bouncePet();
  setMood("happy", 2.6);
  spawnParticlesFn();
  say("嘿嘿，摸摸头！小重力随时准备干活~");
}
for (const surface of [canvas, petFallbackImg]) {
  surface.addEventListener("pointerdown", e => {
    if (!isFloatingMode || e.button !== 0 || !e.isPrimary || (surface === canvas && !e.altKey && !canvasHit(e))) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.altKey) return startDrag(e);
    dragCandidate = { id: e.pointerId, x: e.clientX, y: e.clientY, el: surface };
    surface.setPointerCapture(e.pointerId);
  }, true);
  surface.addEventListener("pointermove", e => {
    if (dragCandidate?.id !== e.pointerId || dragging) return;
    if (Math.hypot(e.clientX - dragCandidate.x, e.clientY - dragCandidate.y) < 4) return;
    dragCandidate = null;
    dragging = true;
    electron?.startDrag?.();
    syncHover();
  });
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
    surface.addEventListener(type, e => {
      if (dragCandidate?.id === e.pointerId) {
        dragCandidate = null;
        if (type === "pointerup") patPet();
      }
      if (dragging) stopDrag();
    });
  }
  surface.addEventListener("contextmenu", e => { if (isFloatingMode) e.preventDefault(); });
  surface.addEventListener("wheel", e => {
    if (!isFloatingMode) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    applyScale(petScale - Math.sign(e.deltaY) * 0.04);
    clearTimeout(scaleTimer);
    scaleTimer = setTimeout(persistScale, 120);
  }, { capture: true, passive: false });
}
$("btnFloatResize").onpointerdown = e => {
  if (e.button !== 0) return;
  e.currentTarget.setPointerCapture(e.pointerId);
  resizing = true;
  electron?.startResize?.();
  syncHover();
};
function stopResize() {
  if (!resizing) return;
  resizing = false;
  electron?.stopResize?.();
  syncHover();
}
$("btnFloatResize").onlostpointercapture = stopResize;
for (const type of ["pointerup", "pointercancel", "blur"]) window.addEventListener(type, stopResize);
$("btnFloatDrag").onlostpointercapture = () => stopDrag();
function stopDrag() {
  if (dragging) { electron?.stopDrag(); bouncePet(3.4); }
  dragging = false; syncHover();
}
window.addEventListener("pointerup", stopDrag);
window.addEventListener("pointercancel", stopDrag);
window.addEventListener("blur", () => {
  dragCandidate = null;
  modelHit = zoneHit = false;
  handleVoiceBlur();
  stopDrag();
});
window.addEventListener("focus", () => { interactive = undefined; syncHover(); });
const pin = $("btnFloatPin");
if (isFloatingMode && electron?.getAlwaysOnTop) {
  electron.getAlwaysOnTop().then(on => pin.classList.toggle("active", on)).catch(() => {});
}
pin.onclick = async () => {
  const on = electron ? await electron.setAlwaysOnTop(!pin.classList.contains("active")) :
    (await window.pywebview?.api?.toggle_top?.())?.onTop;
  pin.classList.toggle("active", Boolean(on));
};
$("btnFloatClose").onclick = () => {
  if (electron) electron.closePet();
  else if (window.pywebview?.api) window.pywebview.api.close_pet();
  else window.close();
};
syncHover();

function updateClearButton() {
  $("btnClearInput").classList.toggle("hidden", !cmdInput.value);
}
function setComposerText(value) {
  clearTimeout(autoTimer);
  lastSentGuard = null;
  composing = false;
  cmdInput.value = value;
  updateClearButton();
}
function renderVoice() {
  for (const button of [$("btnVoiceFloat"), $("btnVoiceInline")]) {
    button.classList.toggle("listening", voiceArmed);
    button.setAttribute("aria-pressed", String(voiceArmed));
  }
  syncHover();
}
function disarmVoice({ closeNative = false } = {}) {
  clearTimeout(autoTimer);
  clearTimeout(blurDisarmTimer);
  ++voiceEpoch;
  const shouldClose = closeNative && voiceToggle;
  voiceArmed = voiceToggle = speechFinalized = false;
  if (recognition) {
    const session = recognition;
    recognition = null;
    listening = false;
    session.abort();
  }
  if (shouldClose && electron?.triggerDoubaoVoice) electron.triggerDoubaoVoice("close").catch(() => {});
  renderVoice();
}
function clearComposer() {
  ++sendSeq;
  disarmVoice({ closeNative: true });
  setComposerText("");
  clearTimeout(placeholderTimer);
  cmdInput.placeholder = defaultPlaceholder;
  cmdInput.focus();
  setMood("idle");
}
$("btnClearInput").onclick = clearComposer;
document.querySelectorAll(".composer button, [data-action='compact'], #btnVoiceFloat").forEach(button => {
  button.onmousedown = e => e.preventDefault();
});

function scheduleSend() {
  clearTimeout(autoTimer);
  updateClearButton();
  // Only auto-send on pause in floating mode when voice input was explicitly armed and focused!
  if (isFloatingMode && voiceArmed && !composing && $("chkAutoSend").checked && cmdInput.value.trim()) {
    autoTimer = setTimeout(() => {
      if (isFloatingMode && voiceArmed && $("chkAutoSend").checked && !composing && document.hasFocus() && document.activeElement === cmdInput) sendCommand();
    }, 1500);
  }
}
$("chkAutoSend").onchange = scheduleSend;
function handleComposerInput(event) {
  // A TSF commit can be replayed after we clear the input. A fresh edit ends the guard.
  const text = cmdInput.value.trim();
  const sent = lastSentGuard?.text;
  if (sent && !composing && Date.now() - lastSentGuard.at < 450 &&
      !/paste|drop/i.test(event.inputType || "")) {
    if (sent.endsWith(text) || /^[，。！？、,.!?\s]+$/.test(text)) {
      cmdInput.value = "";
      updateClearButton();
    } else if (text.startsWith(sent)) {
      const rest = text.slice(sent.length).replace(/^[，。！？、,.!?\s]+/, "");
      cmdInput.value = rest;
      updateClearButton();
      if (!rest) lastSentGuard = null;
    } else if (text) {
      lastSentGuard = null;
    }
  } else if (text) {
    lastSentGuard = null;
  }
  scheduleSend();
}
cmdInput.oninput = handleComposerInput;
cmdInput.addEventListener("compositionstart", () => {
  lastSentGuard = null;
  composing = true;
  clearTimeout(autoTimer);
});
cmdInput.addEventListener("compositionend", event => {
  composing = false;
  handleComposerInput(event);
});
cmdInput.onkeydown = e => {
  if (e.key === "Escape") { e.preventDefault(); clearComposer(); return; }
  if (e.key?.length === 1 || e.key === "Process") lastSentGuard = null;
  if (e.key === "Enter" && !e.isComposing && !composing) { e.preventDefault(); sendCommand(); }
};
async function voice() {
  if (electron) {
    if (triggeringVoice) return;
    const opening = !voiceArmed;
    const trigger = opening || voiceToggle;
    const myEpoch = ++voiceEpoch;
    clearTimeout(autoTimer);
    clearTimeout(blurDisarmTimer);
    voiceArmed = opening;
    lastVoiceTriggerAt = Date.now();
    electron.focusWindow();
    cmdInput.focus();
    renderVoice();
    setMood(opening ? "listen" : "idle");
    triggeringVoice = true;
    try {
      const result = trigger && await electron.triggerDoubaoVoice?.(opening ? "open" : "close");
      if (myEpoch !== voiceEpoch || opening !== voiceArmed) {
        if (opening && result?.ok && result.toggle) electron.triggerDoubaoVoice?.("close").catch(() => {});
        return;
      }
      voiceToggle = opening && Boolean(result?.ok && result.toggle);
      if (!opening) return say(result?.ok === false ? "已停止自发，请手动关闭豆包。" : "已停止语音输入。");
      const hint = $("chkAutoSend").checked ? "停顿1.5秒自动发送" : "按回车发送";
      say(result?.ok && result.label ? "🎤 已发送" + result.label + "，请说话，" + hint : "请手动开启豆包听写，" + hint);
    } catch {
      say(opening ? "快捷键发送失败，请手动开启豆包听写。" : "请手动关闭豆包听写。");
    } finally {
      triggeringVoice = false;
    }
    return;
  }
  if (recognition) { recognition.stop(); return; }
  if (voiceArmed) { disarmVoice(); setMood("idle"); return; }
  voiceArmed = true;
  renderVoice();
  speechFinalized = false;
  cmdInput.focus();
  setMood("listen");
  const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
  say("我在听，也可以用豆包输入法听写。");
  if (!Speech) return;
  const prefix = cmdInput.value;
  try {
    recognition = new Speech();
    recognition.lang = "zh-CN";
    recognition.interimResults = true;
    const session = recognition;
    function stopStalled() {
      if (session !== recognition) return;
      disarmVoice();
    }
    let stallTimer = setTimeout(stopStalled, 8000);
    session.onresult = e => {
      if (session !== recognition) return;
      clearTimeout(stallTimer);
      stallTimer = setTimeout(stopStalled, 8000);
      cmdInput.value = prefix + Array.from(e.results, r => r[0].transcript).join("");
      updateClearButton();
      const last = e.results[e.results.length - 1];
      if (last && last.isFinal) {
        speechFinalized = true;
        scheduleSend();
      } else {
        speechFinalized = false;
        clearTimeout(autoTimer);
      }
    };
    session.onerror = () => {
      if (session !== recognition) return;
      speechFinalized = false;
      say("可在输入框中继续用豆包听写。");
    };
    session.onend = () => {
      clearTimeout(stallTimer);
      if (session !== recognition) return;
      listening = false; recognition = null; syncHover();
      if (speechFinalized) scheduleSend();
      if (!speechFinalized || !isFloatingMode || !$("chkAutoSend").checked) disarmVoice();
    };
    session.start(); listening = true; syncHover();
  } catch { recognition = null; say("可在输入框中继续用豆包听写。"); }
}
$("btnVoiceFloat").onclick = $("btnVoiceInline").onclick = voice;
if (electron?.getVoiceConfig) {
  // Prepare the native worker on first interaction, off the click path.
  document.addEventListener("pointerover", () => electron.getVoiceConfig().catch(() => {}), { once: true });
}
async function sendCommand(explicitPrompt = null) {
  const usingExplicit = typeof explicitPrompt === "string";
  const rawInput = usingExplicit ? explicitPrompt : cmdInput.value;
  const prompt = rawInput.trim();
  if (!prompt || btnSend.disabled || (!usingExplicit && composing)) return;
  const mySeq = ++sendSeq;
  const destination = target, label = $("targetLabel").textContent;
  if (!usingExplicit) {
    setComposerText("");
    lastSentGuard = { text: prompt, at: Date.now() };
    const guard = lastSentGuard;
    setTimeout(() => { if (lastSentGuard === guard) lastSentGuard = null; }, 520);
  }
  disarmVoice({ closeNative: true });
  btnSend.disabled = true;
  setMood("work");
  try {
    let reply;
    if (destination === "antigravity" && window.sidecar?.agent?.sendMessage) {
      try {
        await window.sidecar.agent.sendMessage(prompt);
        reply = "已发送，请在 Antigravity 主对话查看回复。";
      } catch {
        const data = await apiJson("/api/antigravity", { method: "POST", body: JSON.stringify({ prompt }) });
        reply = data.reply || "已新建或投递至 Antigravity 对话。";
      }
    } else {
      const hasTok = Boolean(await resolveToken());
      if (destination === "antigravity" && !hasTok && !window.sidecar) throw Error("未连接 Antigravity，可点击目标按钮切换到 Codex。");
      showResult("正在发送给 " + label + "…");
      const data = await apiJson("/api/" + destination, { method: "POST", body: JSON.stringify({ prompt, sandbox: "workspace-write" }) });
      reply = data.reply || "指令已送达。";
    }
    showResult(reply);
    say("✓ 已发给 " + label + "：" + prompt.slice(0, 42));
    if (!usingExplicit) {
      clearTimeout(placeholderTimer);
      cmdInput.placeholder = "✓ 已发送，可继续输入...";
      placeholderTimer = setTimeout(() => { cmdInput.placeholder = defaultPlaceholder; }, 1800);
    }
    setMood("happy", 2.5);
    spawnParticlesFn();
  } catch (err) {
    if (!usingExplicit && sendSeq === mySeq && !cmdInput.value.trim()) setComposerText(rawInput);
    showResult(err.message);
    setMood("idle");
  } finally {
    btnSend.disabled = false;
    refreshContext();
  }
}
btnSend.onclick = () => sendCommand();

async function loadPlugins() {
  $("sidebarHub").classList.remove("hidden");
  const list = $("pluginList"), search = $("pluginSearch");
  try {
    const { plugins } = await apiJson("/api/plugins");
    function render() {
      list.replaceChildren();
      function append(parent, tag, cls, text) {
        const el = document.createElement(tag);
        el.className = cls; el.textContent = text; parent.append(el); return el;
      }
      for (const p of plugins) {
        if (![p.displayName, p.description, ...p.skills].join(" ").toLowerCase().includes(search.value.trim().toLowerCase())) continue;
        const card = append(list, "article", "plugin-card", "");
        const top = append(card, "div", "plugin-card-top", "");
        append(top, "strong", "plugin-name", p.displayName);
        if (p.version) append(top, "span", "plugin-version", `v${p.version}`);
        const badgeText = p.skillsCount > 0 ? p.skillsCount + " 项技能" : p.sidecars?.length ? "UI 面板" : "规则扩展";
        append(top, "span", "plugin-badge", badgeText);
        if (p.id === "personal-assistant") {
          const control = $("chkHubFloatSwitch").parentElement.cloneNode(true);
          const input = control.querySelector("input");
          input.id = "chkCardFloatSwitch";
          control.querySelector(".pet-switch-text").textContent = "桌面宠开关";
          top.append(control);
        }
        append(card, "div", "plugin-desc", p.description);
        const actions = append(card, "div", "plugin-actions", "");
        for (const entry of p.suggestedPrompts) {
          const prompt = typeof entry === "string" ? entry : entry.prompt || entry.text;
          if (!prompt) continue;
          const pair = append(actions, "div", "plugin-prompt-pair", "");
          append(pair, "button", "plugin-prompt-btn", entry.title || prompt).onclick = () => {
            setComposerText(prompt);
            cmdInput.focus();
            btnSend.animate([{ boxShadow: "0 0 0 3px #edbb68" }, { boxShadow: "none" }], 1200);
          };
          const direct = append(pair, "button", "plugin-prompt-btn", "⚡直发");
          direct.setAttribute("aria-label", "直接发送：" + prompt);
          direct.onclick = () => {
            if (btnSend.disabled) return;
            clearTimeout(autoTimer);
            sendCommand(prompt);
          };
        }
      }
      if (!list.childElementCount) list.textContent = "没有匹配的插件。";
      renderFloatingControls(floatingRunning, btnToggleFloat.disabled);
    }
    search.oninput = render; render();
  } catch (err) { list.textContent = err.message; showResult(err.message); }
}
if (mode === "sidebar") loadPlugins();


let mood = "idle";
let moodTimer = 0;
let moodIndex = 0;
const moods = ["idle", "happy", "listen", "work"];
let spawnParticlesFn = () => {};

const focusMinutes = [25, 45, 15, 0];
let focusIndex = -1, focusEnd = 0, focusTimer;
function stopFocus(completed) {
  clearInterval(focusTimer);
  focusIndex = -1;
  focusEnd = 0;
  $("pomodoroBadge").classList.add("hidden");
  $("pomodoroText").textContent = "🍅 00:00";
  setMood(completed ? "happy" : "idle", completed ? 2.8 : 0);
  if (completed) spawnParticlesFn();
  say(completed ? "🍅 专注时间到啦！起来喝口水、远眺放松一下吧~" : "专注计时已结束。");
}
function updateFocus() {
  const seconds = Math.ceil((focusEnd - Date.now()) / 1000);
  if (seconds <= 0) return stopFocus(true);
  $("pomodoroText").textContent = "🍅 " + Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}
function cycleFocus() {
  const minutes = focusMinutes[++focusIndex];
  if (!minutes) return stopFocus(false);
  clearInterval(focusTimer);
  focusEnd = Date.now() + minutes * 60000;
  setMood("work");
  $("pomodoroBadge").classList.remove("hidden");
  updateFocus();
  focusTimer = setInterval(updateFocus, 1000);
}
$("btnPomodoroStop").onclick = () => stopFocus(false);
$("btnSaveNote").onclick = async () => {
  const text = resultBox.textContent;
  if (!text.trim()) return say("请先选择要保存的内容。");
  try {
    const data = await apiJson("/api/note", { method: "POST", body: JSON.stringify({ text }) });
    say(data.message || "已保存到 notes.md。");
  } catch (err) { say(err.message); }
};

function setMood(nextMood, duration = 0) {
  mood = focusEnd && !duration ? "work" : nextMood;
  moodTimer = duration;
}

// =========================================================
// Bind ALL UI Controls FIRST (never blocked by 3D init)
// =========================================================
const compactButtons = document.querySelectorAll("[data-action='compact']");
const contextPrefs = {
  autoCompactEnabled: [$("chkAutoCompact"), $("chkFloatAutoCompact")],
  doubaoTriggerMode: [$("selVoiceHotkey"), $("selDoubaoModeFloat")],
  autoLaunchWithSidecar: [$("chkAutoLaunchPet")],
};
$("selDoubaoModeFloat").replaceChildren(...Array.from($("selVoiceHotkey").options, option => option.cloneNode(true)));

let contextRevision = 0, lastCompactAt = null;
const pendingPrefs = new Set();
function renderContext(data) {
  const percent = data?.percent;
  const meter = Number.isFinite(percent) ? percent + "%" : "--%";
  const detail = Number.isFinite(percent)
    ? [data.model, data.usedTokens.toLocaleString() + " / " + data.limitTokens.toLocaleString() + " tokens"].filter(Boolean).join(" · ")
    : "暂无对话用量数据";
  for (const badge of [$("floatCtxPct"), $("ctxPctInline"), $("sidebarCtxBadge")]) {
    badge.textContent = (badge.id === "sidebarCtxBadge" ? "📊 上下文: " : "") + meter;
    badge.classList.toggle("ctx-warm", percent >= 45 && percent < 75);
    badge.classList.toggle("ctx-high", percent >= 75);
    badge.title = detail;
  }
  const threshold = data?.autoCompactThreshold ?? 50;
  const auto = !data?.hasAntigravityBridge ? "自动压缩需连接 Antigravity"
    : data.autoCompactEnabled ? "达" + threshold + "%自动压缩" : "自动压缩已关闭";
  $("btnFloatCompact").title = "上下文压缩（当前 " + meter + " · " + auto + "）";
  if (!data) return;
  $("autoCompactText").textContent = threshold + "%自动压缩";
  $("floatAutoCompactText").textContent = "≥" + threshold + "%自压缩";
  for (const control of contextPrefs.autoCompactEnabled) control.parentElement.title = auto;
  for (const [key, controls] of Object.entries(contextPrefs)) {
    if (pendingPrefs.has(key)) continue;
    for (const control of controls) {
      if (control.type === "checkbox") control.checked = data[key];
      else control.value = data[key];
    }
  }
  const at = data.lastAutoCompactAt;
  if (at && at !== lastCompactAt && data.lastCompactSource === "auto" && Date.now() - at < 90000) {
    if (data.lastCompactDispatched) {
      say("🎉 自动压缩请求已提交，交接记录已保存！");
      spawnParticlesFn();
    } else {
      say("已自动保存交接记录，请手动输入 /compact。");
    }
  }
  lastCompactAt = at;
}

async function refreshContext() {
  if (document.hidden) return;
  const revision = ++contextRevision;
  try {
    const data = await apiJson("/api/context-status", { cache: "no-store" });
    if (revision === contextRevision) renderContext(data);
  } catch {
    if (revision === contextRevision) renderContext(null);
  }
}

for (const [key, controls] of Object.entries(contextPrefs)) {
  for (const control of controls) control.onchange = async () => {
    const value = control.type === "checkbox" ? control.checked : control.value;
    pendingPrefs.add(key);
    for (const el of controls) el.disabled = true;
    try {
      await apiJson("/api/pet-prefs", { method: "POST", body: JSON.stringify({ [key]: value }) });
    } catch (err) {
      say("保存失败：" + err.message);
    } finally {
      pendingPrefs.delete(key);
      for (const el of controls) el.disabled = false;
      refreshContext();
    }
  };
}

async function compactContext() {
  for (const button of compactButtons) button.disabled = true;
  try {
    const result = await apiJson("/api/compact-context", { method: "POST", body: "{}" });
    let copied = false;
    if (!result.dispatched && result.slashCommand) {
      try { await navigator.clipboard.writeText(result.slashCommand); copied = true; } catch {}
    }
    showResult(result.message + "\n" + result.checkpointPath);
    say(result.dispatched
      ? "✓ 交接快照已保存并新开轻量续接对话。"
      : copied
        ? "✓ 交接快照已保存并复制 /compact，到 Antigravity 主框 Ctrl+V 回车即可压缩。"
        : "✓ 交接快照已保存，请在 Antigravity 主框输入 /compact 压缩。");
  } catch (err) {
    showResult(err.message);
    say(err.message);
  } finally {
    for (const button of compactButtons) button.disabled = false;
    refreshContext();
  }
}

document.addEventListener("visibilitychange", refreshContext);
setInterval(refreshContext, 12000);
refreshContext();

let busyAction = false;
document.querySelectorAll("[data-action]:not([data-action=voice])").forEach((btn) => {
  btn.addEventListener("click", async () => {
    const action = btn.dataset.action;
    if (action === "compact") return compactContext();
    if (action === "pomodoro") return cycleFocus();
    if (busyAction && ["notebook", "snapshot", "clipboard", "briefing"].includes(action)) return;
    if (action === "notebook") {
      const text = (!resultWrap.classList.contains("hidden") && (notebookCopy || resultBox.textContent.trim())) || cmdInput.value.trim();
      if (!text) return say("请先输入或选择要归档的内容。");
      busyAction = true;
      showResult("正在归档笔记…");
      try {
        const data = await apiJson("/api/notebook", { method: "POST", body: JSON.stringify({ text }) });
        showResult([data.message, data.localPath, data.reply].filter(Boolean).join("\n"));
        if (data.openNotebookLMHint) {
          notebookCopy = text.slice(0, 16000);
          resultBox.textContent += "\n点击「复制」即可复制笔记正文。";
          $("btnOpenNotebookLM").classList.remove("hidden");
        }
      } catch (err) { showResult(text); say(err.message); }
      finally { busyAction = false; }
      return;
    }
    if (action === "clipboard" || action === "briefing") {
      busyAction = true;
      showResult(action === "clipboard" ? "正在读取剪贴板…" : "正在生成简报…");
      try {
        let data;
        if (action === "clipboard" && typeof electron?.readClipboardText === "function") {
          data = await electron.readClipboardText();
        } else {
          data = await apiJson("/api/" + action, { method: "POST" });
        }
        if (action === "briefing") {
          showResult(data.briefing);
          setMood("happy", 2.8);
          spawnParticlesFn();
        } else if (data.text) {
          showResult(data.text);
          if (data.sensitive) return say("剪贴板中有疑似敏感信息。");
          if (!cmdInput.value) {
            disarmVoice();
            setComposerText(data.text.slice(0, 600));
          }
          say("可点击「存笔记」，或发给 Antigravity / Codex。");
        } else showResult(data.message || "剪贴板没有文本。");
      } catch (err) { showResult(err.message); }
      finally { busyAction = false; }
      return;
    }
    if (action === "wave") {
      setMood("happy", 2.8);
      spawnParticlesFn();
      say("嗨！小重力在线陪着你呢~");
    } else if (action === "listen") {
      setMood("listen", 5.0);
      say("耳朵竖起来啦 🎧 点下面输入框，直接用豆包语音说话吧！");
      cmdInput?.focus();
    } else if (action === "work") {
      setMood("work", 4.0);
      say("进入干活模式 ⚡ 随时派发任务给 Antigravity 或 Codex！");
    } else if (action === "snapshot") {
      busyAction = true;
      setMood("work", 0);
      say("正在采集桌面和近期文件动态...");
      showResult("正在扫描桌面与窗口...");
      try {
        const data = await apiJson("/api/snapshot", {
          method: "POST",
          body: JSON.stringify({ recentDays: 7, maxFiles: 6 }),
        });
        showResult(data?.snapshot || "采集完成");
        setMood("happy", 2.4);
        spawnParticlesFn();
        say("桌面快照采集好啦！看看下方简报~");
      } catch (err) {
        setMood("idle", 0);
        showResult(`采集失败: ${err.message}`);
        say("采集时出了一点小状况...");
      } finally { busyAction = false; }
    }
  });
});

$("btnModeCycle").addEventListener("click", () => {
  moodIndex = (moodIndex + 1) % moods.length;
  const next = moods[moodIndex];
  setMood(next, 0);
  if (next === "happy") spawnParticlesFn();
  const labels = {
    idle: "轻松待机中~",
    happy: "开心转圈圈 ✨",
    listen: "认真倾听模式 🎧",
    work: "专注干活模式 ⚡",
  };
  say(labels[next]);
});

const btnReconnectFloat = $("btnReconnectFloat");
const sidebarSlider = $("sidebarScaleSlider");
const syncStatus = $("syncStatusText");
let sliderActive = false;
let savingScale = false;
let statusRevision = 0;
let floatingRunning = false;

function renderFloatingControls(running, busy = false) {
  btnToggleFloat.disabled = btnReconnectFloat.disabled = busy;
  btnToggleFloat.classList.toggle("active", running);
  btnToggleFloat.textContent = running ? "关闭桌面宠" : "开启桌面宠";
  for (const input of document.querySelectorAll(".pet-switch input")) {
    input.checked = running;
    input.disabled = busy;
  }
}

function showSidebarScale(value) {
  sidebarSlider.value = String(value);
  const percent = Math.round(sidebarSlider.valueAsNumber * 100) + "%";
  $("sidebarScaleLabel").textContent = percent;
  sidebarSlider.setAttribute("aria-valuetext", percent);
}

async function refreshFloatingButton() {
  if (isFloatingMode || document.hidden || btnToggleFloat.disabled) return;
  const revision = ++statusRevision;
  try {
    const data = await apiJson("/api/pet-status", { method: "GET", cache: "no-store" });
    if (revision !== statusRevision) return;
    const running = Boolean(data.running);
    floatingRunning = running;
    renderFloatingControls(running);
    const version = data.pluginVersion ? `v${data.pluginVersion} · ` : "";
    const state = !running ? "桌宠未启动"
      : !data.hasBridge || !data.hasAntigravityBridge ? "独立模式"
      : data.sameBridge ? "已偶联桌宠" : "桥接已变更";
    const label = version + state;
    if (syncStatus.textContent !== label) syncStatus.textContent = label;
    syncStatus.title = running && !data.sameBridge ? label + "，建议点击「重连新版」" : label;
    if (!sliderActive && !savingScale && Number.isFinite(data.petScale)) showSidebarScale(data.petScale);
  } catch {
    if (revision === statusRevision) syncStatus.textContent = syncStatus.title = "状态暂不可用";
  }
}

async function changeFloating(action) {
  if (btnToggleFloat.disabled) return;
  ++statusRevision;
  const nextRunning = action === "restart" || (action === "toggle" ? !floatingRunning : action === "start");
  floatingRunning = nextRunning;
  renderFloatingControls(nextRunning, true);
  try {
    const data = await apiJson("/api/toggle-floating", {
      method: "POST",
      body: JSON.stringify({ action }),
    });
    floatingRunning = Boolean(data.running);
    if (floatingRunning) {
      setMood("happy", 2.5);
      spawnParticlesFn();
    }
    const feedback = action === "restart" ? "已请求桌面宠使用当前桥接重新启动。" : data.message;
    showResult(feedback);
    say(feedback);
  } catch (err) {
    showResult(`切换失败: ${err.message}`);
    say(`操作失败: ${err.message}`);
  } finally {
    renderFloatingControls(floatingRunning);
    refreshFloatingButton();
  }
}

if (!isFloatingMode) {
  document.addEventListener("change", event => {
    if (event.target.matches(".pet-switch input")) changeFloating(event.target.checked ? "start" : "stop");
  });
  btnToggleFloat.onclick = () => changeFloating("toggle");
  btnReconnectFloat.onclick = () => changeFloating("restart");
  sidebarSlider.onpointerdown = event => {
    sliderActive = true;
    sidebarSlider.setPointerCapture(event.pointerId);
  };
  sidebarSlider.onlostpointercapture = sidebarSlider.onpointercancel = () => { sliderActive = false; };
  sidebarSlider.oninput = () => showSidebarScale(sidebarSlider.valueAsNumber);
  let pendingSave = Promise.resolve();
  sidebarSlider.onchange = () => {
    const petScale = sidebarSlider.valueAsNumber;
    savingScale = true;
    // Serialize quick keyboard changes so the last value always wins.
    const save = pendingSave.then(() => apiJson("/api/pet-prefs", {
      method: "POST", body: JSON.stringify({ petScale }),
    })).catch(err => say("保存大小失败：" + err.message)).finally(() => {
      if (pendingSave === save) {
        savingScale = false;
        ++statusRevision;
        refreshFloatingButton();
      }
    });
    pendingSave = save;
  };
  document.addEventListener("visibilitychange", refreshFloatingButton);
  setInterval(refreshFloatingButton, 3500);
}

async function loadProfile() {
  try {
    const data = await apiJson("/api/profile", { method: "GET" });
    if (data?.ok) {
      if (assistantTitle) assistantTitle.textContent = `${data.assistantName} · 3D 伴侣`;
      say(data.greeting);
    }
  } catch {}
}

loadProfile();
refreshFloatingButton();

// =========================================================
// Three.js 3D Cute Mascot Scene (Isolated Error Boundary)
// =========================================================
function setFallback(active) {
  canvas.classList.toggle("hidden", active);
  petFallbackImg.classList.toggle("hidden", !active);
  if (active) {
    dragCandidate = null;
    stopDrag();
  }
  updateScaleDisplay(petScale);
}
petFallbackImg.onmouseenter = () => { modelHit = true; syncHover(); };
petFallbackImg.onmouseleave = () => { modelHit = false; syncHover(); };
if (!isFloatingMode) petFallbackImg.addEventListener("click", patPet);

function init3DScene() {
  const renderer = new THREE.WebGLRenderer({
    canvas, antialias: true, alpha: true, powerPreference: "default",
  });
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(Math.min(2, Math.max(isFloatingMode ? 1.6 : 1, window.devicePixelRatio || 1)));
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(24, 1, 0.1, 50);
  camera.position.set(0, 0.14, 7);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = !isFloatingMode;
  if (isFloatingMode) {
    controls.mouseButtons = { LEFT: null, MIDDLE: null, RIGHT: THREE.MOUSE.ROTATE };
    controls.enableZoom = false;
  }
  controls.dampingFactor = 0.08;
  controls.enablePan = false;
  controls.minDistance = 4;
  controls.maxDistance = 10;
  controls.minPolarAngle = Math.PI * 0.25;
  controls.maxPolarAngle = Math.PI * 0.65;

  scene.add(new THREE.HemisphereLight(0xfff9fb, 0xd4dafa, 1.46));
  function light(color, power, x, y, z) {
    const lamp = new THREE.DirectionalLight(color, power);
    lamp.position.set(x, y, z);
    scene.add(lamp);
  }
  light(0xfff0d9, 2.04, -3, 4, 4);
  light(0xd7eeff, 0.83, 4, 1, 3);
  light(0xe0f9ff, 2.3, 2, 3, -3);

  const { sin, cos, PI, sqrt } = Math;
  const vec = (x,y,z) => new THREE.Vector3(x,y,z);
  function place(parent, obj, x=0, y=0, z=0) {
    parent.add(obj);
    obj.position.set(x,y,z);
    return obj;
  }
  const group = (parent,...xyz) => place(parent, new THREE.Group(), ...xyz);
  const mesh = (parent, geo, mat, ...xyz) => place(parent, new THREE.Mesh(geo,mat), ...xyz);
  const ball = new THREE.SphereGeometry(1, 28, 20);
  function oval(parent, mat, x,y,z, w,h,d) {
    const part = mesh(parent, ball, mat, x,y,z);
    part.scale.set(w,h,d);
    return part;
  }
  function thread(parent, mat, pts, thickness, loop=false) {
    const path = new THREE.CatmullRomCurve3(pts.map(p=>vec(...p)), loop);
    return mesh(parent, new THREE.TubeGeometry(path, Math.max(16,pts.length*2), thickness, 8, loop), mat);
  }
  function lathe(parent, mat, profile, y=0, depth=1, ribs=0) {
    const curve = new THREE.SplineCurve(profile.map(([r,h]) => new THREE.Vector2(r,h)));
    const geo = new THREE.LatheGeometry(curve.getPoints(profile.length*4), ribs ? ribs*4 : 48);
    if (ribs) {
      const p = geo.attributes.position;
      for (let i=0;i<p.count;i++) {
        const x=p.getX(i), z=p.getZ(i), f=1+.009*cos(ribs*Math.atan2(x,z));
        p.setXYZ(i,x*f,p.getY(i),z*f);
      }
      geo.computeVertexNormals();
    }
    const piece = mesh(parent,geo,mat,0,y,0);
    piece.scale.z=depth;
    return piece;
  }
  function paint(geo, colorAt) {
    const colors=[], p=geo.attributes.position;
    for (let i=0;i<p.count;i++) colors.push(...colorAt(p.getX(i),p.getY(i),p.getZ(i)).toArray());
    geo.setAttribute("color", new THREE.Float32BufferAttribute(colors,3));
  }
  const vinyl = (color, roughness=.53, opts={}) => new THREE.MeshStandardMaterial({color,roughness,...opts});
  const sky = vinyl(0x92cdf0), shade = vinyl(0x619ac5), cream = vinyl(0xfff3dc);
  const skin = vinyl(0xffc6a5), pink = vinyl(0xffadae), silver = vinyl(0xf5f3fd,.39);
  const gilded = vinyl(0xffbc4e,.24,{metalness:.29,emissive:0xad5108,emissiveIntensity:.22});
  const glow = vinyl(0xc2faff,.21,{emissive:0x58dcff,emissiveIntensity:.55});
  const white = new THREE.MeshBasicMaterial({color:0xffffff});
  const tint = (color, amount, end) => new THREE.Color(color).lerp(new THREE.Color(end), THREE.MathUtils.clamp(amount,0,1));

  const star = new THREE.Shape();
  for (let i=0;i<10;i++) {
    const a=PI/2+i*PI/5, r=i%2 ? .036 : .066;
    star[i ? "lineTo" : "moveTo"](r*cos(a),r*sin(a));
  }
  star.closePath();
  const heart = new THREE.Shape();
  heart.moveTo(0,-.055);
  heart.bezierCurveTo(-.12,.02,-.053,.095,0,.042);
  heart.bezierCurveTo(.053,.095,.12,.02,0,-.055);
  const charms=[star,heart].map(shape=>new THREE.ExtrudeGeometry(shape,{
    depth:.012,bevelSegments:3,bevelThickness:.006,bevelSize:.006
  }));
  function badge(parent, x,y,z,size) {
    const pin = group(parent,x,y,z);
    pin.scale.setScalar(size);
    mesh(pin,charms[0],gilded);
    mesh(pin,charms[0],cream,0,0,.012).scale.set(.76,.76,.65);
    return pin;
  }
  // Keep the pivot near the soles so compression on landing plants both feet.
  const petRoot = group(scene);
  const figure = group(petRoot,0,.99,0);
  const body = group(figure);
  const head = group(figure,0,.82,.015);

  // The neckline and hem roll inward. A subtle vertical tint shades the collar.
  const jacket = lathe(body,vinyl(0xffffff,.68,{vertexColors:true}),[
    [0,-.57],[.32,-.57],[.408,-.55],[.438,-.48],[.42,-.32],[.365,-.06],
    [.366,.075],[.324,.17],[.20,.235],[0,.24]
  ],0,.83);
  paint(jacket.geometry,(_,y)=>tint(0x93cff0,(y+.14)*2.7,0x568ab6));
  lathe(body,cream,[[0,-.063],[.34,-.063],[.4,-.054],[.411,-.02],[.401,.033],[.34,.05],[0,.05]],-.548,.83,54);
  // Sample the curved pocket across the belly, including the folded side openings.
  const pouchGeo = new THREE.PlaneGeometry(2,2,36,24);
  const pouchPos = pouchGeo.attributes.position;
  function pouchPoint(u,v) {
    const waist = Math.max(0,1-2*v);
    const bottom = Math.max(0,5*v-4);
    const x = u*(.302-.109*sqrt(waist)-.052*bottom**3);
    const y = -.254-.269*v-(.013+.009*v)*(1-u*u);
    const radius = .402+.036*sin(v*PI*.58);
    const z = .83*sqrt(radius*radius-x*x)+.009+.033*(1-u**6)*sin(PI*v)**.4;
    return [x,y,z];
  }
  for (let i=0;i<pouchPos.count;i++) {
    pouchPos.setXYZ(i,...pouchPoint(pouchPos.getX(i),(1-pouchPos.getY(i))*.5));
  }
  pouchGeo.computeVertexNormals();
  mesh(body,pouchGeo,cream);
  badge(body,0,-.392,.397,.79);
  const legs=[];
  const piping = vinyl(0xf8deb9);
  for (const s of [-1,1]) {
    const edge=Array.from({length:25},(_,i)=>pouchPoint(s,i/24));
    thread(body,piping,edge,.009);
    for (const v of [0,1]) {
      thread(body,cream,Array.from({length:19},(_,i)=>pouchPoint(s*i/18,v)),.009);
    }
    oval(body,shade,s*.114,.132,.316,.037,.039,.027);
    thread(body,cream,[[s*.114,.132,.335],[s*.124,.019,.342],[s*.133,-.143,.355],[s*.129,-.198,.357]],.016);
    oval(body,cream,s*.133,-.152,.358,.03,.028,.029);
    const leg=group(body,s*.204,-.56,.01);
    legs.push(leg);
    leg.rotation.y=s*.14;
    oval(leg,skin,0,-.1,0,.119,.177,.126);
    const shoe=group(leg,0,-.292,.044);
    oval(shoe,sky,0,0,.012,.168,.134,.222);
    oval(shoe,cream,0,-.023,.133,.158,.113,.145);
    lathe(shoe,cream,[[0,-.035],[.142,-.035],[.165,-.02],[.169,.017],[.148,.04],[0,.04]],-.1,1.54).position.z=.027;
    for (const h of [.052,.089]) thread(shoe,cream,[[-.092,h,.172-h],[0,h+.012,.21-h],[.092,h,.172-h]],.013);
  }

  const rightArmPivot = group(body,-.327,.08,.014);
  const leftArmPivot = group(body,.327,.08,.014);
  for (const [arm,s] of [[rightArmPivot,-1],[leftArmPivot,1]]) {
    arm.rotation.z=s*.32;
    lathe(arm,sky,[[0,-.408],[.118,-.396],[.153,-.332],[.144,-.213],[.13,-.046],[.10,.035],[0,.076]]);
    lathe(arm,cream,[[0,-.04],[.118,-.04],[.143,-.025],[.145,.021],[.125,.049],[0,.05]],-.381,1,26);
    oval(arm,skin,0,-.467,.009,.106,.113,.102);
    oval(arm,skin,-s*.081,-.444,.063,.05,.064,.052).rotation.z=-s*.4;
  }
  // Local palm coordinates keep the opal in the hand during kicks and swings.
  const planetGroup=group(leftArmPivot,.048,-.345,.157);
  const opalGeo=new THREE.SphereGeometry(.088,36,24);
  paint(opalGeo,(x,y,z)=>{
    const t=(y-.42*x+.014*sin(32*z))/.088;
    return t<0 ? tint(0xffd1bb,-t,0xffed98) : tint(0xffd1bb,t,0x79efff);
  });
  mesh(planetGroup,opalGeo,vinyl(0xffffff,.14,{vertexColors:true,emissive:0xf39273,emissiveIntensity:.33}));
  oval(planetGroup,white,-.028,.043,.067,.021,.015,.01);
  const orbit = mesh(planetGroup,new THREE.TorusGeometry(.143,.009,10,56),gilded);
  orbit.rotation.x=1.24;
  oval(orbit,cream,.142,0,0,.015,.015,.015);

  // A padded hood with a slightly squared opening and a dipped seam under the chin.
  oval(head,sky,0,.014,-.084,.674,.656,.588);
  const contour = (v,p=.78) => Math.sign(v)*Math.abs(v)**p;
  function rim(rx,ry,z) {
    return Array.from({length:64},(_,i)=>{
      const a=i*PI/32;
      return [rx*contour(cos(a)),ry*contour(sin(a))-.062*Math.max(0,-sin(a))**22,z-.069*Math.abs(cos(a))];
    });
  }
  thread(head,sky,rim(.531,.49,.27),.135,true);
  thread(head,shade,rim(.512,.474,.388),.052,true);
  thread(head,sky,rim(.544,.51,.4),.077,true);
  thread(head,vinyl(0xbde4fc),rim(.563,.524,.472),.007,true);

  const ears=[];
  const earShape=new THREE.Shape();
  earShape.moveTo(-.214,0);
  earShape.bezierCurveTo(-.18,.12,-.073,.275,0,.282);
  earShape.bezierCurveTo(.073,.275,.18,.12,.214,0);
  earShape.quadraticCurveTo(0,-.107,-.214,0);
  const earGeo=new THREE.ExtrudeGeometry(earShape,{depth:.06,bevelThickness:.055,bevelSize:.033,bevelSegments:6});
  const cushions=vinyl(0xffdfd5);
  for (const s of [-1,1]) {
    const ear=group(head,s*.391,.493,-.096);
    ears.push(ear);
    ear.rotation.z=-s*.47;
    mesh(ear,earGeo,sky);
    mesh(ear,earGeo,pink,0,.032,.093).scale.set(.63,.68,.44);
    const cup=group(head,s*.68,-.048,0);
    cup.rotation.z=-s*.06;
    oval(cup,cushions,0,0,0,.098,.232,.227);
    oval(cup,sky,s*.076,0,0,.086,.197,.191);
    oval(cup,cream,s*.132,0,0,.049,.151,.154);
    mesh(cup,new THREE.TorusGeometry(.11,.012,8,36),glow,s*.166,0,0).rotation.y=PI/2;
    badge(cup,s*.18,0,0,.95).rotation.y=s*PI/2;
  }
  const band = Array.from({length:33},(_,i)=>{
    const a=i*PI/32;
    return [.707*cos(a),.656*sin(a)+.049,.067];
  });
  thread(head,cushions,band,.041);
  thread(head,cream,band.map(([x,y,z])=>[x*1.035,y*1.048,z+.015]),.036);

  // Plush cheeks. The same surface function projects the expression artwork
  // onto the face so the lashes stay flush even when viewed in profile.
  const face=group(head,0,-.008,.146);
  const faceZ=(x,y)=>.49*sqrt(Math.max(0,1-(x/.535)**2-Math.abs(y/.49)**2.6));
  const faceGeo=new THREE.SphereGeometry(1,72,56);
  const fp=faceGeo.attributes.position;
  for(let i=0;i<fp.count;i++) {
    fp.setXYZ(i,.535*fp.getX(i),.49*contour(fp.getY(i),2/2.6),.49*fp.getZ(i));
  }
  faceGeo.computeVertexNormals();
  paint(faceGeo,(x,y,z)=>{
    const blush=Math.exp(-(((Math.abs(x)-.302)/.115)**2+((y+.116)/.079)**2));
    return tint(0xffd3b6,z>0 ? blush*.91 : 0,0xff706d)
      .lerp(new THREE.Color(0xe9927a),Math.max(0,.32-z)*1.35);
  });
  mesh(face,faceGeo,vinyl(0xffffff,.62,{vertexColors:true}));
  mesh(face,new THREE.SphereGeometry(.032,18,14),vinyl(0xffac89),0,-.058,.49);

  // Tapered oval cross sections swept down individual combed locks.
  function lock(parent,points,width,depth) {
    const path=new THREE.CatmullRomCurve3(points.map(p=>vec(...p)));
    const geo=new THREE.SphereGeometry(1,24,24), p=geo.attributes.position;
    for (let i=0;i<p.count;i++) {
      const u=(1-p.getY(i))*.5, c=path.getPoint(u), dir=path.getTangent(u);
      const w=width*(1.32-.91*u)*p.getX(i);
      p.setXYZ(i,c.x-dir.y*w,c.y+dir.x*w,c.z+depth*p.getZ(i)*(1.2-.57*u));
    }
    geo.computeVertexNormals();
    mesh(parent,geo,silver);
  }
  lock(face,[[-.16,.411,.208],[-.323,.298,.247],[-.42,.149,.261],[-.458,-.052,.248]],.09,.08);
  lock(face,[[.146,.408,.217],[.318,.299,.26],[.396,.173,.278],[.456,.03,.232]],.106,.079);
  lock(face,[[.029,.416,.27],[.128,.324,.36],[.222,.205,.412]],.094,.074);
  lock(face,[[-.112,.419,.263],[-.151,.316,.38],[-.075,.18,.474]],.096,.077);
  lock(face,[[-.063,.439,.29],[.002,.314,.422],[.151,.149,.491]],.131,.095);
  const ahoge=group(face,-.16,.357,.382);
  lock(ahoge,[[0,0,0],[-.088,-.02,.028],[-.165,.045,.031],[-.178,.156,-.002]],.062,.048);
  const pinStar=badge(head,.393,.359,.505,1.41);
  pinStar.rotation.z=-.2;
  const pinRing=mesh(pinStar,new THREE.TorusGeometry(.094,.0075,10,44),gilded,0,0,.008);
  pinRing.rotation.set(1.15,0,.58,"ZXY");

  function ink(parent,x,y,w,h,draw,layer=0) {
    const sheet=document.createElement("canvas");
    sheet.width=sheet.height=256;
    const ctx=sheet.getContext("2d");
    ctx.scale(2.56,2.56);
    ctx.lineCap=ctx.lineJoin="round";
    draw(ctx);
    const map=new THREE.CanvasTexture(sheet);
    map.colorSpace=THREE.SRGBColorSpace;
    const geo=new THREE.PlaneGeometry(w,h,20,16);
    const p=geo.attributes.position;
    for(let i=0;i<p.count;i++) {
      p.setZ(i,faceZ(x+p.getX(i),y+p.getY(i))+.006+layer*.002);
    }
    const decal=mesh(parent,geo,new THREE.MeshBasicMaterial({
      map,transparent:true,depthWrite:false,alphaTest:.005
    }),x,y,0);
    decal.renderOrder=1+layer;
    return decal;
  }
  function fill(ctx,color,path) {
    ctx.fillStyle=color;
    ctx.fill(new Path2D(path));
  }
  function dot(ctx,color,x,y,rx,ry=rx) {
    ctx.fillStyle=color;
    ctx.beginPath();
    ctx.ellipse(x,y,rx,ry,0,0,PI*2);
    ctx.fill();
  }
  const eyes=[], happyEyes=[], brows=[];
  for (const s of [-1,1]) {
    const x=s*.221;
    eyes.push(ink(face,x,.012,.302,.285,c=>{
      dot(c,"#fffbf1",50,52,40,43);
      dot(c,"#382438",50-s*2,51,36,43);
      const iris=c.createLinearGradient(0,15,0,93);
      iris.addColorStop(0,"#25172f");
      iris.addColorStop(.48,"#433058");
      iris.addColorStop(.8,"#407eb5");
      iris.addColorStop(1,"#86ecff");
      dot(c,iris,50-s*2,52,32.5,39);
      dot(c,"#241932",50-s*2,43,24,29);
      c.save();
      if(s<0){c.translate(100,0);c.scale(-1,1);}
      fill(c,"#422435","M9 55 C8 -5 68 -12 87 30 Q90 37 100 33 Q96 45 88 47 Q88 63 82 69 C92 2 21 -6 9 55");
      c.restore();
      dot(c,"white",35,29,10,11);
      dot(c,"white",60,77,4.8);
      fill(c,"#ffecb0","M69 31 Q69 43 79 44 Q69 46 69 57 Q67 46 58 44 Q67 43 69 31");
      dot(c,"#8febff",32,72,3.2);
    }));
    happyEyes.push(ink(face,x,.005,.28,.17,c=>{
      c.strokeStyle="#482139";
      c.lineWidth=15;
      c.beginPath(); c.moveTo(12,67); c.quadraticCurveTo(48,-7,88,67); c.stroke();
    },1));
    brows.push(ink(face,x,.196,.154,.065,c=>{
      if(s<0){c.translate(100,0);c.scale(-1,1);}
      fill(c,"#ba7867","M3 52 C13 1 78 14 97 69 Q99 81 89 77 Q50 46 10 66 Q1 69 3 52");
    }));
  }
  const smile=ink(face,0,-.159,.206,.088,c=>{
    c.strokeStyle="#873842"; c.lineWidth=16;
    c.beginPath(); c.moveTo(10,24); c.bezierCurveTo(32,79,68,79,90,24); c.stroke();
  });
  const laugh=ink(face,0,-.173,.207,.134,c=>{
    fill(c,"#892d3d","M6 28 Q4 10 18 15 Q50 24 82 15 Q96 10 94 28 C86 111 14 111 6 28");
    fill(c,"#ff8993","M21 65 Q46 40 79 65 C67 92 33 92 21 65");
    fill(c,"#fff9e8","M20 16 Q50 22 80 16 Q70 39 30 29 Z");
  },1);
  const hitMaterial=new THREE.MeshBasicMaterial({depthWrite:false,colorWrite:false});
  const proxies=[
    oval(head,hitMaterial,0,.044,0,.857,.744,.645),
    oval(body,hitMaterial,0,-.33,0,.637,.685,.435),
    ...ears.map(ear=>oval(ear,hitMaterial,0,.146,0,.19,.182,.12))
  ];
  const ray=new THREE.Raycaster(), pointer=new THREE.Vector2();
  function hitsPet(e) {
    if (canvas.classList.contains("hidden")) return e.target===petFallbackImg;
    const box=canvas.getBoundingClientRect();
    if (!box.width || !box.height) return false;
    pointer.set(2*(e.clientX-box.left)/box.width-1,1-2*(e.clientY-box.top)/box.height);
    ray.setFromCamera(pointer,camera);
    return ray.intersectObjects(proxies,false).length>0;
  }
  canvasHit=hitsPet;

  const particles=[];
  spawnParticlesFn=()=>{
    const working=mood==="work";
    for(let i=0;i<(working ? 1 : 8) && particles.length<32;i++) {
      const mat=new THREE.MeshBasicMaterial({
        color:working ? 0x82fff1 : i%2 ? 0xff8fb1 : 0xffd166,
        transparent:true, depthWrite:false
      });
      const m=mesh(figure,charms[i%2],mat,(i%2?1:-1)*(.42+Math.random()*.29),1.08+Math.random()*.28,.66);
      if (working) {
        figure.worldToLocal(planetGroup.getWorldPosition(m.position));
        m.scale.setScalar(.52);
      }
      m.renderOrder=4;
      particles.push({mesh:m,vy:.46+Math.random()*.45,vx:(Math.random()-.5)*.66,life:1});
    }
  };
  function updateParticles(dt) {
    for(let i=particles.length-1;i>=0;i--) {
      const p=particles[i];
      p.life-=dt*1.32;
      p.mesh.position.y+=p.vy*dt;
      p.mesh.position.x+=p.vx*dt;
      p.mesh.rotation.y+=dt*4;
      p.mesh.material.opacity=Math.max(0,p.life);
      if (p.life<=0) {
        figure.remove(p.mesh);
        p.mesh.material.dispose();
        particles.splice(i,1);
      }
    }
  }

  let pointerX=0, pointerY=0, curious=false;
  document.documentElement.addEventListener("mouseleave",()=>{
    pointerX=pointerY=0;
    modelHit=zoneHit=curious=false;
    syncHover();
  });
  let pending=false, hoverEvent;
  window.addEventListener("mousemove",e=>{
    hoverEvent=e;
    if(pending) return;
    pending=true;
    requestAnimationFrame(()=>{
      pending=false;
      if(dragging || resizing) return;
      const {clientX,clientY}=hoverEvent;
      const box=canvas.getBoundingClientRect();
      if(box.width && box.height) {
        pointerX=2*(clientX-box.left)/box.width-1;
        pointerY=1-2*(clientY-box.top)/box.height;
      }
      const el=document.elementFromPoint(clientX,clientY);
      zoneHit=!!el?.closest(".interactive-zone");
      modelHit=!zoneHit && (el===petFallbackImg || hitsPet(hoverEvent));
      curious=modelHit || zoneHit;
      syncHover();
    });
  });
  if(!isFloatingMode) {
    let downPos;
    canvas.addEventListener("pointerdown",e=>{ downPos=e; });
    canvas.addEventListener("pointerup",e=>{
      if(e.button===0 && downPos && Math.hypot(e.clientX-downPos.clientX,e.clientY-downPos.clientY)<6 && hitsPet(e)) patPet();
      downPos=null;
    });
  }

  const springVelocity = Object.create(null);
  function spring(key,value,target,k,damping,dt) {
    const v=(springVelocity[key] || 0)+(target-value)*k*dt;
    springVelocity[key]=v/(1+damping*dt);
    return value+springVelocity[key]*dt;
  }
  const damp=THREE.MathUtils.damp;
  let squash=0, swing=0, blinkClock=3.86, sparkClock=0, joy=0, carried=0, earTime=10;
  let hover=demoHover ? 1 : 0, wasCurious=false;
  bouncePet=(strength=2.65)=>{ springVelocity.squash=-strength; };
  let width=1,height=1, pixels=1;
  function resizeRenderer() {
    width=stageWrap.clientWidth || 320;
    height=stageWrap.clientHeight || 280;
    camera.aspect=width/height;
    camera.updateProjectionMatrix();
    renderer.setSize(width,height,false);
    pixels=height/(2*7*Math.tan(camera.fov*PI/360));
    updateScaleDisplay(petScale);
  }
  new ResizeObserver(resizeRenderer).observe(stageWrap);
  resizeRenderer();

  let lost=false, frame=0, lastRender=0, t=0;
  canvas.addEventListener("webglcontextlost",e=>{
    e.preventDefault();
    lost=true;
    cancelAnimationFrame(frame);
    setFallback(true);
  });
  // Three's context-restored handler runs first and recreates its GL resources.
  canvas.addEventListener("webglcontextrestored",()=>{
    resizeRenderer();
    lost=false;
    setFallback(false);
    frame=requestAnimationFrame(animate);
  });

  function animate(now) {
    if(lost) return;
    frame=requestAnimationFrame(animate);
    const talking=now<speakingUntil;
    if(isFloatingMode && !interactive && !dragging && !resizing && mood==="idle" &&
       !particles.length && !talking && now-lastRender<32) return;
    const dt=Math.min(.05,(now-lastRender)/1000);
    lastRender=now;
    t+=dt;
    if(moodTimer>0 && (moodTimer-=dt)<=0) setMood("idle");
    const happy=mood==="happy", work=mood==="work", listen=mood==="listen";
    const looking=demoHover || (curious && (!isFloatingMode || interactive));
    if(looking && !wasCurious) earTime=0;
    wasCurious=looking;
    earTime+=dt;
    hover=damp(hover,interactive || demoHover ? 1 : 0,14,dt);
    joy=damp(joy,happy ? 1 : 0,16,dt);
    carried=damp(carried,dragging ? 1 : 0,12,dt);
    squash=spring("squash",squash,carried*.045,260,13,dt);
    const breath=sin(t*2.05), shift=sin(t*1.35);
    const size=petHeight(hover)/(2.72*pixels);
    const stretch=1+squash+.009*breath;
    petRoot.scale.set(size/sqrt(stretch),size*stretch,size/sqrt(stretch));
    const hop=joy*.077*Math.abs(sin(t*5))+(work ? .018*sin(t*5) : 0);
    const offset=isFloatingMode ? 9*hover : -10;
    petRoot.position.set((isFloatingMode ? -8*hover/pixels : 0)+size*.019*shift,
      size*(-1.3+hop+.01*breath+carried*.052)-offset/pixels,0);
    petRoot.rotation.z=.022*shift+carried*(.1+.086*sin(t*4.7));
    legs.forEach((leg,i)=>{
      const s=i?1:-1;
      leg.rotation.x=-.055+carried*(s*.58*sin(t*8)-.18)-joy*.14*(1+s*cos(t*6));
      leg.rotation.z=s*(.02+carried*(.16+.07*sin(t*6)));
    });

    const gazeX=looking ? pointerX : 0, gazeY=looking ? pointerY : 0;
    const nod=talking ? .024*sin(t*13) : 0;
    head.rotation.y=spring("yaw",head.rotation.y,gazeX*.33+.072*sin(t*.76),95,14,dt);
    head.rotation.x=spring("pitch",head.rotation.x,-gazeY*.23+nod+.014*breath,96,14,dt);
    head.rotation.z=spring("roll",head.rotation.z,(listen ? .135 : .021*shift)+.061*hover-.12*carried,86,12,dt);
    swing=spring("tuft",swing,head.rotation.z+1.7*squash+.06*breath,108,8,dt);
    ahoge.rotation.z=swing*1.6;
    ears.forEach((ear,i)=>{
      const s=i?1:-1;
      ear.rotation.z=-s*.47+s*(.08*hover+.21*sin(17*earTime+i)*Math.exp(-3*earTime))+.39*swing;
      brows[i].position.y=.196+(listen && i ? .032 : .006*sin(t*1.8+i))+.014*joy;
      brows[i].rotation.z=s*(work ? .18 : -.04);
    });
    blinkClock-=dt;
    if(blinkClock<-.16) blinkClock=2.75+Math.random()*2.5;
    const blink=blinkClock>=0 ? 1 : Math.max(.055,Math.abs(cos(blinkClock*PI/.16)));
    for(const eye of eyes) {
      eye.visible=joy<.6;
      eye.scale.y=blink*Math.max(.035,1-joy*1.66);
    }
    for(const arc of happyEyes) {
      arc.visible=joy>=.6;
      arc.scale.y=Math.max(.08,(joy-.6)*2.5);
    }
    laugh.visible=talking || joy>.22 || listen;
    smile.visible=!laugh.visible;
    laugh.scale.x=listen ? .58 : 1;
    laugh.scale.y=joy>.22 ? 1 : talking ? .64+.26*sin(t*18) : .72;

    const reach=work ? .19*sin(t*10) : .069*sin(t*2.03);
    rightArmPivot.rotation.x=-.29+reach-.36*joy-.17*carried;
    leftArmPivot.rotation.x=-.77-reach*.74-.12*joy;
    rightArmPivot.rotation.z=-.32-.045*shift-joy*(1.36+.31*sin(t*11))-.32*carried;
    leftArmPivot.rotation.z=.32-.04*shift+.17*joy+.19*carried;
    planetGroup.position.y=-.326+.016*sin(t*2.75);
    planetGroup.position.z=.176+.013*cos(t*2.75);
    planetGroup.rotation.x=-leftArmPivot.rotation.x;
    planetGroup.rotation.z=.05+.12*sin(t*1.5);
    orbit.rotation.x=1.22+.11*sin(t*(work?5:1.75));
    glow.emissiveIntensity=listen ? 1.2+.7*sin(t*8) : .6;
    sparkClock-=dt;
    if(work && sparkClock<=0) { spawnParticlesFn(); sparkClock=.38; }
    updateParticles(dt);
    controls.update();
    renderer.render(scene,camera);
  }
  animate(performance.now());
}

try {
  init3DScene();
} catch (err) {
  console.warn("3D 场景初始化失败",err);
  setFallback(true);
  if(petHint) petHint.textContent="萌图伴侣模式 · 点击按钮交互";
}
