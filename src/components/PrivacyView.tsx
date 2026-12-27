import React from 'react';
import { EyeOff, Lock, ServerOff, ShieldAlert, ShieldCheck, UserX } from 'lucide-react';
import type { PrivacySettings, ProxyMode } from '../types/torrent';

interface PrivacyViewProps {
  settings: PrivacySettings;
  isTunnelBlocked: boolean;
  onChange: (next: PrivacySettings) => void;
}

const MODES: Array<{ id: ProxyMode; label: string; desc: string }> = [
  {
    id: 'direct',
    label: 'Direct P2P',
    desc: 'Peer-to-peer swarm without proxy or relay servers.',
  },
  {
    id: 'wireguard',
    label: 'WireGuard Tunnel',
    desc: 'Route all BitTorrent UDP/TCP & WebRTC traffic over WireGuard.',
  },
  {
    id: 'socks5',
    label: 'SOCKS5 Proxy',
    desc: 'Bind swarm sockets to an authenticated SOCKS5 endpoint.',
  },
  {
    id: 'wireguard_socks5',
    label: 'WireGuard + SOCKS5',
    desc: 'Double-hop encrypted tunnel with remote DNS resolution.',
  },
];

export const PrivacyView: React.FC<PrivacyViewProps> = ({
  settings,
  isTunnelBlocked,
  onChange,
}) => {
  const update = (patch: Partial<PrivacySettings>) => {
    onChange({ ...settings, ...patch });
  };

  return (
    <div className="space-y-8 pb-12">
      <div className="border-b border-white/[0.08] pb-4">
        <h1 className="font-display text-2xl font-semibold text-slate-100">
          Privacy, Network Guard & Kill Switch
        </h1>
        <p className="text-sm text-slate-400 mt-1">
          TorrentWebPlayer runs without accounts, ads, telemetry trackers, or central streaming relay servers.
        </p>
      </div>

      {/* Zero-Trust Guarantees */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-xl bg-[#131823] border border-white/[0.08] space-y-1.5">
          <UserX className="w-4 h-4 text-amber-400" />
          <h2 className="text-sm font-semibold text-slate-100">No Accounts</h2>
          <p className="text-xs text-slate-400 leading-relaxed">
            Zero sign-ups, subscriptions, or cloud identity locks. Settings stay locally on your device.
          </p>
        </div>
        <div className="p-4 rounded-xl bg-[#131823] border border-white/[0.08] space-y-1.5">
          <EyeOff className="w-4 h-4 text-amber-400" />
          <h2 className="text-sm font-semibold text-slate-100">No Ads or Trackers</h2>
          <p className="text-xs text-slate-400 leading-relaxed">
            Zero analytics scripts, crash beacons, or advertising SDKs in any build target.
          </p>
        </div>
        <div className="p-4 rounded-xl bg-[#131823] border border-white/[0.08] space-y-1.5">
          <ServerOff className="w-4 h-4 text-amber-400" />
          <h2 className="text-sm font-semibold text-slate-100">Zero Relay Streaming</h2>
          <p className="text-xs text-slate-400 leading-relaxed">
            Pieces stream directly from peers into the Rust piece scheduler without third-party transcoding relays.
          </p>
        </div>
        <div className="p-4 rounded-xl bg-[#131823] border border-white/[0.08] space-y-1.5">
          <Lock className="w-4 h-4 text-amber-400" />
          <h2 className="text-sm font-semibold text-slate-100">Kill Switch Enforced</h2>
          <p className="text-xs text-slate-400 leading-relaxed">
            If your WireGuard or SOCKS5 tunnel drops, all swarm sockets halt instantly to prevent IP leaks.
          </p>
        </div>
      </div>

      {/* Interactive Network Mode & Kill Switch */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 rounded-xl bg-[#131823] border border-white/[0.08] p-5 space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-slate-100">
              Egress Transport Mode
            </h2>
            {isTunnelBlocked ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-400">
                <ShieldAlert className="w-3.5 h-3.5" />
                Blocked
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400">
                <ShieldCheck className="w-3.5 h-3.5" />
                Permitted
              </span>
            )}
          </div>

          <div className="space-y-2">
            {MODES.map((m) => {
              const selected = settings.proxyMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => update({ proxyMode: m.id })}
                  className={`w-full text-left p-3.5 rounded-lg border transition-colors ${
                    selected
                      ? 'bg-amber-500/12 border-amber-500/50 text-slate-100'
                      : 'bg-[#0B0E14] border-white/[0.06] text-slate-300 hover:border-white/[0.15]'
                  }`}
                >
                  <div className="text-sm font-medium">{m.label}</div>
                  <div className="text-xs text-slate-400 mt-0.5">{m.desc}</div>
                </button>
              );
            })}
          </div>

          <div className="pt-4 border-t border-white/[0.08] space-y-3">
            <label className="flex items-center justify-between gap-4 cursor-pointer">
              <div>
                <span className="block text-sm font-medium text-slate-100">
                  Kill Switch Protection
                </span>
                <span className="block text-xs text-slate-400">
                  Block all swarm searches & peer connections if tunnel is offline
                </span>
              </div>
              <input
                type="checkbox"
                checked={settings.killSwitchEnabled}
                onChange={(e) => update({ killSwitchEnabled: e.target.checked })}
                className="w-4 h-4 accent-amber-500"
              />
            </label>

            {settings.proxyMode !== 'direct' && (
              <div className="flex items-center justify-between pt-2">
                <span className="text-xs text-slate-300">
                  Tunnel State:{' '}
                  <strong className={settings.tunnelConnected ? 'text-emerald-400' : 'text-red-400'}>
                    {settings.tunnelConnected ? 'Connected' : 'Disconnected'}
                  </strong>
                </span>
                <button
                  type="button"
                  onClick={() => update({ tunnelConnected: !settings.tunnelConnected })}
                  className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                    settings.tunnelConnected
                      ? 'bg-[#1A2130] hover:bg-[#232D42] text-slate-200 border border-white/[0.1]'
                      : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                  }`}
                >
                  {settings.tunnelConnected ? 'Simulate Drop / Disconnect' : 'Connect Tunnel'}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* WireGuard & SOCKS5 Parameters */}
        <div className="lg:col-span-7 rounded-xl bg-[#131823] border border-white/[0.08] p-5 space-y-6">
          <div className="space-y-4">
            <h3 className="font-display text-base font-semibold text-slate-100">
              WireGuard Interface Configuration
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-slate-400 mb-1.5">Endpoint (Host:Port)</label>
                <input
                  type="text"
                  value={settings.wireguardEndpoint}
                  onChange={(e) => update({ wireguardEndpoint: e.target.value })}
                  className="w-full px-3 py-2 text-xs font-mono bg-[#0B0E14] border border-white/[0.1] rounded-lg text-slate-100 focus:outline-none focus:border-amber-500"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1.5">Interface CIDR</label>
                <input
                  type="text"
                  value={settings.wireguardCidr}
                  onChange={(e) => update({ wireguardCidr: e.target.value })}
                  className="w-full px-3 py-2 text-xs font-mono bg-[#0B0E14] border border-white/[0.1] rounded-lg text-slate-100 focus:outline-none focus:border-amber-500"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs text-slate-400 mb-1.5">Peer Public Key</label>
                <input
                  type="text"
                  value={settings.wireguardPublicKey}
                  onChange={(e) => update({ wireguardPublicKey: e.target.value })}
                  className="w-full px-3 py-2 text-xs font-mono bg-[#0B0E14] border border-white/[0.1] rounded-lg text-slate-100 focus:outline-none focus:border-amber-500"
                />
              </div>
            </div>
          </div>

          <div className="pt-5 border-t border-white/[0.08] space-y-4">
            <h3 className="font-display text-base font-semibold text-slate-100">
              SOCKS5 Proxy Socket Binding
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs text-slate-400 mb-1.5">SOCKS5 Host</label>
                <input
                  type="text"
                  value={settings.socks5Host}
                  onChange={(e) => update({ socks5Host: e.target.value })}
                  className="w-full px-3 py-2 text-xs font-mono bg-[#0B0E14] border border-white/[0.1] rounded-lg text-slate-100 focus:outline-none focus:border-amber-500"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1.5">Port</label>
                <input
                  type="number"
                  value={settings.socks5Port}
                  onChange={(e) => update({ socks5Port: Number(e.target.value) || 1080 })}
                  className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-[#0B0E14] border border-white/[0.1] rounded-lg text-slate-100 focus:outline-none focus:border-amber-500"
                />
              </div>
            </div>

            <label className="flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.socks5RemoteDns}
                onChange={(e) => update({ socks5RemoteDns: e.target.checked })}
                className="w-4 h-4 accent-amber-500"
              />
              <span>Resolve tracker & DHT hostnames remotely through SOCKS5</span>
            </label>
          </div>
        </div>
      </div>
    </div>
  );
};
