import React, { useState } from 'react';
import { Download, Pause, Play, ShieldAlert, Trash2 } from 'lucide-react';
import { formatBytes, formatSpeed } from '../lib/subtitles';
import { downloadDotTorrent } from '../lib/torrentDownload';
import type { QueueItem } from '../types/torrent';

interface QueueViewProps {
  items: QueueItem[];
  activeItemId: string | null;
  isTunnelBlocked: boolean;
  onStreamItem: (item: QueueItem) => void;
  onTogglePause: (itemId: string) => void;
  onRemoveItem: (itemId: string) => void;
  onOpenDiscover: () => void;
}

export const QueueView: React.FC<QueueViewProps> = ({
  items,
  activeItemId,
  isTunnelBlocked,
  onStreamItem,
  onTogglePause,
  onRemoveItem,
  onOpenDiscover,
}) => {
  const [exportingId, setExportingId] = useState<string | null>(null);

  const totalDown = isTunnelBlocked
    ? 0
    : items.reduce((acc, it) => acc + (it.status === 'paused' ? 0 : it.downloadBps), 0);
  const totalUp = isTunnelBlocked
    ? 0
    : items.reduce((acc, it) => acc + (it.status === 'paused' ? 0 : it.uploadBps), 0);

  const handleDownloadTorrent = async (item: QueueItem) => {
    setExportingId(item.id);
    try {
      await downloadDotTorrent(item.release);
    } finally {
      setExportingId(null);
    }
  };

  return (
    <div className="space-y-6 pb-12">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] pb-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-100">
            Background Download Queue
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Stream your active release while other torrents of any type download concurrently or export as .torrent files.
          </p>
        </div>

        <div className="flex items-center gap-6 text-xs tabular-nums">
          <div>
            <span className="block text-slate-400">Aggregate Down</span>
            <span className="font-mono text-sm font-semibold text-emerald-400">
              {formatSpeed(totalDown)}
            </span>
          </div>
          <div>
            <span className="block text-slate-400">Aggregate Up</span>
            <span className="font-mono text-sm font-semibold text-slate-200">
              {formatSpeed(totalUp)}
            </span>
          </div>
        </div>
      </div>

      {isTunnelBlocked && (
        <div className="p-4 rounded-xl bg-red-950/40 border border-red-500/30 flex items-center gap-3 text-xs text-red-200">
          <ShieldAlert className="w-4 h-4 text-red-400 shrink-0" />
          <span>
            Background transfers are suspended by the WireGuard/SOCKS5 Kill Switch.
          </span>
        </div>
      )}

      {items.length === 0 ? (
        <div className="rounded-xl bg-[#131823] border border-white/[0.08] p-12 text-center space-y-4">
          <h2 className="font-display text-lg font-semibold text-slate-200">
            Download Queue Is Empty
          </h2>
          <p className="text-sm text-slate-400 max-w-md mx-auto">
            Add releases from Discover or drop a .torrent file to queue background downloads while watching.
          </p>
          <button
            type="button"
            onClick={onOpenDiscover}
            className="px-4 py-2 text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg transition-colors"
          >
            Explore Torrents
          </button>
        </div>
      ) : (
        <div className="rounded-xl bg-[#131823] border border-white/[0.08] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/[0.08] text-xs font-medium text-slate-400">
                  <th className="py-3 px-4">Release</th>
                  <th className="py-3 px-4">State</th>
                  <th className="py-3 px-4 text-right">Progress</th>
                  <th className="py-3 px-4 text-right">Down / Up</th>
                  <th className="py-3 px-4 text-right">Peers</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06] text-sm">
                {items.map((item) => {
                  const isCurrent = item.id === activeItemId;
                  const stateText = isTunnelBlocked
                    ? 'Blocked (Kill Switch)'
                    : item.status === 'streaming'
                      ? 'Streaming'
                      : item.status === 'seeding'
                        ? 'Seeding'
                        : item.status === 'paused'
                          ? 'Paused'
                          : 'Downloading';

                  return (
                    <tr
                      key={item.id}
                      className="hover:bg-white/[0.02] transition-colors"
                    >
                      <td className="py-3.5 px-4 min-w-[220px]">
                        <div className="font-medium text-slate-100 flex items-center gap-2">
                          <span className="truncate max-w-[260px]">{item.release.title}</span>
                          {isCurrent && (
                            <span className="text-[11px] font-medium text-amber-400">
                              · Now Active
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-400 tabular-nums mt-0.5">
                          {formatBytes(item.downloadedBytes)} / {formatBytes(item.release.sizeBytes)} ·{' '}
                          {item.release.resolutionOrQuality}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 whitespace-nowrap text-xs">
                        <span
                          className={
                            isTunnelBlocked
                              ? 'text-red-400 font-medium'
                              : item.status === 'streaming'
                                ? 'text-amber-400 font-medium'
                                : item.status === 'seeding'
                                  ? 'text-emerald-400 font-medium'
                                  : item.status === 'paused'
                                    ? 'text-slate-400'
                                    : 'text-slate-200'
                          }
                        >
                          {stateText}
                        </span>
                      </td>

                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex flex-col items-end gap-1 w-28">
                          <span className="font-mono text-xs text-slate-200 tabular-nums">
                            {item.progressPct.toFixed(1)}%
                          </span>
                          <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
                            <div
                              className={`h-full ${
                                item.status === 'seeding' ? 'bg-emerald-500' : 'bg-amber-500'
                              }`}
                              style={{ width: `${Math.min(100, item.progressPct)}%` }}
                            />
                          </div>
                        </div>
                      </td>

                      <td className="py-3.5 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                        <span className="text-emerald-400 block">
                          {isTunnelBlocked || item.status === 'paused'
                            ? '0 KB/s'
                            : formatSpeed(item.downloadBps)}
                        </span>
                        <span className="text-slate-400 block">
                          {isTunnelBlocked || item.status === 'paused'
                            ? '0 KB/s'
                            : formatSpeed(item.uploadBps)}
                        </span>
                      </td>

                      <td className="py-3.5 px-4 text-right font-mono text-xs text-slate-300 tabular-nums whitespace-nowrap">
                        {isTunnelBlocked || item.status === 'paused'
                          ? '0'
                          : `${item.peers} (${item.seeders})`}
                      </td>

                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onStreamItem(item)}
                            className="px-2.5 py-1.5 text-xs font-medium bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 rounded-md transition-colors"
                          >
                            Open
                          </button>
                          <button
                            type="button"
                            disabled={exportingId === item.id}
                            onClick={() => void handleDownloadTorrent(item)}
                            className="p-1.5 text-slate-300 hover:text-amber-300 bg-white/[0.04] hover:bg-white/[0.08] rounded-md transition-colors"
                            title="Download .torrent file"
                            aria-label="Download .torrent file"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onTogglePause(item.id)}
                            className="p-1.5 text-slate-300 hover:text-white bg-white/[0.04] hover:bg-white/[0.08] rounded-md transition-colors"
                            aria-label={item.status === 'paused' ? 'Resume torrent' : 'Pause torrent'}
                          >
                            {item.status === 'paused' ? (
                              <Play className="w-3.5 h-3.5" />
                            ) : (
                              <Pause className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => onRemoveItem(item.id)}
                            className="p-1.5 text-slate-400 hover:text-red-400 bg-white/[0.04] hover:bg-red-500/10 rounded-md transition-colors"
                            aria-label="Remove from queue"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
