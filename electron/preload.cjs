const { contextBridge, ipcRenderer } = require("electron");

// ブラウザ単体モードとの分岐に使う最小限の API のみを公開する
contextBridge.exposeInMainWorld("native", {
  pickFile: () => ipcRenderer.invoke("native:pickFile"),
  pickFolder: () => ipcRenderer.invoke("native:pickFolder"),
  getAutoStart: () => ipcRenderer.invoke("native:getAutoStart"),
  setAutoStart: (enabled) => ipcRenderer.invoke("native:setAutoStart", enabled),
});
