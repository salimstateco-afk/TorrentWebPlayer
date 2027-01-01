import React, { useState } from 'react';
import { Download, Play, Plus, Rss, Search, ShieldAlert, Trash2 } from 'lucide-react';
import { formatBytes, formatDuration } from '../lib/subtitles';
import { downloadDotTorrent } from '../lib/torrentDownload';
import type { MediaCategory, MediaRelease, TorrentProvider } from '../types/torrent';

interface DiscoverViewProps {
  releases: MediaRelease[];
  loading: boolean;
  searchQuery: string;
  selectedCategory: 'all' | MediaCategory;
  providers: TorrentProvider[];
  customFeeds: string[];
  onToggleProvider: (id: string) => void;
  onAddCustomFeed: (url: string) => void;
  onRemoveCustomFeed: (url: string) => void;
  onSearchChange: (q: string) => void;
  onCategoryChange: (cat: 'all' | MediaCategory) => void;
  onPlayRelease: (release: MediaRelease) => void;
  onQueueRelease: (release: MediaRelease) => void;
  isTunnelBlocked: boolean;
  onOpenPrivacy: () => void;
}

const CATEGORIES: Array<{ id: 'all' | MediaCategory; label: string }> = [
  { id: 'all', label: 'All Torrents' },
  { id: 'movie', label: 'Movies' },
  { id: 'series', label: 'Series' },
  { id: 'music', label: 'Music' },
  { id: 'podcast', label: 'Podcasts' },
  { id: 'audiobook', label: 'Audiobooks' },
  { id: 'document', label: 'Docs & Books' },
  { id: 'software', label: 'Software & ISOs' },
];

const CATEGORY_LABEL: Record<MediaCategory, string> = {
  movie: 'Movie',
  series: 'Series',
  music: 'Music',
  podcast: 'Podcast',
  audiobook: 'Audiobook',
  document: 'Document',
  software: 'Software',
  archive: 'Archive',
};

const prefetchedArchiveIds = new Set<string>();

export const DiscoverView: React.FC<DiscoverViewProps> = React.memo(({
  releases,
  loading,
  searchQuery,
  selectedCategory,
  providers,
  customFeeds,
  onToggleProvider,
  onAddCustomFeed,
  onRemoveCustomFeed,
  onSearchChange,
  onCategoryChange,
  onPlayRelease,
  onQueueRelease,
  isTunnelBlocked,
  onOpenPrivacy,
}) => {
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const [showProviders, setShowProviders] = useState(false);
  const [feedInput, setFeedInput] = useState('');
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const featured = releases[0];

  const markImageFailed = (id: string) => {
    setFailedImages((prev) => ({ ...prev, [id]: true }));
  };

  const prefetchRelease = (item: MediaRelease) => {
    if (isTunnelBlocked || !item.archiveIdentifier) return;
    if (prefetchedArchiveIds.has(item.archiveIdentifier)) return;
    prefetchedArchiveIds.add(item.archiveIdentifier);
    void fetch(`/api/release-files?archiveId=${encodeURIComponent(item.archiveIdentifier)}`).catch(
      () => undefined,
    );
  };

  const handleDownloadTorrent = async (release: MediaRelease) => {
    setDownloadingId(release.id);
    try {
      await downloadDotTorrent(release);
    } finally {
      setDownloadingId(null);
    }
  };

  const handleAddFeed = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = feedInput.trim();
    if (!trimmed) return;
    onAddCustomFeed(trimmed);
    setFeedInput('');
  };

  const activeProviderCount = providers.filter((p) => p.enabled).length + customFeeds.length;

  return (
    <div className="space-y-8 pb-12">
      {isTunnelBlocked && (
        <div className="p-4 rounded-xl bg-red-950/40 border border-red-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <ShieldAlert className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-semibold text-red-200">
                Network traffic halted by Kill Switch
              </h3>
              <p className="text-xs text-red-300/80 mt-0.5">
                Remote torrent search and peer swarming are blocked until your WireGuard or SOCKS5 tunnel is connected.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenPrivacy}
            className="px-4 py-2 text-xs font-medium bg-red-500/20 hover:bg-red-500/30 text-red-100 rounded-lg border border-red-400/30 transition-colors whitespace-nowrap shrink-0"
          >
            Configure Tunnel
          </button>
        </div>
      )}

      {/* Search, Providers & Category Filter Toolbar */}
      <section className="space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-2xl">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search movies, series, music, audiobooks, PDFs, or software ISOs across active torrent indexers..."
              className="w-full pl-10 pr-4 py-2.5 text-sm bg-[#131823] border border-white/[0.08] rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-500/60 transition-colors"
            />
          </div>

          <button
            type="button"
            onClick={() => setShowProviders((prev) => !prev)}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              showProviders
                ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                : 'bg-[#131823] border-white/[0.08] text-slate-200 hover:border-white/[0.16]'
            }`}
          >
            <Rss className="w-3.5 h-3.5 text-amber-400" />
            <span>Active Indexers ({activeProviderCount})</span>
          </button>
        </div>

        {/* Category Filter Bar */}
        <div className="flex items-center gap-1 p-1 bg-[#131823] border border-white/[0.08] rounded-lg overflow-x-auto">
          {CATEGORIES.map((cat) => {
            const active = selectedCategory === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => onCategoryChange(cat.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-amber-500 text-slate-950 font-semibold'
                    : 'text-slate-300 hover:text-slate-100 hover:bg-white/[0.04]'
                }`}
              >
                {cat.label}
              </button>
            );
          })}
        </div>

        {/* Active Torrent Indexers & Custom Torznab/RSS Drawer */}
        {showProviders && (
          <div className="rounded-xl bg-[#131823] border border-white/[0.1] p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-semibold text-slate-100">
                  Connected Open Torrent Indexers & Custom Torznab / RSS Feeds
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Toggle built-in open-access swarms or attach your own Torznab / Jackett / RSS feed URL.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {providers.map((provider) => (
                <label
                  key={provider.id}
                  className="flex items-start gap-3 p-3 rounded-lg bg-[#0B0E14] border border-white/[0.07] cursor-pointer hover:border-white/[0.14]"
                >
                  <input
                    type="checkbox"
                    checked={provider.enabled}
                    onChange={() => onToggleProvider(provider.id)}
                    className="mt-0.5 w-4 h-4 accent-amber-500 shrink-0"
                  />
                  <div>
                    <span className="block text-xs font-semibold text-slate-100">
                      {provider.name}
                    </span>
                    <span className="block text-[11px] text-slate-400 mt-0.5 leading-relaxed">
                      {provider.description}
                    </span>
                  </div>
                </label>
              ))}
            </div>

            <div className="pt-4 border-t border-white/[0.08] space-y-3">
              <form onSubmit={handleAddFeed} className="flex flex-col sm:flex-row gap-2">
                <input
                  type="url"
                  value={feedInput}
                  onChange={(e) => setFeedInput(e.target.value)}
                  placeholder="https://example.org/torznab/api?t=search&q={q} or RSS feed URL"
                  className="flex-1 px-3 py-2 text-xs font-mono bg-[#0B0E14] border border-white/[0.1] rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-500"
                />
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  Add Torznab / RSS Feed
                </button>
              </form>

              {customFeeds.length > 0 && (
                <div className="space-y-1.5">
                  {customFeeds.map((feed) => (
                    <div
                      key={feed}
                      className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg bg-[#0B0E14] border border-white/[0.06] text-xs font-mono text-slate-300"
                    >
                      <span className="truncate">{feed}</span>
                      <button
                        type="button"
                        onClick={() => onRemoveCustomFeed(feed)}
                        className="text-slate-400 hover:text-red-400 shrink-0"
                        aria-label="Remove custom feed"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Single Dominant Hero Banner */}
      {featured && !searchQuery && selectedCategory === 'all' && (
        <section className="relative rounded-xl overflow-hidden border border-white/[0.08] bg-[#131823]">
          <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch">
            <div className="lg:col-span-7 relative min-h-[260px] lg:min-h-[340px] bg-[#0F131C]">
              {!failedImages[featured.id] ? (
                <img
                  src={featured.coverImage}
                  alt={featured.title}
                  decoding="async"
                  fetchPriority="high"
                  referrerPolicy="no-referrer"
                  onError={() => markImageFailed(featured.id)}
                  className="w-full h-full object-cover lg:absolute lg:inset-0"
                />
              ) : (
                <div className="w-full h-full bg-gradient-to-br from-slate-800 to-slate-950 flex items-center justify-center p-8">
                  <span className="font-display text-2xl text-slate-400">{featured.title}</span>
                </div>
              )}
              <div
                className="absolute inset-0 bg-gradient-to-t lg:bg-gradient-to-r from-[#131823] via-[#131823]/40 to-transparent"
                aria-hidden="true"
              />
            </div>

            <div className="lg:col-span-5 p-6 lg:p-8 flex flex-col justify-center space-y-5">
              <div className="space-y-2">
                <p className="text-xs font-medium text-amber-400">
                  Instant Swarm Stream · {featured.sourceLabel}
                </p>
                <h2 className="font-display text-2xl sm:text-3xl font-semibold text-slate-100 text-balance leading-tight">
                  {featured.title}
                </h2>
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 tabular-nums">
                  <span>{featured.year}</span>
                  <span aria-hidden="true">·</span>
                  <span>{featured.resolutionOrQuality}</span>
                  <span aria-hidden="true">·</span>
                  <span>{formatBytes(featured.sizeBytes)}</span>
                  <span aria-hidden="true">·</span>
                  <span>{featured.seeders.toLocaleString()} seeders</span>
                </div>
              </div>

              <p className="text-sm text-slate-300 leading-relaxed">
                {featured.description}
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => onPlayRelease(featured)}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>Stream / Read Now</span>
                </button>
                <button
                  type="button"
                  onClick={() => onQueueRelease(featured)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium bg-[#1A2130] hover:bg-[#222B3E] text-slate-200 border border-white/[0.08] rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus className="w-4 h-4" />
                  <span>Queue</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleDownloadTorrent(featured)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium bg-[#1A2130] hover:bg-[#222B3E] text-slate-200 border border-white/[0.08] rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Download className="w-4 h-4" />
                  <span>.torrent</span>
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Results Header */}
      <section className="space-y-4">
        <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
          <h3 className="font-display text-lg font-semibold text-slate-100">
            {searchQuery ? `Search Results for "${searchQuery}"` : 'Available Swarm Releases'}
          </h3>
          <span className="text-xs text-slate-400 tabular-nums">
            {loading ? 'Querying active indexers...' : `${releases.length} releases indexed`}
          </span>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-5">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div
                key={idx}
                className="rounded-xl bg-[#131823] border border-white/[0.08] overflow-hidden animate-pulse"
              >
                <div className="aspect-video bg-[#1B2232]" />
                <div className="p-4 space-y-2.5">
                  <div className="h-4 bg-[#1B2232] rounded w-3/4" />
                  <div className="h-3 bg-[#1B2232] rounded w-1/2" />
                </div>
              </div>
            ))}
          </div>
        ) : releases.length === 0 ? (
          <div className="rounded-xl bg-[#131823] border border-white/[0.08] p-10 text-center space-y-3">
            <h4 className="font-display text-base font-semibold text-slate-200">
              No matching torrents found
            </h4>
            <p className="text-sm text-slate-400 max-w-md mx-auto">
              Try another keyword, enable additional indexers, or open any magnet link or local .torrent file directly.
            </p>
            <button
              type="button"
              onClick={() => {
                onSearchChange('');
                onCategoryChange('all');
              }}
              className="px-4 py-2 text-xs font-medium bg-[#1A2130] hover:bg-[#232C40] text-slate-200 rounded-lg border border-white/[0.08] transition-colors"
            >
              Reset Filters
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-5">
            {releases.map((item) => {
              const isDocOrSoftware = item.category === 'document' || item.category === 'software';
              return (
                <article
                  key={item.id}
                  onMouseEnter={() => prefetchRelease(item)}
                  className="group rounded-xl bg-[#131823] border border-white/[0.08] hover:border-white/[0.16] transition-colors overflow-hidden flex flex-col"
                >
                  <div className="relative aspect-video bg-[#0F131C] overflow-hidden">
                    {!failedImages[item.id] ? (
                      <img
                        src={item.coverImage}
                        alt={item.title}
                        loading="lazy"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        onError={() => markImageFailed(item.id)}
                        className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300"
                      />
                    ) : (
                      <div className="w-full h-full bg-gradient-to-br from-[#161E2E] to-[#0B0E14] flex items-center justify-center p-4">
                        <span className="font-display text-base text-slate-400 text-center">
                          {item.title}
                        </span>
                      </div>
                    )}
                    <div
                      className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent"
                      aria-hidden="true"
                    />
                    <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between text-xs text-slate-200 tabular-nums">
                      <span>{CATEGORY_LABEL[item.category]} · {item.resolutionOrQuality}</span>
                      {item.durationSecs > 0 && <span>{formatDuration(item.durationSecs)}</span>}
                    </div>
                  </div>

                  <div className="p-4 flex-1 flex flex-col justify-between space-y-4">
                    <div className="space-y-1.5">
                      <h4 className="font-display text-base font-semibold text-slate-100 leading-snug line-clamp-1">
                        {item.title}
                      </h4>
                      <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-400 tabular-nums">
                        <span>{formatBytes(item.sizeBytes)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{item.seeders.toLocaleString()} seeders</span>
                        <span aria-hidden="true">·</span>
                        <span>{item.sourceLabel}</span>
                      </div>
                      <p className="text-xs text-slate-400 line-clamp-2 leading-relaxed pt-1">
                        {item.description}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 pt-2 border-t border-white/[0.06]">
                      <button
                        type="button"
                        onClick={() => onPlayRelease(item)}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                        <span>{isDocOrSoftware ? 'Inspect / Read' : 'Stream Now'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onQueueRelease(item)}
                        className="inline-flex items-center justify-center gap-1 px-2.5 py-2 text-xs font-medium bg-[#1A2130] hover:bg-[#232C40] text-slate-200 border border-white/[0.08] rounded-lg transition-colors whitespace-nowrap"
                        title="Download in background queue"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Queue</span>
                      </button>
                      <button
                        type="button"
                        disabled={downloadingId === item.id}
                        onClick={() => void handleDownloadTorrent(item)}
                        className="inline-flex items-center justify-center gap-1 px-2.5 py-2 text-xs font-medium bg-[#1A2130] hover:bg-[#232C40] text-slate-200 border border-white/[0.08] rounded-lg transition-colors whitespace-nowrap"
                        title="Download .torrent file"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{downloadingId === item.id ? '...' : '.torrent'}</span>
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
});
