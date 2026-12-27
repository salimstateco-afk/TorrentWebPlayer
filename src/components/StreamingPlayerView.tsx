import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Captions,
  Copy,
  Check,
  Download,
  FastForward,
  FileCode2,
  FileText,
  Film,
  Globe,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Minimize2,
  Music,
  Package,
  Pause,
  Play,
  Rewind,
  Search,
  ShieldAlert,
  Sliders,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  formatBytes,
  formatDuration,
  formatSpeed,
  parseSubtitles,
} from '../lib/subtitles';
import { downloadDotTorrent } from '../lib/torrentDownload';
import type {
  AudioTrack,
  FilePreviewKind,
  PieceState,
  QueueItem,
  SubtitleTrack,
  TorrentFileItem,
} from '../types/torrent';

interface StreamingPlayerViewProps {
  activeItem: QueueItem | null;
  isTunnelBlocked: boolean;
  onOpenDiscover: () => void;
  onOpenPrivacy: () => void;
  onSeekPieceWindow: (itemId: string, ratio: number) => void;
  mediaRef: React.RefObject<HTMLVideoElement | null>;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  playbackRate: number;
  volume: number;
  muted: boolean;
  onTogglePlay: () => void;
  onSeekToSeconds: (secs: number) => void;
  onChangePlaybackRate: (rate: number) => void;
  onChangeVolume: (vol: number) => void;
  onToggleMute: () => void;
}

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 2];

interface OnlineSubtitleResult {
  id: string;
  fileName: string;
  languageName: string;
  langCode: string;
  format: string;
  downloadsCount: number;
  encoding: string;
  downloadUrl: string;
}

const SUBTITLE_LANG_OPTIONS = [
  { code: 'all', label: 'All Languages' },
  { code: 'ara', label: 'Arabic (العربية)' },
  { code: 'eng', label: 'English' },
  { code: 'fre', label: 'French' },
  { code: 'spa', label: 'Spanish' },
  { code: 'ger', label: 'German' },
  { code: 'tur', label: 'Turkish' },
];

const SUBTITLE_STYLE_STORAGE_KEY = 'twp_subtitle_style_v1';

interface SubtitleStylePrefs {
  sizeIdx: number; // 0..6 -> 14px..36px
  colorId: 'white' | 'yellow' | 'cyan' | 'green' | 'amber' | 'pink' | 'black';
  bgId: 'black' | 'slate' | 'amber' | 'light' | 'none';
  bgOpacityIdx: number; // 0..3 -> 40%, 65%, 85%, 100%
  fontId: 'sans' | 'cairo' | 'serif' | 'mono' | 'display';
  bold: boolean;
}

const DEFAULT_SUBTITLE_STYLE: SubtitleStylePrefs = {
  sizeIdx: 2,
  colorId: 'white',
  bgId: 'black',
  bgOpacityIdx: 2,
  fontId: 'cairo',
  bold: false,
};

const SUB_SIZE_PRESETS = [
  { label: '14px', cls: 'text-sm' },
  { label: '16px', cls: 'text-base' },
  { label: '18px', cls: 'text-lg' },
  { label: '20px', cls: 'text-xl' },
  { label: '24px', cls: 'text-2xl' },
  { label: '30px', cls: 'text-3xl' },
  { label: '36px', cls: 'text-4xl' },
];

const SUB_FONT_PRESETS: Array<{ id: SubtitleStylePrefs['fontId']; label: string; cls: string }> = [
  { id: 'cairo', label: 'Cairo (Arabic/Modern)', cls: "font-['Cairo','Tahoma',sans-serif]" },
  { id: 'sans', label: 'Sans Serif', cls: 'font-sans' },
  { id: 'serif', label: 'Cinema Serif', cls: 'font-serif' },
  { id: 'mono', label: 'Monospace', cls: 'font-mono' },
  { id: 'display', label: 'Display Bold', cls: 'font-display tracking-wide' },
];

const SUB_COLOR_PRESETS: Array<{
  id: SubtitleStylePrefs['colorId'];
  label: string;
  textCls: string;
  swatchCls: string;
}> = [
  { id: 'white', label: 'White', textCls: 'text-white', swatchCls: 'bg-white' },
  { id: 'yellow', label: 'Yellow', textCls: 'text-yellow-300', swatchCls: 'bg-yellow-300' },
  { id: 'cyan', label: 'Cyan', textCls: 'text-sky-300', swatchCls: 'bg-sky-300' },
  { id: 'green', label: 'Green', textCls: 'text-emerald-300', swatchCls: 'bg-emerald-300' },
  { id: 'amber', label: 'Amber', textCls: 'text-amber-300', swatchCls: 'bg-amber-300' },
  { id: 'pink', label: 'Pink', textCls: 'text-pink-300', swatchCls: 'bg-pink-300' },
  { id: 'black', label: 'Black', textCls: 'text-black', swatchCls: 'bg-slate-950 border border-white/40' },
];

const SUB_BG_PRESETS: Array<{
  id: SubtitleStylePrefs['bgId'];
  label: string;
  swatchCls: string;
  opacities: [string, string, string, string];
}> = [
  {
    id: 'none',
    label: 'None',
    swatchCls: 'bg-transparent border border-dashed border-slate-400',
    opacities: ['bg-transparent', 'bg-transparent', 'bg-transparent', 'bg-transparent'],
  },
  {
    id: 'black',
    label: 'Black',
    swatchCls: 'bg-black border border-white/25',
    opacities: ['bg-black/40', 'bg-black/65', 'bg-black/85', 'bg-black'],
  },
  {
    id: 'slate',
    label: 'Navy',
    swatchCls: 'bg-slate-900 border border-slate-500/40',
    opacities: ['bg-slate-950/45', 'bg-slate-950/70', 'bg-slate-950/90', 'bg-slate-950'],
  },
  {
    id: 'amber',
    label: 'Amber',
    swatchCls: 'bg-amber-950 border border-amber-500/40',
    opacities: ['bg-amber-950/45', 'bg-amber-950/70', 'bg-amber-950/90', 'bg-amber-950'],
  },
  {
    id: 'light',
    label: 'Light',
    swatchCls: 'bg-white/90 border border-slate-300',
    opacities: ['bg-white/35', 'bg-white/60', 'bg-white/85', 'bg-white'],
  },
];

const SUB_BG_OPACITY_LABELS = ['40%', '65%', '85%', '100%'];

function loadSubtitleStylePrefs(): SubtitleStylePrefs {
  try {
    const raw = localStorage.getItem(SUBTITLE_STYLE_STORAGE_KEY);
    if (!raw) return DEFAULT_SUBTITLE_STYLE;
    return { ...DEFAULT_SUBTITLE_STYLE, ...(JSON.parse(raw) as Partial<SubtitleStylePrefs>) };
  } catch {
    return DEFAULT_SUBTITLE_STYLE;
  }
}

function inferPreviewKind(file: TorrentFileItem): FilePreviewKind {
  if (file.previewKind) return file.previewKind;
  const p = file.path.toLowerCase();
  if (/\.(mp4|mkv|webm|mov|avi|m4v|ogv)$/.test(p)) return 'video';
  if (/\.(mp3|flac|ogg|opus|wav|aac|m4a|m4b)$/.test(p)) return 'audio';
  if (/\.pdf$/.test(p)) return 'pdf';
  if (/\.(txt|md|nfo|json|xml|csv|srt|vtt|log|rs|ts|toml|yml|yaml)$/.test(p)) return 'text';
  if (/\.(jpg|jpeg|png|webp|gif|svg)$/.test(p)) return 'image';
  return 'binary';
}

function pickBestReadableIndex(files: TorrentFileItem[]): number {
  if (files.length === 0) return 0;
  let bestIdx = 0;
  let bestScore = -1;
  files.forEach((f, idx) => {
    const lower = f.path.toLowerCase();
    const kind = inferPreviewKind(f);
    let score = 0;
    if (/\.(mp4|m4v|webm)$/.test(lower)) score = 100;
    else if (/\.(mp3|m4a|ogg|wav|flac|aac)$/.test(lower)) score = 90;
    else if (kind === 'video') score = 70;
    else if (kind === 'audio') score = 60;
    else if (kind === 'pdf') score = 50;
    else if (kind === 'text' && !/\.(srt|vtt|nfo)$/.test(lower)) score = 40;
    else if (kind === 'image') score = 20;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = idx;
    }
  });
  return bestIdx;
}

function isLocalOrRelativeUrl(rawUrl: string): boolean {
  return (
    rawUrl.startsWith('blob:') ||
    rawUrl.startsWith('/api/') ||
    rawUrl.startsWith('/src/')
  );
}

function resolveProxyUrl(rawUrl: string): string {
  if (!rawUrl) return '';
  if (isLocalOrRelativeUrl(rawUrl)) return rawUrl;
  return `/api/stream?url=${encodeURIComponent(rawUrl)}`;
}

function resolveReadUrl(rawUrl: string, mode: 'full' | 'hex' = 'full'): string {
  if (!rawUrl) return '';
  if (rawUrl.startsWith('/api/p2p/read/')) {
    return `${rawUrl}${mode === 'hex' ? '?mode=hex' : ''}`;
  }
  if (isLocalOrRelativeUrl(rawUrl)) return rawUrl;
  return `/api/read-file?url=${encodeURIComponent(rawUrl)}${mode === 'hex' ? '&mode=hex' : ''}`;
}

export const StreamingPlayerView: React.FC<StreamingPlayerViewProps> = ({
  activeItem,
  isTunnelBlocked,
  onOpenDiscover,
  onOpenPrivacy,
  onSeekPieceWindow,
  mediaRef,
  isPlaying,
  currentTime,
  duration,
  playbackRate,
  volume,
  muted,
  onTogglePlay,
  onSeekToSeconds,
  onChangePlaybackRate,
  onChangeVolume,
  onToggleMute,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const subtitleUploadRef = useRef<HTMLInputElement | null>(null);
  const fsHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoRetryCountRef = useRef(0);
  const lastGoodTimeRef = useRef(0);

  const [selectedAudioId, setSelectedAudioId] = useState<string>('');
  const [selectedSubtitleId, setSelectedSubtitleId] = useState<string>('off');
  const [customSubtitles, setCustomSubtitles] = useState<SubtitleTrack[]>([]);
  const [torrentSubtitles, setTorrentSubtitles] = useState<SubtitleTrack[]>([]);
  const [subtitleOffsetSecs, setSubtitleOffsetSecs] = useState<number>(0);
  const [subStyle, setSubStyle] = useState<SubtitleStylePrefs>(loadSubtitleStylePrefs);
  const [ccMenuOpen, setCcMenuOpen] = useState(false);
  const [subtitleLang, setSubtitleLang] = useState<string>('all');
  const [onlineSubtitles, setOnlineSubtitles] = useState<OnlineSubtitleResult[]>([]);
  const [searchingOnlineSubs, setSearchingOnlineSubs] = useState(false);
  const [loadingOnlineSubId, setLoadingOnlineSubId] = useState<string | null>(null);
  const [copiedMagnet, setCopiedMagnet] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showFsControls, setShowFsControls] = useState(true);
  const [isBuffering, setIsBuffering] = useState(false);

  const [liveFiles, setLiveFiles] = useState<TorrentFileItem[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [activeFileIndex, setActiveFileIndex] = useState(0);
  const [textPreview, setTextPreview] = useState<string>('');
  const [hexPreview, setHexPreview] = useState<string>('');
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [downloadingTorrent, setDownloadingTorrent] = useState(false);

  const [p2pTelemetry, setP2pTelemetry] = useState<{
    metadataReady: boolean;
    discoveredPeers: number;
    connectedPeers: number;
    downloadBps: number;
    uploadBps: number;
    verifiedPiecesCount: number;
    pieceCount: number;
    seekCursorPiece: number;
    pieceSlots: PieceState[];
    statusMessage: string;
  } | null>(null);

  const release = activeItem?.release ?? null;

  useEffect(() => {
    if (currentTime > 0) {
      lastGoodTimeRef.current = currentTime;
    }
  }, [currentTime]);

  useEffect(() => {
    const syncFs = () => {
      const fsEl =
        document.fullscreenElement ??
        (document as Document & { webkitFullscreenElement?: Element | null }).webkitFullscreenElement ??
        null;
      const active = Boolean(fsEl && containerRef.current && fsEl === containerRef.current);
      setIsFullscreen(active);
      setShowFsControls(true);
    };
    document.addEventListener('fullscreenchange', syncFs);
    document.addEventListener('webkitfullscreenchange', syncFs);
    return () => {
      document.removeEventListener('fullscreenchange', syncFs);
      document.removeEventListener('webkitfullscreenchange', syncFs);
      if (fsHideTimerRef.current) clearTimeout(fsHideTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!isFullscreen) {
      setShowFsControls(true);
      if (fsHideTimerRef.current) clearTimeout(fsHideTimerRef.current);
      return;
    }
    if (!isPlaying) {
      setShowFsControls(true);
      if (fsHideTimerRef.current) clearTimeout(fsHideTimerRef.current);
      return;
    }
    if (fsHideTimerRef.current) clearTimeout(fsHideTimerRef.current);
    fsHideTimerRef.current = setTimeout(() => {
      setShowFsControls(false);
    }, 2800);
  }, [isFullscreen, isPlaying]);

  useEffect(() => {
    try {
      localStorage.setItem(SUBTITLE_STYLE_STORAGE_KEY, JSON.stringify(subStyle));
    } catch {
      // Ignore storage errors
    }
  }, [subStyle]);

  useEffect(() => {
    if (!release) {
      setLiveFiles([]);
      setP2pTelemetry(null);
      return;
    }

    autoRetryCountRef.current = 0;
    lastGoodTimeRef.current = 0;
    setSelectedAudioId(release.audioTracks[0]?.id ?? '');
    setSelectedSubtitleId(release.subtitleTracks[0]?.id ?? 'off');
    setTorrentSubtitles([]);
    setOnlineSubtitles([]);
    setCcMenuOpen(false);
    setActiveFileIndex(0);
    setStreamError(null);
    setIsBuffering(false);
    setTextPreview('');
    setHexPreview('');
    setLiveFiles(release.files);
    setP2pTelemetry(null);

    if (release.archiveIdentifier && !isTunnelBlocked) {
      setLoadingFiles(true);
      void (async () => {
        try {
          const res = await fetch(
            `/api/release-files?archiveId=${encodeURIComponent(release.archiveIdentifier ?? '')}`,
          );
          if (!res.ok) return;
          const data = (await res.json()) as {
            files: TorrentFileItem[];
            primaryStreamUrl?: string;
          };
          if (data.files && data.files.length > 0) {
            setLiveFiles(data.files);
            setActiveFileIndex(pickBestReadableIndex(data.files));
          }
        } finally {
          setLoadingFiles(false);
        }
      })();
    } else {
      setLoadingFiles(false);
    }
  }, [release?.id, isTunnelBlocked]);

  // Poll live P2P swarm metadata, peer counts, speeds & piece bitfield when running a P2P session
  useEffect(() => {
    if (!release?.isP2PSession || isTunnelBlocked) return;

    let cancelled = false;
    const poll = async () => {
      try {
        const res = await fetch(`/api/p2p/status/${encodeURIComponent(release.infoHash)}`);
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          snapshot: {
            metadataReady: boolean;
            discoveredPeers: number;
            connectedPeers: number;
            downloadBps: number;
            uploadBps: number;
            verifiedPiecesCount: number;
            pieceCount: number;
            seekCursorPiece: number;
            pieceSlots: PieceState[];
            statusMessage: string;
          };
          files: TorrentFileItem[];
        };
        if (cancelled) return;
        setP2pTelemetry(data.snapshot);
        if (data.snapshot.metadataReady && data.files.length > 0) {
          setLiveFiles((prev) => {
            if (prev.length === data.files.length && prev[0]?.directUrl) return prev;
            setActiveFileIndex(pickBestReadableIndex(data.files));
            return data.files;
          });
        }
      } catch {
        // Ignore transient poll errors
      }
    };

    let activeTimer: ReturnType<typeof setTimeout> | null = null;
    const loop = async () => {
      await poll();
      if (cancelled) return;
      const delay = !p2pTelemetry?.metadataReady ? 450 : 1400;
      activeTimer = setTimeout(() => void loop(), delay);
    };

    void loop();
    return () => {
      cancelled = true;
      if (activeTimer) clearTimeout(activeTimer);
    };
  }, [release?.id, release?.isP2PSession, release?.infoHash, isTunnelBlocked, p2pTelemetry?.metadataReady]);

  const displayedFiles = liveFiles.length > 0 ? liveFiles : release?.files ?? [];
  const selectedFile = displayedFiles[activeFileIndex] ?? displayedFiles[0] ?? null;
  const waitingForP2PMetadata = Boolean(
    release?.isP2PSession && displayedFiles.length === 0 && !p2pTelemetry?.metadataReady,
  );

  // Auto-discover and parse embedded .srt / .vtt files included inside the active torrent
  useEffect(() => {
    if (!release || isTunnelBlocked || displayedFiles.length === 0) return;
    const subFiles = displayedFiles
      .filter((f) => /\.(srt|vtt)$/i.test(f.path) && f.directUrl && f.sizeBytes > 0 && f.sizeBytes < 2_000_000)
      .slice(0, 4);
    if (subFiles.length === 0) return;

    let cancelled = false;
    void (async () => {
      const loaded: SubtitleTrack[] = [];
      for (const sf of subFiles) {
        if (cancelled || !sf.directUrl) break;
        try {
          const resp = await fetch(resolveReadUrl(sf.directUrl, 'full'));
          if (!resp.ok) continue;
          const raw = await resp.text();
          const cues = parseSubtitles(raw);
          if (cues.length === 0) continue;
          const baseName = sf.path.split('/').pop() || sf.path;
          loaded.push({
            id: `torrent-sub-${sf.path}`,
            label: `Torrent · ${baseName}`,
            language: /ar|ara/i.test(baseName) ? 'ar' : 'en',
            format: baseName.toLowerCase().endsWith('.vtt') ? 'vtt' : 'srt',
            cues,
          });
        } catch {
          // Ignore unreadable torrent subtitle entry
        }
      }
      if (!cancelled && loaded.length > 0) {
        setTorrentSubtitles(loaded);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [release?.id, displayedFiles, isTunnelBlocked]);

  const activePreviewKind: FilePreviewKind = useMemo(() => {
    if (!release) return 'video';
    if (selectedFile) return inferPreviewKind(selectedFile);
    if (release.category === 'document') return 'text';
    if (release.category === 'software') return 'binary';
    if (
      release.category === 'music' ||
      release.category === 'podcast' ||
      release.category === 'audiobook'
    ) {
      return 'audio';
    }
    return 'video';
  }, [release, selectedFile]);

  const resolvedMediaSrc = useMemo(() => {
    if (!release) return '';
    const candidate = selectedFile?.directUrl || release.streamUrl;
    return resolveProxyUrl(candidate);
  }, [release, selectedFile]);

  useEffect(() => {
    setHexPreview('');
    if (!release || activePreviewKind !== 'text') {
      setTextPreview('');
      return;
    }

    const target = selectedFile?.directUrl || release.streamUrl;
    if (!target) return;

    setLoadingPreview(true);
    void (async () => {
      try {
        const url = resolveReadUrl(target, 'full');
        const resp = await fetch(url);
        if (!resp.ok) {
          setTextPreview('Unable to load direct file preview from peers.');
          return;
        }
        const txt = await resp.text();
        setTextPreview(txt.slice(0, 120_000));
      } catch {
        setTextPreview('Unable to load direct file preview.');
      } finally {
        setLoadingPreview(false);
      }
    })();
  }, [release?.id, activeFileIndex, activePreviewKind, selectedFile?.directUrl]);

  const handleInspectHex = async () => {
    const target = selectedFile?.directUrl;
    if (!target) return;
    setLoadingPreview(true);
    try {
      if (target.startsWith('blob:')) {
        const resp = await fetch(target);
        const buf = new Uint8Array(await resp.arrayBuffer()).slice(0, 2048);
        const lines: string[] = [];
        for (let offset = 0; offset < buf.length; offset += 16) {
          const row = buf.slice(offset, offset + 16);
          const hexCols = Array.from(row)
            .map((b) => b.toString(16).padStart(2, '0'))
            .join(' ')
            .padEnd(47, ' ');
          const ascii = Array.from(row)
            .map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.'))
            .join('');
          lines.push(`${offset.toString(16).padStart(8, '0')}  ${hexCols}  |${ascii}|`);
        }
        setHexPreview(lines.join('\n'));
      } else {
        const resp = await fetch(resolveReadUrl(target, 'hex'));
        if (resp.ok) {
          setHexPreview(await resp.text());
        }
      }
    } finally {
      setLoadingPreview(false);
    }
  };

  const allSubtitles = useMemo(() => {
    if (!release) return customSubtitles;
    return [...release.subtitleTracks, ...torrentSubtitles, ...customSubtitles];
  }, [release, torrentSubtitles, customSubtitles]);

  const activeSubtitleTrack = useMemo(
    () => allSubtitles.find((t) => t.id === selectedSubtitleId) ?? null,
    [allSubtitles, selectedSubtitleId],
  );

  const activeCueText = useMemo(() => {
    if (!activeSubtitleTrack) return '';
    const t = currentTime - subtitleOffsetSecs;
    const match = activeSubtitleTrack.cues.find(
      (cue) => t >= cue.startSecs && t <= cue.endSecs,
    );
    return match?.text ?? '';
  }, [activeSubtitleTrack, currentTime, subtitleOffsetSecs]);

  const activeAudioTrack: AudioTrack | undefined = useMemo(
    () => release?.audioTracks.find((t) => t.id === selectedAudioId) ?? release?.audioTracks[0],
    [release, selectedAudioId],
  );

  const handleSubtitleFileUpload = async (file: File) => {
    const text = await file.text();
    const cues = parseSubtitles(text);
    const id = `custom-${Date.now()}`;
    const ext = file.name.toLowerCase().endsWith('.srt') ? 'srt' : 'vtt';
    const track: SubtitleTrack = {
      id,
      label: `${file.name} (Loaded)`,
      language: 'custom',
      format: ext,
      cues,
    };
    setCustomSubtitles((prev) => [...prev, track]);
    setSelectedSubtitleId(id);
  };

  const handleSearchOnlineSubtitles = async (overrideLang?: string) => {
    if (!release || isTunnelBlocked) return;
    const lang = overrideLang ?? subtitleLang;
    setSearchingOnlineSubs(true);
    try {
      const q = release.title || selectedFile?.path || '';
      const resp = await fetch(
        `/api/subtitles/search?q=${encodeURIComponent(q)}&lang=${encodeURIComponent(lang)}`,
      );
      if (!resp.ok) return;
      const data = (await resp.json()) as { subtitles?: OnlineSubtitleResult[] };
      setOnlineSubtitles(data.subtitles ?? []);
    } finally {
      setSearchingOnlineSubs(false);
    }
  };

  const handleApplyOnlineSubtitle = async (sub: OnlineSubtitleResult) => {
    const existingId = `online-${sub.id}`;
    if (customSubtitles.some((t) => t.id === existingId)) {
      setSelectedSubtitleId(existingId);
      setCcMenuOpen(false);
      return;
    }
    setLoadingOnlineSubId(sub.id);
    try {
      const url = `/api/subtitles/fetch?url=${encodeURIComponent(sub.downloadUrl)}&lang=${encodeURIComponent(sub.langCode)}&encoding=${encodeURIComponent(sub.encoding)}`;
      const resp = await fetch(url);
      if (!resp.ok) return;
      const text = await resp.text();
      const cues = parseSubtitles(text);
      if (cues.length === 0) return;
      const track: SubtitleTrack = {
        id: existingId,
        label: `${sub.languageName} · ${sub.fileName}`,
        language: sub.langCode,
        format: sub.format === 'vtt' ? 'vtt' : 'srt',
        cues,
      };
      setCustomSubtitles((prev) => [...prev, track]);
      setSelectedSubtitleId(existingId);
      setCcMenuOpen(false);
    } finally {
      setLoadingOnlineSubId(null);
    }
  };

  const handleScrub = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nextTime = Number(e.target.value);
    onSeekToSeconds(nextTime);
    if (activeItem && duration > 0) {
      onSeekPieceWindow(activeItem.id, Math.min(1, Math.max(0, nextTime / duration)));
    }
  };

  const jumpBySeconds = (delta: number) => {
    const target = Math.max(0, Math.min(duration || release?.durationSecs || 600, currentTime + delta));
    onSeekToSeconds(target);
    if (activeItem && (duration || release?.durationSecs)) {
      const total = duration || release?.durationSecs || 1;
      onSeekPieceWindow(activeItem.id, Math.min(1, Math.max(0, target / total)));
    }
  };

  const jumpToPercent = (pct: number) => {
    const total = duration || release?.durationSecs || 600;
    const target = total * pct;
    onSeekToSeconds(target);
    if (activeItem) {
      onSeekPieceWindow(activeItem.id, pct);
    }
  };

  const revealFsControls = () => {
    if (!isFullscreen) return;
    setShowFsControls(true);
    if (fsHideTimerRef.current) clearTimeout(fsHideTimerRef.current);
    if (isPlaying) {
      fsHideTimerRef.current = setTimeout(() => {
        setShowFsControls(false);
      }, 2800);
    }
  };

  const toggleFullscreen = () => {
    const el = containerRef.current as
      | (HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> })
      | null;
    if (!el) return;
    const fsEl =
      document.fullscreenElement ??
      (document as Document & { webkitFullscreenElement?: Element | null }).webkitFullscreenElement ??
      null;
    if (fsEl) {
      const exitFn =
        document.exitFullscreen?.bind(document) ??
        (document as Document & { webkitExitFullscreen?: () => Promise<void> }).webkitExitFullscreen?.bind(document);
      void exitFn?.();
    } else {
      const reqFn = el.requestFullscreen?.bind(el) ?? el.webkitRequestFullscreen?.bind(el);
      void reqFn?.({ navigationUI: 'hide' } as FullscreenOptions);
    }
  };

  useEffect(() => {
    if (!isFullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === ' ' || e.key.toLowerCase() === 'k') {
        e.preventDefault();
        onTogglePlay();
        revealFsControls();
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        jumpBySeconds(10);
        revealFsControls();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        jumpBySeconds(-10);
        revealFsControls();
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        onToggleMute();
        revealFsControls();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const copyMagnet = async () => {
    if (!release?.magnetUri) return;
    try {
      await navigator.clipboard.writeText(release.magnetUri);
      setCopiedMagnet(true);
      setTimeout(() => setCopiedMagnet(false), 1800);
    } catch {
      setCopiedMagnet(false);
    }
  };

  const handleDownloadTorrent = async () => {
    if (!release) return;
    setDownloadingTorrent(true);
    try {
      await downloadDotTorrent({ ...release, files: displayedFiles });
    } finally {
      setDownloadingTorrent(false);
    }
  };

  if (!activeItem || !release) {
    return (
      <div className="rounded-xl bg-[#131823] border border-white/[0.08] p-12 text-center space-y-4">
        <h2 className="font-display text-xl font-semibold text-slate-100">
          No Torrent Stream Active
        </h2>
        <p className="text-sm text-slate-400 max-w-md mx-auto">
          Pick any movie, series, album, podcast, audiobook, document, or ISO from Discover, or open any magnet link or local file.
        </p>
        <button
          type="button"
          onClick={onOpenDiscover}
          className="px-5 py-2.5 text-sm font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg transition-colors"
        >
          Browse Active Torrents
        </button>
      </div>
    );
  }

  const effectiveDuration = duration > 0 ? duration : release.durationSecs || 600;
  const isMediaTransportActive =
    !loadingFiles &&
    !waitingForP2PMetadata &&
    (activePreviewKind === 'video' || activePreviewKind === 'audio');
  const pdfSrc = selectedFile?.directUrl ? resolveReadUrl(selectedFile.directUrl, 'full') : '';

  const shownDownBps = p2pTelemetry ? p2pTelemetry.downloadBps : activeItem.downloadBps;
  const shownUpBps = p2pTelemetry ? p2pTelemetry.uploadBps : activeItem.uploadBps;
  const shownPeers = p2pTelemetry
    ? `${p2pTelemetry.connectedPeers} (${p2pTelemetry.discoveredPeers} DHT)`
    : `${activeItem.peers} / ${activeItem.seeders}`;
  const shownPieceSlots = p2pTelemetry ? p2pTelemetry.pieceSlots : activeItem.pieceStates;
  const shownCursorPiece = p2pTelemetry ? p2pTelemetry.seekCursorPiece : activeItem.seekCursorPiece;
  const shownProgressPct =
    p2pTelemetry && p2pTelemetry.pieceCount > 0
      ? (p2pTelemetry.verifiedPiecesCount / p2pTelemetry.pieceCount) * 100
      : activeItem.progressPct;

  return (
    <div className="space-y-6 pb-12">
      {isTunnelBlocked && (
        <div className="p-4 rounded-xl bg-red-950/40 border border-red-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <ShieldAlert className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-semibold text-red-200">
                Swarm blocked by Kill Switch
              </h3>
              <p className="text-xs text-red-300/80 mt-0.5">
                Peer piece fetching is paused because your encrypted tunnel is disconnected while Kill Switch is enabled.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenPrivacy}
            className="px-4 py-2 text-xs font-medium bg-red-500/20 hover:bg-red-500/30 text-red-100 rounded-lg border border-red-400/30 whitespace-nowrap shrink-0"
          >
            Reconnect Tunnel
          </button>
        </div>
      )}

      {/* Unified Direct Media & File Reader Stage */}
      <div
        ref={containerRef}
        onMouseMove={revealFsControls}
        onTouchStart={revealFsControls}
        className={
          isFullscreen
            ? `relative w-screen h-screen bg-black flex flex-col justify-center overflow-hidden select-none ${
                !showFsControls && isPlaying ? 'cursor-none' : ''
              }`
            : 'rounded-xl overflow-hidden bg-[#07090D] border border-white/[0.1]'
        }
      >
        <div
          className={
            isFullscreen
              ? 'relative flex-1 w-full h-full min-h-0 bg-black flex items-center justify-center'
              : 'relative min-h-[340px] aspect-video max-h-[560px] w-full bg-black flex items-center justify-center'
          }
        >
          <video
            ref={mediaRef}
            src={isMediaTransportActive && resolvedMediaSrc ? resolvedMediaSrc : undefined}
            playsInline
            preload="auto"
            onClick={
              isMediaTransportActive
                ? () => {
                    onTogglePlay();
                    revealFsControls();
                  }
                : undefined
            }
            onDoubleClick={
              isMediaTransportActive && activePreviewKind === 'video' ? toggleFullscreen : undefined
            }
            onWaiting={() => {
              if (isMediaTransportActive) setIsBuffering(true);
            }}
            onPlaying={() => {
              setIsBuffering(false);
              setStreamError(null);
              autoRetryCountRef.current = 0;
            }}
            onCanPlay={() => {
              setIsBuffering(false);
            }}
            onError={() => {
              if (
                isMediaTransportActive &&
                resolvedMediaSrc &&
                !resolvedMediaSrc.startsWith('/api/fallback-audio')
              ) {
                const lowerPath = (selectedFile?.path ?? '').toLowerCase();
                if (/\.(mkv|avi|wmv|flv|mpeg|mpg|ts|m2ts)$/.test(lowerPath)) {
                  setIsBuffering(false);
                  setStreamError(
                    'Browser cannot natively decode this container or audio codec (e.g. MKV / AVI / AC-3). Select an MP4/WebM file, download directly, or open the P2P stream URL in VLC / MPV.',
                  );
                } else if (autoRetryCountRef.current < 2 && mediaRef.current) {
                  autoRetryCountRef.current += 1;
                  setIsBuffering(true);
                  const resumeAt = lastGoodTimeRef.current;
                  setTimeout(() => {
                    const el = mediaRef.current;
                    if (!el || !resolvedMediaSrc) return;
                    el.src = resolvedMediaSrc;
                    el.load();
                    if (resumeAt > 1) {
                      const onLoaded = () => {
                        el.currentTime = resumeAt;
                        void el.play().catch(() => undefined);
                        el.removeEventListener('loadedmetadata', onLoaded);
                      };
                      el.addEventListener('loadedmetadata', onLoaded);
                    } else {
                      void el.play().catch(() => undefined);
                    }
                  }, 1200);
                } else {
                  setIsBuffering(false);
                  setStreamError(
                    'P2P swarm buffer timed out waiting for peer pieces. Click Retry Direct Stream or open the P2P URL in VLC / MPV.',
                  );
                }
              }
            }}
            className={`w-full h-full object-contain cursor-pointer ${
              !loadingFiles && !waitingForP2PMetadata && activePreviewKind === 'video'
                ? 'block'
                : 'opacity-0 absolute inset-0 pointer-events-none'
            }`}
          />

          {isFullscreen && isMediaTransportActive && (
            <div
              className={`absolute inset-x-0 top-0 z-30 bg-gradient-to-b from-black/85 via-black/45 to-transparent px-6 pt-5 pb-12 flex items-center justify-between gap-4 transition-opacity duration-300 ${
                showFsControls || !isPlaying ? 'opacity-100' : 'opacity-0 pointer-events-none'
              }`}
            >
              <div className="min-w-0">
                <h2 className="font-display text-base sm:text-lg font-semibold text-white truncate">
                  {release.title}
                </h2>
                <p className="text-xs text-slate-300/90 tabular-nums truncate">
                  {selectedFile?.path || release.resolutionOrQuality}
                  {p2pTelemetry
                    ? ` · ${formatSpeed(p2pTelemetry.downloadBps)} · ${p2pTelemetry.connectedPeers} peers`
                    : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={toggleFullscreen}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white/10 hover:bg-white/20 text-white rounded-lg border border-white/15 backdrop-blur-sm shrink-0"
                title="Exit Fullscreen (F)"
              >
                <Minimize2 className="w-4 h-4" />
                <span>Exit Fullscreen</span>
              </button>
            </div>
          )}

          {isBuffering && isMediaTransportActive && !streamError && (
            <div
              className={`absolute right-4 z-30 inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-black/75 border border-white/15 text-xs text-amber-300 backdrop-blur-sm pointer-events-none ${
                isFullscreen ? 'top-20' : 'top-4'
              }`}
            >
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Buffering P2P pieces...</span>
            </div>
          )}

          {(loadingFiles || waitingForP2PMetadata) && (
            <div className="relative z-10 p-8 text-center space-y-2 max-w-lg">
              <p className="text-sm font-medium text-slate-200">
                {waitingForP2PMetadata
                  ? p2pTelemetry?.statusMessage || 'Fetching ut_metadata over BitTorrent DHT & trackers...'
                  : 'Resolving torrent file table & byte-range streams...'}
              </p>
              <p className="text-xs text-slate-400 tabular-nums">
                {p2pTelemetry
                  ? `${p2pTelemetry.discoveredPeers} peers discovered · ${p2pTelemetry.connectedPeers} connected`
                  : 'Indexing playable video, audio, PDF, and text entries directly without full download'}
              </p>
            </div>
          )}

          {!loadingFiles && !waitingForP2PMetadata && activePreviewKind === 'audio' && (
            <div className="relative z-10 flex flex-col sm:flex-row items-center gap-6 p-6 sm:p-10 max-w-2xl w-full">
              <img
                src={release.coverImage}
                alt={release.title}
                referrerPolicy="no-referrer"
                className="w-36 h-36 sm:w-44 sm:h-44 rounded-lg object-cover border border-white/[0.12] shrink-0"
              />
              <div className="space-y-2 text-center sm:text-left">
                <p className="text-xs font-medium text-amber-400">
                  Direct Audio Stream · {activeAudioTrack?.codec ?? 'Lossless'}
                </p>
                <h2 className="font-display text-2xl font-semibold text-slate-100">
                  {selectedFile?.path || release.title}
                </h2>
                {release.subtitle && (
                  <p className="text-sm text-slate-400">{release.subtitle}</p>
                )}
                {activeAudioTrack && (
                  <p className="text-xs text-slate-500 tabular-nums pt-1">
                    {activeAudioTrack.channels} · {activeAudioTrack.bitrateKbps} kbps
                  </p>
                )}
              </div>
            </div>
          )}

          {!loadingFiles && !waitingForP2PMetadata && activePreviewKind === 'text' && (
            <div className="relative z-10 w-full h-full bg-[#0B0E14] p-5 sm:p-6 overflow-auto text-left">
              <div className="flex items-center justify-between border-b border-white/[0.08] pb-3 mb-4">
                <div className="flex items-center gap-2 text-xs font-mono text-amber-400">
                  <FileCode2 className="w-4 h-4" />
                  <span>Direct File Reader · {selectedFile?.path || release.title}</span>
                </div>
                {selectedFile?.directUrl && (
                  <a
                    href={`${resolveProxyUrl(selectedFile.directUrl)}${selectedFile.directUrl.startsWith('http') || selectedFile.directUrl.startsWith('/api/p2p/') ? `${selectedFile.directUrl.includes('?') ? '&' : '?'}download=1` : ''}`}
                    download={selectedFile.path.split('/').pop()}
                    className="inline-flex items-center gap-1.5 text-xs text-slate-300 hover:text-white"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Save File</span>
                  </a>
                )}
              </div>
              {loadingPreview ? (
                <p className="text-xs font-mono text-slate-400">Reading file stream directly...</p>
              ) : (
                <pre className="text-xs font-mono text-slate-200 leading-relaxed whitespace-pre-wrap break-words">
                  {textPreview}
                </pre>
              )}
            </div>
          )}

          {!loadingFiles && !waitingForP2PMetadata && activePreviewKind === 'pdf' && pdfSrc && (
            <div className="relative z-10 w-full h-full bg-[#0B0E14] flex flex-col">
              <div className="px-4 py-2 border-b border-white/[0.08] flex items-center justify-between text-xs text-slate-300">
                <span className="font-mono truncate">{selectedFile?.path}</span>
                <a
                  href={pdfSrc}
                  target="_blank"
                  rel="noreferrer"
                  className="text-amber-400 hover:text-amber-300 whitespace-nowrap"
                >
                  Open Full PDF
                </a>
              </div>
              <iframe
                title={selectedFile?.path || 'PDF Document'}
                src={pdfSrc}
                className="w-full flex-1 bg-white"
              />
            </div>
          )}

          {!loadingFiles && !waitingForP2PMetadata && activePreviewKind === 'image' && (
            <div className="relative z-10 w-full h-full flex items-center justify-center p-4 bg-[#07090D]">
              <img
                src={
                  selectedFile?.directUrl?.startsWith('/api/p2p/')
                    ? selectedFile.directUrl
                    : resolveProxyUrl(selectedFile?.directUrl || release.coverImage)
                }
                alt={selectedFile?.path || release.title}
                referrerPolicy="no-referrer"
                className="max-h-full max-w-full object-contain rounded"
              />
            </div>
          )}

          {!loadingFiles && !waitingForP2PMetadata && activePreviewKind === 'binary' && (
            <div className="relative z-10 w-full h-full flex flex-col items-center justify-center p-6 text-center space-y-4 overflow-auto">
              <Package className="w-10 h-10 text-amber-400 mx-auto shrink-0" />
              <div className="space-y-1">
                <h3 className="font-display text-lg font-semibold text-slate-100">
                  {selectedFile?.path || release.title}
                </h3>
                <p className="text-xs text-slate-400 tabular-nums">
                  Archive / ISO / Binary Payload · {formatBytes(selectedFile?.sizeBytes || release.sizeBytes)}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-3">
                {selectedFile?.directUrl && (
                  <button
                    type="button"
                    onClick={() => void handleInspectHex()}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg transition-colors"
                  >
                    <FileCode2 className="w-4 h-4" />
                    <span>{loadingPreview ? 'Reading...' : 'Read Header Bytes (2 KB)'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleDownloadTorrent()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-[#1A2130] hover:bg-[#232D42] text-slate-200 border border-white/[0.1] rounded-lg transition-colors"
                >
                  <Download className="w-4 h-4" />
                  <span>Download .torrent</span>
                </button>
                {selectedFile?.directUrl && (
                  <a
                    href={`${resolveProxyUrl(selectedFile.directUrl)}${selectedFile.directUrl.includes('?') ? '&download=1' : '?download=1'}`}
                    download={selectedFile.path.split('/').pop()}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-[#1A2130] hover:bg-[#232D42] text-slate-200 border border-white/[0.1] rounded-lg transition-colors"
                  >
                    <Download className="w-4 h-4" />
                    <span>Direct Download File</span>
                  </a>
                )}
              </div>

              {hexPreview && (
                <pre className="w-full max-w-3xl max-h-48 overflow-auto text-left text-[11px] font-mono text-slate-300 bg-[#0B0E14] border border-white/[0.08] rounded-lg p-3">
                  {hexPreview}
                </pre>
              )}
            </div>
          )}

          {streamError && isMediaTransportActive && (
            <div className="absolute inset-0 z-20 bg-black/85 flex flex-col items-center justify-center p-6 text-center space-y-4">
              <p className="text-sm text-slate-200 max-w-lg leading-relaxed">{streamError}</p>
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    autoRetryCountRef.current = 0;
                    setStreamError(null);
                    setIsBuffering(true);
                    if (mediaRef.current && resolvedMediaSrc) {
                      mediaRef.current.src = resolvedMediaSrc;
                      mediaRef.current.load();
                      void mediaRef.current.play().catch(() => undefined);
                    }
                  }}
                  className="px-4 py-2 text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg transition-colors"
                >
                  Retry Direct Stream
                </button>
                {resolvedMediaSrc && (
                  <button
                    type="button"
                    onClick={() => {
                      const full = resolvedMediaSrc.startsWith('http')
                        ? resolvedMediaSrc
                        : `${window.location.origin}${resolvedMediaSrc}`;
                      void navigator.clipboard.writeText(full).catch(() => undefined);
                    }}
                    className="px-4 py-2 text-xs font-medium bg-[#1A2130] hover:bg-[#232D42] text-slate-200 border border-white/[0.12] rounded-lg transition-colors"
                  >
                    Copy Stream URL (VLC / MPV)
                  </button>
                )}
                {selectedFile?.directUrl && (
                  <a
                    href={`${resolveProxyUrl(selectedFile.directUrl)}${selectedFile.directUrl.includes('?') ? '&download=1' : '?download=1'}`}
                    download={selectedFile.path.split('/').pop()}
                    className="px-4 py-2 text-xs font-medium bg-[#1A2130] hover:bg-[#232D42] text-slate-200 border border-white/[0.12] rounded-lg transition-colors"
                  >
                    Download File
                  </a>
                )}
              </div>
            </div>
          )}

          {activeCueText && isMediaTransportActive && (
            <div
              className={`absolute left-4 right-4 z-20 flex justify-center pointer-events-none transition-all duration-300 ${
                isFullscreen
                  ? showFsControls || !isPlaying
                    ? 'bottom-32'
                    : 'bottom-10'
                  : 'bottom-6'
              }`}
            >
              {(() => {
                const sizeCls =
                  SUB_SIZE_PRESETS[Math.min(SUB_SIZE_PRESETS.length - 1, Math.max(0, subStyle.sizeIdx))]?.cls ??
                  'text-lg';
                const fontCls =
                  SUB_FONT_PRESETS.find((f) => f.id === subStyle.fontId)?.cls ?? 'font-sans';
                const colorCls =
                  SUB_COLOR_PRESETS.find((c) => c.id === subStyle.colorId)?.textCls ?? 'text-white';
                const bgPreset = SUB_BG_PRESETS.find((b) => b.id === subStyle.bgId) ?? SUB_BG_PRESETS[1];
                const bgCls =
                  bgPreset.opacities[Math.min(3, Math.max(0, subStyle.bgOpacityIdx))] ?? 'bg-black/85';
                const shadowCls =
                  subStyle.bgId === 'none' || subStyle.bgOpacityIdx === 0
                    ? '[text-shadow:_0_2px_6px_rgba(0,0,0,1),_0_0_3px_rgba(0,0,0,1)]'
                    : '[text-shadow:_0_1px_2px_rgba(0,0,0,0.65)]';
                return (
                  <div
                    dir="auto"
                    className={`px-4 py-1.5 rounded-md text-center max-w-3xl leading-snug whitespace-pre-line ${sizeCls} ${fontCls} ${colorCls} ${bgCls} ${shadowCls} ${
                      subStyle.bold ? 'font-bold' : 'font-normal'
                    }`}
                  >
                    {activeCueText}
                  </div>
                );
              })()}
            </div>
          )}
        </div>

        {isMediaTransportActive && (
          <div
            className={
              isFullscreen
                ? `absolute inset-x-0 bottom-0 z-30 bg-gradient-to-t from-black/95 via-black/75 to-transparent px-6 pt-14 pb-6 space-y-3 transition-opacity duration-300 ${
                    showFsControls || !isPlaying ? 'opacity-100' : 'opacity-0 pointer-events-none'
                  }`
                : 'bg-[#111622] border-t border-white/[0.08] p-4 space-y-3'
            }
          >
            <div className="flex items-center gap-3">
              <span className="text-xs font-mono tabular-nums text-slate-300 w-14 text-right shrink-0">
                {formatDuration(currentTime)}
              </span>
              <input
                type="range"
                min={0}
                max={effectiveDuration}
                step={0.5}
                value={Math.min(currentTime, effectiveDuration)}
                onChange={handleScrub}
                aria-label="Seek media timeline"
                className="flex-1 accent-amber-500 h-1.5 bg-slate-800 rounded-lg cursor-pointer"
              />
              <span className="text-xs font-mono tabular-nums text-slate-400 w-14 shrink-0">
                {formatDuration(effectiveDuration)}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => jumpBySeconds(-30)}
                  className="p-2 text-slate-300 hover:text-white hover:bg-white/[0.06] rounded-lg transition-colors"
                  title="Rewind 30 seconds"
                  aria-label="Rewind 30 seconds"
                >
                  <Rewind className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={onTogglePlay}
                  className="inline-flex items-center gap-2 px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs rounded-lg transition-colors whitespace-nowrap"
                >
                  {isPlaying ? (
                    <>
                      <Pause className="w-4 h-4 fill-current" />
                      <span>Pause</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-4 h-4 fill-current" />
                      <span>Play</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => jumpBySeconds(30)}
                  className="p-2 text-slate-300 hover:text-white hover:bg-white/[0.06] rounded-lg transition-colors"
                  title="Jump forward 30 seconds"
                  aria-label="Jump forward 30 seconds"
                >
                  <FastForward className="w-4 h-4" />
                </button>

                <div className="hidden md:flex items-center gap-1 ml-2 pl-3 border-l border-white/[0.08]">
                  <span className="text-[11px] text-slate-400 mr-1">Instant Jump:</span>
                  {[0.25, 0.5, 0.75].map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => jumpToPercent(pct)}
                      className="px-2 py-1 text-[11px] font-mono tabular-nums text-slate-300 hover:text-amber-400 bg-white/[0.04] hover:bg-white/[0.08] rounded transition-colors"
                    >
                      {Math.round(pct * 100)}%
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onToggleMute}
                    className="p-1.5 text-slate-300 hover:text-white rounded"
                    aria-label={muted ? 'Unmute' : 'Mute'}
                  >
                    {muted || volume === 0 ? (
                      <VolumeX className="w-4 h-4 text-slate-400" />
                    ) : (
                      <Volume2 className="w-4 h-4" />
                    )}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={muted ? 0 : volume}
                    onChange={(e) => onChangeVolume(Number(e.target.value))}
                    aria-label="Volume"
                    className="w-20 accent-amber-500 h-1 bg-slate-800 rounded cursor-pointer"
                  />
                </div>

                <select
                  value={playbackRate}
                  onChange={(e) => onChangePlaybackRate(Number(e.target.value))}
                  aria-label="Playback speed"
                  className="px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#0B0E14] border border-white/[0.1] rounded-lg text-slate-200 focus:outline-none focus:border-amber-500"
                >
                  {SPEED_OPTIONS.map((rate) => (
                    <option key={rate} value={rate}>
                      {rate}x Speed
                    </option>
                  ))}
                </select>

                <div className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      const next = !ccMenuOpen;
                      setCcMenuOpen(next);
                      if (next && onlineSubtitles.length === 0 && !searchingOnlineSubs) {
                        void handleSearchOnlineSubtitles();
                      }
                      revealFsControls();
                    }}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                      selectedSubtitleId !== 'off'
                        ? 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                        : 'bg-[#0B0E14] border-white/[0.1] text-slate-300 hover:text-white'
                    }`}
                    title="Select Subtitles (CC)"
                    aria-label="Select Subtitles"
                  >
                    <Captions className="w-4 h-4" />
                    <span className="hidden sm:inline">CC</span>
                  </button>

                  {ccMenuOpen && (
                    <div className="absolute right-0 bottom-full mb-3 w-88 max-h-[28rem] overflow-y-auto rounded-xl bg-[#0F141E]/95 border border-white/[0.14] shadow-2xl p-3.5 space-y-3 backdrop-blur-md z-40">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-100 flex items-center gap-1.5">
                          <Captions className="w-3.5 h-3.5 text-amber-400" />
                          <span>Subtitle Track & Style</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => subtitleUploadRef.current?.click()}
                          className="text-[11px] text-amber-400 hover:text-amber-300"
                        >
                          + Load File
                        </button>
                      </div>

                      <div className="space-y-1 max-h-28 overflow-y-auto">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedSubtitleId('off');
                            setCcMenuOpen(false);
                          }}
                          className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs ${
                            selectedSubtitleId === 'off'
                              ? 'bg-amber-500/20 text-amber-300 font-medium'
                              : 'text-slate-300 hover:bg-white/[0.06]'
                          }`}
                        >
                          Off (No Subtitles)
                        </button>
                        {allSubtitles.map((sub) => (
                          <button
                            key={sub.id}
                            type="button"
                            onClick={() => {
                              setSelectedSubtitleId(sub.id);
                              setCcMenuOpen(false);
                            }}
                            className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs truncate ${
                              selectedSubtitleId === sub.id
                                ? 'bg-amber-500/20 text-amber-300 font-medium'
                                : 'text-slate-300 hover:bg-white/[0.06]'
                            }`}
                          >
                            {sub.label} ({sub.cues.length})
                          </button>
                        ))}
                      </div>

                      {/* Quick Appearance & Sync inside Player Bar / Fullscreen */}
                      <div className="pt-2 border-t border-white/[0.08] space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] text-slate-400">Size & Font</span>
                          <div className="flex items-center gap-1.5">
                            <select
                              value={subStyle.sizeIdx}
                              onChange={(e) =>
                                setSubStyle((s) => ({ ...s, sizeIdx: Number(e.target.value) }))
                              }
                              aria-label="CC Subtitle size"
                              className="px-2 py-1 text-[11px] bg-[#0B0E14] border border-white/[0.1] rounded text-slate-200"
                            >
                              {SUB_SIZE_PRESETS.map((sz, idx) => (
                                <option key={sz.label} value={idx}>
                                  {sz.label}
                                </option>
                              ))}
                            </select>
                            <select
                              value={subStyle.fontId}
                              onChange={(e) =>
                                setSubStyle((s) => ({
                                  ...s,
                                  fontId: e.target.value as SubtitleStylePrefs['fontId'],
                                }))
                              }
                              aria-label="CC Subtitle font"
                              className="px-2 py-1 text-[11px] bg-[#0B0E14] border border-white/[0.1] rounded text-slate-200 max-w-28"
                            >
                              {SUB_FONT_PRESETS.map((f) => (
                                <option key={f.id} value={f.id}>
                                  {f.label}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() => setSubStyle((s) => ({ ...s, bold: !s.bold }))}
                              className={`px-2 py-1 text-[11px] font-bold rounded border ${
                                subStyle.bold
                                  ? 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                                  : 'bg-[#0B0E14] border-white/[0.1] text-slate-400'
                              }`}
                              title="Bold text"
                            >
                              B
                            </button>
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] text-slate-400">Text Color</span>
                          <div className="flex items-center gap-1.5">
                            {SUB_COLOR_PRESETS.map((c) => (
                              <button
                                key={c.id}
                                type="button"
                                onClick={() => setSubStyle((s) => ({ ...s, colorId: c.id }))}
                                title={c.label}
                                aria-label={`Text color ${c.label}`}
                                className={`w-4 h-4 rounded-full ${c.swatchCls} ${
                                  subStyle.colorId === c.id ? 'ring-2 ring-amber-400 ring-offset-1 ring-offset-[#0F141E]' : ''
                                }`}
                              />
                            ))}
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] text-slate-400">Background</span>
                          <div className="flex items-center gap-1.5">
                            {SUB_BG_PRESETS.map((bg) => (
                              <button
                                key={bg.id}
                                type="button"
                                onClick={() => setSubStyle((s) => ({ ...s, bgId: bg.id }))}
                                title={`Background ${bg.label}`}
                                aria-label={`Background ${bg.label}`}
                                className={`w-4 h-4 rounded ${bg.swatchCls} ${
                                  subStyle.bgId === bg.id ? 'ring-2 ring-amber-400 ring-offset-1 ring-offset-[#0F141E]' : ''
                                }`}
                              />
                            ))}
                            {subStyle.bgId !== 'none' && (
                              <select
                                value={subStyle.bgOpacityIdx}
                                onChange={(e) =>
                                  setSubStyle((s) => ({ ...s, bgOpacityIdx: Number(e.target.value) }))
                                }
                                aria-label="Background opacity"
                                className="px-1.5 py-0.5 text-[10px] font-mono bg-[#0B0E14] border border-white/[0.1] rounded text-slate-300"
                              >
                                {SUB_BG_OPACITY_LABELS.map((lbl, idx) => (
                                  <option key={lbl} value={idx}>
                                    {lbl}
                                  </option>
                                ))}
                              </select>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-1.5">
                          <span className="text-[11px] text-slate-400">Sync</span>
                          <div className="flex items-center gap-1 font-mono text-[11px]">
                            <button
                              type="button"
                              onClick={() => setSubtitleOffsetSecs((s) => Number((s - 0.5).toFixed(1)))}
                              className="px-1.5 py-0.5 bg-[#0B0E14] border border-white/[0.1] rounded text-slate-300 hover:text-white"
                            >
                              -0.5s
                            </button>
                            <button
                              type="button"
                              onClick={() => setSubtitleOffsetSecs((s) => Number((s - 0.1).toFixed(1)))}
                              className="px-1.5 py-0.5 bg-[#0B0E14] border border-white/[0.1] rounded text-slate-300 hover:text-white"
                            >
                              -0.1s
                            </button>
                            <button
                              type="button"
                              onClick={() => setSubtitleOffsetSecs(0)}
                              className="px-1.5 py-0.5 bg-[#0B0E14] border border-white/[0.1] rounded text-amber-300 tabular-nums"
                              title="Reset sync to 0s"
                            >
                              {subtitleOffsetSecs > 0 ? `+${subtitleOffsetSecs}s` : `${subtitleOffsetSecs}s`}
                            </button>
                            <button
                              type="button"
                              onClick={() => setSubtitleOffsetSecs((s) => Number((s + 0.1).toFixed(1)))}
                              className="px-1.5 py-0.5 bg-[#0B0E14] border border-white/[0.1] rounded text-slate-300 hover:text-white"
                            >
                              +0.1s
                            </button>
                            <button
                              type="button"
                              onClick={() => setSubtitleOffsetSecs((s) => Number((s + 0.5).toFixed(1)))}
                              className="px-1.5 py-0.5 bg-[#0B0E14] border border-white/[0.1] rounded text-slate-300 hover:text-white"
                            >
                              +0.5s
                            </button>
                          </div>
                        </div>
                      </div>

                      <div className="pt-2 border-t border-white/[0.08] space-y-2">
                        <div className="flex items-center gap-1.5">
                          <select
                            value={subtitleLang}
                            onChange={(e) => {
                              const nextLang = e.target.value;
                              setSubtitleLang(nextLang);
                              void handleSearchOnlineSubtitles(nextLang);
                            }}
                            aria-label="Subtitle language"
                            className="flex-1 px-2 py-1.5 text-[11px] bg-[#0B0E14] border border-white/[0.1] rounded-lg text-slate-200"
                          >
                            {SUBTITLE_LANG_OPTIONS.map((opt) => (
                              <option key={opt.code} value={opt.code}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            disabled={searchingOnlineSubs}
                            onClick={() => void handleSearchOnlineSubtitles()}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg shrink-0"
                          >
                            <Search className="w-3 h-3" />
                            <span>{searchingOnlineSubs ? '...' : 'Find'}</span>
                          </button>
                        </div>

                        {onlineSubtitles.length > 0 && (
                          <div className="max-h-28 overflow-y-auto space-y-1">
                            {onlineSubtitles.map((sub) => (
                              <button
                                key={sub.id}
                                type="button"
                                disabled={loadingOnlineSubId === sub.id}
                                onClick={() => void handleApplyOnlineSubtitle(sub)}
                                className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-left text-[11px] bg-[#0B0E14] hover:bg-white/[0.08] text-slate-300 border border-white/[0.06]"
                              >
                                <span className="truncate">
                                  <span className="text-amber-400 font-medium mr-1">{sub.languageName}</span>
                                  {sub.fileName}
                                </span>
                                <span className="text-[10px] text-slate-500 shrink-0">
                                  {loadingOnlineSubId === sub.id ? 'Loading...' : 'Apply'}
                                </span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {activePreviewKind === 'video' && (
                  <button
                    type="button"
                    onClick={toggleFullscreen}
                    className="p-2 text-slate-300 hover:text-white hover:bg-white/[0.06] rounded-lg transition-colors"
                    title={isFullscreen ? 'Exit Fullscreen (F)' : 'Fullscreen (F)'}
                    aria-label={isFullscreen ? 'Exit fullscreen' : 'Toggle fullscreen'}
                  >
                    {isFullscreen ? (
                      <Minimize2 className="w-4 h-4 text-amber-400" />
                    ) : (
                      <Maximize2 className="w-4 h-4" />
                    )}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Live Swarm Telemetry, Piece Scheduler & Multi-File Direct Browser */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-7 rounded-xl bg-[#131823] border border-white/[0.08] p-5 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h1 className="font-display text-xl font-semibold text-slate-100">
                {release.title}
              </h1>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 mt-1 tabular-nums">
                <span>{release.resolutionOrQuality}</span>
                <span aria-hidden="true">·</span>
                <span>{formatBytes(release.sizeBytes)}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono">{release.infoHash.slice(0, 16)}...</span>
              </div>
              {p2pTelemetry && (
                <p className="text-xs text-amber-400 mt-1">{p2pTelemetry.statusMessage}</p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={downloadingTorrent}
                onClick={() => void handleDownloadTorrent()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{downloadingTorrent ? 'Exporting...' : 'Download .torrent'}</span>
              </button>

              {release.magnetUri && (
                <button
                  type="button"
                  onClick={() => void copyMagnet()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#1A2130] hover:bg-[#222B3E] text-slate-200 border border-white/[0.08] rounded-lg transition-colors whitespace-nowrap"
                >
                  {copiedMagnet ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy Magnet</span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-4 border-y border-white/[0.07]">
            <div>
              <span className="block text-xs text-slate-400">Download Speed</span>
              <span className="block text-base font-mono font-semibold text-emerald-400 tabular-nums mt-0.5">
                {isTunnelBlocked ? '0 KB/s' : formatSpeed(shownDownBps)}
              </span>
            </div>
            <div>
              <span className="block text-xs text-slate-400">Upload Speed</span>
              <span className="block text-base font-mono font-semibold text-slate-200 tabular-nums mt-0.5">
                {isTunnelBlocked ? '0 KB/s' : formatSpeed(shownUpBps)}
              </span>
            </div>
            <div>
              <span className="block text-xs text-slate-400">Connected Peers</span>
              <span className="block text-base font-mono font-semibold text-slate-200 tabular-nums mt-0.5">
                {isTunnelBlocked ? '0' : shownPeers}
              </span>
            </div>
            <div>
              <span className="block text-xs text-slate-400">Piece Progress</span>
              <span className="block text-base font-mono font-semibold text-amber-400 tabular-nums mt-0.5">
                {shownProgressPct.toFixed(1)}%
              </span>
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-300">
                On-Demand Piece Window (Cursor: Piece #{shownCursorPiece})
              </span>
              <div className="flex items-center gap-3 text-[11px] text-slate-400">
                <span className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block" />
                  Verified
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-amber-400 inline-block" />
                  Seek Priority
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-slate-700 inline-block" />
                  Pending
                </span>
              </div>
            </div>

            <div className="grid grid-cols-16 gap-1">
              {shownPieceSlots.map((st, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => {
                    const ratio = idx / shownPieceSlots.length;
                    onSeekToSeconds(effectiveDuration * ratio);
                    onSeekPieceWindow(activeItem.id, ratio);
                  }}
                  title={`Jump to piece #${idx}`}
                  className={`h-3 rounded-[2px] transition-colors ${
                    st === 'verified'
                      ? 'bg-emerald-500/85 hover:bg-emerald-400'
                      : st === 'priority'
                        ? 'bg-amber-400 hover:bg-amber-300'
                        : st === 'fetching'
                          ? 'bg-sky-400/80'
                          : 'bg-slate-800 hover:bg-slate-700'
                  }`}
                />
              ))}
            </div>
          </div>
        </div>

        {/* Direct File Explorer, Audio Codecs & Subtitles */}
        <div className="xl:col-span-5 rounded-xl bg-[#131823] border border-white/[0.08] p-5 space-y-5">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                <FileText className="w-3.5 h-3.5 text-amber-400" />
                <span>
                  Direct Torrent Files ({loadingFiles || waitingForP2PMetadata ? 'Loading...' : displayedFiles.length})
                </span>
              </div>
              <span className="text-[11px] text-slate-400">Click any file to open</span>
            </div>

            <div className="max-h-52 overflow-y-auto space-y-1">
              {displayedFiles.map((file, idx) => {
                const kind = inferPreviewKind(file);
                const active = activeFileIndex === idx;
                return (
                  <button
                    key={`${file.path}-${idx}`}
                    type="button"
                    onClick={() => {
                      setActiveFileIndex(idx);
                      setStreamError(null);
                    }}
                    className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs transition-colors ${
                      active
                        ? 'bg-amber-500/15 border border-amber-500/40 text-amber-200'
                        : 'bg-[#0B0E14] border border-white/[0.05] text-slate-300 hover:border-white/[0.15]'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      {kind === 'video' ? (
                        <Film className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      ) : kind === 'audio' ? (
                        <Music className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      ) : kind === 'image' ? (
                        <ImageIcon className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      ) : kind === 'text' || kind === 'pdf' ? (
                        <FileCode2 className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      ) : (
                        <Package className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      )}
                      <span className="truncate font-mono text-[11px]">{file.path}</span>
                    </span>
                    <span className="text-[11px] font-mono tabular-nums ml-2 shrink-0 text-slate-400">
                      {formatBytes(file.sizeBytes)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {release.audioTracks.length > 0 && (
            <div className="space-y-2.5 pt-4 border-t border-white/[0.07]">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                <Sliders className="w-3.5 h-3.5 text-amber-400" />
                <span>Audio Stream & Codec Decoder (Dolby / DTS)</span>
              </div>
              <div className="space-y-1.5">
                {release.audioTracks.map((track) => {
                  const active = track.id === activeAudioTrack?.id;
                  return (
                    <button
                      key={track.id}
                      type="button"
                      onClick={() => setSelectedAudioId(track.id)}
                      className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-left text-xs border transition-colors ${
                        active
                          ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                          : 'bg-[#0B0E14] border-white/[0.06] text-slate-300 hover:border-white/[0.15]'
                      }`}
                    >
                      <span className="font-medium truncate">{track.label}</span>
                      <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0 ml-2">
                        {track.channels} · {track.bitrateKbps} kbps
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {isMediaTransportActive && (
            <div className="space-y-2.5 pt-4 border-t border-white/[0.07]">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                  <Captions className="w-3.5 h-3.5 text-amber-400" />
                  <span>Subtitles (.SRT / .VTT)</span>
                </div>
                <input
                  ref={subtitleUploadRef}
                  type="file"
                  accept=".srt,.vtt"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleSubtitleFileUpload(file);
                  }}
                />
                <button
                  type="button"
                  onClick={() => subtitleUploadRef.current?.click()}
                  className="inline-flex items-center gap-1 text-[11px] text-amber-400 hover:text-amber-300"
                >
                  <Upload className="w-3 h-3" />
                  <span>Load .srt / .vtt</span>
                </button>
              </div>

              <select
                value={selectedSubtitleId}
                onChange={(e) => setSelectedSubtitleId(e.target.value)}
                aria-label="Subtitle track"
                className="w-full px-3 py-2 text-xs bg-[#0B0E14] border border-white/[0.1] rounded-lg text-slate-200 focus:outline-none focus:border-amber-500"
              >
                <option value="off">Subtitles Off</option>
                {allSubtitles.map((sub) => (
                  <option key={sub.id} value={sub.id}>
                    {sub.label} ({sub.cues.length} cues)
                  </option>
                ))}
              </select>

              {/* Full Appearance & Typography Controls */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-lg bg-[#0B0E14] border border-white/[0.07]">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-slate-400">Font Size</span>
                    <span className="font-mono text-amber-300">
                      {SUB_SIZE_PRESETS[subStyle.sizeIdx]?.label ?? '18px'}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={SUB_SIZE_PRESETS.length - 1}
                    step={1}
                    value={subStyle.sizeIdx}
                    onChange={(e) => setSubStyle((s) => ({ ...s, sizeIdx: Number(e.target.value) }))}
                    aria-label="Subtitle font size"
                    className="w-full accent-amber-500 h-1 bg-slate-800 rounded cursor-pointer"
                  />
                </div>

                <div className="space-y-1.5">
                  <span className="block text-[11px] text-slate-400">Font Family (Police)</span>
                  <div className="flex items-center gap-1.5">
                    <select
                      value={subStyle.fontId}
                      onChange={(e) =>
                        setSubStyle((s) => ({
                          ...s,
                          fontId: e.target.value as SubtitleStylePrefs['fontId'],
                        }))
                      }
                      aria-label="Subtitle font family"
                      className="flex-1 px-2 py-1.5 text-xs bg-[#131823] border border-white/[0.1] rounded-lg text-slate-200"
                    >
                      {SUB_FONT_PRESETS.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => setSubStyle((s) => ({ ...s, bold: !s.bold }))}
                      className={`px-2.5 py-1.5 text-xs font-bold rounded-lg border transition-colors ${
                        subStyle.bold
                          ? 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                          : 'bg-[#131823] border-white/[0.1] text-slate-400 hover:text-white'
                      }`}
                      title="Toggle bold subtitles"
                    >
                      B
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <span className="block text-[11px] text-slate-400">Text Color</span>
                  <div className="flex flex-wrap items-center gap-2">
                    {SUB_COLOR_PRESETS.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setSubStyle((s) => ({ ...s, colorId: c.id }))}
                        title={c.label}
                        aria-label={`Subtitle color ${c.label}`}
                        className={`w-5 h-5 rounded-full ${c.swatchCls} ${
                          subStyle.colorId === c.id
                            ? 'ring-2 ring-amber-400 ring-offset-2 ring-offset-[#0B0E14]'
                            : ''
                        }`}
                      />
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-slate-400">Background</span>
                    {subStyle.bgId !== 'none' && (
                      <span className="font-mono text-slate-300">
                        {SUB_BG_OPACITY_LABELS[subStyle.bgOpacityIdx]}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {SUB_BG_PRESETS.map((bg) => (
                        <button
                          key={bg.id}
                          type="button"
                          onClick={() => setSubStyle((s) => ({ ...s, bgId: bg.id }))}
                          title={`Background ${bg.label}`}
                          aria-label={`Subtitle background ${bg.label}`}
                          className={`w-5 h-5 rounded ${bg.swatchCls} ${
                            subStyle.bgId === bg.id
                              ? 'ring-2 ring-amber-400 ring-offset-2 ring-offset-[#0B0E14]'
                              : ''
                          }`}
                        />
                      ))}
                    </div>
                    {subStyle.bgId !== 'none' && (
                      <select
                        value={subStyle.bgOpacityIdx}
                        onChange={(e) =>
                          setSubStyle((s) => ({ ...s, bgOpacityIdx: Number(e.target.value) }))
                        }
                        aria-label="Subtitle background opacity"
                        className="px-2 py-1 text-[11px] font-mono bg-[#131823] border border-white/[0.1] rounded text-slate-200"
                      >
                        {SUB_BG_OPACITY_LABELS.map((lbl, idx) => (
                          <option key={lbl} value={idx}>
                            {lbl}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>
              </div>

              {/* Subtitle-Video Synchronization */}
              <div className="p-3 rounded-lg bg-[#0B0E14] border border-white/[0.07] space-y-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-400">Subtitle Sync Offset (Audio vs Text)</span>
                  <span className="font-mono text-amber-300 tabular-nums">
                    {subtitleOffsetSecs > 0
                      ? `+${subtitleOffsetSecs}s (Later)`
                      : subtitleOffsetSecs < 0
                        ? `${subtitleOffsetSecs}s (Earlier)`
                        : '0.0s (Synced)'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {[-2, -0.5, -0.1].map((step) => (
                    <button
                      key={step}
                      type="button"
                      onClick={() =>
                        setSubtitleOffsetSecs((s) => Math.max(-30, Number((s + step).toFixed(1))))
                      }
                      className="px-2 py-1 text-[11px] font-mono bg-[#131823] border border-white/[0.1] rounded text-slate-300 hover:text-white"
                      title={`Shift subtitles ${step}s earlier`}
                    >
                      {step}s
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setSubtitleOffsetSecs(0)}
                    className="px-2.5 py-1 text-[11px] font-mono bg-[#1A2130] border border-white/[0.12] rounded text-amber-300 hover:bg-[#232D42]"
                  >
                    Reset
                  </button>
                  {[0.1, 0.5, 2].map((step) => (
                    <button
                      key={step}
                      type="button"
                      onClick={() =>
                        setSubtitleOffsetSecs((s) => Math.min(30, Number((s + step).toFixed(1))))
                      }
                      className="px-2 py-1 text-[11px] font-mono bg-[#131823] border border-white/[0.1] rounded text-slate-300 hover:text-white"
                      title={`Shift subtitles +${step}s later`}
                    >
                      +{step}s
                    </button>
                  ))}
                </div>
                <input
                  type="range"
                  min={-15}
                  max={15}
                  step={0.1}
                  value={Math.max(-15, Math.min(15, subtitleOffsetSecs))}
                  onChange={(e) => setSubtitleOffsetSecs(Number(e.target.value))}
                  aria-label="Subtitle sync slider"
                  className="w-full accent-amber-500 h-1 bg-slate-800 rounded cursor-pointer"
                />
              </div>

              <div className="pt-2 space-y-2 border-t border-white/[0.06]">
                <div className="flex items-center gap-2">
                  <Globe className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <select
                    value={subtitleLang}
                    onChange={(e) => setSubtitleLang(e.target.value)}
                    aria-label="Online subtitle language"
                    className="flex-1 px-2.5 py-1.5 text-xs bg-[#0B0E14] border border-white/[0.1] rounded-lg text-slate-200"
                  >
                    {SUBTITLE_LANG_OPTIONS.map((opt) => (
                      <option key={opt.code} value={opt.code}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={searchingOnlineSubs}
                    onClick={() => void handleSearchOnlineSubtitles()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg transition-colors shrink-0"
                  >
                    <Search className="w-3.5 h-3.5" />
                    <span>{searchingOnlineSubs ? 'Searching...' : 'Find Subtitles'}</span>
                  </button>
                </div>

                {onlineSubtitles.length > 0 && (
                  <div className="max-h-36 overflow-y-auto space-y-1">
                    {onlineSubtitles.map((sub) => {
                      const isLoaded = selectedSubtitleId === `online-${sub.id}`;
                      return (
                        <button
                          key={sub.id}
                          type="button"
                          disabled={loadingOnlineSubId === sub.id}
                          onClick={() => void handleApplyOnlineSubtitle(sub)}
                          className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg text-left text-xs border transition-colors ${
                            isLoaded
                              ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                              : 'bg-[#0B0E14] border-white/[0.06] text-slate-300 hover:border-white/[0.15]'
                          }`}
                        >
                          <span className="truncate">
                            <span className="text-amber-400 font-medium mr-1.5">{sub.languageName}</span>
                            {sub.fileName}
                          </span>
                          <span className="text-[11px] font-mono text-slate-400 shrink-0">
                            {loadingOnlineSubId === sub.id ? 'Loading...' : isLoaded ? 'Active' : 'Select'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
