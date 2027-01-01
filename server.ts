import compression from 'compression';
import express from 'express';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { buildTorrentBuffer, detectPreviewKind, parseTorrentBuffer } from './server/bencode.ts';
import { DEFAULT_PROVIDERS, OPEN_CATALOG } from './server/catalog.ts';
import {
  searchEztvSeries,
  searchNyaaRss,
  searchSolidTorrents,
  searchTorrentsCsv,
  searchYtsMovies,
} from './server/indexers.ts';
import { p2pEngine } from './server/p2pEngine.ts';
import { createWindowsDesktopZip } from './server/windowsPackage.ts';
import type {
  MediaCategory,
  MediaRelease,
  RustSourceFile,
  TorrentFileItem,
} from './src/types/torrent.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = 3000;
class LruTtlCache<T> {
  private map = new Map<string, { expiresAt: number; value: T }>();
  constructor(
    private readonly maxEntries: number,
    private readonly defaultTtlMs: number,
  ) {}

  get(key: string): T | undefined {
    const entry = this.map.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= Date.now()) {
      this.map.delete(key);
      return undefined;
    }
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T, ttlMs = this.defaultTtlMs): void {
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxEntries) {
      const oldest = this.map.keys().next().value;
      if (oldest !== undefined) this.map.delete(oldest);
    }
    this.map.set(key, { expiresAt: Date.now() + ttlMs, value });
  }
}

const searchCache = new LruTtlCache<unknown>(160, 180_000);
const releaseFilesCache = new LruTtlCache<unknown>(200, 600_000);
const subtitlesCache = new LruTtlCache<unknown>(120, 300_000);
const dubbingCache = new LruTtlCache<unknown>(120, 300_000);

function isAllowedStreamHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === 'upload.wikimedia.org' || host === 'archive.org') {
    return true;
  }
  return host.endsWith('.archive.org');
}

function isAllowedTorrentHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (isAllowedStreamHost(host)) return true;
  return [
    'itorrents.org',
    'yts.lt',
    'yts.pw',
    'yts.bz',
    'yts.mx',
    'nyaa.si',
    'eztvx.to',
    'torrents-csv.com',
  ].includes(host);
}

function inferArchiveMediaCategory(
  mediatype?: string,
  collection?: string | string[],
): MediaCategory {
  const cols = Array.isArray(collection) ? collection.join(' ') : collection ?? '';
  if (cols.includes('librivox')) return 'audiobook';
  if (mediatype === 'audio' || mediatype === 'etree') return 'music';
  if (mediatype === 'texts') return 'document';
  if (mediatype === 'software') return 'software';
  return 'movie';
}

function deterministicHash(seed: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < seed.length; i++) {
    h1 ^= seed.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= seed.charCodeAt(i) + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${part1}${part2}`.repeat(2) + part1;
}

function createSilentOrToneWav(durationSecs = 4, freqHz = 220): Buffer {
  const sampleRate = 22050;
  const numSamples = sampleRate * durationSecs;
  const dataSize = numSamples * 2;
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const envelope = Math.min(1, t * 4) * Math.min(1, (durationSecs - t) * 2);
    const sample = Math.sin(2 * Math.PI * freqHz * t) * 0.18 * envelope;
    buffer.writeInt16LE(Math.round(sample * 32767), 44 + i * 2);
  }
  return buffer;
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .trim();
}

function parseTorznabOrRssItems(xml: string, feedUrl: string): MediaRelease[] {
  const results: MediaRelease[] = [];
  const itemMatches = xml.match(/<item\b[\s\S]*?<\/item>/gi) ?? [];
  let hostLabel = 'RSS / Torznab Feed';
  try {
    hostLabel = new URL(feedUrl).hostname;
  } catch {
    hostLabel = 'Custom Feed';
  }

  for (const block of itemMatches.slice(0, 12)) {
    const titleMatch = block.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const linkMatch = block.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
    const descMatch = block.match(/<description[^>]*>([\s\S]*?)<\/description>/i);
    const enclosureMatch = block.match(/<enclosure\b([^>]*)>/i);
    const magnetAttr = block.match(/name=["']magneturl["']\s+value=["']([^"']+)["']/i);
    const seedersAttr = block.match(/name=["']seeders["']\s+value=["'](\d+)["']/i);
    const sizeAttr = block.match(/name=["']size["']\s+value=["'](\d+)["']/i);

    const title = titleMatch ? decodeXmlEntities(titleMatch[1]) : 'Untitled Feed Release';
    let enclosureUrl = '';
    let enclosureSize = 0;
    if (enclosureMatch?.[1]) {
      const u = enclosureMatch[1].match(/url=["']([^"']+)["']/i);
      const l = enclosureMatch[1].match(/length=["'](\d+)["']/i);
      if (u?.[1]) enclosureUrl = decodeXmlEntities(u[1]);
      if (l?.[1]) enclosureSize = Number(l[1]) || 0;
    }

    const linkUrl = linkMatch ? decodeXmlEntities(linkMatch[1]) : '';
    const magnetUri = magnetAttr?.[1]
      ? decodeXmlEntities(magnetAttr[1])
      : linkUrl.startsWith('magnet:')
        ? linkUrl
        : `magnet:?xt=urn:btih:${deterministicHash(title + feedUrl)}&dn=${encodeURIComponent(title)}`;

    const torrentUrl = enclosureUrl.endsWith('.torrent')
      ? enclosureUrl
      : linkUrl.endsWith('.torrent')
        ? linkUrl
        : undefined;

    const hashMatch = magnetUri.match(/urn:btih:([a-fA-F0-9]{40}|[a-zA-Z2-7]{32})/);
    const infoHash = hashMatch?.[1]?.toLowerCase() ?? deterministicHash(title + feedUrl);
    const sizeBytes = Number(sizeAttr?.[1]) || enclosureSize || 256_000_000;
    const seeders = Number(seedersAttr?.[1]) || 42;
    const cleanDesc = descMatch
      ? decodeXmlEntities(descMatch[1]).replace(/<[^>]+>/g, '').slice(0, 220)
      : `Indexed directly from ${hostLabel}.`;

    results.push({
      id: `rss-${infoHash.slice(0, 12)}`,
      title: title.slice(0, 96),
      subtitle: `${hostLabel} · RSS / Torznab`,
      category: 'archive',
      year: new Date().getFullYear(),
      durationSecs: 600,
      sizeBytes,
      pieceLengthBytes: 262_144,
      infoHash,
      magnetUri,
      torrentDownloadUrl: torrentUrl,
      streamUrl:
        enclosureUrl && !enclosureUrl.endsWith('.torrent')
          ? enclosureUrl
          : `/api/fallback-audio/${infoHash}`,
      coverImage: '/src/assets/images/poster_tears_of_steel_1798397767114.jpg',
      description: cleanDesc,
      resolutionOrQuality: 'RSS / Torznab · Direct Magnet',
      seeders,
      leechers: 4,
      trackers: ['wss://tracker.openwebtorrent.com'],
      audioTracks: [
        {
          id: `${infoHash}-aac`,
          label: 'Primary Audio Stream',
          language: 'en',
          codec: 'AAC Stereo',
          channels: '2.0 Stereo',
          bitrateKbps: 256,
          eqPreset: 'cinema',
        },
      ],
      subtitleTracks: [],
      files: [
        {
          path: `${title.replace(/[^\w.-]+/g, '_')}.torrent`,
          sizeBytes,
          isPlayable: true,
          previewKind: detectPreviewKind(enclosureUrl || title),
          directUrl: enclosureUrl || undefined,
        },
      ],
      sourceLabel: hostLabel,
      isP2PSession: true,
    });
  }

  return results;
}

async function createApp() {
  const app = express();
  app.use(express.json({ limit: '12mb' }));

  // Full streaming gzip compression for HTML, JS, TSX, CSS, JSON, SVG, manifest
  // (skips binary audio/video streams and ZIP downloads so streaming has zero buffering)
  app.use(
    compression({
      level: 6,
      threshold: 1024,
      filter: (req, res) => {
        if (
          req.path.startsWith('/api/p2p/stream') ||
          req.path.startsWith('/api/p2p/audio') ||
          req.path.startsWith('/api/p2p/transcode') ||
          req.path.startsWith('/api/stream') ||
          req.path.startsWith('/api/download/')
        ) {
          return false;
        }
        return compression.filter(req, res);
      },
    }),
  );

  app.get('/api/providers', (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({ providers: DEFAULT_PROVIDERS });
  });

  app.get('/api/catalog', (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({ items: OPEN_CATALOG });
  });

  // --- REAL BITTORRENT P2P DIRECT READING & STREAMING ENDPOINTS ---
  app.post('/api/p2p/add', async (req, res) => {
    const magnetUri = typeof req.body?.magnetUri === 'string' ? req.body.magnetUri.trim() : '';
    const base64 = typeof req.body?.base64 === 'string' ? req.body.base64.trim() : '';
    const rawTorrentUrl = typeof req.body?.torrentUrl === 'string' ? req.body.torrentUrl.trim() : '';
    const waitMs = typeof req.body?.waitMs === 'number' ? req.body.waitMs : 5500;

    let safeTorrentUrl: string | undefined;
    if (rawTorrentUrl) {
      try {
        const u = new URL(rawTorrentUrl);
        if (u.protocol === 'https:' && isAllowedTorrentHost(u.hostname)) {
          safeTorrentUrl = u.toString();
        }
      } catch {
        // Ignore malformed torrentUrl
      }
    }

    try {
      const session = base64
        ? p2pEngine.addTorrentBuffer(Buffer.from(base64, 'base64'))
        : p2pEngine.addMagnet(magnetUri, safeTorrentUrl);

      await session.waitForMetadata(Math.min(10_000, Math.max(500, waitMs)));
      const snapshot = session.getSnapshot();
      res.json({
        snapshot,
        files: snapshot.files.map((f) => ({
          path: f.path,
          sizeBytes: f.sizeBytes,
          isPlayable: f.isPlayable,
          previewKind: f.previewKind,
          directUrl:
            f.previewKind === 'video' || f.previewKind === 'audio'
              ? `/api/p2p/stream/${snapshot.infoHash}/${f.index}`
              : `/api/p2p/read/${snapshot.infoHash}/${f.index}`,
        })),
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to initialize P2P torrent session',
      });
    }
  });

  app.get('/api/p2p/status/:infoHash', (req, res) => {
    const session = p2pEngine.getSession(req.params.infoHash);
    if (!session) {
      res.status(404).json({ error: 'P2P session not active', code: 'SESSION_MISSING' });
      return;
    }
    const snapshot = session.getSnapshot();
    res.json({
      snapshot,
      files: snapshot.files.map((f) => ({
        path: f.path,
        sizeBytes: f.sizeBytes,
        isPlayable: f.isPlayable,
        previewKind: f.previewKind,
        directUrl:
          f.previewKind === 'video' || f.previewKind === 'audio'
            ? `/api/p2p/stream/${snapshot.infoHash}/${f.index}`
            : `/api/p2p/read/${snapshot.infoHash}/${f.index}`,
      })),
    });
  });

  app.get('/api/p2p/stream/:infoHash/:fileIndex', async (req, res) => {
    const session = p2pEngine.getSession(req.params.infoHash);
    if (!session) {
      res.status(404).json({ error: 'P2P session not active', code: 'SESSION_MISSING' });
      return;
    }
    if (!session.metadataReady) {
      await session.waitForMetadata(12_000);
      if (res.writableEnded || res.destroyed) return;
      if (!session.metadataReady) {
        res.status(504).json({
          error: 'Torrent metadata timed out waiting for peers',
          code: 'METADATA_TIMEOUT',
        });
        return;
      }
    }

    const fileIdx = Number(req.params.fileIndex);
    const file = session.files[fileIdx];
    if (!file) {
      res.status(404).json({ error: 'File index not found in torrent' });
      return;
    }

    const total = file.sizeBytes;
    const range = req.headers.range;
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Cache-Control', 'private, max-age=120');
    res.setHeader('X-Accel-Buffering', 'no');

    if (req.query.download === '1') {
      const fileName = path.basename(file.path) || 'torrent-file';
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    }

    let start = 0;
    let end = total - 1;

    if (range) {
      const [sRaw, eRaw] = range.replace(/bytes=/, '').split('-');
      start = sRaw ? parseInt(sRaw, 10) : 0;
      const isUnboundedInternal = req.query.full === '1';
      const isLowBandwidth = req.query.low === '1';
      const defaultChunkBytes = isLowBandwidth ? 2_097_152 : 8_388_608;
      end = eRaw
        ? Math.min(parseInt(eRaw, 10), total - 1)
        : isUnboundedInternal
          ? total - 1
          : Math.min(start + defaultChunkBytes - 1, total - 1);
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= total) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
      res.setHeader('Content-Length', end - start + 1);
    } else {
      res.status(200);
      res.setHeader('Content-Length', total);
    }

    try {
      const stream = session.createByteStream(fileIdx, start, end);
      res.on('close', () => {
        if (!res.writableEnded) {
          stream.destroy();
        }
      });
      stream.on('error', (err) => {
        if (!res.headersSent) {
          res.status(504).json({
            error: err instanceof Error ? err.message : 'Swarm piece timeout',
            code: 'PIECE_TIMEOUT',
          });
        } else {
          res.destroy();
        }
      });
      res.socket?.setNoDelay(true);
      res.flushHeaders();
      stream.pipe(res);
    } catch {
      if (!res.headersSent) res.status(500).end();
      else res.destroy();
    }
  });

  app.get('/api/p2p/read/:infoHash/:fileIndex', async (req, res) => {
    const session = p2pEngine.getSession(req.params.infoHash);
    if (!session) {
      res.status(404).json({ error: 'P2P session not active', code: 'SESSION_MISSING' });
      return;
    }
    if (!session.metadataReady) {
      await session.waitForMetadata(12_000);
      if (res.writableEnded || res.destroyed) return;
      if (!session.metadataReady) {
        res.status(504).json({
          error: 'Torrent metadata timed out waiting for peers',
          code: 'METADATA_TIMEOUT',
        });
        return;
      }
    }

    const fileIdx = Number(req.params.fileIndex);
    const file = session.files[fileIdx];
    if (!file) {
      res.status(404).json({ error: 'File index not found' });
      return;
    }

    const mode = typeof req.query.mode === 'string' ? req.query.mode : 'full';
    const maxBytes = mode === 'hex' ? 2048 : Math.min(file.sizeBytes, 8 * 1024 * 1024);

    try {
      const buf = await session.readByteRange(fileIdx, 0, maxBytes - 1);
      if (mode === 'hex') {
        const lines: string[] = [];
        for (let offset = 0; offset < buf.length; offset += 16) {
          const row = buf.subarray(offset, offset + 16);
          const hexCols = Array.from(row)
            .map((b) => b.toString(16).padStart(2, '0'))
            .join(' ')
            .padEnd(47, ' ');
          const ascii = Array.from(row)
            .map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.'))
            .join('');
          lines.push(`${offset.toString(16).padStart(8, '0')}  ${hexCols}  |${ascii}|`);
        }
        res.type('text/plain').send(lines.join('\n'));
        return;
      }

      res.setHeader('Content-Type', file.mimeType);
      res.setHeader('Content-Disposition', 'inline');
      res.send(buf);
    } catch (err) {
      res.status(504).json({
        error: err instanceof Error ? err.message : 'Timed out reading bytes from P2P peers',
      });
    }
  });

  app.post('/api/p2p/seek/:infoHash', (req, res) => {
    const session = p2pEngine.getSession(req.params.infoHash);
    if (!session) {
      res.status(404).json({ error: 'P2P session not active' });
      return;
    }
    const ratio = typeof req.body?.ratio === 'number' ? req.body.ratio : 0;
    session.seekToRatio(ratio);
    res.json({ snapshot: session.getSnapshot() });
  });

  app.get('/api/p2p/audio-tracks/:infoHash/:fileIndex', async (req, res) => {
    const session = p2pEngine.getSession(req.params.infoHash);
    if (!session) {
      res.status(404).json({ error: 'P2P session not active', code: 'SESSION_MISSING' });
      return;
    }
    if (!session.metadataReady) {
      await session.waitForMetadata(12_000);
      if (res.writableEnded || res.destroyed) return;
      if (!session.metadataReady) {
        res.status(504).json({ error: 'Torrent metadata timed out waiting for peers', code: 'METADATA_TIMEOUT' });
        return;
      }
    }

    const fileIdx = Number(req.params.fileIndex);
    const file = Number.isInteger(fileIdx) && fileIdx >= 0 ? session.files[fileIdx] : undefined;
    if (!file) {
      res.status(404).json({ error: 'File index not found' });
      return;
    }

    const sourceUrl = `http://127.0.0.1:${PORT}/api/p2p/stream/${session.infoHash}/${fileIdx}?full=1`;
    const args = [
      '-v', 'error',
      '-probesize', '3000000',
      '-analyzeduration', '3000000',
      '-rw_timeout', '8000000',
      '-select_streams', 'a',
      '-show_entries', 'stream=index,codec_name,channels:stream_tags=language,title',
      '-of', 'json',
      sourceUrl,
    ];

    const proc = spawn('ffprobe', args, { stdio: ['ignore', 'pipe', 'ignore'] });
    let stdout = '';
    const killTimer = setTimeout(() => {
      if (!proc.killed) proc.kill('SIGKILL');
    }, 9000);

    res.on('close', () => {
      clearTimeout(killTimer);
      if (!proc.killed) proc.kill('SIGKILL');
    });

    proc.stdout.on('data', (chunk: Buffer) => {
      if (stdout.length < 131_072) stdout += chunk.toString('utf8');
    });

    proc.on('error', () => {
      clearTimeout(killTimer);
      if (!res.headersSent) res.json({ tracks: [] });
    });

    proc.on('close', () => {
      clearTimeout(killTimer);
      if (res.headersSent) return;
      try {
        const parsed = JSON.parse(stdout) as {
          streams?: Array<{
            index?: number;
            codec_name?: string;
            channels?: number;
            tags?: { language?: string; title?: string };
          }>;
        };
        const tracks = (parsed.streams ?? []).map((s, audioIdx) => ({
          index: audioIdx,
          codec: s.codec_name || 'audio',
          channels: s.channels || 2,
          language: (s.tags?.language || 'und').toLowerCase(),
          title: s.tags?.title || '',
        }));
        res.json({ tracks });
      } catch {
        res.json({ tracks: [] });
      }
    });
  });

  app.get('/api/p2p/audio/:infoHash/:fileIndex', async (req, res) => {
    const session = p2pEngine.getSession(req.params.infoHash);
    if (!session) {
      res.status(404).json({ error: 'P2P session not active', code: 'SESSION_MISSING' });
      return;
    }
    if (!session.metadataReady) {
      await session.waitForMetadata(12_000);
      if (res.writableEnded || res.destroyed) return;
      if (!session.metadataReady) {
        res.status(504).json({ error: 'Torrent metadata timed out waiting for peers', code: 'METADATA_TIMEOUT' });
        return;
      }
    }

    const fileIdx = Number(req.params.fileIndex);
    const file = Number.isInteger(fileIdx) && fileIdx >= 0 ? session.files[fileIdx] : undefined;
    if (!file) {
      res.status(404).json({ error: 'File index not found' });
      return;
    }

    const rawStart = Number(req.query.t);
    const startSec = Number.isFinite(rawStart) && rawStart > 0 ? Math.min(86_400, rawStart) : 0;
    const rawTrack = Number(req.query.a);
    const audioTrackIdx = Number.isInteger(rawTrack) && rawTrack >= 0 && rawTrack <= 32 ? rawTrack : 0;
    const sourceUrl = `http://127.0.0.1:${PORT}/api/p2p/stream/${session.infoHash}/${fileIdx}?full=1`;

    const baseName = path.basename(file.path, path.extname(file.path)) || 'dubbing-audio';
    const isDownload = req.query.download === '1';

    let closed = false;
    let activeProc: ReturnType<typeof spawn> | null = null;
    res.on('close', () => {
      closed = true;
      if (activeProc && !activeProc.killed) {
        activeProc.kill('SIGKILL');
      }
    });

    const rawQuality = typeof req.query.q === 'string' ? req.query.q.toLowerCase() : 'auto';
    const audioBitrate =
      rawQuality === 'low'
        ? '48k'
        : rawQuality === 'saver'
          ? '64k'
          : rawQuality === 'fhd' || rawQuality === 'qhd' || rawQuality === 'uhd' || rawQuality === 'original'
            ? '192k'
            : '128k';
    const audioChannels = rawQuality === 'low' ? '1' : '2';
    const audioSampleRate = rawQuality === 'low' ? '22050' : '44100';

    const runTranscode = (trackIdx: number, allowFallbackToZero: boolean) => {
      const args = [
        '-hide_banner',
        '-loglevel', 'error',
        '-rw_timeout', '20000000',
        ...(startSec > 0.2 ? ['-ss', startSec.toFixed(2)] : []),
        '-probesize', '2000000',
        '-analyzeduration', '2000000',
        '-i', sourceUrl,
        '-map', `0:a:${trackIdx}`,
        '-vn',
        '-sn',
        '-dn',
        '-c:a', 'libmp3lame',
        '-b:a', audioBitrate,
        '-ac', audioChannels,
        '-ar', audioSampleRate,
        '-write_xing', '0',
        '-id3v2_version', '0',
        '-flush_packets', '1',
        '-f', 'mp3',
        'pipe:1',
      ];

      const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
      activeProc = proc;
      let sentBytes = false;
      let stderrBuf = '';

      proc.stderr.on('data', (chunk: Buffer) => {
        if (stderrBuf.length < 2048) stderrBuf += chunk.toString('utf8');
      });

      proc.stdout.on('data', (chunk: Buffer) => {
        if (closed || chunk.length === 0) return;
        if (!sentBytes) {
          sentBytes = true;
          res.setHeader('Content-Type', 'audio/mpeg');
          res.setHeader('Cache-Control', 'no-store');
          res.setHeader('Accept-Ranges', 'none');
          res.setHeader('X-Accel-Buffering', 'no');
          if (isDownload) {
            res.setHeader('Content-Disposition', `attachment; filename="${baseName}.mp3"`);
          }
          res.flushHeaders();
        }
        if (!res.writableEnded && !res.destroyed) {
          if (!res.write(chunk)) {
            proc.stdout.pause();
            res.once('drain', () => {
              if (!closed && proc.stdout && !proc.killed) proc.stdout.resume();
            });
          }
        }
      });

      proc.on('error', () => {
        if (closed) return;
        if (!res.headersSent) {
          res.status(500).json({ error: 'Audio transcoder unavailable' });
        } else {
          res.destroy();
        }
      });

      proc.on('close', () => {
        if (closed) return;
        if (sentBytes) {
          if (!res.writableEnded) res.end();
          return;
        }
        if (allowFallbackToZero && trackIdx > 0) {
          runTranscode(0, false);
          return;
        }
        if (!res.headersSent) {
          const msg = stderrBuf.includes('matches no streams')
            ? 'No playable audio stream found inside this file.'
            : 'Unable to extract audio stream from this torrent.';
          res.status(422).json({ error: msg, code: 'NO_AUDIO_STREAM' });
        } else if (!res.writableEnded) {
          res.end();
        }
      });
    };

    runTranscode(audioTrackIdx, audioTrackIdx > 0);
  });

  // Live H.264 + AAC fragmented-MP4 transmux/transcode for non-browser codecs (MKV/AVI/HEVC/x265/10-bit/AC-3/DTS)
  app.get('/api/p2p/transcode/:infoHash/:fileIndex', async (req, res) => {
    const session = p2pEngine.getSession(req.params.infoHash);
    if (!session) {
      res.status(404).json({ error: 'P2P session not active', code: 'SESSION_MISSING' });
      return;
    }
    if (!session.metadataReady) {
      await session.waitForMetadata(12_000);
      if (res.writableEnded || res.destroyed) return;
      if (!session.metadataReady) {
        res.status(504).json({ error: 'Torrent metadata timed out waiting for peers', code: 'METADATA_TIMEOUT' });
        return;
      }
    }

    const fileIdx = Number(req.params.fileIndex);
    const file = Number.isInteger(fileIdx) && fileIdx >= 0 ? session.files[fileIdx] : undefined;
    if (!file) {
      res.status(404).json({ error: 'File index not found' });
      return;
    }

    const rawStart = Number(req.query.t);
    const startSec = Number.isFinite(rawStart) && rawStart > 0 ? Math.min(86_400, rawStart) : 0;
    const sourceUrl = `http://127.0.0.1:${PORT}/api/p2p/stream/${session.infoHash}/${fileIdx}?full=1`;

    let closed = false;
    let activeProc: ReturnType<typeof spawn> | null = null;
    res.on('close', () => {
      closed = true;
      if (activeProc && !activeProc.killed) {
        activeProc.kill('SIGKILL');
      }
    });

    const rawQuality = typeof req.query.q === 'string' ? req.query.q.toLowerCase() : 'auto';
    const qualityProfile =
      rawQuality === 'low' ||
      rawQuality === 'saver' ||
      rawQuality === 'hd' ||
      rawQuality === 'fhd' ||
      rawQuality === 'qhd' ||
      rawQuality === 'uhd' ||
      rawQuality === 'original'
        ? rawQuality
        : 'auto';
    // Skip ffprobe on Data Saver modes (low/saver) so playback starts up to 4s faster
    const forceReencode = qualityProfile === 'low' || qualityProfile === 'saver';

    const profileConfig =
      qualityProfile === 'low'
        ? {
            videoArgs: [
              '-c:v', 'libx264',
              '-preset', 'ultrafast',
              '-tune', 'zerolatency',
              '-b:v', '280k',
              '-maxrate', '360k',
              '-bufsize', '720k',
              '-pix_fmt', 'yuv420p',
              '-vf', "scale='min(640,iw)':-2",
              '-g', '48',
              '-sc_threshold', '0',
            ],
            audioArgs: ['-c:a', 'aac', '-b:a', '48k', '-ac', '1', '-ar', '22050'],
          }
        : qualityProfile === 'saver'
          ? {
              videoArgs: [
                '-c:v', 'libx264',
                '-preset', 'ultrafast',
                '-tune', 'zerolatency',
                '-b:v', '550k',
                '-maxrate', '700k',
                '-bufsize', '1400k',
                '-pix_fmt', 'yuv420p',
                '-vf', "scale='min(854,iw)':-2",
                '-g', '48',
                '-sc_threshold', '0',
              ],
              audioArgs: ['-c:a', 'aac', '-b:a', '64k', '-ac', '2', '-ar', '44100'],
            }
          : qualityProfile === 'fhd'
            ? {
                videoArgs: [
                  '-c:v', 'libx264',
                  '-preset', 'ultrafast',
                  '-tune', 'zerolatency',
                  '-crf', '21',
                  '-maxrate', '4500k',
                  '-bufsize', '9000k',
                  '-pix_fmt', 'yuv420p',
                  '-vf', "scale='min(1920,iw)':-2",
                  '-g', '48',
                ],
                audioArgs: ['-c:a', 'aac', '-b:a', '160k', '-ac', '2', '-ar', '48000'],
              }
            : qualityProfile === 'qhd'
              ? {
                  videoArgs: [
                    '-c:v', 'libx264',
                    '-preset', 'ultrafast',
                    '-tune', 'zerolatency',
                    '-crf', '20',
                    '-maxrate', '8000k',
                    '-bufsize', '16000k',
                    '-pix_fmt', 'yuv420p',
                    '-vf', "scale='min(2560,iw)':-2",
                    '-g', '48',
                  ],
                  audioArgs: ['-c:a', 'aac', '-b:a', '192k', '-ac', '2', '-ar', '48000'],
                }
              : qualityProfile === 'uhd'
                ? {
                    videoArgs: [
                      '-c:v', 'libx264',
                      '-preset', 'ultrafast',
                      '-tune', 'zerolatency',
                      '-crf', '19',
                      '-maxrate', '16000k',
                      '-bufsize', '32000k',
                      '-pix_fmt', 'yuv420p',
                      '-vf', "scale='min(3840,iw)':-2",
                      '-g', '48',
                    ],
                    audioArgs: ['-c:a', 'aac', '-b:a', '256k', '-ac', '2', '-ar', '48000'],
                  }
                : qualityProfile === 'original'
                  ? {
                      videoArgs: [
                        '-c:v', 'libx264',
                        '-preset', 'ultrafast',
                        '-tune', 'zerolatency',
                        '-crf', '18',
                        '-pix_fmt', 'yuv420p',
                        '-g', '48',
                      ],
                      audioArgs: ['-c:a', 'aac', '-b:a', '256k', '-ac', '2', '-ar', '48000'],
                    }
                  : {
                      videoArgs: [
                        '-c:v', 'libx264',
                        '-preset', 'ultrafast',
                        '-tune', 'zerolatency',
                        '-crf', '24',
                        '-maxrate', '1800k',
                        '-bufsize', '3600k',
                        '-pix_fmt', 'yuv420p',
                        '-vf', "scale='min(1280,iw)':-2",
                        '-g', '48',
                      ],
                      audioArgs: ['-c:a', 'aac', '-b:a', '96k', '-ac', '2', '-ar', '44100'],
                    };

    // Quick video codec probe so H.264 yuv420p sources remux with zero video CPU cost on auto/hd
    const canCopyVideo = forceReencode
      ? false
      : await new Promise<boolean>((resolve) => {
          const probeArgs = [
            '-v', 'error',
            '-probesize', '2000000',
            '-analyzeduration', '2000000',
            '-rw_timeout', '4000000',
            '-select_streams', 'v:0',
            '-show_entries', 'stream=codec_name,pix_fmt',
            '-of', 'json',
            sourceUrl,
          ];
          const probeProc = spawn('ffprobe', probeArgs, { stdio: ['ignore', 'pipe', 'ignore'] });
          activeProc = probeProc;
          let out = '';
          const timer = setTimeout(() => {
            if (!probeProc.killed) probeProc.kill('SIGKILL');
            resolve(false);
          }, 3000);
          probeProc.stdout.on('data', (c: Buffer) => {
            if (out.length < 16_384) out += c.toString('utf8');
          });
          probeProc.on('error', () => {
            clearTimeout(timer);
            resolve(false);
          });
          probeProc.on('close', () => {
            clearTimeout(timer);
            try {
              const parsed = JSON.parse(out) as {
                streams?: Array<{ codec_name?: string; pix_fmt?: string }>;
              };
              const v = parsed.streams?.[0];
              resolve(v?.codec_name === 'h264' && v?.pix_fmt === 'yuv420p');
            } catch {
              resolve(false);
            }
          });
        });

    if (closed) return;

    const runFfmpeg = (copyVideo: boolean, allowFallbackReencode: boolean) => {
      const args = [
        '-hide_banner',
        '-loglevel', 'error',
        '-rw_timeout', '20000000',
        ...(startSec > 0.2 ? ['-ss', startSec.toFixed(2)] : []),
        '-probesize', '2000000',
        '-analyzeduration', '2000000',
        '-i', sourceUrl,
        '-map', '0:v:0',
        '-map', '0:a:0?',
        ...(copyVideo ? ['-c:v', 'copy'] : profileConfig.videoArgs),
        ...profileConfig.audioArgs,
        '-sn',
        '-dn',
        '-muxdelay', '0',
        '-muxpreload', '0',
        '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
        '-flush_packets', '1',
        '-f', 'mp4',
        'pipe:1',
      ];

      const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
      activeProc = proc;
      let sentBytes = false;
      let stderrBuf = '';

      proc.stderr.on('data', (chunk: Buffer) => {
        if (stderrBuf.length < 2048) stderrBuf += chunk.toString('utf8');
      });

      proc.stdout.on('data', (chunk: Buffer) => {
        if (closed || chunk.length === 0) return;
        if (!sentBytes) {
          sentBytes = true;
          res.setHeader('Content-Type', 'video/mp4');
          res.setHeader('Cache-Control', 'no-store');
          res.setHeader('Accept-Ranges', 'none');
          res.setHeader('X-Accel-Buffering', 'no');
          res.socket?.setNoDelay(true);
          res.flushHeaders();
        }
        if (!res.writableEnded && !res.destroyed) {
          if (!res.write(chunk)) {
            proc.stdout.pause();
            res.once('drain', () => {
              if (!closed && proc.stdout && !proc.killed) proc.stdout.resume();
            });
          }
        }
      });

      proc.on('error', () => {
        if (closed) return;
        if (!res.headersSent) {
          res.status(500).json({ error: 'Video transcoder unavailable' });
        } else {
          res.destroy();
        }
      });

      proc.on('close', () => {
        if (closed) return;
        if (sentBytes) {
          if (!res.writableEnded) res.end();
          return;
        }
        if (allowFallbackReencode && copyVideo) {
          runFfmpeg(false, false);
          return;
        }
        if (!res.headersSent) {
          res.status(422).json({
            error: stderrBuf.includes('matches no streams')
              ? 'No playable video stream found inside this file.'
              : 'Unable to transcode this media stream.',
            code: 'TRANSCODE_FAILED',
          });
        } else if (!res.writableEnded) {
          res.end();
        }
      });
    };

    runFfmpeg(canCopyVideo, canCopyVideo);
  });

  app.delete('/api/p2p/:infoHash', (req, res) => {
    p2pEngine.removeSession(req.params.infoHash);
    res.json({ ok: true });
  });

  // --- DOWNLOADABLE WINDOWS DESKTOP APP PACKAGE (.zip) ---
  app.get('/api/download/windows', (req, res) => {
    const protoHeader = req.headers['x-forwarded-proto'];
    const proto = typeof protoHeader === 'string' && protoHeader.split(',')[0].trim() === 'https'
      ? 'https'
      : req.protocol || 'http';
    const hostHeader = req.headers['x-forwarded-host'] || req.headers.host;
    const host = typeof hostHeader === 'string' ? hostHeader.split(',')[0].trim() : `127.0.0.1:${PORT}`;
    const detectedOrigin = `${proto}://${host}`;
    const appUrl =
      typeof process.env.APP_URL === 'string' && process.env.APP_URL.startsWith('http')
        ? process.env.APP_URL
        : detectedOrigin;

    try {
      const zipBuffer = createWindowsDesktopZip(appUrl);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="TorrentWebPlayer-Windows.zip"');
      res.setHeader('Content-Transfer-Encoding', 'binary');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Length', zipBuffer.length);
      res.setHeader('Cache-Control', 'no-store');
      res.end(zipBuffer);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to generate Windows package',
      });
    }
  });

  // --- ONLINE SUBTITLES SEARCH & DECODER (OPENSUBTITLES REST) ---
  app.get('/api/subtitles/search', async (req, res) => {
    const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const lang = typeof req.query.lang === 'string' ? req.query.lang.trim().toLowerCase() : 'all';
    if (!rawQuery) {
      res.json({ subtitles: [] });
      return;
    }

    const subCacheKey = `${rawQuery.toLowerCase()}|${lang}`;
    const cachedSubs = subtitlesCache.get(subCacheKey);
    if (cachedSubs) {
      res.setHeader('Cache-Control', 'private, max-age=60');
      res.json(cachedSubs);
      return;
    }

    const cleanQuery = rawQuery
      .replace(/\[[^\]]+\]/g, ' ')
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\b(1080p|720p|2160p|4k|bluray|brrip|webrip|web-dl|hdtv|x264|x265|hevc|aac5?\.?1?|yts|eztv|rarbg|mp4|mkv|avi)\b/gi, ' ')
      .replace(/[._]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80);

    const langsToQuery = lang === 'all' || !lang ? ['ara', 'eng', 'fre'] : [lang];

    try {
      const batches = await Promise.all(
        langsToQuery.map(async (subLang) => {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 4500);
          try {
            const url = `https://rest.opensubtitles.org/search/query-${encodeURIComponent(cleanQuery || rawQuery)}/sublanguageid-${encodeURIComponent(subLang)}`;
            const resp = await fetch(url, {
              headers: {
                'User-Agent': 'TemporaryUserAgent',
                'X-User-Agent': 'TemporaryUserAgent',
              },
              signal: controller.signal,
            });
            clearTimeout(timer);
            if (!resp.ok) return [];
            const data = (await resp.json()) as Array<{
              IDSubtitleFile?: string;
              SubFileName?: string;
              LanguageName?: string;
              SubLanguageID?: string;
              SubFormat?: string;
              SubDownloadsCnt?: string;
              SubEncoding?: string;
              SubDownloadLink?: string;
            }>;
            if (!Array.isArray(data)) return [];
            return data
              .filter(
                (item) =>
                  item.SubDownloadLink &&
                  (!item.SubFormat || /^(srt|vtt|sub)$/i.test(item.SubFormat)),
              )
              .slice(0, 8)
              .map((item) => ({
                id: item.IDSubtitleFile || item.SubDownloadLink || Math.random().toString(36).slice(2),
                fileName: item.SubFileName || 'Subtitle.srt',
                languageName: item.LanguageName || subLang.toUpperCase(),
                langCode: item.SubLanguageID || subLang,
                format: (item.SubFormat || 'srt').toLowerCase(),
                downloadsCount: Number(item.SubDownloadsCnt) || 0,
                encoding: item.SubEncoding || '',
                downloadUrl: item.SubDownloadLink || '',
              }));
          } catch {
            clearTimeout(timer);
            return [];
          }
        }),
      );

      const merged = batches.flat().sort((a, b) => b.downloadsCount - a.downloadsCount);
      const payload = { subtitles: merged.slice(0, 24) };
      if (merged.length > 0) {
        subtitlesCache.set(subCacheKey, payload);
      }
      res.json(payload);
    } catch {
      res.json({ subtitles: [] });
    }
  });

  app.get('/api/subtitles/fetch', async (req, res) => {
    const targetUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const langCode = typeof req.query.lang === 'string' ? req.query.lang.trim().toLowerCase() : '';
    const encodingHint = typeof req.query.encoding === 'string' ? req.query.encoding.trim().toLowerCase() : '';

    let parsed: URL;
    try {
      parsed = new URL(targetUrl);
    } catch {
      res.status(400).json({ error: 'Invalid subtitle URL' });
      return;
    }

    if (
      parsed.protocol !== 'https:' ||
      !['dl.opensubtitles.org', 'rest.opensubtitles.org'].includes(parsed.hostname.toLowerCase())
    ) {
      res.status(403).json({ error: 'Subtitle host is not allowlisted' });
      return;
    }

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5500);
      const upstream = await fetch(parsed.toString(), {
        headers: { 'User-Agent': 'TemporaryUserAgent' },
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (!upstream.ok) {
        res.status(upstream.status).json({ error: 'Failed to fetch subtitle payload' });
        return;
      }

      const compressed = Buffer.from(await upstream.arrayBuffer());
      const raw =
        compressed.length >= 2 && compressed[0] === 0x1f && compressed[1] === 0x8b
          ? gunzipSync(compressed)
          : compressed;

      let decoded = raw.toString('utf8');
      if (encodingHint.includes('1256') || (decoded.includes('\uFFFD') && langCode.startsWith('ar'))) {
        decoded = new TextDecoder('windows-1256').decode(raw);
      } else if (decoded.includes('\uFFFD')) {
        decoded = new TextDecoder('windows-1252').decode(raw);
      }

      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.send(decoded);
    } catch {
      res.status(502).json({ error: 'Unable to download or decode subtitle' });
    }
  });

  // --- REAL ALTERNATE-LANGUAGE AUDIO & DUBBING SEARCH ---
  app.get('/api/dubbing/search', async (req, res) => {
    const rawQ = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const lang = typeof req.query.lang === 'string' ? req.query.lang.trim().toLowerCase() : 'all';

    if (!rawQ) {
      res.json({ tracks: [] });
      return;
    }

    const dubCacheKey = `${rawQ.toLowerCase()}|${lang}`;
    const cachedDub = dubbingCache.get(dubCacheKey);
    if (cachedDub) {
      res.setHeader('Cache-Control', 'private, max-age=60');
      res.json(cachedDub);
      return;
    }

    const cleanQuery = rawQ
      .replace(/\(?\b(19|20)\d{2}\b\)?/g, ' ')
      .replace(/\b(2160p|1080p|720p|480p|4k|uhd|bluray|bdrip|brrip|web-?dl|webrip|hdtv|x264|x265|hevc|h\.?264|h\.?265|aac|ac3|dts|10bit|yts|mx|rarbg|eztv|multi|dubbed)\b/gi, ' ')
      .replace(/[._-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (cleanQuery.length < 2) {
      res.json({ tracks: [] });
      return;
    }

    const langMeta: Record<string, { label: string; keyword: string; regex: RegExp }> = {
      ara: { label: 'Arabic', keyword: 'arabic', regex: /\b(ara|arab|arabic|ar|مدبلج)\b/i },
      eng: { label: 'English', keyword: 'english', regex: /\b(eng|english|en)\b/i },
      fre: { label: 'French', keyword: 'french', regex: /\b(fre|fra|french|vf|vff|vfq|truefrench|fr)\b/i },
      spa: { label: 'Spanish', keyword: 'spanish', regex: /\b(spa|spanish|latino|castellano|es)\b/i },
      ger: { label: 'German', keyword: 'german', regex: /\b(ger|deu|german|deutsch|de)\b/i },
      ita: { label: 'Italian', keyword: 'italian', regex: /\b(ita|italian|italiano|it)\b/i },
      tur: { label: 'Turkish', keyword: 'turkish', regex: /\b(tur|turkish|turkce|tr)\b/i },
      rus: { label: 'Russian', keyword: 'russian', regex: /\b(rus|russian|ru|dub)\b/i },
      por: { label: 'Portuguese', keyword: 'portuguese', regex: /\b(por|portuguese|dublado|pt-?br|pt)\b/i },
      hin: { label: 'Hindi', keyword: 'hindi', regex: /\b(hin|hindi|dual\s*audio)\b/i },
      jpn: { label: 'Japanese', keyword: 'japanese', regex: /\b(jpn|japanese|jap|jp)\b/i },
      kor: { label: 'Korean', keyword: 'korean', regex: /\b(kor|korean|ko)\b/i },
    };

    const detectLangFromText = (text: string): { code: string; label: string } => {
      for (const [code, info] of Object.entries(langMeta)) {
        if (info.regex.test(text)) return { code, label: info.label };
      }
      if (/\b(multi|dual\s*audio)\b/i.test(text)) return { code: 'multi', label: 'Multi-Audio' };
      if (lang !== 'all' && langMeta[lang]) return { code: lang, label: langMeta[lang].label };
      return { code: 'und', label: 'Audio' };
    };

    const selectedMeta = lang !== 'all' ? langMeta[lang] : undefined;
    const torrentQuery = selectedMeta
      ? `${cleanQuery} ${selectedMeta.keyword}`
      : `${cleanQuery} audio`;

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

    try {
      const archiveTask = (async (): Promise<DubbingSearchResult[]> => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 4200);
        try {
          const safeQ = cleanQuery.replace(/[^\p{L}\p{N}\s]/gu, ' ').trim();
          const langClause = selectedMeta ? ` AND (${selectedMeta.keyword} OR language:${selectedMeta.keyword})` : '';
          const archQ = `title:(${safeQ}) AND mediatype:audio${langClause}`;
          const url = new URL('https://archive.org/advancedsearch.php');
          url.searchParams.set('q', archQ);
          url.searchParams.set('fl[]', 'identifier,title,language,item_size');
          url.searchParams.set('rows', '8');
          url.searchParams.set('output', 'json');
          const resp = await fetch(url, {
            headers: { 'User-Agent': 'Mozilla/5.0 TorrentWebPlayer/1.0' },
            signal: controller.signal,
          });
          clearTimeout(timer);
          if (!resp.ok) return [];
          const json = (await resp.json()) as {
            response?: {
              docs?: Array<{
                identifier?: string;
                title?: string;
                language?: string | string[];
                item_size?: number;
              }>;
            };
          };
          return (json.response?.docs ?? [])
            .filter((d) => Boolean(d.identifier && d.title))
            .map((d) => {
              const langStr = Array.isArray(d.language) ? d.language.join(' ') : d.language ?? '';
              const detected = detectLangFromText(`${d.title} ${langStr}`);
              return {
                id: `arch-dub-${d.identifier}`,
                title: String(d.title),
                kind: 'archive' as const,
                langCode: detected.code,
                languageName: detected.label,
                sourceLabel: 'Internet Archive',
                sizeBytes: Number(d.item_size) || 0,
                seeders: 0,
                archiveIdentifier: String(d.identifier),
              };
            });
        } catch {
          clearTimeout(timer);
          return [];
        }
      })();

      const [csvResults, solidResults, archResults] = await Promise.all([
        searchTorrentsCsv(torrentQuery, 'all').catch(() => [] as MediaRelease[]),
        searchSolidTorrents(torrentQuery, 'all').catch(() => [] as MediaRelease[]),
        archiveTask,
      ]);

      const seenHashes = new Set<string>();
      const junkRegex =
        /\b(ebook|epub|pdf|cbr|cbz|manga|comic|magazine|audiobook\s*pdf|iso|exe|apk|dmg|crack|keygen|patch|srt|subtitles?)\b|\bsub\s*(arabic|ara|eng|fre|fra|spa|ger|ita|tur|rus|por)\b|\b(arabic|french|spanish|english)\s*sub(s|title|titles)?\b/i;
      const torrentTracks: DubbingSearchResult[] = [];
      for (const item of [...csvResults, ...solidResults]) {
        const hash = (item.infoHash || '').toLowerCase();
        if (!hash || seenHashes.has(hash) || !item.magnetUri) continue;
        if (junkRegex.test(item.title)) continue;
        seenHashes.add(hash);
        const detected = detectLangFromText(`${item.title} ${item.description ?? ''}`);
        torrentTracks.push({
          id: `p2p-dub-${hash}`,
          title: item.title,
          kind: 'torrent',
          langCode: detected.code,
          languageName: detected.label,
          sourceLabel: item.sourceLabel || 'P2P Swarm',
          sizeBytes: item.sizeBytes || 0,
          seeders: item.seeders || 0,
          infoHash: hash,
          magnetUri: item.magnetUri,
          torrentDownloadUrl: item.torrentDownloadUrl,
        });
      }

      torrentTracks.sort((a, b) => {
        const aLive = a.seeders > 0 ? 1 : 0;
        const bLive = b.seeders > 0 ? 1 : 0;
        if (aLive !== bLive) return bLive - aLive;
        const aExact = selectedMeta && a.langCode === lang ? 1 : 0;
        const bExact = selectedMeta && b.langCode === lang ? 1 : 0;
        if (aExact !== bExact) return bExact - aExact;
        return b.seeders - a.seeders;
      });

      const merged = [...torrentTracks.slice(0, 14), ...archResults.slice(0, 8)];
      const payload = { tracks: merged };
      if (merged.length > 0) {
        dubbingCache.set(dubCacheKey, payload);
      }
      res.json(payload);
    } catch {
      res.json({ tracks: [] });
    }
  });

  // --- RELEASE NOTES & CATALOG METADATA ---
  app.get('/api/release-note/:id', (req, res) => {
    const id = req.params.id;
    if (id === 'rust-scheduler') {
      const file = path.join(__dirname, 'rust-core/src/piece_scheduler.rs');
      if (fs.existsSync(file)) {
        res.type('text/plain').send(fs.readFileSync(file, 'utf8'));
        return;
      }
    }

    const found = OPEN_CATALOG.find((item) => item.id === id);
    if (!found) {
      res.type('text/plain').send('TorrentWebPlayer Direct File Reader\nNo release notes found for this item.');
      return;
    }

    const note = [
      `TorrentWebPlayer Release Manifest`,
      `==================================================`,
      `Title:       ${found.title}`,
      `Category:    ${found.category}`,
      `Source:      ${found.sourceLabel}`,
      `InfoHash:    ${found.infoHash}`,
      `Total Size:  ${found.sizeBytes.toLocaleString()} bytes`,
      `Piece Size:  ${found.pieceLengthBytes.toLocaleString()} bytes`,
      `Trackers:    ${found.trackers.join(', ') || 'DHT / PEX'}`,
      ``,
      `Description:`,
      found.description,
      ``,
      `Files in Swarm:`,
      ...found.files.map((f) => ` - ${f.path} (${f.sizeBytes.toLocaleString()} bytes)`),
    ].join('\n');

    res.type('text/plain').send(note);
  });

  app.get('/api/search', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const category = typeof req.query.category === 'string' ? req.query.category : 'all';
    const providersParam = typeof req.query.providers === 'string' ? req.query.providers : '';
    const customFeedsParam = typeof req.query.customFeeds === 'string' ? req.query.customFeeds : '';

    const cacheKey = `${q}|${category}|${providersParam}|${customFeedsParam}`;
    const cached = searchCache.get(cacheKey);
    if (cached) {
      res.setHeader('Cache-Control', 'private, max-age=30');
      res.json(cached);
      return;
    }

    const enabledProviders = providersParam
      ? new Set(providersParam.split(',').filter(Boolean))
      : new Set(DEFAULT_PROVIDERS.map((p) => p.id));

    const localMatches = OPEN_CATALOG.filter((item) => {
      const catMatch = category === 'all' || item.category === category;
      if (!catMatch) return false;
      if (!q) return true;
      const hay = `${item.title} ${item.subtitle ?? ''} ${item.description} ${item.sourceLabel}`.toLowerCase();
      return hay.includes(q.toLowerCase());
    });

    const typedCategory = category as 'all' | MediaCategory;
    const providerTasks: Array<Promise<MediaRelease[]>> = [];

    // 1. YTS Movies (Popular Movies & HD/4K Search)
    if (
      enabledProviders.has('yts-movies') &&
      (typedCategory === 'all' || typedCategory === 'movie')
    ) {
      providerTasks.push(searchYtsMovies(q));
    }

    // 2. EZTV Series (Latest Episodes & TV Search)
    if (
      enabledProviders.has('eztv-series') &&
      (typedCategory === 'all' || typedCategory === 'series')
    ) {
      providerTasks.push(searchEztvSeries(q));
    }

    // 3. Torrents-CSV (Movies, Series, FLAC/MP3 Music)
    if (
      enabledProviders.has('torrents-csv') &&
      (q.length >= 2 || typedCategory === 'music' || typedCategory === 'series' || typedCategory === 'movie')
    ) {
      providerTasks.push(searchTorrentsCsv(q, typedCategory));
    }

    // 4. SolidTorrents / Bitsearch (Movies, Series, Music)
    if (
      enabledProviders.has('solidtorrents') &&
      (q.length >= 2 || typedCategory === 'music')
    ) {
      providerTasks.push(searchSolidTorrents(q, typedCategory));
    }

    // 5. Nyaa RSS (Anime Movies, Series & Soundtracks)
    if (
      enabledProviders.has('nyaa-rss') &&
      (q.length >= 2 || typedCategory === 'series' || typedCategory === 'music')
    ) {
      providerTasks.push(searchNyaaRss(q, typedCategory));
    }

    // 6. Internet Archive / LibriVox / Open Texts / Linux ISOs
    if (q.length >= 2) {
      const archiveClauses: string[] = [];
      if (category === 'movie' || category === 'series') {
        archiveClauses.push('mediatype:(movies)');
      } else if (category === 'music' || category === 'podcast') {
        archiveClauses.push('mediatype:(audio)');
      } else if (category === 'audiobook') {
        archiveClauses.push('collection:(librivoxaudio)');
      } else if (category === 'document') {
        archiveClauses.push('mediatype:(texts)');
      } else if (category === 'software' || category === 'archive') {
        archiveClauses.push('mediatype:(software)');
      } else {
        if (enabledProviders.has('archive-movies')) archiveClauses.push('mediatype:(movies)');
        if (enabledProviders.has('archive-audio')) archiveClauses.push('mediatype:(audio)');
        if (enabledProviders.has('librivox')) archiveClauses.push('collection:(librivoxaudio)');
        if (enabledProviders.has('archive-texts')) archiveClauses.push('mediatype:(texts)');
        if (enabledProviders.has('opensource-isos')) archiveClauses.push('mediatype:(software)');
      }

      if (archiveClauses.length > 0) {
        providerTasks.push(
          (async (): Promise<MediaRelease[]> => {
            try {
              const searchUrl = new URL('https://archive.org/advancedsearch.php');
              searchUrl.searchParams.set('q', `(${q}) AND (${archiveClauses.join(' OR ')})`);
              searchUrl.searchParams.set(
                'fl[]',
                'identifier,title,description,year,mediatype,collection,downloads',
              );
              searchUrl.searchParams.set('rows', '8');
              searchUrl.searchParams.set('output', 'json');

              const controller = new AbortController();
              const timer = setTimeout(() => controller.abort(), 4000);
              const response = await fetch(searchUrl, { signal: controller.signal });
              clearTimeout(timer);
              if (!response.ok) return [];

              const payload = (await response.json()) as {
                response?: {
                  docs?: Array<{
                    identifier?: string;
                    title?: string;
                    description?: string | string[];
                    year?: string | number;
                    mediatype?: string;
                    collection?: string | string[];
                    downloads?: number;
                  }>;
                };
              };

              const archItems: MediaRelease[] = [];
              for (const doc of payload.response?.docs ?? []) {
                if (!doc.identifier || !doc.title) continue;
                const hash = deterministicHash(doc.identifier);
                const cat = inferArchiveMediaCategory(doc.mediatype, doc.collection);
                const descRaw = Array.isArray(doc.description) ? doc.description[0] : doc.description;
                const cleanDesc = (
                  descRaw ?? 'Public domain open-access release indexed from Internet Archive.'
                )
                  .replace(/<[^>]+>/g, '')
                  .slice(0, 220);

                const torrentUrl = `https://archive.org/download/${encodeURIComponent(doc.identifier)}/${encodeURIComponent(doc.identifier)}_archive.torrent`;

                archItems.push({
                  id: `ia-${doc.identifier}`,
                  archiveIdentifier: doc.identifier,
                  title: doc.title.slice(0, 90),
                  subtitle: `Internet Archive · ${doc.identifier}`,
                  category: category === 'all' ? cat : (category as MediaCategory),
                  year: Number(doc.year) || 2024,
                  durationSecs: cat === 'music' || cat === 'audiobook' ? 240 : 1200,
                  sizeBytes: cat === 'document' ? 18_000_000 : cat === 'music' ? 48_000_000 : 280_000_000,
                  pieceLengthBytes: 262_144,
                  infoHash: hash,
                  magnetUri: `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(doc.title)}&tr=wss%3A%2F%2Ftracker.openwebtorrent.com`,
                  torrentDownloadUrl: torrentUrl,
                  streamUrl: `/api/fallback-audio/${encodeURIComponent(doc.identifier)}`,
                  coverImage:
                    cat === 'music' || cat === 'document'
                      ? '/src/assets/images/cover_cosmos_soundtrack_1798397767352.jpg'
                      : cat === 'audiobook'
                        ? '/src/assets/images/cover_night_owl_podcast_1798397767289.jpg'
                        : '/src/assets/images/poster_tears_of_steel_1798397767114.jpg',
                  description: cleanDesc,
                  resolutionOrQuality:
                    cat === 'document'
                      ? 'PDF / TXT · Direct Read'
                      : cat === 'software'
                        ? 'ISO / Archive · Open Source'
                        : cat === 'music'
                          ? 'FLAC / MP3 · Open Archive'
                          : 'MP4 Stream · Open Archive',
                  seeders: Math.max(24, Math.min(1850, Math.round((doc.downloads ?? 450) / 40))),
                  leechers: 6,
                  trackers: ['wss://tracker.openwebtorrent.com', torrentUrl],
                  audioTracks:
                    cat === 'document' || cat === 'software'
                      ? []
                      : [
                          {
                            id: `${doc.identifier}-stereo`,
                            label: 'Original · Stereo Master',
                            language: 'en',
                            codec: 'AAC Stereo',
                            channels: '2.0 Stereo',
                            bitrateKbps: 256,
                            eqPreset: cat === 'music' ? 'music' : 'cinema',
                          },
                        ],
                  subtitleTracks: [],
                  files: [
                    {
                      path: `${doc.identifier}_archive.torrent`,
                      sizeBytes: 32_768,
                      isPlayable: false,
                      previewKind: 'binary',
                      directUrl: torrentUrl,
                    },
                  ],
                  sourceLabel: 'Internet Archive',
                });
              }
              return archItems;
            } catch {
              return [];
            }
          })(),
        );
      }
    }

    // 7. User custom Torznab / RSS feeds
    if (customFeedsParam && q.length >= 2) {
      try {
        const feedUrls = JSON.parse(customFeedsParam) as string[];
        if (Array.isArray(feedUrls)) {
          for (const rawFeed of feedUrls.slice(0, 4)) {
            providerTasks.push(
              (async (): Promise<MediaRelease[]> => {
                try {
                  const feedUrl = rawFeed.includes('{q}')
                    ? rawFeed.replace('{q}', encodeURIComponent(q))
                    : `${rawFeed}${rawFeed.includes('?') ? '&' : '?'}q=${encodeURIComponent(q)}`;
                  const parsedFeed = new URL(feedUrl);
                  if (parsedFeed.protocol !== 'https:' && parsedFeed.protocol !== 'http:') return [];

                  const controller = new AbortController();
                  const timer = setTimeout(() => controller.abort(), 3500);
                  const resp = await fetch(parsedFeed.toString(), { signal: controller.signal });
                  clearTimeout(timer);
                  if (!resp.ok) return [];
                  const xml = await resp.text();
                  return parseTorznabOrRssItems(xml, feedUrl);
                } catch {
                  return [];
                }
              })(),
            );
          }
        }
      } catch {
        // Ignore malformed customFeeds JSON
      }
    }

    const providerBatches = await Promise.all(providerTasks);

    // Interleave results across famous sites so Movies, Series, and Music mix cleanly when browsing
    const interleaved: MediaRelease[] = [];
    const maxLen = providerBatches.reduce((m, b) => Math.max(m, b.length), 0);
    const seenHashes = new Set<string>(localMatches.map((x) => x.infoHash.toLowerCase()));

    for (let i = 0; i < maxLen; i++) {
      for (const batch of providerBatches) {
        const item = batch[i];
        if (!item) continue;
        const hashKey = item.infoHash.toLowerCase();
        if (seenHashes.has(hashKey)) continue;
        seenHashes.add(hashKey);
        interleaved.push(item);
      }
    }

    const combined = [...localMatches, ...interleaved].slice(0, 48);
    const responsePayload = { items: combined, remoteCount: interleaved.length };
    if (interleaved.length > 0) {
      searchCache.set(cacheKey, responsePayload);
    }
    res.setHeader('Cache-Control', 'private, max-age=30');
    res.json(responsePayload);
  });

  app.get('/api/release-files', async (req, res) => {
    const archiveId = typeof req.query.archiveId === 'string' ? req.query.archiveId.trim() : '';
    if (!archiveId) {
      res.status(400).json({ error: 'Missing archiveId' });
      return;
    }

    const cachedFiles = releaseFilesCache.get(archiveId);
    if (cachedFiles) {
      res.setHeader('Cache-Control', 'private, max-age=120');
      res.json(cachedFiles);
      return;
    }

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const resp = await fetch(`https://archive.org/metadata/${encodeURIComponent(archiveId)}`, {
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (!resp.ok) {
        res.status(resp.status).json({ files: [] });
        return;
      }

      const data = (await resp.json()) as {
        files?: Array<{
          name?: string;
          size?: string | number;
          format?: string;
        }>;
      };

      const files: TorrentFileItem[] = [];
      let primaryStreamUrl: string | undefined;

      for (const entry of data.files ?? []) {
        if (!entry.name) continue;
        if (entry.name.endsWith('_meta.xml') || entry.name.endsWith('_files.xml')) continue;
        const sizeBytes = Number(entry.size) || 0;
        const previewKind = detectPreviewKind(entry.name);
        const directUrl = `https://archive.org/download/${encodeURIComponent(archiveId)}/${entry.name
          .split('/')
          .map(encodeURIComponent)
          .join('/')}`;

        const isPlayable = previewKind === 'video' || previewKind === 'audio';
        if (!primaryStreamUrl && isPlayable) {
          primaryStreamUrl = directUrl;
        }

        files.push({
          path: entry.name,
          sizeBytes,
          isPlayable,
          previewKind,
          directUrl,
        });
      }

      const formatPriority = (f: TorrentFileItem): number => {
        const lower = f.path.toLowerCase();
        if (/\.(mp4|m4v|webm)$/.test(lower)) return 0;
        if (/\.(mp3|m4a|ogg|wav|flac)$/.test(lower)) return 1;
        if (f.previewKind === 'video') return 2;
        if (f.previewKind === 'audio') return 3;
        if (f.previewKind === 'pdf') return 4;
        if (f.previewKind === 'text') return 5;
        if (f.previewKind === 'image') return 6;
        return 7;
      };
      files.sort((a, b) => formatPriority(a) - formatPriority(b));

      const payload = { files: files.slice(0, 80), primaryStreamUrl };
      if (files.length > 0) {
        releaseFilesCache.set(archiveId, payload);
      }
      res.setHeader('Cache-Control', 'private, max-age=120');
      res.json(payload);
    } catch {
      res.status(502).json({ files: [] });
    }
  });

  app.get('/api/resolve-by-name', async (req, res) => {
    const name = typeof req.query.name === 'string' ? req.query.name.trim() : '';
    if (!name || name.length < 2) {
      res.json({ files: [] });
      return;
    }

    try {
      const searchUrl = new URL('https://archive.org/advancedsearch.php');
      searchUrl.searchParams.set('q', `title:(${name.replace(/[^\w\s-]/g, ' ')})`);
      searchUrl.searchParams.set('fl[]', 'identifier,title');
      searchUrl.searchParams.set('rows', '1');
      searchUrl.searchParams.set('output', 'json');

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const sr = await fetch(searchUrl, { signal: controller.signal });
      clearTimeout(timer);
      if (!sr.ok) {
        res.json({ files: [] });
        return;
      }
      const sd = (await sr.json()) as {
        response?: { docs?: Array<{ identifier?: string }> };
      };
      const archiveId = sd.response?.docs?.[0]?.identifier;
      if (!archiveId) {
        res.json({ files: [] });
        return;
      }

      const metaResp = await fetch(`https://archive.org/metadata/${encodeURIComponent(archiveId)}`);
      if (!metaResp.ok) {
        res.json({ files: [] });
        return;
      }
      const meta = (await metaResp.json()) as {
        files?: Array<{ name?: string; size?: string | number }>;
      };
      const files: TorrentFileItem[] = (meta.files ?? [])
        .filter((f) => f.name && !f.name.endsWith('_meta.xml') && !f.name.endsWith('_files.xml'))
        .slice(0, 40)
        .map((f) => {
          const previewKind = detectPreviewKind(f.name ?? '');
          return {
            path: f.name ?? 'file',
            sizeBytes: Number(f.size) || 0,
            isPlayable: previewKind === 'video' || previewKind === 'audio',
            previewKind,
            directUrl: `https://archive.org/download/${encodeURIComponent(archiveId)}/${(f.name ?? '')
              .split('/')
              .map(encodeURIComponent)
              .join('/')}`,
          };
        });

      res.json({ archiveId, files });
    } catch {
      res.json({ files: [] });
    }
  });

  app.get('/api/read-file', async (req, res) => {
    const targetUrl = typeof req.query.url === 'string' ? req.query.url : '';
    const mode = typeof req.query.mode === 'string' ? req.query.mode : 'full';
    if (!targetUrl) {
      res.status(400).json({ error: 'Missing url parameter' });
      return;
    }

    let parsed: URL;
    try {
      parsed = new URL(targetUrl);
    } catch {
      res.status(400).json({ error: 'Invalid URL' });
      return;
    }

    if (parsed.protocol !== 'https:' || !isAllowedStreamHost(parsed.hostname)) {
      res.status(403).json({ error: 'Host is not allowlisted for direct file preview' });
      return;
    }

    try {
      const rangeHeader = mode === 'hex' ? 'bytes=0-4095' : 'bytes=0-10485759';
      const upstream = await fetch(parsed.toString(), {
        headers: { Range: rangeHeader },
      });
      if (!upstream.ok && upstream.status !== 206) {
        res.status(upstream.status).end();
        return;
      }

      const contentType = upstream.headers.get('content-type') ?? 'application/octet-stream';
      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Disposition', 'inline');

      const buf = Buffer.from(await upstream.arrayBuffer());
      if (mode === 'hex') {
        const lines: string[] = [];
        const slice = buf.subarray(0, 2048);
        for (let offset = 0; offset < slice.length; offset += 16) {
          const row = slice.subarray(offset, offset + 16);
          const hexCols = Array.from(row)
            .map((b) => b.toString(16).padStart(2, '0'))
            .join(' ')
            .padEnd(47, ' ');
          const ascii = Array.from(row)
            .map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.'))
            .join('');
          lines.push(`${offset.toString(16).padStart(8, '0')}  ${hexCols}  |${ascii}|`);
        }
        res.type('text/plain').send(lines.join('\n'));
        return;
      }

      res.send(buf);
    } catch {
      res.status(502).json({ error: 'Unable to read remote file' });
    }
  });

  app.post('/api/download-torrent', async (req, res) => {
    const body = req.body as {
      title?: string;
      pieceLengthBytes?: number;
      files?: Array<{ path: string; sizeBytes: number; directUrl?: string }>;
      trackers?: string[];
      torrentDownloadUrl?: string;
      archiveIdentifier?: string;
    };

    const safeName = (body.title || 'torrent-web-player')
      .replace(/[^\w.-]+/g, '_')
      .slice(0, 64);

    if (body.torrentDownloadUrl) {
      try {
        const parsed = new URL(body.torrentDownloadUrl);
        if (parsed.protocol === 'https:' && isAllowedTorrentHost(parsed.hostname)) {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 4500);
          const upstream = await fetch(parsed.toString(), { signal: controller.signal });
          clearTimeout(timer);
          if (upstream.ok) {
            const buf = Buffer.from(await upstream.arrayBuffer());
            res.setHeader('Content-Type', 'application/x-bittorrent');
            res.setHeader('Content-Disposition', `attachment; filename="${safeName}.torrent"`);
            res.send(buf);
            return;
          }
        }
      } catch {
        // Fall through to Bencode synthesis
      }
    }

    const webSeeds = body.archiveIdentifier
      ? [`https://archive.org/download/${encodeURIComponent(body.archiveIdentifier)}/`]
      : [];

    const buf = buildTorrentBuffer({
      name: body.title || 'TorrentWebPlayer Release',
      pieceLength: body.pieceLengthBytes || 262144,
      files:
        Array.isArray(body.files) && body.files.length > 0
          ? body.files
          : [{ path: `${safeName}.bin`, sizeBytes: 1024 * 1024 }],
      trackers:
        Array.isArray(body.trackers) && body.trackers.length > 0
          ? body.trackers
          : ['wss://tracker.openwebtorrent.com', 'udp://tracker.opentrackr.org:1337/announce'],
      webSeeds,
      comment: 'Generated by TorrentWebPlayer (MIT OR Apache-2.0)',
    });

    res.setHeader('Content-Type', 'application/x-bittorrent');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}.torrent"`);
    res.send(buf);
  });

  app.get('/api/fallback-audio/:id', (req, res) => {
    const wav = createSilentOrToneWav(6, 261.63);
    const range = req.headers.range;
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', 'audio/wav');

    if (range) {
      const [startStr, endStr] = range.replace(/bytes=/, '').split('-');
      const start = parseInt(startStr, 10) || 0;
      const end = endStr ? Math.min(parseInt(endStr, 10), wav.length - 1) : wav.length - 1;
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${wav.length}`);
      res.setHeader('Content-Length', end - start + 1);
      res.send(wav.subarray(start, end + 1));
      return;
    }

    res.setHeader('Content-Length', wav.length);
    res.send(wav);
  });

  app.get('/api/stream', async (req, res) => {
    const targetUrl = typeof req.query.url === 'string' ? req.query.url : '';
    if (!targetUrl) {
      res.status(400).json({ error: 'Missing url parameter' });
      return;
    }

    let parsed: URL;
    try {
      parsed = new URL(targetUrl);
    } catch {
      res.status(400).json({ error: 'Invalid URL' });
      return;
    }

    if (parsed.protocol !== 'https:' || !isAllowedStreamHost(parsed.hostname)) {
      res.status(403).json({ error: 'Stream host is not in the open-media allowlist' });
      return;
    }

    try {
      const controller = new AbortController();
      res.on('close', () => {
        if (!res.writableEnded) {
          controller.abort();
        }
      });
      const headers: Record<string, string> = {
        'User-Agent': 'Mozilla/5.0 TorrentWebPlayer/1.0',
      };
      if (typeof req.headers.range === 'string') {
        headers['Range'] = req.headers.range;
      }

      const upstream = await fetch(parsed.toString(), { headers, signal: controller.signal });
      if (!upstream.ok && upstream.status !== 206) {
        res.status(upstream.status).end();
        return;
      }

      res.status(upstream.status);
      const copyHeaders = ['content-type', 'content-length', 'content-range', 'accept-ranges'];
      for (const h of copyHeaders) {
        const val = upstream.headers.get(h);
        if (val) res.setHeader(h, val);
      }
      // Override mismatched upstream MIME types (e.g. archive.org serving .m4a as audio/mpeg)
      const ext = path.extname(parsed.pathname).toLowerCase();
      const mimeByExt: Record<string, string> = {
        '.m4a': 'audio/mp4',
        '.mp4': 'video/mp4',
        '.mp3': 'audio/mpeg',
        '.ogg': 'audio/ogg',
        '.opus': 'audio/ogg',
        '.wav': 'audio/wav',
        '.flac': 'audio/flac',
        '.aac': 'audio/aac',
        '.webm': 'video/webm',
      };
      if (mimeByExt[ext]) {
        res.setHeader('Content-Type', mimeByExt[ext]);
      }
      if (!upstream.headers.get('accept-ranges')) {
        res.setHeader('Accept-Ranges', 'bytes');
      }

      if (req.query.download === '1') {
        const fileName = path.basename(parsed.pathname) || 'download.bin';
        res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      }

      if (!upstream.body) {
        res.end();
        return;
      }

      const nodeStream = Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]);
      nodeStream.on('error', () => {
        if (!res.headersSent) res.status(502).end();
        else res.end();
      });
      nodeStream.pipe(res);
    } catch {
      if (!res.headersSent) {
        res.status(502).json({ error: 'Failed to connect to media stream' });
      }
    }
  });

  app.post('/api/parse-torrent', (req, res) => {
    const base64 = typeof req.body?.base64 === 'string' ? req.body.base64 : '';
    if (!base64) {
      res.status(400).json({ error: 'Missing base64 torrent payload' });
      return;
    }

    try {
      const buffer = Buffer.from(base64, 'base64');
      const parsed = parseTorrentBuffer(buffer);
      res.json(parsed);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to decode .torrent bencode file',
      });
    }
  });

  app.get('/api/rust-files', (_req, res) => {
    const rustRoot = path.join(__dirname, 'rust-core');
    const candidatePaths = [
      'Cargo.toml',
      'src/lib.rs',
      'src/piece_scheduler.rs',
      'src/magnet.rs',
      'src/wireguard_socks.rs',
      'src/subtitle.rs',
      'src/wasm_bridge.rs',
    ];

    const files: RustSourceFile[] = [];
    for (const rel of candidatePaths) {
      const full = path.join(rustRoot, rel);
      if (fs.existsSync(full)) {
        const content = fs.readFileSync(full, 'utf8');
        files.push({
          path: `rust-core/${rel}`,
          language: rel.endsWith('.toml') ? 'toml' : 'rust',
          content,
          lines: content.split('\n').length,
        });
      }
    }

    res.json({ files });
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (isProd) {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir, { maxAge: '7d', immutable: true, index: false }));
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      plugins: [
        {
          name: 'disable-hmr-client-ws',
          transformIndexHtml: {
            order: 'post',
            handler(html: string) {
              return html.replace(/<script\s+type="module"\s+src="\/@vite\/client"><\/script>\s*/gi, '');
            },
          },
        },
        {
          name: 'strip-dev-inline-sourcemaps',
          enforce: 'post',
          transform(code: string) {
            const smIdx = code.indexOf('\n//# sourceMappingURL=data:');
            if (smIdx >= 0) {
              return { code: code.slice(0, smIdx), map: null };
            }
            return null;
          },
        },
      ],
      appType: 'spa',
    });

    // Serve Vite pre-bundled deps without multi-megabyte inline base64 source maps
    // (saves ~5 MB on every cold dev load!)
    const viteDepsDir = path.resolve(__dirname, 'node_modules', '.vite', 'deps');
    const strippedDepCache = new Map<string, Buffer>();
    app.get('/node_modules/.vite/deps/:file', (req, res, next) => {
      const file = path.basename(req.params.file);
      if (!file.endsWith('.js') || file.includes('..')) {
        next();
        return;
      }
      const ver = typeof req.query.v === 'string' ? req.query.v : '';
      const cacheKey = `${file}?${ver}`;
      let buf = strippedDepCache.get(cacheKey);
      if (!buf) {
        const fullPath = path.join(viteDepsDir, file);
        if (!fs.existsSync(fullPath)) {
          next();
          return;
        }
        const raw = fs.readFileSync(fullPath, 'utf8');
        const smIdx = raw.indexOf('//# sourceMappingURL=');
        buf = Buffer.from(smIdx >= 0 ? raw.slice(0, smIdx) : raw, 'utf8');
        if (strippedDepCache.size < 64) {
          strippedDepCache.set(cacheKey, buf);
        }
      }
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.send(buf);
    });
    // Provide a lightweight no-WebSocket /@vite/client shim in middlewareMode with HMR disabled
    // so CSS style injection works normally without triggering "[vite] WebSocket closed without opened."
    app.get('/@vite/client', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (!url || (url[0] !== '.' && url[0] !== '/')) return url;
  const pathname = url.replace(/[?#].*$/, '');
  const search = (url.match(/\\?[^#]*/) || [''])[0];
  const hash = (url.match(/#.*$/) || [''])[0];
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + hash;
}
export class ErrorOverlay extends HTMLElement {}
`);
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`TorrentWebPlayer server listening on http://0.0.0.0:${PORT}`);
  });
}

createApp();
