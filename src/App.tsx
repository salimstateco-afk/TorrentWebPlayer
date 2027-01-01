import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Menu, Plus } from 'lucide-react';
import { DesktopAppButton } from './components/DesktopAppButton';
import { DiscoverView } from './components/DiscoverView';
import { MiniPlayerBar } from './components/MiniPlayerBar';
import { OfflineIndicator } from './components/OfflineIndicator';
import { Sidebar, type ActiveTab } from './components/Sidebar';

const StreamingPlayerView = lazy(() =>
  import('./components/StreamingPlayerView').then((m) => ({ default: m.StreamingPlayerView })),
);
const OpenMagnetModal = lazy(() =>
  import('./components/OpenMagnetModal').then((m) => ({ default: m.OpenMagnetModal })),
);
const PrivacyView = lazy(() =>
  import('./components/PrivacyView').then((m) => ({ default: m.PrivacyView })),
);
const QueueView = lazy(() =>
  import('./components/QueueView').then((m) => ({ default: m.QueueView })),
);
const RustEngineView = lazy(() =>
  import('./components/RustEngineView').then((m) => ({ default: m.RustEngineView })),
);
import type {
  MediaCategory,
  MediaRelease,
  PieceState,
  PrivacySettings,
  QueueItem,
  TorrentProvider,
} from './types/torrent';

const PRIVACY_STORAGE_KEY = 'twp_privacy_v1';
const PROVIDERS_STORAGE_KEY = 'twp_providers_v1';
const FEEDS_STORAGE_KEY = 'twp_custom_feeds_v1';
const PIECE_SLOTS = 64;

const DEFAULT_PRIVACY: PrivacySettings = {
  proxyMode: 'wireguard',
  killSwitchEnabled: true,
  tunnelConnected: true,
  zeroRelayStreaming: true,
  wireguardEndpoint: 'wg-eu-fra.example.net:51820',
  wireguardPublicKey: 'xTIBA5rboUvnH4htodjb6e697QjLERt1NAB4mZqp8Dg=',
  wireguardCidr: '10.66.0.2/32',
  socks5Host: '127.0.0.1',
  socks5Port: 1080,
  socks5RemoteDns: true,
};

function createInitialPieces(verifiedCount = 3): PieceState[] {
  const arr: PieceState[] = Array.from({ length: PIECE_SLOTS }, () => 'missing');
  for (let i = 0; i < Math.min(verifiedCount, PIECE_SLOTS); i++) {
    arr[i] = 'verified';
  }
  arr[PIECE_SLOTS - 1] = 'verified';
  for (let i = verifiedCount; i < Math.min(verifiedCount + 6, PIECE_SLOTS - 1); i++) {
    arr[i] = 'priority';
  }
  return arr;
}

function buildQueueItem(release: MediaRelease, status: QueueItem['status']): QueueItem {
  const pieceStates = createInitialPieces(status === 'seeding' ? PIECE_SLOTS : 3);
  const initialProgress = status === 'seeding' ? 100 : 6.2;
  return {
    id: release.id,
    release,
    status,
    progressPct: initialProgress,
    downloadBps: status === 'paused' || status === 'seeding' ? 0 : 8_400_000,
    uploadBps: status === 'paused' ? 0 : 1_150_000,
    peers: Math.max(8, Math.min(64, Math.round(release.seeders / 24))),
    seeders: release.seeders,
    downloadedBytes: Math.round((release.sizeBytes * initialProgress) / 100),
    pieceStates,
    seekCursorPiece: 0,
    addedAt: Date.now(),
  };
}

function loadPrivacySettings(): PrivacySettings {
  try {
    const raw = localStorage.getItem(PRIVACY_STORAGE_KEY);
    if (!raw) return DEFAULT_PRIVACY;
    return { ...DEFAULT_PRIVACY, ...(JSON.parse(raw) as Partial<PrivacySettings>) };
  } catch {
    return DEFAULT_PRIVACY;
  }
}

function loadCustomFeeds(): string[] {
  try {
    const raw = localStorage.getItem(FEEDS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

const TAB_TITLES: Record<ActiveTab, string> = {
  discover: 'Discover & Search',
  player: 'Now Streaming',
  queue: 'Download Queue',
  privacy: 'Privacy & Guard',
  rust: 'Rust Core & Builds',
};

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('discover');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [magnetModalOpen, setMagnetModalOpen] = useState(false);

  const [releases, setReleases] = useState<MediaRelease[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<'all' | MediaCategory>('all');
  const [providers, setProviders] = useState<TorrentProvider[]>([]);
  const [customFeeds, setCustomFeeds] = useState<string[]>(loadCustomFeeds);

  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [activeItemId, setActiveItemId] = useState<string | null>(null);

  const [privacy, setPrivacy] = useState<PrivacySettings>(loadPrivacySettings);

  const mediaRef = useRef<HTMLVideoElement | null>(null);
  const hasSearchedRef = useRef(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [volume, setVolume] = useState(0.9);
  const [muted, setMuted] = useState(false);

  const isTunnelBlocked = useMemo(() => {
    if (!privacy.killSwitchEnabled) return false;
    if (privacy.proxyMode === 'direct') return true;
    return !privacy.tunnelConnected;
  }, [privacy]);

  useEffect(() => {
    try {
      localStorage.setItem(PRIVACY_STORAGE_KEY, JSON.stringify(privacy));
    } catch {
      // Ignore storage errors
    }
  }, [privacy]);

  useEffect(() => {
    try {
      localStorage.setItem(FEEDS_STORAGE_KEY, JSON.stringify(customFeeds));
    } catch {
      // Ignore storage errors
    }
  }, [customFeeds]);

  // Fetch initial catalog & providers
  useEffect(() => {
    void (async () => {
      try {
        const [catRes, provRes] = await Promise.all([
          fetch('/api/catalog'),
          fetch('/api/providers'),
        ]);

        if (provRes.ok) {
          const provData = (await provRes.json()) as { providers: TorrentProvider[] };
          try {
            const savedRaw = localStorage.getItem(PROVIDERS_STORAGE_KEY);
            const savedMap = savedRaw ? (JSON.parse(savedRaw) as Record<string, boolean>) : {};
            setProviders(
              provData.providers.map((p) => ({
                ...p,
                enabled: typeof savedMap[p.id] === 'boolean' ? savedMap[p.id] : p.enabled,
              })),
            );
          } catch {
            setProviders(provData.providers);
          }
        }

        if (catRes.ok) {
          const data = (await catRes.json()) as { items: MediaRelease[] };
          setReleases(data.items);
          if (data.items.length > 0) {
            const initialStream = buildQueueItem(data.items[0], 'streaming');
            const bgItem = data.items[3] ? buildQueueItem(data.items[3], 'downloading') : null;
            setQueue(bgItem ? [initialStream, bgItem] : [initialStream]);
            setActiveItemId(initialStream.id);
          }
        }
      } finally {
        setLoadingCatalog(false);
      }
    })();
  }, []);

  const enabledProviderIds = useMemo(
    () => providers.filter((p) => p.enabled).map((p) => p.id),
    [providers],
  );

  // Debounced live multi-provider search with stale-request cancellation
  useEffect(() => {
    if (isTunnelBlocked) {
      setReleases([]);
      setLoadingCatalog(false);
      return;
    }

    const isDefaultEmptyQuery =
      !searchQuery.trim() && selectedCategory === 'all' && customFeeds.length === 0;
    if (!hasSearchedRef.current && isDefaultEmptyQuery) {
      hasSearchedRef.current = true;
      return;
    }
    hasSearchedRef.current = true;

    const controller = new AbortController();
    const timer = setTimeout(() => {
      void (async () => {
        setLoadingCatalog(true);
        try {
          const params = new URLSearchParams();
          if (searchQuery.trim()) params.set('q', searchQuery.trim());
          if (selectedCategory !== 'all') params.set('category', selectedCategory);
          if (enabledProviderIds.length > 0) {
            params.set('providers', enabledProviderIds.join(','));
          }
          if (customFeeds.length > 0) {
            params.set('customFeeds', JSON.stringify(customFeeds));
          }

          const res = await fetch(`/api/search?${params.toString()}`, {
            signal: controller.signal,
          });
          if (res.ok && !controller.signal.aborted) {
            const data = (await res.json()) as { items: MediaRelease[] };
            setReleases(data.items);
          }
        } catch {
          // Ignore aborted requests
        } finally {
          if (!controller.signal.aborted) {
            setLoadingCatalog(false);
          }
        }
      })();
    }, 180);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery, selectedCategory, isTunnelBlocked, enabledProviderIds, customFeeds]);

  // Background torrent piece & swarm simulation loop
  useEffect(() => {
    const interval = setInterval(() => {
      if (isTunnelBlocked || document.hidden) return;

      setQueue((prev) => {
        const hasSimulatable = prev.some(
          (item) => item.status !== 'paused' && item.status !== 'seeding' && !item.release.isP2PSession,
        );
        if (!hasSimulatable) return prev;
        return prev.map((item) => {
          if (item.status === 'paused' || item.status === 'seeding' || item.release.isP2PSession) {
            return item;
          }

          const nextPieces = [...item.pieceStates];
          let verifiedThisTick = false;
          for (let offset = 0; offset < PIECE_SLOTS; offset++) {
            const idx = (item.seekCursorPiece + offset) % PIECE_SLOTS;
            if (nextPieces[idx] === 'priority' || nextPieces[idx] === 'fetching') {
              nextPieces[idx] = 'verified';
              verifiedThisTick = true;
              break;
            }
          }
          if (!verifiedThisTick) {
            const missingIdx = nextPieces.findIndex((s) => s === 'missing');
            if (missingIdx !== -1) {
              nextPieces[missingIdx] = 'verified';
            }
          }

          let marked = 0;
          for (let offset = 0; offset < PIECE_SLOTS && marked < 4; offset++) {
            const idx = (item.seekCursorPiece + offset) % PIECE_SLOTS;
            if (nextPieces[idx] === 'missing') {
              nextPieces[idx] = marked === 0 ? 'fetching' : 'priority';
              marked++;
            }
          }

          const verifiedCount = nextPieces.filter((s) => s === 'verified').length;
          const pct = Math.min(100, (verifiedCount / PIECE_SLOTS) * 100);
          const done = verifiedCount >= PIECE_SLOTS;
          const speedJitter = (Math.sin(Date.now() / 900 + item.addedAt) + 1.4) * 3_100_000;

          return {
            ...item,
            pieceStates: nextPieces,
            progressPct: pct,
            downloadedBytes: Math.round((item.release.sizeBytes * pct) / 100),
            status: done && item.status !== 'streaming' ? 'seeding' : item.status,
            downloadBps: done ? 0 : Math.round(speedJitter),
            uploadBps: Math.round(speedJitter * 0.16),
          };
        });
      });
    }, 2500);

    return () => clearInterval(interval);
  }, [isTunnelBlocked]);

  useEffect(() => {
    const el = mediaRef.current;
    if (!el) return;

    let lastReportedTime = -1;
    const onTime = () => {
      const t = el.currentTime;
      if (lastReportedTime < 0 || Math.abs(t - lastReportedTime) >= 0.25 || t === 0) {
        lastReportedTime = t;
        setCurrentTime(t);
      }
    };
    const onMeta = () => setDuration(el.duration || 0);
    const onPlay = () => setIsPlaying(true);
    const onPause = () => setIsPlaying(false);

    el.addEventListener('timeupdate', onTime);
    el.addEventListener('loadedmetadata', onMeta);
    el.addEventListener('play', onPlay);
    el.addEventListener('pause', onPause);

    return () => {
      el.removeEventListener('timeupdate', onTime);
      el.removeEventListener('loadedmetadata', onMeta);
      el.removeEventListener('play', onPlay);
      el.removeEventListener('pause', onPause);
    };
  }, [activeItemId]);

  const activeItem = useMemo(
    () => queue.find((item) => item.id === activeItemId) ?? null,
    [queue, activeItemId],
  );

  const launchRelease = useCallback(
    (release: MediaRelease, playImmediately: boolean) => {
      setQueue((prev) => {
        const exists = prev.find((it) => it.id === release.id);
        if (exists) {
          return prev.map((it) =>
            it.id === release.id
              ? { ...it, status: playImmediately ? 'streaming' : it.status }
              : playImmediately && it.status === 'streaming'
                ? { ...it, status: it.progressPct >= 100 ? 'seeding' : 'downloading' }
                : it,
          );
        }

        const updated = playImmediately
          ? prev.map((it) =>
              it.status === 'streaming'
                ? { ...it, status: (it.progressPct >= 100 ? 'seeding' : 'downloading') as QueueItem['status'] }
                : it,
            )
          : prev;

        return [buildQueueItem(release, playImmediately ? 'streaming' : 'downloading'), ...updated];
      });

      if (release.isP2PSession && release.magnetUri) {
        void fetch('/api/p2p/add', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            magnetUri: release.magnetUri,
            torrentUrl: release.torrentDownloadUrl,
            waitMs: 5500,
          }),
        }).catch(() => undefined);
      }

      if (playImmediately) {
        setActiveItemId(release.id);
        setActiveTab('player');
        setCurrentTime(0);
        setTimeout(() => {
          const el = mediaRef.current;
          if (el) {
            el.playbackRate = playbackRate;
            el.volume = volume;
            el.muted = muted;
            void el.play().catch(() => undefined);
          }
        }, 80);
      }
    },
    [muted, playbackRate, volume],
  );

  const handleToggleProvider = useCallback((id: string) => {
    setProviders((prev) => {
      const next = prev.map((p) => (p.id === id ? { ...p, enabled: !p.enabled } : p));
      try {
        const map: Record<string, boolean> = {};
        for (const p of next) map[p.id] = p.enabled;
        localStorage.setItem(PROVIDERS_STORAGE_KEY, JSON.stringify(map));
      } catch {
        // Ignore
      }
      return next;
    });
  }, []);

  const handleAddCustomFeed = useCallback((url: string) => {
    setCustomFeeds((prev) => (prev.includes(url) ? prev : [...prev, url]));
  }, []);

  const handleRemoveCustomFeed = useCallback((url: string) => {
    setCustomFeeds((prev) => prev.filter((item) => item !== url));
  }, []);

  const handleSeekPieceWindow = useCallback((itemId: string, ratio: number) => {
    const clamped = Math.min(0.99, Math.max(0, ratio));
    const targetPiece = Math.floor(clamped * PIECE_SLOTS);

    setQueue((prev) =>
      prev.map((item) => {
        if (item.id !== itemId) return item;
        if (item.release.isP2PSession) {
          void fetch(`/api/p2p/seek/${encodeURIComponent(item.release.infoHash)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ratio: clamped }),
          }).catch(() => undefined);
        }
        const nextPieces = item.pieceStates.map((st, idx) => {
          if (st === 'verified') return 'verified';
          if (idx >= targetPiece && idx < targetPiece + 6) return 'priority';
          return st === 'priority' ? 'missing' : st;
        });
        return {
          ...item,
          seekCursorPiece: targetPiece,
          pieceStates: nextPieces,
        };
      }),
    );
  }, []);

  const handleTogglePlay = useCallback(() => {
    const el = mediaRef.current;
    if (!el) return;
    if (el.paused) {
      void el.play().catch(() => undefined);
    } else {
      el.pause();
    }
  }, []);

  const handleSeekToSeconds = useCallback((secs: number) => {
    const el = mediaRef.current;
    if (!el) return;
    el.currentTime = secs;
    setCurrentTime(secs);
  }, []);

  const handleChangePlaybackRate = useCallback((rate: number) => {
    setPlaybackRate(rate);
    if (mediaRef.current) {
      mediaRef.current.playbackRate = rate;
    }
  }, []);

  const handleChangeVolume = useCallback((vol: number) => {
    setVolume(vol);
    setMuted(vol === 0);
  }, []);

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => !prev);
  }, []);

  const handleTogglePauseQueue = useCallback((itemId: string) => {
    setQueue((prev) =>
      prev.map((item) => {
        if (item.id !== itemId) return item;
        if (item.status === 'paused') {
          return {
            ...item,
            status: item.progressPct >= 100 ? 'seeding' : 'downloading',
            downloadBps: item.progressPct >= 100 ? 0 : 6_200_000,
            uploadBps: 980_000,
          };
        }
        return {
          ...item,
          status: 'paused',
          downloadBps: 0,
          uploadBps: 0,
        };
      }),
    );
  }, []);

  const handleRemoveQueueItem = useCallback(
    (itemId: string) => {
      setQueue((prev) => {
        const target = prev.find((item) => item.id === itemId);
        if (target?.release.isP2PSession) {
          void fetch(`/api/p2p/${encodeURIComponent(target.release.infoHash)}`, {
            method: 'DELETE',
          }).catch(() => undefined);
        }
        return prev.filter((item) => item.id !== itemId);
      });
      if (activeItemId === itemId) {
        mediaRef.current?.pause();
        setActiveItemId(null);
      }
    },
    [activeItemId],
  );

  // Native desktop keyboard shortcuts
  useEffect(() => {
    const TAB_ORDER: ActiveTab[] = ['discover', 'player', 'queue', 'privacy', 'rust'];

    const focusSearchInput = () => {
      setTimeout(() => {
        const input = document.querySelector<HTMLInputElement>(
          'input[type="search"], input[placeholder*="Search"]',
        );
        input?.focus();
        input?.select();
      }, 40);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName ?? '';
      const isEditable =
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        Boolean(target?.isContentEditable);
      const isInteractive = isEditable || tag === 'BUTTON' || tag === 'A';
      const mod = e.ctrlKey || e.metaKey;

      if (e.key === 'Escape') {
        if (magnetModalOpen) {
          setMagnetModalOpen(false);
          e.preventDefault();
        }
        if (mobileMenuOpen) {
          setMobileMenuOpen(false);
          e.preventDefault();
        }
        return;
      }

      if (mod && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        setMagnetModalOpen(true);
        return;
      }

      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setActiveTab('discover');
        focusSearchInput();
        return;
      }

      if (mod && !e.shiftKey && !e.altKey) {
        const num = Number(e.key);
        if (num >= 1 && num <= 5) {
          e.preventDefault();
          setActiveTab(TAB_ORDER[num - 1]);
          return;
        }
      }

      if (!mod && !e.altKey && e.key === '/' && !isEditable) {
        e.preventDefault();
        setActiveTab('discover');
        focusSearchInput();
        return;
      }

      if (!mod && !e.altKey && e.code === 'Space' && activeItemId && !isInteractive) {
        e.preventDefault();
        handleTogglePlay();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeItemId, handleTogglePlay, magnetModalOpen, mobileMenuOpen]);

  return (
    <div className="h-screen overflow-hidden bg-[#0B0E14] text-slate-100 flex">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        queueCount={queue.length}
        hasActiveMedia={Boolean(activeItem)}
        privacy={privacy}
        isTunnelBlocked={isTunnelBlocked}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 min-w-0 flex flex-col h-screen overflow-hidden">
        <header className="shrink-0 z-20 bg-[#0B0E14] border-b border-white/[0.08] px-4 sm:px-6 lg:px-8 h-14 flex items-center justify-between gap-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-300 hover:text-white rounded-lg"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm whitespace-nowrap truncate">
              <span className="text-slate-400 hidden sm:inline">TorrentWebPlayer</span>
              <span className="text-slate-600 hidden sm:inline">/</span>
              <span className="font-medium text-slate-100">{TAB_TITLES[activeTab]}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <DesktopAppButton />
            <button
              type="button"
              onClick={() => setMagnetModalOpen(true)}
              title="Open Magnet or .torrent File (Ctrl+O)"
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>Open Magnet / File</span>
            </button>
          </div>
        </header>

        <main className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 lg:px-8 pt-5 pb-8">
          <div className="max-w-7xl w-full mx-auto">
          {activeTab === 'discover' && (
            <DiscoverView
              releases={releases}
              loading={loadingCatalog}
              searchQuery={searchQuery}
              selectedCategory={selectedCategory}
              providers={providers}
              customFeeds={customFeeds}
              onToggleProvider={handleToggleProvider}
              onAddCustomFeed={handleAddCustomFeed}
              onRemoveCustomFeed={handleRemoveCustomFeed}
              onSearchChange={setSearchQuery}
              onCategoryChange={setSelectedCategory}
              onPlayRelease={(rel) => launchRelease(rel, true)}
              onQueueRelease={(rel) => launchRelease(rel, false)}
              isTunnelBlocked={isTunnelBlocked}
              onOpenPrivacy={() => setActiveTab('privacy')}
            />
          )}

          {(activeItem || activeTab === 'player') && (
            <div className={activeTab === 'player' ? 'block' : 'hidden'}>
              <Suspense
                fallback={
                  <div className="py-16 text-center text-xs text-slate-500">
                    Loading player...
                  </div>
                }
              >
                <StreamingPlayerView
                  activeItem={activeItem}
                  isTunnelBlocked={isTunnelBlocked}
                  onOpenDiscover={() => setActiveTab('discover')}
                  onOpenPrivacy={() => setActiveTab('privacy')}
                  onSeekPieceWindow={handleSeekPieceWindow}
                  mediaRef={mediaRef}
                  isPlaying={isPlaying}
                  currentTime={currentTime}
                  duration={duration}
                  playbackRate={playbackRate}
                  volume={volume}
                  muted={muted}
                  onTogglePlay={handleTogglePlay}
                  onSeekToSeconds={handleSeekToSeconds}
                  onChangePlaybackRate={handleChangePlaybackRate}
                  onChangeVolume={handleChangeVolume}
                  onToggleMute={handleToggleMute}
                />
              </Suspense>
            </div>
          )}

          {activeTab === 'queue' && (
            <Suspense fallback={<div className="py-12 text-center text-xs text-slate-500">Loading queue...</div>}>
              <QueueView
                items={queue}
                activeItemId={activeItemId}
                isTunnelBlocked={isTunnelBlocked}
                onStreamItem={(item) => launchRelease(item.release, true)}
                onTogglePause={handleTogglePauseQueue}
                onRemoveItem={handleRemoveQueueItem}
                onOpenDiscover={() => setActiveTab('discover')}
              />
            </Suspense>
          )}

          {activeTab === 'privacy' && (
            <Suspense fallback={<div className="py-12 text-center text-xs text-slate-500">Loading privacy guard...</div>}>
              <PrivacyView
                settings={privacy}
                isTunnelBlocked={isTunnelBlocked}
                onChange={setPrivacy}
              />
            </Suspense>
          )}

          {activeTab === 'rust' && (
            <Suspense fallback={<div className="py-12 text-center text-xs text-slate-500">Loading Rust core...</div>}>
              <RustEngineView />
            </Suspense>
          )}
          </div>
        </main>

        {activeItem && activeTab !== 'player' && (
          <MiniPlayerBar
            item={activeItem}
            isPlaying={isPlaying}
            currentTime={currentTime}
            duration={duration}
            isTunnelBlocked={isTunnelBlocked}
            onTogglePlay={handleTogglePlay}
            onOpenPlayer={() => setActiveTab('player')}
          />
        )}
      </div>

      {magnetModalOpen && (
        <Suspense fallback={null}>
          <OpenMagnetModal
            open={magnetModalOpen}
            onClose={() => setMagnetModalOpen(false)}
            onLaunchRelease={launchRelease}
          />
        </Suspense>
      )}
      <OfflineIndicator />
    </div>
  );
}
