import React, { useEffect, useState } from 'react';
import { Check, Copy, Download, Globe, Laptop, Smartphone } from 'lucide-react';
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
