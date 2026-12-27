export type MediaCategory =
  | 'movie'
  | 'series'
  | 'music'
  | 'podcast'
  | 'audiobook'
  | 'document'
  | 'software'
  | 'archive';

export type FilePreviewKind = 'video' | 'audio' | 'pdf' | 'text' | 'image' | 'binary';

export type PieceState = 'missing' | 'priority' | 'fetching' | 'verified';

export interface AudioTrack {
  id: string;
  label: string;
  language: string;
  codec: 'Dolby Digital Plus 5.1' | 'DTS-HD MA 5.1' | 'Dolby Atmos' | 'FLAC 24-bit' | 'AAC Stereo' | 'Opus';
  channels: string;
  bitrateKbps: number;
  eqPreset: 'cinema' | 'dolby' | 'dts' | 'music' | 'voice';
}

export interface SubtitleTrack {
  id: string;
  label: string;
  language: string;
  format: 'vtt' | 'srt';
  cues: SubtitleCue[];
}

export interface SubtitleCue {
  startSecs: number;
  endSecs: number;
  text: string;
}

export interface TorrentFileItem {
  path: string;
  sizeBytes: number;
  isPlayable: boolean;
  previewKind?: FilePreviewKind;
  directUrl?: string;
}

export interface TorrentProvider {
  id: string;
  name: string;
  kind: 'builtin' | 'archive' | 'torznab_rss';
  description: string;
  enabled: boolean;
  feedUrl?: string;
}

export interface MediaRelease {
  id: string;
  title: string;
  subtitle?: string;
  category: MediaCategory;
  year: number;
  durationSecs: number;
  sizeBytes: number;
  pieceLengthBytes: number;
  infoHash: string;
  magnetUri: string;
  torrentDownloadUrl?: string;
  streamUrl: string;
  coverImage: string;
  description: string;
  resolutionOrQuality: string;
  seeders: number;
  leechers: number;
  trackers: string[];
  audioTracks: AudioTrack[];
  subtitleTracks: SubtitleTrack[];
  files: TorrentFileItem[];
  sourceLabel: string;
  archiveIdentifier?: string;
  isP2PSession?: boolean;
}

export interface QueueItem {
  id: string;
  release: MediaRelease;
  status: 'streaming' | 'downloading' | 'paused' | 'seeding';
  progressPct: number;
  downloadBps: number;
  uploadBps: number;
  peers: number;
  seeders: number;
  downloadedBytes: number;
  pieceStates: PieceState[];
  seekCursorPiece: number;
  addedAt: number;
}

export type ProxyMode = 'direct' | 'wireguard' | 'socks5' | 'wireguard_socks5';

export interface PrivacySettings {
  proxyMode: ProxyMode;
  killSwitchEnabled: boolean;
  tunnelConnected: boolean;
  zeroRelayStreaming: boolean;
  wireguardEndpoint: string;
  wireguardPublicKey: string;
  wireguardCidr: string;
  socks5Host: string;
  socks5Port: number;
  socks5RemoteDns: boolean;
}

export interface RustSourceFile {
  path: string;
  language: 'rust' | 'toml';
  content: string;
  lines: number;
}
