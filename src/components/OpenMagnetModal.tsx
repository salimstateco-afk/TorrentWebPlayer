import React, { useRef, useState } from 'react';
import { FileText, Link2, Upload, X } from 'lucide-react';
import { parseMagnetUri } from '../lib/magnet';
import type {
  FilePreviewKind,
  MediaCategory,
  MediaRelease,
  TorrentFileItem,
} from '../types/torrent';

interface OpenMagnetModalProps {
  open: boolean;
  onClose: () => void;
  onLaunchRelease: (release: MediaRelease, playImmediately: boolean) => void;
}

function detectLocalPreviewKind(file: File): { kind: FilePreviewKind; category: MediaCategory } {
  const name = file.name.toLowerCase();
  if (file.type.startsWith('video/') || /\.(mp4|webm|mkv|mov|avi|m4v|ogv)$/.test(name)) {
    return { kind: 'video', category: 'movie' };
  }
  if (file.type.startsWith('audio/') || /\.(mp3|flac|ogg|opus|wav|m4a|m4b|aac)$/.test(name)) {
    return { kind: 'audio', category: 'music' };
  }
  if (file.type === 'application/pdf' || /\.pdf$/.test(name)) {
    return { kind: 'pdf', category: 'document' };
  }
  if (file.type.startsWith('image/') || /\.(jpg|jpeg|png|webp|gif|svg)$/.test(name)) {
    return { kind: 'image', category: 'document' };
  }
  if (
    file.type.startsWith('text/') ||
    /\.(txt|md|nfo|json|xml|csv|srt|vtt|log|rs|ts|toml|yml|yaml)$/.test(name)
  ) {
    return { kind: 'text', category: 'document' };
  }
  return { kind: 'binary', category: 'archive' };
}

export const OpenMagnetModal: React.FC<OpenMagnetModalProps> = ({
  open,
  onClose,
  onLaunchRelease,
}) => {
  const [magnetInput, setMagnetInput] = useState('');
  const [category, setCategory] = useState<MediaCategory>('movie');
  const [error, setError] = useState<string | null>(null);
  const [parsing, setParsing] = useState(false);
  const [connectingMagnet, setConnectingMagnet] = useState(false);
  const torrentFileRef = useRef<HTMLInputElement | null>(null);
  const anyFileRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  const handleMagnetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const parsed = parseMagnetUri(magnetInput);
    if (!parsed) {
      setError('Enter a valid magnet:?xt=urn:btih:... URI with a 32- or 40-character infohash.');
      return;
    }

    setConnectingMagnet(true);
    try {
      const p2pResp = await fetch('/api/p2p/add', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ magnetUri: magnetInput.trim(), waitMs: 3500 }),
      });

      const p2pData = p2pResp.ok
        ? ((await p2pResp.json()) as {
            snapshot?: {
              infoHash: string;
              name: string;
              metadataReady: boolean;
              pieceLength: number;
              totalSize: number;
              connectedPeers: number;
              discoveredPeers: number;
            };
            files?: TorrentFileItem[];
          })
        : null;

      const snap = p2pData?.snapshot;
      const p2pFiles = p2pData?.files && p2pData.files.length > 0 ? p2pData.files : [];
      const firstReadable = p2pFiles.find(
        (f) => f.previewKind === 'video' || f.previewKind === 'audio' || f.previewKind === 'pdf' || f.previewKind === 'text',
      );

      const release: MediaRelease = {
        id: `p2p-${(snap?.infoHash || parsed.infoHash).slice(0, 12)}-${Date.now()}`,
        title: snap?.name || parsed.displayName,
        subtitle: snap?.metadataReady
          ? `Live P2P Swarm · ${snap.connectedPeers} peer(s)`
          : `P2P DHT Discovery · ${(snap?.infoHash || parsed.infoHash).slice(0, 12)}...`,
        category,
        year: new Date().getFullYear(),
        durationSecs: 0,
        sizeBytes: snap?.totalSize || parsed.exactLengthBytes || 0,
        pieceLengthBytes: snap?.pieceLength || 262_144,
        infoHash: snap?.infoHash || parsed.infoHash,
        magnetUri: magnetInput.trim(),
        streamUrl: firstReadable?.directUrl || '',
        coverImage:
          category === 'music' || category === 'document'
            ? '/src/assets/images/cover_cosmos_soundtrack_1798397767352.jpg'
            : '/src/assets/images/poster_tears_of_steel_1798397767114.jpg',
        description: `Direct BitTorrent P2P stream via DHT, UDP/HTTP trackers, and ut_metadata for infohash ${snap?.infoHash || parsed.infoHash}.`,
        resolutionOrQuality: snap?.metadataReady ? 'Live P2P Stream' : 'Connecting Swarm...',
        seeders: Math.max(1, snap?.discoveredPeers || 0),
        leechers: 0,
        trackers: parsed.trackers,
        audioTracks:
          category === 'document' || category === 'software'
            ? []
            : [
                {
                  id: 'default-dolby',
                  label: 'Primary · Dolby Digital Plus 5.1',
                  language: 'en',
                  codec: 'Dolby Digital Plus 5.1',
                  channels: '5.1 Surround',
                  bitrateKbps: 640,
                  eqPreset: 'dolby',
                },
                {
                  id: 'default-dts',
                  label: 'Secondary · DTS-HD Master Audio',
                  language: 'en',
                  codec: 'DTS-HD MA 5.1',
                  channels: '5.1 Lossless',
                  bitrateKbps: 1536,
                  eqPreset: 'dts',
                },
              ],
        subtitleTracks: [],
        files: p2pFiles,
        sourceLabel: 'BitTorrent P2P Swarm',
        isP2PSession: true,
      };

      onLaunchRelease(release, true);
      setMagnetInput('');
      onClose();
    } catch {
      setError('Unable to initialize P2P swarm for this magnet URI.');
    } finally {
      setConnectingMagnet(false);
    }
  };

  const handleTorrentFile = async (file: File) => {
    setError(null);
    setParsing(true);
    try {
      const arrayBuffer = await file.arrayBuffer();
      const bytes = new Uint8Array(arrayBuffer);
      let binary = '';
      for (let i = 0; i < bytes.length; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      const base64 = btoa(binary);

      const [parseResp, p2pResp] = await Promise.all([
        fetch('/api/parse-torrent', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ base64 }),
        }),
        fetch('/api/p2p/add', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ base64, waitMs: 1200 }),
        }),
      ]);

      const data = await parseResp.json();
      if (!parseResp.ok) {
        setError(data.error ?? 'Failed to decode .torrent file.');
        setParsing(false);
        return;
      }

      const p2pData = p2pResp.ok
        ? ((await p2pResp.json()) as {
            snapshot?: { infoHash: string; connectedPeers: number; discoveredPeers: number };
            files?: TorrentFileItem[];
          })
        : null;

      // Route uploaded .torrent files through the live P2P + WebSeed SHA-1 verified byte-range engine
      const parsedFiles: TorrentFileItem[] = Array.isArray(data.files) ? data.files : [];
      const p2pFiles: TorrentFileItem[] = p2pData?.files ?? [];

      const mergedFiles: TorrentFileItem[] = parsedFiles.map((pf, idx) => ({
        ...pf,
        directUrl: p2pFiles[idx]?.directUrl || pf.directUrl,
      }));

      const firstStreamable = mergedFiles.find(
        (f) =>
          f.directUrl &&
          (f.previewKind === 'video' ||
            f.previewKind === 'audio' ||
            f.previewKind === 'pdf' ||
            f.previewKind === 'text'),
      );

      const release: MediaRelease = {
        id: `torrent-${data.infoHash.slice(0, 12)}-${Date.now()}`,
        title: data.name,
        subtitle: `Decoded .torrent · ${data.pieceCount} pieces · Live P2P Swarm`,
        category,
        year: new Date().getFullYear(),
        durationSecs: 0,
        sizeBytes: data.totalSize || 0,
        pieceLengthBytes: data.pieceLength || 262_144,
        infoHash: data.infoHash,
        magnetUri: data.magnetUri,
        streamUrl: firstStreamable?.directUrl || mergedFiles[0]?.directUrl || '',
        coverImage: '/src/assets/images/poster_sintel_1798397767062.jpg',
        description: `Direct BitTorrent reader for ${mergedFiles.length} file(s) from ${file.name} (SHA-1 ${data.infoHash}).`,
        resolutionOrQuality: `${mergedFiles.length} file(s) · Live P2P`,
        seeders: Math.max(1, p2pData?.snapshot?.discoveredPeers || 0),
        leechers: 0,
        trackers: data.trackers.length > 0 ? data.trackers : ['udp://tracker.opentrackr.org:1337/announce'],
        audioTracks: [
          {
            id: 'tor-dolby',
            label: 'Primary · Dolby Digital Plus 5.1',
            language: 'en',
            codec: 'Dolby Digital Plus 5.1',
            channels: '5.1 Surround',
            bitrateKbps: 640,
            eqPreset: 'dolby',
          },
        ],
        subtitleTracks: [],
        files: mergedFiles,
        sourceLabel: 'Direct .torrent P2P',
        isP2PSession: true,
      };

      onLaunchRelease(release, true);
      onClose();
    } catch {
      setError('Unable to read or decode the selected .torrent file.');
    } finally {
      setParsing(false);
    }
  };

  const handleLocalAnyFile = (file: File) => {
    const objectUrl = URL.createObjectURL(file);
    const { kind, category: inferredCat } = detectLocalPreviewKind(file);

    const release: MediaRelease = {
      id: `local-${Date.now()}`,
      title: file.name.replace(/\.[^.]+$/, ''),
      subtitle: 'Local File Reader · Direct Browser Access',
      category: inferredCat,
      year: new Date().getFullYear(),
      durationSecs: 0,
      sizeBytes: file.size,
      pieceLengthBytes: 262_144,
      infoHash: 'local-file-direct-stream',
      magnetUri: '',
      streamUrl: objectUrl,
      coverImage:
        kind === 'audio' || kind === 'text' || kind === 'pdf'
          ? '/src/assets/images/cover_cosmos_soundtrack_1798397767352.jpg'
          : '/src/assets/images/poster_big_buck_bunny_1798397766091.jpg',
      description: `Direct browser reader & playback for ${file.name}.`,
      resolutionOrQuality: `Local ${kind.toUpperCase()}`,
      seeders: 1,
      leechers: 0,
      trackers: [],
      audioTracks:
        kind === 'video' || kind === 'audio'
          ? [
              {
                id: 'local-stereo',
                label: 'Original Stream · Direct Decode',
                language: 'en',
                codec: kind === 'audio' ? 'FLAC 24-bit' : 'Dolby Digital Plus 5.1',
                channels: kind === 'audio' ? '2.0 Stereo' : '5.1 Virtualized',
                bitrateKbps: 640,
                eqPreset: kind === 'audio' ? 'music' : 'dolby',
              },
            ]
          : [],
      subtitleTracks: [],
      files: [
        {
          path: file.name,
          sizeBytes: file.size,
          isPlayable: kind === 'video' || kind === 'audio',
          previewKind: kind,
          directUrl: objectUrl,
        },
      ],
      sourceLabel: 'Local Disk',
    };

    onLaunchRelease(release, true);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75">
      <div className="w-full max-w-xl rounded-xl bg-[#131823] border border-white/[0.1] overflow-hidden">
        <div className="px-6 py-4 border-b border-white/[0.08] flex items-center justify-between">
          <h2 className="font-display text-lg font-semibold text-slate-100">
            Open Magnet Link, .torrent, or Any File
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-100 rounded-md"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-6">
          <form onSubmit={(e) => void handleMagnetSubmit(e)} className="space-y-4">
            <div className="space-y-2">
              <label htmlFor="magnet-input" className="block text-xs font-medium text-slate-300">
                Paste Any BitTorrent Magnet URI (Live P2P DHT + Trackers + ut_metadata)
              </label>
              <div className="relative">
                <Link2 className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                <textarea
                  id="magnet-input"
                  rows={2}
                  value={magnetInput}
                  onChange={(e) => setMagnetInput(e.target.value)}
                  placeholder="magnet:?xt=urn:btih:..."
                  className="w-full pl-9 pr-3 py-2.5 text-xs font-mono bg-[#0B0E14] border border-white/[0.1] rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-500"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <label htmlFor="media-cat-select" className="text-xs text-slate-400">
                  Type
                </label>
                <select
                  id="media-cat-select"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as MediaCategory)}
                  className="px-3 py-1.5 text-xs bg-[#0B0E14] border border-white/[0.1] rounded-lg text-slate-200 focus:outline-none focus:border-amber-500"
                >
                  <option value="movie">Movie</option>
                  <option value="series">Series</option>
                  <option value="music">Music</option>
                  <option value="podcast">Podcast</option>
                  <option value="audiobook">Audiobook</option>
                  <option value="document">Document / Book</option>
                  <option value="software">Software / ISO</option>
                </select>
              </div>

              <button
                type="submit"
                disabled={connectingMagnet}
                className="px-4 py-2 text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap"
              >
                {connectingMagnet ? 'Connecting to P2P Swarm...' : 'Stream Magnet P2P'}
              </button>
            </div>
          </form>

          <div className="border-t border-white/[0.08] pt-5 grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              ref={torrentFileRef}
              type="file"
              accept=".torrent"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleTorrentFile(file);
              }}
            />
            <button
              type="button"
              disabled={parsing}
              onClick={() => torrentFileRef.current?.click()}
              className="flex items-center gap-3 p-3.5 rounded-lg bg-[#0B0E14] border border-white/[0.08] hover:border-amber-500/50 text-left transition-colors"
            >
              <Upload className="w-4 h-4 text-amber-400 shrink-0" />
              <div>
                <span className="block text-xs font-semibold text-slate-200">
                  {parsing ? 'Starting P2P Swarm...' : 'Load .torrent File'}
                </span>
                <span className="block text-[11px] text-slate-400">
                  Direct P2P byte-range streaming
                </span>
              </div>
            </button>

            <input
              ref={anyFileRef}
              type="file"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleLocalAnyFile(file);
              }}
            />
            <button
              type="button"
              onClick={() => anyFileRef.current?.click()}
              className="flex items-center gap-3 p-3.5 rounded-lg bg-[#0B0E14] border border-white/[0.08] hover:border-amber-500/50 text-left transition-colors"
            >
              <FileText className="w-4 h-4 text-amber-400 shrink-0" />
              <div>
                <span className="block text-xs font-semibold text-slate-200">
                  Read / Play Any Local File
                </span>
                <span className="block text-[11px] text-slate-400">
                  Video, Audio, PDF, TXT, Images
                </span>
              </div>
            </button>
          </div>

          {error && (
            <p className="text-xs text-red-400 bg-red-950/30 border border-red-500/30 rounded-lg px-3 py-2">
              {error}
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
