import { contextBridge, ipcRenderer, webUtils } from "electron";

contextBridge.exposeInMainWorld("ph", {
  call: (method: string, ...args: unknown[]) => ipcRenderer.invoke("call", method, args),
  send: (channel: string, data: unknown) => {
    if (["rtc-out", "input", "session-end"].includes(channel)) ipcRenderer.send(channel, data);
  },
  on: (channel: string, fn: (data: any) => void) => {
    if (!["state", "rtc", "stop", "viewer"].includes(channel)) return () => {};
    const h = (_e: unknown, d: any) => fn(d);
    ipcRenderer.on(channel, h);
    return () => ipcRenderer.off(channel, h);
  },
  pathOf: (f: File) => webUtils.getPathForFile(f),
});
