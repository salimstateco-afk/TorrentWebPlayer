import React from 'react';
import { Maximize2, Pause, Play } from 'lucide-react';
import { formatDuration, formatSpeed } from '../lib/subtitles';
import type { QueueItem } from '../types/torrent';

interface MiniPlayerBarProps {
  item: QueueItem;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  isTunnelBlocked: boolean;
  onTogglePlay: () => void;
  onOpenPlayer: () => void;
}

export const MiniPlayerBar: React.FC<MiniPlayerBarProps> = ({
  item,
  isPlaying,
  currentTime,
  duration,
  isTunnelBlocked,
  onTogglePlay,
  onOpenPlayer,
}) => {
  const effectiveDuration = duration > 0 ? duration : item.release.durationSecs || 600;
  const pct = Math.min(100, Math.max(0, (currentTime / effectiveDuration) * 100));

  return (
    <div className="fixed bottom-0 left-0 right-0 lg:left-[248px] z-30 bg-[#111622] border-t border-white/[0.1] px-4 py-2.5">
      <div className="max-w-6xl mx-auto flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={onOpenPlayer}
          className="flex items-center gap-3 min-w-0 text-left group"
        >
          <img
            src={item.release.coverImage}
            alt={item.release.title}
            referrerPolicy="no-referrer"
            className="w-10 h-10 rounded object-cover border border-white/[0.1] shrink-0"
          />
          <div className="min-w-0">
            <span className="block text-sm font-medium text-slate-100 group-hover:text-amber-400 truncate transition-colors">
              {item.release.title}
            </span>
            <span className="block text-xs text-slate-400 font-mono tabular-nums truncate">
              {formatDuration(currentTime)} / {formatDuration(effectiveDuration)} ·{' '}
              {isTunnelBlocked ? 'Kill Switch Blocked' : formatSpeed(item.downloadBps)}
            </span>
          </div>
        </button>

        <div className="flex items-center gap-3 shrink-0">
          <div className="hidden sm:block w-32 h-1.5 bg-slate-800 rounded-full overflow-hidden">
            <div className="h-full bg-amber-500" style={{ width: `${pct}%` }} />
          </div>

          <button
            type="button"
            onClick={onTogglePlay}
            className="p-2 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg transition-colors"
            aria-label={isPlaying ? 'Pause' : 'Play'}
          >
            {isPlaying ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current" />}
          </button>

          <button
            type="button"
            onClick={onOpenPlayer}
            className="p-2 text-slate-300 hover:text-white bg-white/[0.05] hover:bg-white/[0.1] rounded-lg transition-colors"
            aria-label="Expand player"
          >
            <Maximize2 className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};
