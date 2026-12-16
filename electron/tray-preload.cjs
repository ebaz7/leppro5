const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('trayAPI', {
  getServerStatus: () => ipcRenderer.invoke('tray-server-status'),
  controlServer: (cmd) => ipcRenderer.invoke('tray-server-control', cmd),
  saveServerConfig: (patch) => ipcRenderer.invoke('tray-server-save-config', patch),
  openFirewallPort: (port) => ipcRenderer.invoke('tray-open-firewall', port),
  toggleAutoStart: (enabled) => ipcRenderer.invoke('tray-toggle-autostart', enabled),
  openDataDir: () => ipcRenderer.invoke('tray-open-data-dir'),
  openMainWindow: () => ipcRenderer.invoke('focus-window'),
  copyText: (text) => ipcRenderer.invoke('copy-text', text),
  trayBackupAction: (payload) => ipcRenderer.invoke('tray-backup-action', payload),
  onLogLine: (callback) => {
    const handler = (_event, line) => callback(line);
    ipcRenderer.on('server-log-line', handler);
    return () => ipcRenderer.removeListener('server-log-line', handler);
  }
});
