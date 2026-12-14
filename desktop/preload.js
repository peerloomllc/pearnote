// The bridge the web UI talks through. It has the same shape as the phone's
// WebView (window.ReactNativeWebView.postMessage), so src/ui/ipc.js works
// unchanged; main answers with window.__pearResponse and window.__pearEvent.

const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('ReactNativeWebView', {
  postMessage: (text) => ipcRenderer.send('pear:message', text)
})
contextBridge.exposeInMainWorld('__pearPlatform', 'desktop')
