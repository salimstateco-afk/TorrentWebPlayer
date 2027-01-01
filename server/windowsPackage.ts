import fs from 'node:fs';
import path from 'node:path';
import { deflateRawSync } from 'node:zlib';

interface ZipEntry {
  name: string;
  data: Buffer;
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

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZip(entries: ZipEntry[]): Buffer {
  const localChunks: Buffer[] = [];
  const centralChunks: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'ascii');
    const rawBuf = entry.data;
    const crc = crc32(rawBuf);
    const uncompressedSize = rawBuf.length;

    // Standard DEFLATE compression (method 8); fall back to STORE (method 0) if incompressible
    const deflated = deflateRawSync(rawBuf, { level: 6 });
    const useDeflate = deflated.length < uncompressedSize;
    const payload = useDeflate ? deflated : rawBuf;
    const method = useDeflate ? 8 : 0;
    const compressedSize = payload.length;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // Local file header signature
    localHeader.writeUInt16LE(20, 4); // Version needed to extract (2.0)
    localHeader.writeUInt16LE(0, 6); // General purpose bit flag
    localHeader.writeUInt16LE(method, 8); // Compression method (8=DEFLATE, 0=STORE)
    localHeader.writeUInt16LE(0x0000, 10); // Last mod file time
    localHeader.writeUInt16LE(0x5421, 12); // Last mod file date (2022-01-01)
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressedSize, 18);
    localHeader.writeUInt32LE(uncompressedSize, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // Extra field length

    localChunks.push(localHeader, nameBuf, payload);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // Central directory signature
    centralHeader.writeUInt16LE(20, 4); // Version made by (MS-DOS, 2.0)
    centralHeader.writeUInt16LE(20, 6); // Version needed to extract (2.0)
    centralHeader.writeUInt16LE(0, 8); // General purpose bit flag
    centralHeader.writeUInt16LE(method, 10); // Compression method
    centralHeader.writeUInt16LE(0x0000, 12); // Last mod file time
    centralHeader.writeUInt16LE(0x5421, 14); // Last mod file date
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressedSize, 20);
    centralHeader.writeUInt32LE(uncompressedSize, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // Extra field length
    centralHeader.writeUInt16LE(0, 32); // File comment length
    centralHeader.writeUInt16LE(0, 34); // Disk number start
    centralHeader.writeUInt16LE(0, 36); // Internal file attributes
    centralHeader.writeUInt32LE(0x00000020, 38); // External file attributes (Windows archive bit)
    centralHeader.writeUInt32LE(offset, 42); // Relative offset of local header

    centralChunks.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralDirBuf = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // End of central directory signature
  eocd.writeUInt16LE(0, 4); // Number of this disk
  eocd.writeUInt16LE(0, 6); // Disk where central directory starts
  eocd.writeUInt16LE(entries.length, 8); // Entries on this disk
  eocd.writeUInt16LE(entries.length, 10); // Total entries
  eocd.writeUInt32LE(centralDirBuf.length, 12); // Size of central directory
  eocd.writeUInt32LE(offset, 16); // Offset of central directory
  eocd.writeUInt16LE(0, 20); // Comment length

  return Buffer.concat([...localChunks, centralDirBuf, eocd]);
}

function sanitizeAppUrl(rawUrl: string): string {
  const fallback = 'http://127.0.0.1:3000';
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return fallback;
    const clean = `${parsed.protocol}//${parsed.host}`;
    if (/["'`$%&|;<>\r\n]/.test(clean)) return fallback;
    return clean;
  } catch {
    return fallback;
  }
}

export function createWindowsDesktopZip(appUrlRaw: string): Buffer {
  const appUrl = sanitizeAppUrl(appUrlRaw);
  const rootDir = process.cwd();
  const iconPath = path.join(rootDir, 'public', 'favicon.ico');
  const iconPngPath = path.join(rootDir, 'public', 'pwa-512x512.png');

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

  let electronMain = '';
  try {
    const mainSrc = fs.readFileSync(path.join(process.cwd(), 'electron', 'main.cjs'), 'utf8');
    electronMain = mainSrc.replace(
      /const CLOUD_FALLBACK_URL =\s*['"][^'"]+['"];/,
      `const CLOUD_FALLBACK_URL = ${JSON.stringify(appUrl)};`,
    );
  } catch {
    electronMain = `const { app, BrowserWindow, shell } = require('electron');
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
  }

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

  const entries: ZipEntry[] = [
    { name: 'TorrentWebPlayer/TorrentWebPlayer.bat', data: Buffer.from(launchBat, 'utf8') },
    { name: 'TorrentWebPlayer/Install-Desktop-Shortcut.ps1', data: Buffer.from(installShortcutPs1, 'utf8') },
    { name: 'TorrentWebPlayer/Install-Shortcut.bat', data: Buffer.from(installShortcutBat, 'utf8') },
    { name: 'TorrentWebPlayer/README-WINDOWS.txt', data: Buffer.from(readme, 'utf8') },
    { name: 'TorrentWebPlayer/electron/main.cjs', data: Buffer.from(electronMain, 'utf8') },
    { name: 'TorrentWebPlayer/electron/package.json', data: Buffer.from(electronPkg, 'utf8') },
    { name: 'TorrentWebPlayer/electron/Build-EXE.bat', data: Buffer.from(buildExeBat, 'utf8') },
  ];

  if (fs.existsSync(iconPath)) {
    entries.push({ name: 'TorrentWebPlayer/TorrentWebPlayer.ico', data: fs.readFileSync(iconPath) });
  }
  if (fs.existsSync(iconPngPath)) {
    entries.push({ name: 'TorrentWebPlayer/TorrentWebPlayer.png', data: fs.readFileSync(iconPngPath) });
  }

  return buildZip(entries);
}
