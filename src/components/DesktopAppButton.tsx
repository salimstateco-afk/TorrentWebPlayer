import React, { useEffect, useRef, useState } from 'react';
import { Check, Download, Loader2, Monitor, Share, Sparkles, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { downloadWindowsDesktopZip } from '../lib/windowsDesktopZip';

export const DesktopAppButton: React.FC = React.memo(() => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [open, setOpen] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, [open]);

  if (isInstalled) return null;

  const handleDownloadWindowsZip = async () => {
    if (downloading) return;
    setDownloading(true);
    setDownloadError(null);

    try {
      await downloadWindowsDesktopZip();
      setDownloaded(true);
      setTimeout(() => setDownloaded(false), 3000);
    } catch (err) {
      setDownloadError(err instanceof Error ? err.message : 'Download failed. Please try again.');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div ref={menuRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium bg-[#151B28] hover:bg-[#1C2434] text-slate-200 border border-white/[0.12] rounded-lg transition-colors whitespace-nowrap"
        title="Install or download TorrentWebPlayer for Windows Desktop"
        aria-label="Windows Desktop App"
      >
        <Monitor className="w-4 h-4 text-amber-400 shrink-0" />
        <span className="hidden sm:inline">Windows App</span>
      </button>

      {open && (
        <div className="absolute right-0 top-full mt-2 w-80 rounded-xl bg-[#0F141E] border border-white/[0.14] shadow-2xl p-4 space-y-3 z-50">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
                <Monitor className="w-4 h-4 text-amber-400" />
                <span>Windows Desktop App</span>
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Standalone window, Desktop shortcut, icon &amp; Electron .exe build project.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="p-1 text-slate-400 hover:text-white rounded"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            disabled={downloading}
            onClick={() => void handleDownloadWindowsZip()}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2.5 text-xs font-semibold bg-amber-500 hover:bg-amber-400 disabled:opacity-70 text-slate-950 rounded-lg transition-colors"
          >
            {downloading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Preparing ZIP...</span>
              </>
            ) : downloaded ? (
              <>
                <Check className="w-4 h-4" />
                <span>Download Started!</span>
              </>
            ) : (
              <>
                <Download className="w-4 h-4" />
                <span>Download for Windows (.zip)</span>
              </>
            )}
          </button>

          {downloadError && (
            <p className="text-[11px] text-red-300 bg-red-500/10 border border-red-500/30 rounded-lg px-2.5 py-1.5">
              {downloadError}
            </p>
          )}

          {isInstallable ? (
            <button
              type="button"
              onClick={() => {
                void install();
                setOpen(false);
              }}
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium bg-[#1A2130] hover:bg-[#232C40] text-slate-100 border border-white/[0.1] rounded-lg transition-colors"
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-400" />
              <span>Install App Instantly (Edge / Chrome)</span>
            </button>
          ) : isIOS ? (
            <div className="p-2.5 rounded-lg bg-[#0B0E14] border border-white/[0.08] text-[11px] text-slate-300 space-y-1">
              <p className="font-medium text-amber-300 flex items-center gap-1.5">
                <Share className="w-3.5 h-3.5" />
                <span>Install on iPhone / iPad</span>
              </p>
              <p>Tap Share in Safari, then choose Add to Home Screen.</p>
            </div>
          ) : (
            <div className="p-2.5 rounded-lg bg-[#0B0E14] border border-white/[0.08] text-[11px] text-slate-400 leading-relaxed space-y-1">
              <p>
                <span className="text-slate-200 font-medium">Instant Launch:</span> Extract the
                ZIP and run <span className="font-mono text-amber-300">TorrentWebPlayer.bat</span>{' '}
                (or <span className="font-mono text-amber-300">Install-Shortcut.bat</span> for a
                Desktop &amp; Start Menu icon).
              </p>
              <p>
                <span className="text-slate-200 font-medium">Build .EXE:</span> Double-click{' '}
                <span className="font-mono text-amber-300">electron\Build-EXE.bat</span> (creates
                Installer &amp; Portable .exe).
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
});
