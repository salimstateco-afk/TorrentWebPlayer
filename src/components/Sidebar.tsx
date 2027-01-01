import React from 'react';
import {
  Compass,
  PlayCircle,
  Download,
  ShieldCheck,
  Cpu,
  X,
  Lock,
  ShieldAlert,
  Wifi,
} from 'lucide-react';
import type { PrivacySettings } from '../types/torrent';

export type ActiveTab = 'discover' | 'player' | 'queue' | 'privacy' | 'rust';

interface SidebarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  queueCount: number;
  hasActiveMedia: boolean;
  privacy: PrivacySettings;
  isTunnelBlocked: boolean;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export const Sidebar: React.FC<SidebarProps> = React.memo(({
  activeTab,
  onSelectTab,
  queueCount,
  hasActiveMedia,
  privacy,
  isTunnelBlocked,
  mobileOpen,
  onCloseMobile,
}) => {
  const navItems: Array<{
    id: ActiveTab;
    label: string;
    icon: React.ReactNode;
    meta?: string;
  }> = [
    {
      id: 'discover',
      label: 'Discover & Search',
      icon: <Compass className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'player',
      label: 'Now Streaming',
      icon: <PlayCircle className="w-4 h-4 shrink-0" />,
      meta: hasActiveMedia ? 'Active' : undefined,
    },
    {
      id: 'queue',
      label: 'Download Queue',
      icon: <Download className="w-4 h-4 shrink-0" />,
      meta: queueCount > 0 ? String(queueCount) : undefined,
    },
    {
      id: 'privacy',
      label: 'Privacy & Guard',
      icon: <ShieldCheck className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'rust',
      label: 'Rust Core & Builds',
      icon: <Cpu className="w-4 h-4 shrink-0" />,
    },
  ];

  const modeLabel =
    privacy.proxyMode === 'wireguard_socks5'
      ? 'WireGuard + SOCKS5'
      : privacy.proxyMode === 'wireguard'
        ? 'WireGuard Tunnel'
        : privacy.proxyMode === 'socks5'
          ? 'SOCKS5 Proxy'
          : 'Direct P2P (Zero Relay)';

  const content = (
    <div className="flex flex-col h-full bg-[#0F131C] border-r border-white/[0.08] w-[248px] shrink-0">
      <div className="px-5 py-5 border-b border-white/[0.08] flex items-center justify-between gap-2">
        <div className="flex items-center gap-3 min-w-0">
          <img
            src="/icon.svg"
            alt="TorrentWebPlayer Icon"
            className="w-9 h-9 rounded-lg shrink-0 shadow-md shadow-amber-500/10"
          />
          <div className="min-w-0">
            <span className="font-display text-base font-semibold tracking-tight text-slate-100 whitespace-nowrap block">
              TorrentWebPlayer
            </span>
            <span className="text-[11px] text-slate-400 block mt-0.5 truncate">
              MIT / Apache-2.0 · Rust Core
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          className="lg:hidden p-1.5 text-slate-400 hover:text-slate-100 rounded-md"
          aria-label="Close navigation"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Primary navigation">
        {navItems.map((item, idx) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              title={`${item.label} (Ctrl+${idx + 1})`}
              onClick={() => {
                onSelectTab(item.id);
                onCloseMobile();
              }}
              className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-amber-500/15 text-amber-400'
                  : 'text-slate-300 hover:bg-white/[0.04] hover:text-slate-100'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                {item.icon}
                <span className="truncate">{item.label}</span>
              </span>
              {item.meta && (
                <span className="text-xs font-mono tabular-nums text-slate-400">
                  {item.meta}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-white/[0.08] space-y-3">
        <button
          type="button"
          onClick={() => {
            onSelectTab('privacy');
            onCloseMobile();
          }}
          className="w-full text-left p-3 rounded-lg bg-[#151B28] border border-white/[0.07] hover:border-white/[0.14] transition-colors"
        >
          <div className="flex items-center gap-2 text-xs font-medium">
            {isTunnelBlocked ? (
              <>
                <ShieldAlert className="w-3.5 h-3.5 text-red-400 shrink-0" />
                <span className="text-red-400">Kill Switch Active</span>
              </>
            ) : privacy.proxyMode !== 'direct' && privacy.tunnelConnected ? (
              <>
                <Lock className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span className="text-emerald-400">Tunnel Protected</span>
              </>
            ) : (
              <>
                <Wifi className="w-3.5 h-3.5 text-slate-300 shrink-0" />
                <span className="text-slate-200">Swarm Ready</span>
              </>
            )}
          </div>
          <p className="text-xs text-slate-400 mt-1 truncate">{modeLabel}</p>
        </button>

        <div className="text-[11px] text-slate-500 leading-relaxed px-1 space-y-1">
          <p>No accounts · Zero telemetry · Direct P2P without media relay servers</p>
          <p className="text-slate-400 font-medium">
            Developed by <span className="text-amber-400">Slimani Salim</span>
          </p>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block h-full shrink-0">{content}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full">{content}</div>
        </div>
      )}
    </>
  );
});
