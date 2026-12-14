const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("electronPet", {
  isElectron: true,
  getBridgeToken: () => ipcRenderer.sendSync("pet:get-token") || "",
  setInteractive: (interactive) => ipcRenderer.send("pet:set-interactive", Boolean(interactive)),
  setAlwaysOnTop: (onTop) => ipcRenderer.invoke("pet:set-always-on-top", Boolean(onTop)),
  getAlwaysOnTop: () => ipcRenderer.invoke("pet:get-always-on-top"),
  getPetScale: () => ipcRenderer.invoke("pet:get-scale"),
  setPetScale: (scale) => ipcRenderer.invoke("pet:set-scale", Number(scale)),
  openNotebookLM: () => ipcRenderer.invoke("pet:open-notebooklm"),
  readClipboardText: () => ipcRenderer.invoke("pet:read-clipboard"),
  onScaleChanged: (cb) => {
    if (typeof cb !== "function") return () => {};
    const handler = (_evt, nextScale) => cb(Number(nextScale));
    ipcRenderer.on("pet:scale-changed", handler);
    return () => ipcRenderer.removeListener("pet:scale-changed", handler);
  },
  focusWindow: () => ipcRenderer.send("pet:focus-window"),
  triggerDoubaoVoice: (action) => ipcRenderer.invoke("pet:trigger-doubao-voice", action),
  getVoiceConfig: () => ipcRenderer.invoke("pet:get-voice-config"),
  startDrag: () => ipcRenderer.send("pet:drag-start"),
  stopDrag: () => ipcRenderer.send("pet:drag-stop"),
  startResize: () => ipcRenderer.send("pet:resize-start"),
  stopResize: () => ipcRenderer.send("pet:resize-stop"),
  minimizePet: () => ipcRenderer.send("pet:minimize"),
  closePet: () => ipcRenderer.send("pet:close"),
});
