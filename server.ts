import express from 'express';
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
import type {
  MediaCategory,
  MediaRelease,
  RustSourceFile,
  TorrentFileItem,
} from './src/types/torrent.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = 3000;
const searchCache = new Map<string, { expiresAt: number; payload: unknown }>();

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

  app.get('/api/providers', (_req, res) => {
    res.json({ providers: DEFAULT_PROVIDERS });
  });

  app.get('/api/catalog', (_req, res) => {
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
      res.status(404).json({ error: 'P2P session not active' });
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
    if (!session || !session.metadataReady) {
      res.status(404).json({ error: 'Torrent metadata is not ready yet' });
      return;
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

    if (req.query.download === '1') {
      const fileName = path.basename(file.path) || 'torrent-file';
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    }

    let start = 0;
    let end = total - 1;

    if (range) {
      const [sRaw, eRaw] = range.replace(/bytes=/, '').split('-');
      start = sRaw ? parseInt(sRaw, 10) : 0;
      end = eRaw
        ? Math.min(parseInt(eRaw, 10), total - 1)
        : Math.min(start + 3_145_728 - 1, total - 1);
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
      req.on('close', () => {
        stream.destroy();
      });
      stream.on('error', () => {
        if (!res.headersSent) res.status(504).end();
        else res.end();
      });
      stream.pipe(res);
    } catch {
      res.status(500).end();
    }
  });

  app.get('/api/p2p/read/:infoHash/:fileIndex', async (req, res) => {
    const session = p2pEngine.getSession(req.params.infoHash);
    if (!session || !session.metadataReady) {
      res.status(404).json({ error: 'Torrent metadata is not ready yet' });
      return;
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

  app.delete('/api/p2p/:infoHash', (req, res) => {
    p2pEngine.removeSession(req.params.infoHash);
    res.json({ ok: true });
  });

  // --- ONLINE SUBTITLES SEARCH & DECODER (OPENSUBTITLES REST) ---
  app.get('/api/subtitles/search', async (req, res) => {
    const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const lang = typeof req.query.lang === 'string' ? req.query.lang.trim().toLowerCase() : 'all';
    if (!rawQuery) {
      res.json({ subtitles: [] });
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
      res.json({ subtitles: merged.slice(0, 24) });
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
    if (cached && cached.expiresAt > Date.now()) {
      res.json(cached.payload);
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
      if (searchCache.size > 40) searchCache.clear();
      searchCache.set(cacheKey, { expiresAt: Date.now() + 60_000, payload: responsePayload });
    }
    res.json(responsePayload);
  });

  app.get('/api/release-files', async (req, res) => {
    const archiveId = typeof req.query.archiveId === 'string' ? req.query.archiveId.trim() : '';
    if (!archiveId) {
      res.status(400).json({ error: 'Missing archiveId' });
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

      res.json({ files: files.slice(0, 80), primaryStreamUrl });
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
      req.on('close', () => controller.abort());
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
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`TorrentWebPlayer server listening on http://0.0.0.0:${PORT}`);
  });
}

createApp();
