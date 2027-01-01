const { app, BrowserWindow, shell } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');

const CLOUD_FALLBACK_URL =
  'https://ais-pre-s4uvjl3pejbg6ikm23zjin-771608860059.europe-west1.run.app';

let localServerProcess = null;
let mainWindow = null;

function resolveIconPath() {
  const candidates = [
    path.join(process.resourcesPath || '', 'favicon.ico'),
    path.join(__dirname, '..', 'public', 'favicon.ico'),
    path.join(__dirname, '..', 'TorrentWebPlayer.ico'),
  ];
  return candidates.find((p) => p && fs.existsSync(p));
}

function findLocalServerEntry() {
  const rootDir = path.join(__dirname, '..');
  const distIndex = path.join(rootDir, 'dist', 'index.html');
  if (!fs.existsSync(distIndex)) return null;

  const serverCandidates = [
    path.join(rootDir, 'dist-server', 'server.js'),
    path.join(rootDir, 'server.js'),
    path.join(rootDir, 'server.mjs'),
  ];
  const entry = serverCandidates.find((p) => fs.existsSync(p));
  return entry ? { entry, cwd: rootDir } : null;
}

function getAvailablePort(preferred = 3000) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', () => {
      const fallback = net.createServer();
      fallback.unref();
      fallback.on('error', reject);
      fallback.listen(0, '127.0.0.1', () => {
        const addr = fallback.address();
        const port = typeof addr === 'object' && addr ? addr.port : preferred;
        fallback.close(() => resolve(port));
      });
    });
    server.listen(preferred, '127.0.0.1', () => {
      server.close(() => resolve(preferred));
    });
  });
}

function waitForServer(url, timeoutMs = 10000) {
  const start = Date.now();
  return new Promise((resolve) => {
    const probe = () => {
      const req = http.get(url, (res) => {
        res.resume();
        resolve(res.statusCode >= 200 && res.statusCode < 500);
      });
      req.on('error', () => {
        if (Date.now() - start >= timeoutMs) {
          resolve(false);
          return;
        }
        setTimeout(probe, 250);
      });
      req.setTimeout(1000, () => req.destroy());
    };
    probe();
  });
}

async function resolveAppUrl() {
  if (process.env.TWP_APP_URL) {
    return process.env.TWP_APP_URL;
  }

  const localBackend = findLocalServerEntry();
  if (!localBackend) {
    return CLOUD_FALLBACK_URL;
  }

  try {
    const port = await getAvailablePort(3000);
    const localUrl = `http://127.0.0.1:${port}`;
    localServerProcess = spawn(process.execPath, [localBackend.entry], {
      cwd: localBackend.cwd,
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        NODE_ENV: 'production',
        PORT: String(port),
        HOST: '127.0.0.1',
      },
      stdio: 'ignore',
    });
    localServerProcess.on('exit', () => {
      localServerProcess = null;
    });

    const ready = await waitForServer(`${localUrl}/api/catalog`, 10000);
    if (ready) {
      return localUrl;
    }
    stopLocalServer();
  } catch {
    stopLocalServer();
  }

  return CLOUD_FALLBACK_URL;
}

function stopLocalServer() {
  if (localServerProcess && !localServerProcess.killed) {
    try {
      localServerProcess.kill('SIGTERM');
    } catch {
      // Ignore shutdown race
    }
    localServerProcess = null;
  }
}

async function createWindow() {
  const targetUrl = await resolveAppUrl();
  const iconPath = resolveIconPath();

  const win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 600,
    backgroundColor: '#0B0E14',
    title: 'TorrentWebPlayer',
    autoHideMenuBar: true,
    show: false,
    ...(iconPath ? { icon: iconPath } : {}),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow = win;
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  await win.loadURL(targetUrl);
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    void createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) void createWindow();
    });
  });
}

app.on('before-quit', () => {
  stopLocalServer();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
