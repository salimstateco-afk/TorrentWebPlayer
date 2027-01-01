import React, { useEffect, useState } from 'react';
import { Check, Copy, Download, Globe, Laptop, Loader2, Monitor, Smartphone } from 'lucide-react';
import { downloadWindowsDesktopZip } from '../lib/windowsDesktopZip';
import type { RustSourceFile } from '../types/torrent';

const PLATFORM_TARGETS = [
  {
    platform: 'Web (No Install)',
    triple: 'wasm32-unknown-unknown',
    command: 'wasm-pack build rust-core --target web --release',
    notes: 'Runs directly in any browser with WebRTC & MSE streaming.',
    icon: 'web',
  },
  {
    platform: 'Windows 10 & 11',
    triple: 'x86_64-pc-windows-msvc',
    command: 'cargo build --release --target x86_64-pc-windows-msvc',
    notes: 'Hardware-accelerated DXVA2 / Dolby & DTS passthrough.',
    icon: 'desktop',
  },
  {
    platform: 'macOS (Apple Silicon & Intel)',
    triple: 'aarch64-apple-darwin',
    command: 'cargo build --release --target aarch64-apple-darwin',
    notes: 'VideoToolbox & CoreAudio spatial surround output.',
    icon: 'desktop',
  },
  {
    platform: 'Linux (Desktop & Wayland)',
    triple: 'x86_64-unknown-linux-gnu',
    command: 'cargo build --release --target x86_64-unknown-linux-gnu',
    notes: 'VA-API / PipeWire audio & native WireGuard kernel tunnel.',
    icon: 'desktop',
  },
  {
    platform: 'Android',
    triple: 'aarch64-linux-android',
    command: 'cargo ndk -t arm64-v8a build --release',
    notes: 'MediaCodec zero-copy playback & background swarm service.',
    icon: 'mobile',
  },
  {
    platform: 'iOS',
    triple: 'aarch64-apple-ios',
    command: 'cargo build --release --target aarch64-apple-ios',
    notes: 'AVPlayer + NetworkExtension WireGuard Kill Switch.',
    icon: 'mobile',
  },
];

export const RustEngineView: React.FC = () => {
  const [files, setFiles] = useState<RustSourceFile[]>([]);
  const [selectedPath, setSelectedPath] = useState<string>('rust-core/src/piece_scheduler.rs');
  const [copied, setCopied] = useState(false);
  const [downloadingWin, setDownloadingWin] = useState(false);
  const [downloadedWin, setDownloadedWin] = useState(false);
  const [winError, setWinError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch('/api/rust-files');
        if (!res.ok) return;
        const data = (await res.json()) as { files: RustSourceFile[] };
        setFiles(data.files);
        if (data.files.length > 0 && !data.files.some((f) => f.path === selectedPath)) {
          setSelectedPath(data.files[0].path);
        }
      } catch {
        // Handled cleanly via empty fallback
      }
    })();
  }, []);

  const currentFile = files.find((f) => f.path === selectedPath) ?? files[0];

  const handleCopy = async () => {
    if (!currentFile) return;
    try {
      await navigator.clipboard.writeText(currentFile.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  const handleDownloadFile = () => {
    if (!currentFile) return;
    const blob = new Blob([currentFile.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = currentFile.path.split('/').pop() ?? 'source.rs';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadWindowsPackage = async () => {
    if (downloadingWin) return;
    setDownloadingWin(true);
    setWinError(null);
    try {
      await downloadWindowsDesktopZip();
      setDownloadedWin(true);
      setTimeout(() => setDownloadedWin(false), 3000);
    } catch (err) {
      setWinError(err instanceof Error ? err.message : 'Download failed. Please try again.');
    } finally {
      setDownloadingWin(false);
    }
  };

  return (
    <div className="space-y-8 pb-12">
      <div className="border-b border-white/[0.08] pb-4 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-100">
            Rust Core Engine & Cross-Platform Targets
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Open-source Rust crate (MIT OR Apache-2.0) compiling to WebAssembly for zero-install browsers and native binaries for Windows, macOS, Linux, Android, and iOS.
          </p>
        </div>
        <div className="text-right space-y-0.5">
          <span className="text-xs font-mono text-amber-400 block">
            License: MIT OR Apache-2.0
          </span>
          <span className="text-xs text-slate-400 block">
            Developed by <span className="text-slate-200 font-medium">Slimani Salim</span>
          </span>
        </div>
      </div>

      {/* Windows Desktop App Card */}
      <section className="rounded-xl bg-[#131823] border border-amber-500/25 p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="space-y-2 max-w-2xl">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-amber-500/15 text-amber-400">
              <Monitor className="w-5 h-5" />
            </div>
            <h2 className="font-display text-lg font-semibold text-slate-100">
              Windows Desktop App
            </h2>
          </div>
          <p className="text-xs text-slate-300 leading-relaxed">
            Run TorrentWebPlayer in its own standalone desktop window with keyboard shortcuts (
            <span className="font-mono text-amber-300">Ctrl+K</span> Search,{' '}
            <span className="font-mono text-amber-300">Ctrl+O</span> Open Magnet,{' '}
            <span className="font-mono text-amber-300">Ctrl+1–5</span> Tabs,{' '}
            <span className="font-mono text-amber-300">Space</span> Play/Pause).
          </p>
          <p className="text-[11px] text-slate-400 leading-relaxed">
            <span className="text-slate-200 font-medium">Instant Launch:</span>{' '}
            <span className="font-mono text-amber-300">TorrentWebPlayer.bat</span> ·{' '}
            <span className="text-slate-200 font-medium">Desktop Shortcut:</span>{' '}
            <span className="font-mono text-amber-300">Install-Shortcut.bat</span> ·{' '}
            <span className="text-slate-200 font-medium">Build .EXE:</span>{' '}
            <span className="font-mono text-amber-300">electron\Build-EXE.bat</span> (or GitHub
            Actions <span className="font-mono text-slate-200">Build Windows EXE</span> workflow).
          </p>
          {winError && (
            <p className="text-[11px] text-red-300 bg-red-500/10 border border-red-500/30 rounded-lg px-2.5 py-1.5 inline-block">
              {winError}
            </p>
          )}
        </div>

        <button
          type="button"
          disabled={downloadingWin}
          onClick={() => void handleDownloadWindowsPackage()}
          className="inline-flex items-center justify-center gap-2 px-5 py-3 text-xs font-semibold bg-amber-500 hover:bg-amber-400 disabled:opacity-70 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          {downloadingWin ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Preparing ZIP...</span>
            </>
          ) : downloadedWin ? (
            <>
              <Check className="w-4 h-4" />
              <span>Download Started!</span>
            </>
          ) : (
            <>
              <Download className="w-4 h-4" />
              <span>Download Windows App (.zip)</span>
            </>
          )}
        </button>
      </section>

      {/* Supported Systems Grid */}
      <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {PLATFORM_TARGETS.map((item) => (
          <div
            key={item.triple}
            className="rounded-xl bg-[#131823] border border-white/[0.08] p-4 space-y-2.5"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                {item.icon === 'web' ? (
                  <Globe className="w-4 h-4 text-amber-400" />
                ) : item.icon === 'mobile' ? (
                  <Smartphone className="w-4 h-4 text-amber-400" />
                ) : (
                  <Laptop className="w-4 h-4 text-amber-400" />
                )}
                <span>{item.platform}</span>
              </div>
              <span className="text-[11px] font-mono text-slate-400">{item.triple}</span>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">{item.notes}</p>
            <pre className="text-[11px] font-mono text-slate-200 bg-[#0B0E14] border border-white/[0.06] rounded-lg px-3 py-2 overflow-x-auto">
              {item.command}
            </pre>
          </div>
        ))}
      </section>

      {/* Live Rust Source Explorer */}
      <section className="rounded-xl bg-[#131823] border border-white/[0.08] overflow-hidden">
        <div className="px-4 py-3 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 overflow-x-auto">
            {files.map((file) => {
              const name = file.path.replace('rust-core/', '');
              const active = file.path === currentFile?.path;
              return (
                <button
                  key={file.path}
                  type="button"
                  onClick={() => setSelectedPath(file.path)}
                  className={`px-3 py-1.5 text-xs font-mono rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-amber-500 text-slate-950 font-semibold'
                      : 'text-slate-300 hover:bg-white/[0.05]'
                  }`}
                >
                  {name}
                </button>
              );
            })}
          </div>

          {currentFile && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#1A2130] hover:bg-[#232D42] text-slate-200 border border-white/[0.08] rounded-lg transition-colors"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadFile}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#1A2130] hover:bg-[#232D42] text-slate-200 border border-white/[0.08] rounded-lg transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download File</span>
              </button>
            </div>
          )}
        </div>

        <div className="bg-[#0B0E14] p-4 overflow-x-auto max-h-[520px]">
          {currentFile ? (
            <pre className="text-xs font-mono leading-relaxed text-slate-200">
              <code>{currentFile.content}</code>
            </pre>
          ) : (
            <p className="text-xs text-slate-400">Loading Rust crate source files...</p>
          )}
        </div>
      </section>
    </div>
  );
};
