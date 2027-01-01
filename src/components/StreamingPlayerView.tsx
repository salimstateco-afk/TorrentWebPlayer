import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  Headphones,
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
  Wifi,
  X,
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

const DUBBING_PREFS_STORAGE_KEY = 'twp_dubbing_prefs_v1';

const AUDIO_LANG_OPTIONS = [
  { code: 'all', label: 'All Languages' },
  { code: 'ara', label: 'Arabic (العربية)' },
  { code: 'eng', label: 'English' },
  { code: 'fre', label: 'French (Français)' },
  { code: 'spa', label: 'Spanish (Español)' },
  { code: 'ger', label: 'German (Deutsch)' },
  { code: 'ita', label: 'Italian (Italiano)' },
  { code: 'tur', label: 'Turkish (Türkçe)' },
  { code: 'rus', label: 'Russian (Русский)' },
  { code: 'por', label: 'Portuguese' },
  { code: 'hin', label: 'Hindi' },
  { code: 'jpn', label: 'Japanese' },
  { code: 'kor', label: 'Korean' },
];

function detectAudioLangLabel(text: string): string {
  if (/\b(ara|arab|arabic|ar|مدبلج)\b/i.test(text)) return 'Arabic';
  if (/\b(fre|fra|french|vf|vff|vfq|truefrench|fr)\b/i.test(text)) return 'French';
  if (/\b(spa|spanish|latino|castellano|es)\b/i.test(text)) return 'Spanish';
  if (/\b(ger|deu|german|deutsch|de)\b/i.test(text)) return 'German';
  if (/\b(ita|italian|italiano|it)\b/i.test(text)) return 'Italian';
  if (/\b(tur|turkish|turkce|tr)\b/i.test(text)) return 'Turkish';
  if (/\b(rus|russian|ru)\b/i.test(text)) return 'Russian';
  if (/\b(por|portuguese|dublado|pt-?br|pt)\b/i.test(text)) return 'Portuguese';
  if (/\b(hin|hindi|dual\s*audio)\b/i.test(text)) return 'Hindi';
  if (/\b(jpn|japanese|jap|jp)\b/i.test(text)) return 'Japanese';
  if (/\b(kor|korean|ko)\b/i.test(text)) return 'Korean';
  if (/\b(eng|english|en)\b/i.test(text)) return 'English';
  if (/\b(multi|dual)\b/i.test(text)) return 'Multi';
  return 'Audio';
}

interface DubbingSearchResult {
  id: string;
  title: string;
  kind: 'torrent' | 'archive';
  langCode: string;
  languageName: string;
  sourceLabel: string;
  sizeBytes: number;
  seeders: number;
  infoHash?: string;
  magnetUri?: string;
  torrentDownloadUrl?: string;
  archiveIdentifier?: string;
}

interface NativeAudioTrackItem {
  index: number;
  label: string;
  language: string;
}

interface BrowserAudioTrackList {
  length: number;
  [index: number]: { label?: string; language?: string; enabled: boolean };
}

interface DubbingTrack {
  id: string;
  label: string;
  source: 'torrent' | 'local' | 'url' | 'archive';
  src: string;
  languageLabel?: string;
  downloadUrl?: string;
  transcoded?: boolean;
}

interface DubbingPrefs {
  dubVolume: number; // 0..1
  origMixVolume: number; // 0..1 (0 = mute original audio during dubbing)
}

const DEFAULT_DUBBING_PREFS: DubbingPrefs = {
  dubVolume: 1,
  origMixVolume: 0,
};

function loadDubbingPrefs(): DubbingPrefs {
  try {
    const raw = localStorage.getItem(DUBBING_PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_DUBBING_PREFS;
    const parsed = JSON.parse(raw) as Partial<DubbingPrefs>;
    return {
      dubVolume:
        typeof parsed.dubVolume === 'number'
          ? Math.min(1, Math.max(0, parsed.dubVolume))
          : DEFAULT_DUBBING_PREFS.dubVolume,
      origMixVolume:
        typeof parsed.origMixVolume === 'number'
          ? Math.min(1, Math.max(0, parsed.origMixVolume))
          : DEFAULT_DUBBING_PREFS.origMixVolume,
    };
  } catch {
    return DEFAULT_DUBBING_PREFS;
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
  const dubAudioRef = useRef<HTMLAudioElement | null>(null);
  const dubUploadRef = useRef<HTMLInputElement | null>(null);
  const dubBlobUrlsRef = useRef<string[]>([]);
  const dubBaseTimeRef = useRef(0);
  const dubLastTranscodeSeekRef = useRef(0);
  const dubTranscodeReadyRef = useRef(false);
  const dubLoadedSrcRef = useRef('');
  const pendingDubProbeRef = useRef<{ hash: string; idxStr: string; itemId: string; lang: string } | null>(null);
  const probedMainVideoKeyRef = useRef('');
  const fsHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoRetryCountRef = useRef(0);
  const lastGoodTimeRef = useRef(0);
  const pendingAutoPlayRef = useRef(false);
  const restoringSessionRef = useRef<Promise<boolean> | null>(null);
  const lastRestoreAttemptAtRef = useRef(0);

  const [selectedAudioId, setSelectedAudioId] = useState<string>('');
  const [selectedSubtitleId, setSelectedSubtitleId] = useState<string>('off');
  const [customSubtitles, setCustomSubtitles] = useState<SubtitleTrack[]>([]);
  const [torrentSubtitles, setTorrentSubtitles] = useState<SubtitleTrack[]>([]);
  const [subtitleOffsetSecs, setSubtitleOffsetSecs] = useState<number>(0);
  const [subStyle, setSubStyle] = useState<SubtitleStylePrefs>(loadSubtitleStylePrefs);
  const [ccMenuOpen, setCcMenuOpen] = useState(false);
  const [selectedDubId, setSelectedDubId] = useState<string>('original');
  const [customDubTracks, setCustomDubTracks] = useState<DubbingTrack[]>([]);
  const [dubOffsetSecs, setDubOffsetSecs] = useState<number>(0);
  const [dubPrefs, setDubPrefs] = useState<DubbingPrefs>(loadDubbingPrefs);
  const [dubMenuOpen, setDubMenuOpen] = useState(false);
  const [dubUrlInput, setDubUrlInput] = useState('');
  const [dubError, setDubError] = useState<string | null>(null);
  const [dubBuffering, setDubBuffering] = useState(false);
  const [dubLang, setDubLang] = useState<string>('ara');
  const [onlineDubTracks, setOnlineDubTracks] = useState<DubbingSearchResult[]>([]);
  const [searchingOnlineDub, setSearchingOnlineDub] = useState(false);
  const [loadingOnlineDubId, setLoadingOnlineDubId] = useState<string | null>(null);
  const [nativeAudioTracks, setNativeAudioTracks] = useState<NativeAudioTrackItem[]>([]);
  const [selectedNativeAudioIdx, setSelectedNativeAudioIdx] = useState<number>(0);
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
  const [transcodeFallbackSrc, setTranscodeFallbackSrc] = useState<string | null>(null);
  const [transcodeBaseTime, setTranscodeBaseTime] = useState<number>(0);
  const [isWeakNet, setIsWeakNet] = useState<boolean>(() => {
    if (typeof navigator === 'undefined') return false;
    const conn = (
      navigator as Navigator & {
        connection?: { saveData?: boolean; effectiveType?: string; downlink?: number };
      }
    ).connection;
    if (!conn) return false;
    if (conn.saveData) return true;
    if (conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g' || conn.effectiveType === '3g') {
      return true;
    }
    return typeof conn.downlink === 'number' && conn.downlink > 0 && conn.downlink < 1.8;
  });
  const [streamQuality, setStreamQuality] = useState<'auto' | 'original' | 'uhd' | 'qhd' | 'fhd' | 'hd' | 'saver' | 'low'>(() => {
    try {
      const saved = localStorage.getItem('twp_stream_quality');
      if (
        saved === 'auto' ||
        saved === 'original' ||
        saved === 'uhd' ||
        saved === 'qhd' ||
        saved === 'fhd' ||
        saved === 'hd' ||
        saved === 'saver' ||
        saved === 'low'
      ) {
        return saved;
      }
    } catch {
      // Ignore storage failures
    }
    if (typeof navigator !== 'undefined') {
      const conn = (
        navigator as Navigator & {
          connection?: { saveData?: boolean; effectiveType?: string; downlink?: number };
        }
      ).connection;
      if (
        conn &&
        (conn.saveData ||
          conn.effectiveType === 'slow-2g' ||
          conn.effectiveType === '2g' ||
          conn.effectiveType === '3g' ||
          (typeof conn.downlink === 'number' && conn.downlink > 0 && conn.downlink < 1.8))
      ) {
        return 'saver';
      }
    }
    return 'auto';
  });
  const [downloadingTorrent, setDownloadingTorrent] = useState(false);

  const [p2pTelemetry, setP2pTelemetry] = useState<{
    metadataReady: boolean;
    discoveredPeers: number;
    connectedPeers: number;
    unchokedPeers?: number;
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
    const conn = (
      navigator as Navigator & {
        connection?: EventTarget & { saveData?: boolean; effectiveType?: string; downlink?: number };
      }
    ).connection;
    if (!conn || typeof conn.addEventListener !== 'function') return;
    const onConnChange = () => {
      const weak = Boolean(
        conn.saveData ||
          conn.effectiveType === 'slow-2g' ||
          conn.effectiveType === '2g' ||
          conn.effectiveType === '3g' ||
          (typeof conn.downlink === 'number' && conn.downlink > 0 && conn.downlink < 1.8),
      );
      setIsWeakNet(weak);
    };
    conn.addEventListener('change', onConnChange);
    return () => conn.removeEventListener('change', onConnChange);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('twp_stream_quality', streamQuality);
    } catch {
      // Ignore storage failures
    }
  }, [streamQuality]);

  useEffect(() => {
    const effective = transcodeFallbackSrc ? transcodeBaseTime + currentTime : currentTime;
    if (effective > 0) {
      lastGoodTimeRef.current = effective;
    }
  }, [currentTime, transcodeBaseTime, transcodeFallbackSrc]);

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
    try {
      localStorage.setItem(DUBBING_PREFS_STORAGE_KEY, JSON.stringify(dubPrefs));
    } catch {
      // Ignore storage errors
    }
  }, [dubPrefs]);

  useEffect(() => {
    return () => {
      for (const url of dubBlobUrlsRef.current) {
        URL.revokeObjectURL(url);
      }
      dubBlobUrlsRef.current = [];
    };
  }, []);

  useEffect(() => {
    if (!release) {
      setLiveFiles([]);
      setP2pTelemetry(null);
      return;
    }

    autoRetryCountRef.current = 0;
    lastGoodTimeRef.current = 0;
    pendingAutoPlayRef.current = true;
    setSelectedAudioId(release.audioTracks[0]?.id ?? '');
    setSelectedSubtitleId(release.subtitleTracks[0]?.id ?? 'off');
    setTorrentSubtitles([]);
    setOnlineSubtitles([]);
    setCcMenuOpen(false);
    setSelectedDubId('original');
    setDubOffsetSecs(0);
    setDubMenuOpen(false);
    setDubError(null);
    setDubBuffering(false);
    pendingDubProbeRef.current = null;
    probedMainVideoKeyRef.current = '';
    dubLoadedSrcRef.current = '';
    setOnlineDubTracks([]);
    setNativeAudioTracks([]);
    setSelectedNativeAudioIdx(0);
    setActiveFileIndex(0);
    setStreamError(null);
    setTranscodeFallbackSrc(null);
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

  const restoreP2PSession = useCallback(async (): Promise<boolean> => {
    if (!release?.isP2PSession || !release.magnetUri || isTunnelBlocked) return false;
    if (restoringSessionRef.current) return restoringSessionRef.current;

    const task = (async () => {
      try {
        lastRestoreAttemptAtRef.current = Date.now();
        const res = await fetch('/api/p2p/add', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            magnetUri: release.magnetUri,
            torrentUrl: release.torrentDownloadUrl,
            waitMs: 8500,
          }),
        });
        if (!res.ok) return false;
        const data = (await res.json()) as {
          snapshot: {
            metadataReady: boolean;
            discoveredPeers: number;
            connectedPeers: number;
            unchokedPeers?: number;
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
        setP2pTelemetry(data.snapshot);
        if (data.snapshot.metadataReady && data.files.length > 0) {
          setLiveFiles((prev) => {
            if (prev.length === data.files.length && prev[0]?.directUrl) return prev;
            setActiveFileIndex(pickBestReadableIndex(data.files));
            return data.files;
          });
        }
        return data.snapshot.metadataReady;
      } catch {
        return false;
      } finally {
        restoringSessionRef.current = null;
      }
    })();

    restoringSessionRef.current = task;
    return task;
  }, [release?.isP2PSession, release?.magnetUri, release?.torrentDownloadUrl, isTunnelBlocked]);

  const isLikelyUnsupportedCodec = (filePath: string) =>
    /\.(mkv|avi|wmv|flv|mpeg|mpg|ts|m2ts)$/i.test(filePath) ||
    /\b(x265|hevc|h\.?265|10bit|hdr10?|ac-?3|eac-?3|ddp|dts|truehd|atmos)\b/i.test(filePath);

  // Poll live P2P swarm metadata, peer counts, speeds & piece bitfield when running a P2P session
  useEffect(() => {
    if (!release?.isP2PSession || isTunnelBlocked) return;

    let cancelled = false;
    const poll = async () => {
      try {
        const res = await fetch(`/api/p2p/status/${encodeURIComponent(release.infoHash)}`);
        if (cancelled) return;
        if (res.status === 404) {
          if (Date.now() - lastRestoreAttemptAtRef.current > 4000) {
            await restoreP2PSession();
          }
          return;
        }
        if (!res.ok) return;
        const data = (await res.json()) as {
          snapshot: {
            metadataReady: boolean;
            discoveredPeers: number;
            connectedPeers: number;
            unchokedPeers?: number;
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
        setP2pTelemetry((prev) => {
          const next = data.snapshot;
          if (
            prev &&
            prev.metadataReady === next.metadataReady &&
            prev.connectedPeers === next.connectedPeers &&
            prev.unchokedPeers === next.unchokedPeers &&
            prev.downloadBps === next.downloadBps &&
            prev.verifiedPiecesCount === next.verifiedPiecesCount &&
            prev.statusMessage === next.statusMessage
          ) {
            return prev;
          }
          return next;
        });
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
      if (!document.hidden) {
        await poll();
      }
      if (cancelled) return;
      const delay = !p2pTelemetry?.metadataReady ? 600 : 3000;
      activeTimer = setTimeout(() => void loop(), delay);
    };

    void loop();
    return () => {
      cancelled = true;
      if (activeTimer) clearTimeout(activeTimer);
    };
  }, [
    release?.id,
    release?.isP2PSession,
    release?.infoHash,
    isTunnelBlocked,
    p2pTelemetry?.metadataReady,
    restoreP2PSession,
  ]);

  const displayedFiles = liveFiles.length > 0 ? liveFiles : release?.files ?? [];
  const selectedFile = displayedFiles[activeFileIndex] ?? displayedFiles[0] ?? null;
  const waitingForP2PMetadata = Boolean(
    release?.isP2PSession && !p2pTelemetry?.metadataReady,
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

  const rawMediaSrc = useMemo(() => {
    if (!release) return '';
    const candidate = selectedFile?.directUrl || release.streamUrl;
    const resolved = resolveProxyUrl(candidate);
    if (
      isWeakNet &&
      streamQuality === 'auto' &&
      /^\/api\/p2p\/stream\//i.test(resolved) &&
      !resolved.includes('low=1')
    ) {
      return `${resolved}${resolved.includes('?') ? '&' : '?'}low=1`;
    }
    return resolved;
  }, [release, selectedFile, isWeakNet, streamQuality]);

  const p2pStreamIds = useMemo(() => {
    const m = rawMediaSrc.match(/\/api\/p2p\/(?:stream|read)\/([a-f0-9]+)\/(\d+)/i);
    return m ? { hash: m[1], idx: m[2] } : null;
  }, [rawMediaSrc]);

  const buildTranscodeUrl = useCallback(
    (quality: 'auto' | 'original' | 'uhd' | 'qhd' | 'fhd' | 'hd' | 'saver' | 'low', startSecs = 0) => {
      if (!p2pStreamIds) return null;
      const params = new URLSearchParams();
      params.set('q', quality);
      if (startSecs > 0.5) params.set('t', startSecs.toFixed(1));
      return `/api/p2p/transcode/${p2pStreamIds.hash}/${p2pStreamIds.idx}?${params.toString()}`;
    },
    [p2pStreamIds],
  );

  const resolvedMediaSrc = transcodeFallbackSrc || rawMediaSrc;
  const isTranscodedStream = Boolean(transcodeFallbackSrc);
  const effectiveCurrentTime = isTranscodedStream ? transcodeBaseTime + currentTime : currentTime;

  const lastMediaKeyRef = useRef<string>('');
  useEffect(() => {
    const mediaKey = `${release?.id ?? ''}:${activeFileIndex}`;
    const isNewMedia = lastMediaKeyRef.current !== mediaKey;
    if (isNewMedia) {
      lastMediaKeyRef.current = mediaKey;
      lastGoodTimeRef.current = 0;
    }
    if (
      activePreviewKind === 'video' &&
      release?.isP2PSession &&
      p2pStreamIds &&
      streamQuality !== 'auto' &&
      streamQuality !== 'original'
    ) {
      const startAt = isNewMedia ? 0 : lastGoodTimeRef.current;
      const nextUrl = buildTranscodeUrl(streamQuality, startAt);
      if (nextUrl) {
        setStreamError(null);
        setIsBuffering(true);
        pendingAutoPlayRef.current = true;
        setTranscodeBaseTime(startAt > 0.5 ? startAt : 0);
        setTranscodeFallbackSrc(nextUrl);
      }
      return;
    }
    setTranscodeBaseTime(0);
    setTranscodeFallbackSrc(null);
  }, [activeFileIndex, release?.id, release?.isP2PSession, activePreviewKind, p2pStreamIds?.hash, p2pStreamIds?.idx, streamQuality]);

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
    const t = effectiveCurrentTime - subtitleOffsetSecs;
    const match = activeSubtitleTrack.cues.find(
      (cue) => t >= cue.startSecs && t <= cue.endSecs,
    );
    return match?.text ?? '';
  }, [activeSubtitleTrack, effectiveCurrentTime, subtitleOffsetSecs]);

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

  const torrentDubTracks: DubbingTrack[] = useMemo(() => {
    if (activePreviewKind !== 'video' || displayedFiles.length === 0) return [];
    return displayedFiles
      .filter((f) => /\.(mp3|m4a|aac|ogg|opus|wav|flac)$/i.test(f.path) && f.directUrl)
      .slice(0, 12)
      .map((f, idx) => {
        const baseName = f.path.split('/').pop() || f.path;
        const langLabel = detectAudioLangLabel(baseName);
        const proxied = resolveProxyUrl(f.directUrl || '');
        return {
          id: `torrent-dub-${idx}-${f.path}`,
          label: `${langLabel} · ${baseName}`,
          source: 'torrent' as const,
          src: proxied,
          languageLabel: langLabel,
          downloadUrl: `${proxied}${proxied.includes('?') ? '&' : '?'}download=1`,
        };
      });
  }, [activePreviewKind, displayedFiles]);

  // Detect browser-native embedded audioTracks when available (e.g. multi-track MP4/WebM)
  useEffect(() => {
    const videoEl = mediaRef.current;
    if (!videoEl) return;
    const inspectTracks = () => {
      const list = (videoEl as HTMLVideoElement & { audioTracks?: BrowserAudioTrackList }).audioTracks;
      if (!list || list.length <= 1) {
        setNativeAudioTracks([]);
        return;
      }
      const found: NativeAudioTrackItem[] = [];
      let enabledIdx = 0;
      for (let i = 0; i < list.length; i++) {
        const trk = list[i];
        if (!trk) continue;
        if (trk.enabled) enabledIdx = i;
        found.push({
          index: i,
          language: trk.language || 'und',
          label: trk.label || trk.language?.toUpperCase() || `Track #${i + 1}`,
        });
      }
      setNativeAudioTracks(found);
      setSelectedNativeAudioIdx(enabledIdx);
    };
    videoEl.addEventListener('loadedmetadata', inspectTracks);
    inspectTracks();
    return () => {
      videoEl.removeEventListener('loadedmetadata', inspectTracks);
    };
  }, [mediaRef, resolvedMediaSrc]);

  const handleSelectNativeAudio = (idx: number) => {
    const videoEl = mediaRef.current;
    const list = videoEl
      ? (videoEl as HTMLVideoElement & { audioTracks?: BrowserAudioTrackList }).audioTracks
      : undefined;
    if (!list) return;
    for (let i = 0; i < list.length; i++) {
      if (list[i]) list[i].enabled = i === idx;
    }
    setSelectedNativeAudioIdx(idx);
    setSelectedDubId('original');
  };

  const handleSearchOnlineDubbing = async (overrideLang?: string) => {
    if (!release || isTunnelBlocked) return;
    const lang = overrideLang ?? dubLang;
    setSearchingOnlineDub(true);
    setDubError(null);
    try {
      const q = release.title || selectedFile?.path || '';
      const resp = await fetch(
        `/api/dubbing/search?q=${encodeURIComponent(q)}&lang=${encodeURIComponent(lang)}`,
      );
      if (!resp.ok) {
        setDubError('Unable to search audio languages right now.');
        return;
      }
      const data = (await resp.json()) as { tracks?: DubbingSearchResult[] };
      setOnlineDubTracks(data.tracks ?? []);
      if ((data.tracks ?? []).length === 0) {
        setDubError('No alternate audio tracks found for this title & language. Try "All Languages" or load a local audio file.');
      }
    } catch {
      setDubError('Unable to search audio languages right now.');
    } finally {
      setSearchingOnlineDub(false);
    }
  };

  const handleLoadOnlineDubbing = async (item: DubbingSearchResult) => {
    if (customDubTracks.some((t) => t.id === item.id)) {
      setSelectedDubId(item.id);
      setDubMenuOpen(false);
      return;
    }

    setLoadingOnlineDubId(item.id);
    setDubError(null);
    try {
      if (item.kind === 'archive' && item.archiveIdentifier) {
        const res = await fetch(
          `/api/release-files?archiveId=${encodeURIComponent(item.archiveIdentifier)}`,
        );
        if (!res.ok) {
          setDubError('Unable to load audio files from Internet Archive.');
          return;
        }
        const data = (await res.json()) as { files?: TorrentFileItem[] };
        const audioFile = (data.files ?? []).find(
          (f) => f.directUrl && /\.(mp3|m4a|ogg|opus|wav|flac|aac)$/i.test(f.path),
        );
        if (!audioFile?.directUrl) {
          setDubError('No browser-playable audio file found inside this Archive item.');
          return;
        }
        const proxied = resolveProxyUrl(audioFile.directUrl);
        setCustomDubTracks((prev) => [
          ...prev,
          {
            id: item.id,
            label: `${item.languageName} · ${item.title}`,
            source: 'archive',
            src: proxied,
            languageLabel: item.languageName,
            downloadUrl: `${proxied}${proxied.includes('?') ? '&' : '?'}download=1`,
          },
        ]);
        setSelectedDubId(item.id);
        setDubMenuOpen(false);
        return;
      }

      if (item.kind === 'torrent' && item.magnetUri) {
        const res = await fetch('/api/p2p/add', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            magnetUri: item.magnetUri,
            torrentUrl: item.torrentDownloadUrl,
            waitMs: 9000,
          }),
        });
        if (!res.ok) {
          setDubError('Unable to connect to this audio torrent swarm.');
          return;
        }
        const data = (await res.json()) as {
          snapshot?: { metadataReady?: boolean };
          files?: TorrentFileItem[];
        };
        if (!data.snapshot?.metadataReady || !data.files || data.files.length === 0) {
          setDubError('Torrent metadata is still loading from peers. Please click Load again in a few seconds.');
          return;
        }
        const pureAudio = data.files.find(
          (f) => f.directUrl && /\.(mp3|m4a|aac|ogg|opus|wav|flac)$/i.test(f.path),
        );
        const mediaFallback =
          pureAudio ??
          data.files.find(
            (f) => f.directUrl && /\.(mp4|m4v|webm|mkv|avi|mka|mov|ts|m2ts|wmv|flv|ogv|mpeg|mpg|ac3|eac3|dts)$/i.test(f.path),
          );
        if (!mediaFallback?.directUrl) {
          setDubError('No playable audio or video file found inside this torrent.');
          return;
        }

        // Pure audio files play natively unless unsupported; all video containers extract 128k stereo MP3
        const isNativeBrowserPlayable = /\.(mp3|m4a|ogg|opus|wav)$/i.test(mediaFallback.path);

        const streamMatch = mediaFallback.directUrl.match(/\/api\/p2p\/(?:stream|read)\/([a-f0-9]+)\/(\d+)/i);
        const shouldTranscode = !isNativeBrowserPlayable && Boolean(streamMatch);
        const baseAudioUrl =
          shouldTranscode && streamMatch
            ? `/api/p2p/audio/${streamMatch[1]}/${streamMatch[2]}`
            : resolveProxyUrl(mediaFallback.directUrl);
        const downloadUrl = `${baseAudioUrl}${baseAudioUrl.includes('?') ? '&' : '?'}download=1`;

        setCustomDubTracks((prev) => [
          ...prev,
          {
            id: item.id,
            label: `${item.languageName} · ${item.title}${shouldTranscode ? ' (Live MP3)' : ''}`,
            source: 'torrent',
            src: baseAudioUrl,
            languageLabel: item.languageName,
            downloadUrl,
            transcoded: shouldTranscode,
          },
        ]);
        dubBaseTimeRef.current = 0;
        setDubError(null);
        setSelectedDubId(item.id);
        setDubMenuOpen(false);

        // Defer embedded multi-language probing until the live audio stream connects (prevents 1-seeder contention)
        if (streamMatch) {
          pendingDubProbeRef.current = {
            hash: streamMatch[1],
            idxStr: streamMatch[2],
            itemId: item.id,
            lang: dubLang,
          };
        }
      }
    } catch {
      setDubError('Failed to load selected audio track.');
    } finally {
      setLoadingOnlineDubId(null);
    }
  };

  const allDubTracks = useMemo(
    () => [...torrentDubTracks, ...customDubTracks],
    [torrentDubTracks, customDubTracks],
  );

  const activeDubTrack = useMemo(
    () =>
      selectedDubId === 'original'
        ? null
        : allDubTracks.find((t) => t.id === selectedDubId) ?? null,
    [allDubTracks, selectedDubId],
  );

  const handleDubFileUpload = (file: File) => {
    const objectUrl = URL.createObjectURL(file);
    dubBlobUrlsRef.current.push(objectUrl);
    const id = `local-dub-${Date.now()}`;
    const langLabel = detectAudioLangLabel(file.name);
    const track: DubbingTrack = {
      id,
      label: `${langLabel !== 'Audio' ? `${langLabel} · ` : ''}${file.name} (Local)`,
      source: 'local',
      src: objectUrl,
      languageLabel: langLabel,
      downloadUrl: objectUrl,
    };
    setCustomDubTracks((prev) => [...prev, track]);
    setSelectedDubId(id);
    setDubError(null);
  };

  const handleAddDubUrl = () => {
    const raw = dubUrlInput.trim();
    if (!raw) return;
    try {
      const parsed = new URL(raw);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        setDubError('Enter a valid HTTP or HTTPS direct audio URL.');
        return;
      }
      const id = `url-dub-${Date.now()}`;
      const label = parsed.pathname.split('/').pop() || parsed.hostname;
      setCustomDubTracks((prev) => [
        ...prev,
        { id, label: `${decodeURIComponent(label)} (URL)`, source: 'url', src: parsed.toString() },
      ]);
      setSelectedDubId(id);
      setDubUrlInput('');
      setDubError(null);
    } catch {
      setDubError('Enter a valid HTTP or HTTPS direct audio URL.');
    }
  };

  const handleRemoveCustomDub = (trackId: string) => {
    setCustomDubTracks((prev) => prev.filter((t) => t.id !== trackId));
    if (selectedDubId === trackId) {
      setSelectedDubId('original');
    }
  };

  // Sync dubbing <audio> volume/mute & original video mix whenever controls change
  useEffect(() => {
    const videoEl = mediaRef.current;
    const audioEl = dubAudioRef.current;
    if (videoEl) {
      if (activeDubTrack && activePreviewKind === 'video' && !dubBuffering) {
        videoEl.muted = muted || dubPrefs.origMixVolume === 0;
        videoEl.volume = Math.max(0, Math.min(1, volume * dubPrefs.origMixVolume));
      } else {
        videoEl.muted = muted;
        videoEl.volume = Math.max(0, Math.min(1, volume));
      }
    }
    if (audioEl) {
      audioEl.muted = muted;
      audioEl.volume = Math.max(0, Math.min(1, volume * dubPrefs.dubVolume));
      audioEl.playbackRate = playbackRate;
    }
  }, [activeDubTrack, activePreviewKind, dubBuffering, dubPrefs.dubVolume, dubPrefs.origMixVolume, muted, playbackRate, volume, mediaRef]);

  // Real-time audio-video synchronization engine for dubbing tracks
  useEffect(() => {
    const videoEl = mediaRef.current;
    const audioEl = dubAudioRef.current;
    if (!videoEl || !audioEl) return;

    if (!activeDubTrack || activePreviewKind !== 'video') {
      audioEl.pause();
      if (dubLoadedSrcRef.current) {
        audioEl.removeAttribute('src');
        audioEl.load();
        dubLoadedSrcRef.current = '';
      }
      dubTranscodeReadyRef.current = false;
      dubBaseTimeRef.current = 0;
      setDubBuffering(false);
      return;
    }

    const attemptPlay = () => {
      if (!audioEl.paused || videoEl.paused || videoEl.readyState < 2) return;
      void audioEl.play().catch((err: unknown) => {
        const name = err && typeof err === 'object' && 'name' in err ? String((err as { name: unknown }).name) : '';
        if (name === 'NotAllowedError') {
          setDubError('Click anywhere on the player to enable the alternate audio track.');
        }
      });
    };

    const loadTranscodedAt = (targetSecs: number) => {
      const clamped = Math.max(0, targetSecs);
      const sep = activeDubTrack.src.includes('?') ? '&' : '?';
      const dubQ =
        streamQuality === 'low' ||
        streamQuality === 'saver' ||
        streamQuality === 'fhd' ||
        streamQuality === 'qhd' ||
        streamQuality === 'uhd' ||
        streamQuality === 'original'
          ? streamQuality
          : isWeakNet
            ? 'saver'
            : '';
      const qParts: string[] = [];
      if (clamped > 0.2) qParts.push(`t=${clamped.toFixed(2)}`);
      if (dubQ && !activeDubTrack.src.includes('q=')) qParts.push(`q=${dubQ}`);
      const nextUrl = qParts.length > 0 ? `${activeDubTrack.src}${sep}${qParts.join('&')}` : activeDubTrack.src;
      dubBaseTimeRef.current = clamped;
      dubLastTranscodeSeekRef.current = Date.now();
      dubTranscodeReadyRef.current = false;
      dubLoadedSrcRef.current = nextUrl;
      setDubBuffering(true);
      audioEl.src = nextUrl;
      audioEl.load();
      attemptPlay();
    };

    // Initial load: start directly at the current video position in a single request
    const initialTarget = Math.max(0, transcodeBaseTime + videoEl.currentTime + dubOffsetSecs);
    if (activeDubTrack.transcoded) {
      const expectedPrefix = activeDubTrack.src;
      if (!dubLoadedSrcRef.current.startsWith(expectedPrefix)) {
        loadTranscodedAt(initialTarget);
      }
    } else if (dubLoadedSrcRef.current !== activeDubTrack.src) {
      dubBaseTimeRef.current = 0;
      dubTranscodeReadyRef.current = false;
      dubLoadedSrcRef.current = activeDubTrack.src;
      setDubBuffering(true);
      audioEl.src = activeDubTrack.src;
      audioEl.load();
      attemptPlay();
    }

    const syncPositionAndState = (forceSeek = false) => {
      const target = transcodeBaseTime + videoEl.currentTime + dubOffsetSecs;
      if (audioEl.playbackRate !== videoEl.playbackRate) {
        audioEl.playbackRate = videoEl.playbackRate;
      }

      if (target < 0) {
        if (!activeDubTrack.transcoded && Math.abs(audioEl.currentTime) > 0.05) {
          audioEl.currentTime = 0;
        }
        if (!audioEl.paused) audioEl.pause();
        return;
      }

      if (activeDubTrack.transcoded) {
        const elapsedSinceLoad = Date.now() - dubLastTranscodeSeekRef.current;
        // Never kill/restart an active ffmpeg stream while it is still buffering its first frames
        if (!dubTranscodeReadyRef.current && elapsedSinceLoad < 12_000) {
          if (videoEl.paused) {
            if (!audioEl.paused) audioEl.pause();
          } else {
            attemptPlay();
          }
          return;
        }
        const effectiveAudioTime = dubBaseTimeRef.current + (audioEl.currentTime || 0);
        const drift = Math.abs(effectiveAudioTime - target);
        if ((forceSeek && drift > 1.2 && elapsedSinceLoad > 1_200) || (drift > 3.2 && elapsedSinceLoad > 4_000)) {
          loadTranscodedAt(target);
          return;
        }
      } else {
        if (Number.isFinite(audioEl.duration) && audioEl.duration > 0 && target >= audioEl.duration) {
          if (!audioEl.paused) audioEl.pause();
          return;
        }
        const drift = Math.abs(audioEl.currentTime - target);
        if (forceSeek || drift > 0.18) {
          try {
            audioEl.currentTime = target;
          } catch {
            // Ignore seek before metadata is loaded
          }
        }
      }

      if (videoEl.paused || videoEl.readyState < 2) {
        if (!audioEl.paused) audioEl.pause();
      } else {
        attemptPlay();
      }
    };

    const onPlay = () => syncPositionAndState(true);
    const onPause = () => audioEl.pause();
    const onSeeked = () => syncPositionAndState(true);
    const onWaiting = () => audioEl.pause();
    const onPlaying = () => syncPositionAndState(false);
    const onRateChange = () => {
      audioEl.playbackRate = videoEl.playbackRate;
    };
    const onAudioReady = () => {
      dubTranscodeReadyRef.current = true;
      setDubBuffering(false);
      setDubError(null);
      if (!activeDubTrack.transcoded) {
        syncPositionAndState(true);
      } else {
        attemptPlay();
      }
      // Run deferred multi-track probe now that audio is actively flowing
      const pending = pendingDubProbeRef.current;
      if (pending && activeDubTrack.id === pending.itemId) {
        pendingDubProbeRef.current = null;
        void fetch(`/api/p2p/audio-tracks/${pending.hash}/${pending.idxStr}`)
          .then((r) => (r.ok ? r.json() : null))
          .then(
            (probe: {
              tracks?: Array<{ index: number; codec: string; channels: number; language: string; title: string }>;
            } | null) => {
              const tracks = probe?.tracks ?? [];
              if (tracks.length <= 1) return;
              const extraTracks: DubbingTrack[] = tracks.map((t) => {
                const langName =
                  AUDIO_LANG_OPTIONS.find((o) => o.code === t.language)?.label ??
                  (t.language && t.language !== 'und' ? t.language.toUpperCase() : `Track #${t.index + 1}`);
                const trackUrl = `/api/p2p/audio/${pending.hash}/${pending.idxStr}?a=${t.index}`;
                return {
                  id: `${pending.itemId}-tr-${t.index}`,
                  label: `${langName}${t.title ? ` (${t.title})` : ''} · ${t.codec.toUpperCase()} ${t.channels}ch`,
                  source: 'torrent',
                  src: trackUrl,
                  languageLabel: langName,
                  downloadUrl: `${trackUrl}&download=1`,
                  transcoded: true,
                };
              });
              setCustomDubTracks((prev) => {
                const existingIds = new Set(prev.map((x) => x.id));
                const toAdd = extraTracks.filter((x) => !existingIds.has(x.id));
                return toAdd.length > 0 ? [...prev, ...toAdd] : prev;
              });
            },
          )
          .catch(() => undefined);
      }
    };
    const onUserUnlock = () => {
      if (!videoEl.paused && audioEl.paused) {
        attemptPlay();
      }
    };

    videoEl.addEventListener('play', onPlay);
    videoEl.addEventListener('pause', onPause);
    videoEl.addEventListener('seeked', onSeeked);
    videoEl.addEventListener('waiting', onWaiting);
    videoEl.addEventListener('playing', onPlaying);
    videoEl.addEventListener('ratechange', onRateChange);
    videoEl.addEventListener('click', onUserUnlock);
    videoEl.addEventListener('pointerdown', onUserUnlock);
    audioEl.addEventListener('canplay', onAudioReady);
    audioEl.addEventListener('playing', onAudioReady);

    syncPositionAndState(false);

    const driftTimer = setInterval(() => {
      if (!videoEl.paused) {
        syncPositionAndState(false);
      }
    }, 300);

    return () => {
      clearInterval(driftTimer);
      videoEl.removeEventListener('play', onPlay);
      videoEl.removeEventListener('pause', onPause);
      videoEl.removeEventListener('seeked', onSeeked);
      videoEl.removeEventListener('waiting', onWaiting);
      videoEl.removeEventListener('playing', onPlaying);
      videoEl.removeEventListener('ratechange', onRateChange);
      videoEl.removeEventListener('click', onUserUnlock);
      videoEl.removeEventListener('pointerdown', onUserUnlock);
      audioEl.removeEventListener('canplay', onAudioReady);
      audioEl.removeEventListener('playing', onAudioReady);
    };
  }, [activeDubTrack, activePreviewKind, dubOffsetSecs, mediaRef, transcodeBaseTime, streamQuality, isWeakNet]);

  // Auto-detect embedded multi-language audio tracks in the currently playing P2P video
  useEffect(() => {
    if (activePreviewKind !== 'video' || !rawMediaSrc || duration <= 0) return;
    const match = rawMediaSrc.match(/\/api\/p2p\/stream\/([a-f0-9]+)\/(\d+)/i);
    if (!match) return;
    const [, hash, idxStr] = match;
    const key = `${hash}/${idxStr}`;
    if (probedMainVideoKeyRef.current === key) return;
    probedMainVideoKeyRef.current = key;

    void fetch(`/api/p2p/audio-tracks/${hash}/${idxStr}`)
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (probe: {
          tracks?: Array<{ index: number; codec: string; channels: number; language: string; title: string }>;
        } | null) => {
          const tracks = probe?.tracks ?? [];
          if (tracks.length <= 1) return;
          const embeddedDubTracks: DubbingTrack[] = tracks.map((t) => {
            const langName =
              AUDIO_LANG_OPTIONS.find((o) => o.code === t.language)?.label ??
              (t.language && t.language !== 'und' ? t.language.toUpperCase() : `Track #${t.index + 1}`);
            const trackUrl = `/api/p2p/audio/${hash}/${idxStr}?a=${t.index}`;
            return {
              id: `embedded-${hash}-${idxStr}-${t.index}`,
              label: `Embedded · ${langName}${t.title ? ` (${t.title})` : ''} · ${t.codec.toUpperCase()}`,
              source: 'torrent',
              src: trackUrl,
              languageLabel: langName,
              downloadUrl: `${trackUrl}&download=1`,
              transcoded: true,
            };
          });
          setCustomDubTracks((prev) => {
            const existingIds = new Set(prev.map((x) => x.id));
            const toAdd = embeddedDubTracks.filter((x) => !existingIds.has(x.id));
            return toAdd.length > 0 ? [...prev, ...toAdd] : prev;
          });
        },
      )
      .catch(() => undefined);
  }, [activePreviewKind, rawMediaSrc, duration]);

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

  const seekMediaTo = (targetSecs: number) => {
    const total = duration || release?.durationSecs || 600;
    const clamped = Math.max(0, Math.min(total, targetSecs));
    if (isTranscodedStream && p2pStreamIds) {
      const nextUrl = buildTranscodeUrl(streamQuality, clamped);
      if (nextUrl) {
        setIsBuffering(true);
        setStreamError(null);
        pendingAutoPlayRef.current = true;
        setTranscodeBaseTime(clamped);
        setTranscodeFallbackSrc(nextUrl);
      }
    } else {
      onSeekToSeconds(clamped);
    }
    if (activeItem && total > 0) {
      onSeekPieceWindow(activeItem.id, Math.min(1, Math.max(0, clamped / total)));
    }
  };

  const handleScrub = (e: React.ChangeEvent<HTMLInputElement>) => {
    seekMediaTo(Number(e.target.value));
  };

  const jumpBySeconds = (delta: number) => {
    seekMediaTo(effectiveCurrentTime + delta);
  };

  const jumpToPercent = (pct: number) => {
    const total = duration || release?.durationSecs || 600;
    seekMediaTo(total * pct);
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
              pendingAutoPlayRef.current = false;
            }}
            onCanPlay={() => {
              setIsBuffering(false);
              if (pendingAutoPlayRef.current && mediaRef.current && mediaRef.current.paused) {
                pendingAutoPlayRef.current = false;
                void mediaRef.current.play().catch(() => undefined);
              }
            }}
            onError={() => {
              if (
                !isMediaTransportActive ||
                !resolvedMediaSrc ||
                resolvedMediaSrc.startsWith('/api/fallback-audio')
              ) {
                return;
              }
              const mediaErrCode = mediaRef.current?.error?.code ?? 0;
              const filePath = selectedFile?.path ?? release?.title ?? '';

              const tryTranscodeFallback = (): boolean => {
                if (transcodeFallbackSrc || !release?.isP2PSession || activePreviewKind !== 'video') {
                  return false;
                }
                const tcUrl = buildTranscodeUrl(streamQuality === 'auto' && isWeakNet ? 'saver' : streamQuality, 0);
                if (!tcUrl) return false;
                setStreamError(null);
                setIsBuffering(true);
                pendingAutoPlayRef.current = true;
                setTranscodeBaseTime(0);
                setTranscodeFallbackSrc(tcUrl);
                return true;
              };

              if (isLikelyUnsupportedCodec(filePath)) {
                if (tryTranscodeFallback()) return;
                setIsBuffering(false);
                setStreamError(
                  'Browser cannot natively decode this video/audio format (e.g. MKV / x265 HEVC / 10-bit / AC-3). Choose an H.264 MP4 file, open the stream URL in VLC / MPV, or download it.',
                );
                return;
              }

              void (async () => {
                let unchokedPeers: number | undefined;
                let verifiedPieces: number | undefined;
                let sessionHealthy = false;
                let sessionMissing = false;

                if (release?.isP2PSession) {
                  try {
                    const stRes = await fetch(
                      `/api/p2p/status/${encodeURIComponent(release.infoHash)}`,
                    );
                    if (stRes.status === 404) {
                      sessionMissing = true;
                    } else if (stRes.ok) {
                      const stJson = (await stRes.json()) as {
                        snapshot?: {
                          metadataReady?: boolean;
                          unchokedPeers?: number;
                          verifiedPiecesCount?: number;
                        };
                      };
                      sessionHealthy = Boolean(stJson.snapshot?.metadataReady);
                      unchokedPeers = stJson.snapshot?.unchokedPeers;
                      verifiedPieces = stJson.snapshot?.verifiedPiecesCount;
                    }
                  } catch {
                    // Network hiccup — fall through to retry
                  }
                }

                if (sessionMissing && release?.magnetUri) {
                  setIsBuffering(true);
                  const restored = await restoreP2PSession();
                  const el = mediaRef.current;
                  if (restored && el && resolvedMediaSrc) {
                    el.src = resolvedMediaSrc;
                    el.load();
                    void el.play().catch(() => undefined);
                    return;
                  }
                }

                if (
                  (mediaErrCode === 3 || mediaErrCode === 4) &&
                  sessionHealthy &&
                  ((unchokedPeers ?? 0) > 0 || (verifiedPieces ?? 0) > 0)
                ) {
                  if (tryTranscodeFallback()) return;
                  setIsBuffering(false);
                  setStreamError(
                    'Unable to decode or transcode this video format in the browser. Open the stream URL in VLC / MPV, or download it.',
                  );
                  return;
                }

                if (autoRetryCountRef.current < 2 && mediaRef.current) {
                  autoRetryCountRef.current += 1;
                  setIsBuffering(true);
                  const resumeAt = lastGoodTimeRef.current;
                  const delay = unchokedPeers === 0 ? 2500 : 1200;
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
                  }, delay);
                  return;
                }

                setIsBuffering(false);
                if (release?.isP2PSession && unchokedPeers === 0) {
                  setStreamError(
                    'No unchoked seeders are responding for this torrent yet. Click Retry Direct Stream, pick a higher-seeder release, or open the P2P URL in VLC / MPV.',
                  );
                } else {
                  setStreamError(
                    'Stream interrupted while loading media from peers. Click Retry Direct Stream or open the P2P URL in VLC / MPV.',
                  );
                }
              })();
            }}
            className={`w-full h-full object-contain cursor-pointer ${
              !loadingFiles && !waitingForP2PMetadata && activePreviewKind === 'video'
                ? 'block'
                : 'opacity-0 absolute inset-0 pointer-events-none'
            }`}
          />

          <audio
            ref={dubAudioRef}
            preload="auto"
            onError={(e) => {
              const el = e.currentTarget;
              if (!activeDubTrack || !el.getAttribute('src')) return;
              if (el.error?.code === MediaError.MEDIA_ERR_ABORTED) return;
              // Auto-fallback to live MP3 transcode if a native P2P torrent audio file fails to decode
              if (!activeDubTrack.transcoded) {
                const match = activeDubTrack.src.match(/\/api\/p2p\/(?:stream|read)\/([a-f0-9]+)\/(\d+)/i);
                if (match) {
                  const fallbackSrc = `/api/p2p/audio/${match[1]}/${match[2]}`;
                  setCustomDubTracks((prev) => {
                    const exists = prev.some((t) => t.id === activeDubTrack.id);
                    if (exists) {
                      return prev.map((t) =>
                        t.id === activeDubTrack.id
                          ? { ...t, src: fallbackSrc, downloadUrl: `${fallbackSrc}?download=1`, transcoded: true }
                          : t,
                      );
                    }
                    return [
                      ...prev,
                      {
                        ...activeDubTrack,
                        id: `${activeDubTrack.id}-mp3`,
                        src: fallbackSrc,
                        downloadUrl: `${fallbackSrc}?download=1`,
                        transcoded: true,
                      },
                    ];
                  });
                  setSelectedDubId((prevId) =>
                    customDubTracks.some((t) => t.id === prevId) ? prevId : `${activeDubTrack.id}-mp3`,
                  );
                  return;
                }
              }
              setDubBuffering(false);
              setDubError('Unable to play this dubbing audio track. Check the file format or try another language source.');
            }}
            onCanPlay={() => {
              setDubBuffering(false);
              setDubError(null);
            }}
            className="hidden"
          />

          {activeDubTrack && activePreviewKind === 'video' && (dubBuffering || dubError) && (
            <div className="absolute top-4 right-4 z-30 max-w-xs px-3 py-1.5 rounded-lg bg-[#0B0E14]/95 border border-white/[0.12] text-[11px] flex items-center gap-2 shadow-lg">
              {dubError ? (
                <>
                  <span className="text-red-300 leading-snug">{dubError}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setDubError(null);
                      if (dubAudioRef.current) {
                        const target = Math.max(0, (mediaRef.current?.currentTime ?? 0) + dubOffsetSecs);
                        const sep = activeDubTrack.src.includes('?') ? '&' : '?';
                        const nextUrl =
                          activeDubTrack.transcoded && target > 0.2
                            ? `${activeDubTrack.src}${sep}t=${target.toFixed(2)}`
                            : activeDubTrack.src;
                        dubBaseTimeRef.current = activeDubTrack.transcoded ? target : 0;
                        dubLastTranscodeSeekRef.current = Date.now();
                        dubTranscodeReadyRef.current = false;
                        dubLoadedSrcRef.current = nextUrl;
                        setDubBuffering(true);
                        dubAudioRef.current.src = nextUrl;
                        dubAudioRef.current.load();
                        void dubAudioRef.current.play().catch(() => undefined);
                      }
                    }}
                    className="px-2 py-0.5 rounded bg-amber-500 text-slate-950 font-semibold shrink-0"
                  >
                    Retry
                  </button>
                </>
              ) : (
                <span className="text-amber-200">Loading {activeDubTrack.languageLabel || 'alternate'} audio...</span>
              )}
            </div>
          )}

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
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#0B0E14]/85 hover:bg-[#171E2C] text-white rounded-lg border border-white/15 shrink-0"
                title="Exit Fullscreen (F)"
              >
                <Minimize2 className="w-4 h-4" />
                <span>Exit Fullscreen</span>
              </button>
            </div>
          )}

          {isBuffering && isMediaTransportActive && !streamError && (
            <div
              className={`absolute right-4 z-30 inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-black/85 border border-white/15 text-xs text-amber-300 pointer-events-none ${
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
                    void (async () => {
                      if (release?.isP2PSession && release.magnetUri) {
                        await restoreP2PSession();
                      }
                      if (mediaRef.current && resolvedMediaSrc) {
                        mediaRef.current.src = resolvedMediaSrc;
                        mediaRef.current.load();
                        void mediaRef.current.play().catch(() => undefined);
                      }
                    })();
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
                {formatDuration(effectiveCurrentTime)}
              </span>
              <input
                type="range"
                min={0}
                max={effectiveDuration}
                step={0.5}
                value={Math.min(effectiveCurrentTime, effectiveDuration)}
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

                {activePreviewKind === 'video' && p2pStreamIds && (
                  <label
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                      streamQuality === 'low' || streamQuality === 'saver'
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                        : streamQuality === 'uhd' || streamQuality === 'qhd' || streamQuality === 'fhd' || streamQuality === 'original'
                          ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                          : 'bg-[#0B0E14] border-white/[0.1] text-slate-300'
                    }`}
                    title="Stream quality — from 360p Lite to 4K UHD & Original"
                  >
                    <Wifi className="w-3.5 h-3.5 shrink-0" />
                    <select
                      value={streamQuality}
                      onChange={(e) =>
                        setStreamQuality(
                          e.target.value as 'auto' | 'original' | 'uhd' | 'qhd' | 'fhd' | 'hd' | 'saver' | 'low',
                        )
                      }
                      aria-label="Stream quality"
                      className="bg-transparent text-xs font-medium focus:outline-none cursor-pointer"
                    >
                      <option value="auto" className="bg-[#0B0E14] text-slate-200">
                        {isWeakNet ? 'Auto (Low)' : 'Auto'}
                      </option>
                      <option value="original" className="bg-[#0B0E14] text-slate-200">
                        Original
                      </option>
                      <option value="uhd" className="bg-[#0B0E14] text-slate-200">
                        4K UHD
                      </option>
                      <option value="qhd" className="bg-[#0B0E14] text-slate-200">
                        2K 1440p
                      </option>
                      <option value="fhd" className="bg-[#0B0E14] text-slate-200">
                        1080p FHD
                      </option>
                      <option value="hd" className="bg-[#0B0E14] text-slate-200">
                        720p HD
                      </option>
                      <option value="saver" className="bg-[#0B0E14] text-slate-200">
                        480p Saver
                      </option>
                      <option value="low" className="bg-[#0B0E14] text-slate-200">
                        360p Lite
                      </option>
                    </select>
                  </label>
                )}

                {activePreviewKind === 'video' && (
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => {
                        const next = !dubMenuOpen;
                        setDubMenuOpen(next);
                        setCcMenuOpen(false);
                        if (next && onlineDubTracks.length === 0 && !searchingOnlineDub) {
                          void handleSearchOnlineDubbing();
                        }
                        revealFsControls();
                      }}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                        activeDubTrack
                          ? 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                          : 'bg-[#0B0E14] border-white/[0.1] text-slate-300 hover:text-white'
                      }`}
                      title="Dubbing Audio & Sync"
                      aria-label="Dubbing audio and sync"
                    >
                      <Headphones className="w-4 h-4" />
                      <span className="hidden sm:inline">DUB</span>
                    </button>

                    {dubMenuOpen && (
                      <div className="absolute right-0 bottom-full mb-3 w-80 max-h-[26rem] overflow-y-auto rounded-xl bg-[#0F141E] border border-white/[0.14] shadow-2xl p-3.5 space-y-3 z-40">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-slate-100 flex items-center gap-1.5">
                            <Headphones className="w-3.5 h-3.5 text-amber-400" />
                            <span>Dubbing Audio & Sync</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => dubUploadRef.current?.click()}
                            className="text-[11px] text-amber-400 hover:text-amber-300"
                          >
                            + Load Audio
                          </button>
                        </div>

                        <div className="space-y-1 max-h-28 overflow-y-auto">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedDubId('original');
                              setDubMenuOpen(false);
                            }}
                            className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs ${
                              selectedDubId === 'original'
                                ? 'bg-amber-500/20 text-amber-300 font-medium'
                                : 'text-slate-300 hover:bg-white/[0.06]'
                            }`}
                          >
                            Original Video Audio
                          </button>
                          {allDubTracks.map((trk) => (
                            <button
                              key={trk.id}
                              type="button"
                              onClick={() => {
                                setDubError(null);
                                setSelectedDubId(trk.id);
                                setDubMenuOpen(false);
                              }}
                              className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs truncate ${
                                selectedDubId === trk.id
                                  ? 'bg-amber-500/20 text-amber-300 font-medium'
                                  : 'text-slate-300 hover:bg-white/[0.06]'
                              }`}
                            >
                              {trk.label}
                            </button>
                          ))}
                        </div>

                        {activeDubTrack && (
                          <div className="pt-2 border-t border-white/[0.08] space-y-2.5">
                            <div className="space-y-1">
                              <div className="flex items-center justify-between text-[11px]">
                                <span className="text-slate-400">Dubbing Volume</span>
                                <span className="font-mono text-amber-300">
                                  {Math.round(dubPrefs.dubVolume * 100)}%
                                </span>
                              </div>
                              <input
                                type="range"
                                min={0}
                                max={1}
                                step={0.05}
                                value={dubPrefs.dubVolume}
                                onChange={(e) =>
                                  setDubPrefs((p) => ({ ...p, dubVolume: Number(e.target.value) }))
                                }
                                aria-label="Quick dubbing volume"
                                className="w-full accent-amber-500 h-1 bg-slate-800 rounded cursor-pointer"
                              />
                            </div>
                            <div className="space-y-1">
                              <div className="flex items-center justify-between text-[11px]">
                                <span className="text-slate-400">Original Mix</span>
                                <span className="font-mono text-slate-300">
                                  {dubPrefs.origMixVolume === 0
                                    ? 'Muted'
                                    : `${Math.round(dubPrefs.origMixVolume * 100)}%`}
                                </span>
                              </div>
                              <input
                                type="range"
                                min={0}
                                max={1}
                                step={0.05}
                                value={dubPrefs.origMixVolume}
                                onChange={(e) =>
                                  setDubPrefs((p) => ({
                                    ...p,
                                    origMixVolume: Number(e.target.value),
                                  }))
                                }
                                aria-label="Quick original audio mix"
                                className="w-full accent-amber-500 h-1 bg-slate-800 rounded cursor-pointer"
                              />
                            </div>
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="text-[11px] text-slate-400">Sync</span>
                              <div className="flex items-center gap-1 font-mono text-[11px]">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setDubOffsetSecs((s) => Number((s - 0.5).toFixed(2)))
                                  }
                                  className="px-1.5 py-0.5 bg-[#0B0E14] border border-white/[0.1] rounded text-slate-300 hover:text-white"
                                >
                                  -0.5s
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setDubOffsetSecs((s) => Number((s - 0.1).toFixed(2)))
                                  }
                                  className="px-1.5 py-0.5 bg-[#0B0E14] border border-white/[0.1] rounded text-slate-300 hover:text-white"
                                >
                                  -0.1s
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDubOffsetSecs(0)}
                                  className="px-1.5 py-0.5 bg-[#0B0E14] border border-white/[0.1] rounded text-amber-300 tabular-nums"
                                  title="Reset dubbing sync"
                                >
                                  {dubOffsetSecs > 0 ? `+${dubOffsetSecs}s` : `${dubOffsetSecs}s`}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setDubOffsetSecs((s) => Number((s + 0.1).toFixed(2)))
                                  }
                                  className="px-1.5 py-0.5 bg-[#0B0E14] border border-white/[0.1] rounded text-slate-300 hover:text-white"
                                >
                                  +0.1s
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setDubOffsetSecs((s) => Number((s + 0.5).toFixed(2)))
                                  }
                                  className="px-1.5 py-0.5 bg-[#0B0E14] border border-white/[0.1] rounded text-slate-300 hover:text-white"
                                >
                                  +0.5s
                                </button>
                              </div>
                            </div>
                          </div>
                        )}

                        <div className="pt-2 border-t border-white/[0.08] space-y-2">
                          <div className="flex items-center gap-1.5">
                            <select
                              value={dubLang}
                              onChange={(e) => {
                                const nextLang = e.target.value;
                                setDubLang(nextLang);
                                void handleSearchOnlineDubbing(nextLang);
                              }}
                              aria-label="Audio dubbing language"
                              className="flex-1 px-2 py-1.5 text-[11px] bg-[#0B0E14] border border-white/[0.1] rounded-lg text-slate-200"
                            >
                              {AUDIO_LANG_OPTIONS.map((opt) => (
                                <option key={opt.code} value={opt.code}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              disabled={searchingOnlineDub}
                              onClick={() => void handleSearchOnlineDubbing()}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg shrink-0"
                            >
                              <Search className="w-3 h-3" />
                              <span>{searchingOnlineDub ? '...' : 'Find'}</span>
                            </button>
                          </div>

                          {onlineDubTracks.length > 0 && (
                            <div className="max-h-28 overflow-y-auto space-y-1">
                              {onlineDubTracks.slice(0, 8).map((item) => (
                                <button
                                  key={item.id}
                                  type="button"
                                  disabled={loadingOnlineDubId === item.id}
                                  onClick={() => void handleLoadOnlineDubbing(item)}
                                  className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-left text-[11px] bg-[#0B0E14] hover:bg-white/[0.08] text-slate-300 border border-white/[0.06]"
                                >
                                  <span className="truncate">
                                    <span className="text-amber-400 font-medium mr-1">
                                      {item.languageName}
                                    </span>
                                    {item.title}
                                  </span>
                                  <span className="text-[10px] shrink-0 tabular-nums">
                                    {loadingOnlineDubId === item.id ? (
                                      <span className="text-amber-300">Loading...</span>
                                    ) : item.kind === 'torrent' ? (
                                      <span className={item.seeders > 0 ? 'text-emerald-400' : 'text-slate-500'}>
                                        {item.seeders}s
                                      </span>
                                    ) : (
                                      <span className="text-slate-400">Load</span>
                                    )}
                                  </span>
                                </button>
                              ))}
                            </div>
                          )}

                          {(dubBuffering || dubError) && (
                            <div
                              className={`text-[10px] px-2 py-1.5 rounded-lg border ${
                                dubError
                                  ? 'bg-red-500/10 border-red-500/30 text-red-300'
                                  : 'bg-amber-500/10 border-amber-500/25 text-amber-200'
                              }`}
                            >
                              {dubError ? (
                                <div className="flex items-center justify-between gap-2">
                                  <span>{dubError}</span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setDubError(null);
                                      dubLoadedSrcRef.current = '';
                                      if (activeDubTrack && dubAudioRef.current) {
                                        const target = Math.max(0, (mediaRef.current?.currentTime ?? 0) + dubOffsetSecs);
                                        const sep = activeDubTrack.src.includes('?') ? '&' : '?';
                                        const nextUrl =
                                          activeDubTrack.transcoded && target > 0.2
                                            ? `${activeDubTrack.src}${sep}t=${target.toFixed(2)}`
                                            : activeDubTrack.src;
                                        dubBaseTimeRef.current = activeDubTrack.transcoded ? target : 0;
                                        dubLastTranscodeSeekRef.current = Date.now();
                                        dubTranscodeReadyRef.current = false;
                                        dubLoadedSrcRef.current = nextUrl;
                                        setDubBuffering(true);
                                        dubAudioRef.current.src = nextUrl;
                                        dubAudioRef.current.load();
                                        void dubAudioRef.current.play().catch(() => undefined);
                                      }
                                    }}
                                    className="px-1.5 py-0.5 rounded bg-white/[0.08] text-white shrink-0"
                                  >
                                    Retry
                                  </button>
                                </div>
                              ) : (
                                'Connecting alternate audio track...'
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      const next = !ccMenuOpen;
                      setCcMenuOpen(next);
                      setDubMenuOpen(false);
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
                    <div className="absolute right-0 bottom-full mb-3 w-88 max-h-[28rem] overflow-y-auto rounded-xl bg-[#0F141E] border border-white/[0.14] shadow-2xl p-3.5 space-y-3 z-40">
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

          {isMediaTransportActive && activePreviewKind === 'video' && (
            <div className="space-y-2.5 pt-4 border-t border-white/[0.07]">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                  <Headphones className="w-3.5 h-3.5 text-amber-400" />
                  <span>Dubbing Audio & Sync</span>
                </div>
                <input
                  ref={dubUploadRef}
                  type="file"
                  accept="audio/*,.mp3,.m4a,.aac,.ogg,.opus,.wav,.flac"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) handleDubFileUpload(file);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => dubUploadRef.current?.click()}
                  className="inline-flex items-center gap-1 text-[11px] text-amber-400 hover:text-amber-300"
                >
                  <Upload className="w-3 h-3" />
                  <span>Load Audio Track</span>
                </button>
              </div>

              <select
                value={selectedDubId}
                onChange={(e) => {
                  setSelectedDubId(e.target.value);
                  setDubError(null);
                }}
                aria-label="Dubbing audio track"
                className="w-full px-3 py-2 text-xs bg-[#0B0E14] border border-white/[0.1] rounded-lg text-slate-200 focus:outline-none focus:border-amber-500"
              >
                <option value="original">Original Video Audio</option>
                {allDubTracks.map((trk) => (
                  <option key={trk.id} value={trk.id}>
                    {trk.label}
                  </option>
                ))}
              </select>

              {customDubTracks.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {customDubTracks.map((trk) => (
                    <span
                      key={trk.id}
                      className={`inline-flex items-center gap-1.5 px-2 py-1 rounded text-[11px] border ${
                        selectedDubId === trk.id
                          ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                          : 'bg-[#0B0E14] border-white/[0.08] text-slate-300'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedDubId(trk.id)}
                        className="truncate max-w-[180px]"
                      >
                        {trk.label}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemoveCustomDub(trk.id)}
                        aria-label={`Remove ${trk.label}`}
                        className="text-slate-400 hover:text-red-300"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              <div className="flex items-center gap-2">
                <input
                  type="url"
                  value={dubUrlInput}
                  onChange={(e) => setDubUrlInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleAddDubUrl();
                  }}
                  placeholder="Direct HTTPS dubbing audio URL (.mp3, .m4a, .ogg)"
                  aria-label="Direct dubbing audio URL"
                  className="flex-1 px-2.5 py-1.5 text-xs bg-[#0B0E14] border border-white/[0.1] rounded-lg text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-amber-500"
                />
                <button
                  type="button"
                  onClick={handleAddDubUrl}
                  className="px-3 py-1.5 text-xs font-medium bg-[#1A2130] hover:bg-[#232D42] text-slate-200 border border-white/[0.1] rounded-lg shrink-0"
                >
                  Add
                </button>
              </div>

              {dubError && (
                <p className="text-[11px] text-red-300">{dubError}</p>
              )}

              {activeDubTrack && (
                <div className="p-3 rounded-lg bg-[#0B0E14] border border-white/[0.07] space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-slate-400">Dubbing Volume</span>
                        <span className="font-mono text-amber-300 tabular-nums">
                          {Math.round(dubPrefs.dubVolume * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={dubPrefs.dubVolume}
                        onChange={(e) =>
                          setDubPrefs((p) => ({ ...p, dubVolume: Number(e.target.value) }))
                        }
                        aria-label="Dubbing volume"
                        className="w-full accent-amber-500 h-1 bg-slate-800 rounded cursor-pointer"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-slate-400">Original Audio Mix</span>
                        <span className="font-mono text-slate-300 tabular-nums">
                          {dubPrefs.origMixVolume === 0
                            ? 'Muted'
                            : `${Math.round(dubPrefs.origMixVolume * 100)}%`}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={dubPrefs.origMixVolume}
                        onChange={(e) =>
                          setDubPrefs((p) => ({ ...p, origMixVolume: Number(e.target.value) }))
                        }
                        aria-label="Original video audio mix"
                        className="w-full accent-amber-500 h-1 bg-slate-800 rounded cursor-pointer"
                      />
                    </div>
                  </div>

                  <div className="space-y-2 pt-2 border-t border-white/[0.06]">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-400">Dubbing Sync Offset (Video vs Audio)</span>
                      <span className="font-mono text-amber-300 tabular-nums">
                        {dubOffsetSecs > 0
                          ? `+${dubOffsetSecs}s (Audio Ahead)`
                          : dubOffsetSecs < 0
                            ? `${dubOffsetSecs}s (Audio Delayed)`
                            : '0.0s (Synced)'}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {[-2, -0.5, -0.1].map((step) => (
                        <button
                          key={step}
                          type="button"
                          onClick={() =>
                            setDubOffsetSecs((s) => Math.max(-30, Number((s + step).toFixed(2))))
                          }
                          className="px-2 py-1 text-[11px] font-mono bg-[#131823] border border-white/[0.1] rounded text-slate-300 hover:text-white"
                          title={`Delay dubbing audio by ${Math.abs(step)}s`}
                        >
                          {step}s
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => setDubOffsetSecs(0)}
                        className="px-2.5 py-1 text-[11px] font-mono bg-[#1A2130] border border-white/[0.12] rounded text-amber-300 hover:bg-[#232D42]"
                      >
                        Reset
                      </button>
                      {[0.1, 0.5, 2].map((step) => (
                        <button
                          key={step}
                          type="button"
                          onClick={() =>
                            setDubOffsetSecs((s) => Math.min(30, Number((s + step).toFixed(2))))
                          }
                          className="px-2 py-1 text-[11px] font-mono bg-[#131823] border border-white/[0.1] rounded text-slate-300 hover:text-white"
                          title={`Advance dubbing audio by ${step}s`}
                        >
                          +{step}s
                        </button>
                      ))}
                    </div>
                    <input
                      type="range"
                      min={-15}
                      max={15}
                      step={0.05}
                      value={Math.max(-15, Math.min(15, dubOffsetSecs))}
                      onChange={(e) => setDubOffsetSecs(Number(e.target.value))}
                      aria-label="Dubbing sync slider"
                      className="w-full accent-amber-500 h-1 bg-slate-800 rounded cursor-pointer"
                    />
                  </div>

                  {activeDubTrack.downloadUrl && (
                    <div className="pt-2 border-t border-white/[0.06] flex justify-end">
                      <a
                        href={activeDubTrack.downloadUrl}
                        download={activeDubTrack.label}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-medium bg-[#1A2130] hover:bg-[#232D42] text-amber-300 border border-white/[0.1] rounded-lg transition-colors"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download Audio Track</span>
                      </a>
                    </div>
                  )}
                </div>
              )}

              {nativeAudioTracks.length > 1 && (
                <div className="space-y-1.5 pt-2 border-t border-white/[0.06]">
                  <span className="block text-[11px] text-slate-400">
                    Embedded Video Audio Languages
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {nativeAudioTracks.map((nt) => (
                      <button
                        key={nt.index}
                        type="button"
                        onClick={() => handleSelectNativeAudio(nt.index)}
                        className={`px-2.5 py-1 text-[11px] rounded-lg border transition-colors ${
                          selectedDubId === 'original' && selectedNativeAudioIdx === nt.index
                            ? 'bg-amber-500/20 border-amber-500/40 text-amber-200'
                            : 'bg-[#0B0E14] border-white/[0.08] text-slate-300 hover:border-white/[0.18]'
                        }`}
                      >
                        {nt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Search & Download Alternate Audio Languages */}
              <div className="pt-2 space-y-2 border-t border-white/[0.06]">
                <div className="flex items-center gap-2">
                  <Globe className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <select
                    value={dubLang}
                    onChange={(e) => setDubLang(e.target.value)}
                    aria-label="Select audio language to download"
                    className="flex-1 px-2.5 py-1.5 text-xs bg-[#0B0E14] border border-white/[0.1] rounded-lg text-slate-200"
                  >
                    {AUDIO_LANG_OPTIONS.map((opt) => (
                      <option key={opt.code} value={opt.code}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={searchingOnlineDub}
                    onClick={() => void handleSearchOnlineDubbing()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg transition-colors shrink-0"
                  >
                    <Search className="w-3.5 h-3.5" />
                    <span>{searchingOnlineDub ? 'Searching...' : 'Find Audio'}</span>
                  </button>
                </div>

                {onlineDubTracks.length > 0 && (
                  <div className="max-h-44 overflow-y-auto space-y-1.5">
                    {onlineDubTracks.map((item) => {
                      const isLoaded = selectedDubId === item.id;
                      const isLoading = loadingOnlineDubId === item.id;
                      return (
                        <div
                          key={item.id}
                          className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs border transition-colors ${
                            isLoaded
                              ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                              : 'bg-[#0B0E14] border-white/[0.06] text-slate-300'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-medium">
                              <span className="text-amber-400 mr-1.5">{item.languageName}</span>
                              {item.title}
                            </p>
                            <p className="text-[10px] text-slate-500 tabular-nums truncate">
                              {item.sourceLabel}
                              {item.sizeBytes > 0 ? ` · ${formatBytes(item.sizeBytes)}` : ''}
                              {item.kind === 'torrent' ? ` · ${item.seeders} seeders` : ''}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={isLoading}
                              onClick={() => void handleLoadOnlineDubbing(item)}
                              className="px-2.5 py-1 text-[11px] font-semibold bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-500/35 rounded transition-colors"
                            >
                              {isLoading ? 'Loading...' : isLoaded ? 'Active' : 'Load & Sync'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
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
