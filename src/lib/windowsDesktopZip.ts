interface BrowserZipEntry {
  name: string;
  data: Uint8Array;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32Bytes(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function buildBrowserZip(entries: BrowserZipEntry[]): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const data = entry.data;
    const crc = crc32Bytes(data);
    const size = data.length;

    const lh = new Uint8Array(30);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, 0x0000, true);
    lv.setUint16(12, 0x5421, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);

    localParts.push(lh, nameBytes, data);

    const ch = new Uint8Array(46);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0x0000, true);
    cv.setUint16(14, 0x5421, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0x00000020, true);
    cv.setUint32(42, offset, true);

    centralParts.push(ch, nameBytes);
    offset += lh.length + nameBytes.length + data.length;
  }

  const centralDir = concatBytes(centralParts);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralDir.length, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  return concatBytes([...localParts, centralDir, eocd]);
}

function sanitizeOrigin(rawOrigin: string): string {
  try {
    const parsed = new URL(rawOrigin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return 'http://127.0.0.1:3000';
    }
    const clean = `${parsed.protocol}//${parsed.host}`;
    if (/["'`$%&|;<>\r\n]/.test(clean)) return 'http://127.0.0.1:3000';
    return clean;
  } catch {
    return 'http://127.0.0.1:3000';
  }
}

export function isValidZipBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 22 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04
  );
}

export async function downloadWindowsDesktopZip(): Promise<void> {
  let zipBytes: Uint8Array | null = null;

  try {
    const res = await fetch('/api/download/windows', { cache: 'no-store' });
    if (res.ok) {
      const candidate = new Uint8Array(await res.arrayBuffer());
      if (isValidZipBytes(candidate)) {
        zipBytes = candidate;
      }
    }
  } catch {
    // Fall through to local verified ZIP generation
  }

  if (!zipBytes) {
    const candidate = await buildWindowsDesktopZipClient(window.location.origin);
    if (!isValidZipBytes(candidate)) {
      throw new Error('Could not assemble a valid ZIP archive.');
    }
    zipBytes = candidate;
  }

  const blob = new Blob([zipBytes as BlobPart], { type: 'application/zip' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'TorrentWebPlayer-Windows.zip';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function fetchBinaryAsset(url: string): Promise<Uint8Array | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('text/html')) return null;
    const buf = new Uint8Array(await res.arrayBuffer());
    return buf.length > 0 ? buf : null;
  } catch {
    return null;
  }
}

export async function buildWindowsDesktopZipClient(rawOrigin: string): Promise<Uint8Array> {
  const appUrl = sanitizeOrigin(rawOrigin);
  const encoder = new TextEncoder();

  const launchBat = [
    '@echo off',
    'setlocal',
    `set "APP_URL=${appUrl}"`,
    'set "APP_PROFILE=%LOCALAPPDATA%\\TorrentWebPlayer\\DesktopProfile"',
    'if exist "%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe" (',
    '  start "" "%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe" --app="%APP_URL%" --user-data-dir="%APP_PROFILE%" --window-size=1360,860 --no-first-run',
    '  exit /b 0',
    ')',
    'if exist "%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe" (',
    '  start "" "%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe" --app="%APP_URL%" --user-data-dir="%APP_PROFILE%" --window-size=1360,860 --no-first-run',
    '  exit /b 0',
    ')',
    'if exist "%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe" (',
    '  start "" "%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe" --app="%APP_URL%" --user-data-dir="%APP_PROFILE%" --window-size=1360,860 --no-first-run',
    '  exit /b 0',
    ')',
    'if exist "%ProgramFiles(x86)%\\Google\\Chrome\\Application\\chrome.exe" (',
    '  start "" "%ProgramFiles(x86)%\\Google\\Chrome\\Application\\chrome.exe" --app="%APP_URL%" --user-data-dir="%APP_PROFILE%" --window-size=1360,860 --no-first-run',
    '  exit /b 0',
    ')',
    'start "" "%APP_URL%"',
    'exit /b 0',
    '',
  ].join('\r\n');

  const installShortcutPs1 = [
    '$ErrorActionPreference = "Stop"',
    '$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path',
    '$TargetBat = Join-Path $ScriptDir "TorrentWebPlayer.bat"',
    '$IconPath = Join-Path $ScriptDir "TorrentWebPlayer.ico"',
    '$WshShell = New-Object -ComObject WScript.Shell',
    '',
    '$DesktopPath = [Environment]::GetFolderPath("Desktop")',
    '$DesktopShortcut = $WshShell.CreateShortcut((Join-Path $DesktopPath "TorrentWebPlayer.lnk"))',
    '$DesktopShortcut.TargetPath = $TargetBat',
    '$DesktopShortcut.WorkingDirectory = $ScriptDir',
    '$DesktopShortcut.WindowStyle = 7',
    '$DesktopShortcut.Description = "TorrentWebPlayer Desktop App"',
    'if (Test-Path $IconPath) { $DesktopShortcut.IconLocation = "$IconPath,0" }',
    '$DesktopShortcut.Save()',
    '',
    '$StartMenuPath = [Environment]::GetFolderPath("Programs")',
    '$MenuShortcut = $WshShell.CreateShortcut((Join-Path $StartMenuPath "TorrentWebPlayer.lnk"))',
    '$MenuShortcut.TargetPath = $TargetBat',
    '$MenuShortcut.WorkingDirectory = $ScriptDir',
    '$MenuShortcut.WindowStyle = 7',
    '$MenuShortcut.Description = "TorrentWebPlayer Desktop App"',
    'if (Test-Path $IconPath) { $MenuShortcut.IconLocation = "$IconPath,0" }',
    '$MenuShortcut.Save()',
    '',
    'Write-Host "TorrentWebPlayer shortcuts created on Desktop and Start Menu!" -ForegroundColor Green',
    '',
  ].join('\r\n');

  const installShortcutBat = [
    '@echo off',
    'powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Install-Desktop-Shortcut.ps1"',
    'pause',
    '',
  ].join('\r\n');

  const electronMain = `const { app, BrowserWindow, shell } = require('electron');
const path = require('node:path');

const APP_URL = process.env.TWP_APP_URL || ${JSON.stringify(appUrl)};

function createWindow() {
  const win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 600,
    backgroundColor: '#0B0E14',
    title: 'TorrentWebPlayer',
    autoHideMenuBar: true,
    icon: path.join(__dirname, '..', 'TorrentWebPlayer.ico'),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.loadURL(APP_URL);

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
`;

  const electronPkg = JSON.stringify(
    {
      name: 'torrentwebplayer-desktop',
      productName: 'TorrentWebPlayer',
      version: '1.0.0',
      description: 'TorrentWebPlayer Windows Desktop Application (Developed by Slimani Salim)',
      author: 'Slimani Salim',
      license: 'MIT',
      main: 'main.cjs',
      scripts: {
        start: 'electron .',
        'build:win': 'electron-builder --win nsis portable',
      },
      devDependencies: {
        electron: '^35.0.0',
        'electron-builder': '^25.1.8',
      },
      build: {
        appId: 'com.slimanisalim.torrentwebplayer',
        productName: 'TorrentWebPlayer',
        files: ['main.cjs', 'package.json'],
        extraResources: ['../TorrentWebPlayer.ico'],
        win: {
          icon: '../TorrentWebPlayer.ico',
          target: [
            { target: 'nsis', arch: ['x64'] },
            { target: 'portable', arch: ['x64'] },
          ],
        },
        nsis: {
          oneClick: false,
          allowToChangeInstallationDirectory: true,
          createDesktopShortcut: true,
          createStartMenuShortcut: true,
        },
      },
    },
    null,
    2,
  );

  const buildExeBat = [
    '@echo off',
    'setlocal',
    'cd /d "%~dp0"',
    'where node >nul 2>nul',
    'if errorlevel 1 (',
    '  echo Node.js is required to build the .exe installer.',
    '  echo Download Node.js LTS from https://nodejs.org/ and re-run this script.',
    '  pause',
    '  exit /b 1',
    ')',
    'echo [1/2] Installing Electron builder dependencies...',
    'call npm install',
    'if errorlevel 1 ( pause & exit /b 1 )',
    'echo [2/2] Building Windows NSIS Installer and Portable .EXE...',
    'call npm run build:win',
    'if errorlevel 1 ( pause & exit /b 1 )',
    'echo Done! Your .exe files are ready in: "%~dp0dist"',
    'if exist "%~dp0dist" explorer "%~dp0dist"',
    'pause',
    '',
  ].join('\r\n');

  const readme = [
    '============================================================',
    '  TorrentWebPlayer -- Windows Desktop Package',
    '  Developed by Slimani Salim',
    '============================================================',
    '',
    'OPTION 1: Instant Desktop App (No Install Required)',
    '  1. Extract this ZIP file to any folder (e.g. C:\\TorrentWebPlayer).',
    '  2. Double-click "TorrentWebPlayer.bat" to launch in a standalone',
    '     desktop window using Microsoft Edge or Google Chrome.',
    '  3. Optional: Run "Install-Shortcut.bat" to add the TorrentWebPlayer',
    '     icon to your Desktop and Windows Start Menu.',
    '',
    'OPTION 2: Build a Standalone Windows .EXE Installer (One Click)',
    '  Requirements: Node.js 18+ installed on Windows.',
    '  1. Open the "electron" folder.',
    '  2. Double-click "Build-EXE.bat".',
    '  3. Your NSIS installer & Portable .exe will open in electron\\dist\\.',
    '',
    `Default App URL: ${appUrl}`,
    '',
  ].join('\r\n');

  const entries: BrowserZipEntry[] = [
    { name: 'TorrentWebPlayer/TorrentWebPlayer.bat', data: encoder.encode(launchBat) },
    { name: 'TorrentWebPlayer/Install-Desktop-Shortcut.ps1', data: encoder.encode(installShortcutPs1) },
    { name: 'TorrentWebPlayer/Install-Shortcut.bat', data: encoder.encode(installShortcutBat) },
    { name: 'TorrentWebPlayer/README-WINDOWS.txt', data: encoder.encode(readme) },
    { name: 'TorrentWebPlayer/electron/main.cjs', data: encoder.encode(electronMain) },
    { name: 'TorrentWebPlayer/electron/package.json', data: encoder.encode(electronPkg) },
    { name: 'TorrentWebPlayer/electron/Build-EXE.bat', data: encoder.encode(buildExeBat) },
  ];

  const [ico, png] = await Promise.all([
    fetchBinaryAsset('/favicon.ico'),
    fetchBinaryAsset('/pwa-512x512.png'),
  ]);
  if (ico) entries.push({ name: 'TorrentWebPlayer/TorrentWebPlayer.ico', data: ico });
  if (png) entries.push({ name: 'TorrentWebPlayer/TorrentWebPlayer.png', data: png });

  return buildBrowserZip(entries);
}
