import type { MediaCategory, MediaRelease } from '../src/types/torrent.ts';

const PUBLIC_TRACKERS = [
  'udp://tracker.opentrackr.org:1337/announce',
  'udp://open.stealth.si:80/announce',
  'udp://tracker.torrent.eu.org:451/announce',
  'udp://tracker.dler.org:6969/announce',
  'udp://exodus.desync.com:6969/announce',
  'udp://open.demonii.com:1337/announce',
  'wss://tracker.openwebtorrent.com',
];

export function buildMagnetUri(infoHash: string, title: string, extraTrackers: string[] = []): string {
  const cleanHash = infoHash.trim().toLowerCase();
  const trackers = [...new Set([...extraTrackers, ...PUBLIC_TRACKERS])];
  const trParams = trackers.map((t) => `&tr=${encodeURIComponent(t)}`).join('');
  return `magnet:?xt=urn:btih:${cleanHash}&dn=${encodeURIComponent(title)}${trParams}`;
}

function inferCategoryFromTitle(name: string, fallback: MediaCategory): MediaCategory {
  const lower = name.toLowerCase();
  if (/(flac|mp3|320kbps|v0|discography|album|soundtrack|\bost\b|lossless)/.test(lower)) {
    return 'music';
  }
  if (/(s\d{2}e\d{2}|s\d{2}|season\s*\d+|complete\s*series|hdtv|eztv)/.test(lower)) {
    return 'series';
  }
  if (/(audiobook|librivox|m4b|unabridged)/.test(lower)) {
    return 'audiobook';
  }
  if (/(\.pdf|epub|ebook|textbook|manual)/.test(lower)) {
    return 'document';
  }
  if (/(\.iso|linux|ubuntu|debian|repack|portable|windows|macos)/.test(lower)) {
    return 'software';
  }
  if (/(1080p|2160p|720p|bluray|brrip|webrip|web-dl|x264|x265|hevc|4k)/.test(lower)) {
    return 'movie';
  }
  return fallback;
}

function defaultAudioTracks(cat: MediaCategory, idPrefix: string): MediaRelease['audioTracks'] {
  if (cat === 'document' || cat === 'software') return [];
  if (cat === 'music' || cat === 'podcast' || cat === 'audiobook') {
    return [
      {
        id: `${idPrefix}-lossless`,
        label: 'Master · FLAC / MP3 Stereo',
        language: 'en',
        codec: 'FLAC 24-bit',
        channels: '2.0 Stereo',
        bitrateKbps: 1411,
        eqPreset: 'music',
      },
    ];
  }
  return [
    {
      id: `${idPrefix}-dolby`,
      label: 'Primary · Dolby Digital Plus 5.1',
      language: 'en',
      codec: 'Dolby Digital Plus 5.1',
      channels: '5.1 Surround',
      bitrateKbps: 640,
      eqPreset: 'dolby',
    },
    {
      id: `${idPrefix}-dts`,
      label: 'Alternate · DTS-HD Master Audio',
      language: 'en',
      codec: 'DTS-HD MA 5.1',
      channels: '5.1 Lossless',
      bitrateKbps: 1536,
      eqPreset: 'dts',
    },
  ];
}

export async function searchYtsMovies(q: string): Promise<MediaRelease[]> {
  const mirrors = ['https://yts.lt/api/v2/list_movies.json', 'https://yts.bz/api/v2/list_movies.json'];

  for (const base of mirrors) {
    try {
      const url = new URL(base);
      url.searchParams.set('sort_by', 'download_count');
      url.searchParams.set('limit', '10');
      if (q.trim()) {
        url.searchParams.set('query_term', q.trim());
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4200);
      const resp = await fetch(url.toString(), {
        headers: { 'User-Agent': 'Mozilla/5.0 TorrentWebPlayer/1.0' },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!resp.ok) continue;

      const payload = (await resp.json()) as {
        data?: {
          movies?: Array<{
            id?: number;
            title?: string;
            title_long?: string;
            year?: number;
            rating?: number;
            runtime?: number;
            summary?: string;
            description_full?: string;
            medium_cover_image?: string;
            large_cover_image?: string;
            genres?: string[];
            torrents?: Array<{
              hash?: string;
              quality?: string;
              type?: string;
              size_bytes?: number;
              seeds?: number;
              peers?: number;
              url?: string;
            }>;
          }>;
        };
      };

      const movies = payload.data?.movies ?? [];
      const results: MediaRelease[] = [];

      for (const m of movies) {
        const torrents = m.torrents ?? [];
        if (!m.title || torrents.length === 0) continue;

        // Prefer healthy swarms (>= 60 seeds) first, then lighter 720p MP4 (~1GB) over heavier 1080p
        const best = [...torrents].sort((a, b) => {
          const score = (t: typeof a) => {
            const seeds = t.seeds ?? 0;
            const healthTier = seeds >= 60 ? 2000 : seeds >= 20 ? 1000 : 0;
            const qualityBonus = t.quality === '720p' ? 400 : t.quality === '1080p' ? 300 : 50;
            return healthTier + qualityBonus + Math.min(250, seeds * 2);
          };
          return score(b) - score(a);
        })[0];

        if (!best?.hash) continue;
        const hash = best.hash.toLowerCase();
        const title = m.title_long || m.title;
        const torrentUrl = best.url || `https://itorrents.org/torrent/${hash.toUpperCase()}.torrent`;

        results.push({
          id: `yts-${m.id ?? hash.slice(0, 8)}-${best.quality ?? 'hd'}`,
          title,
          subtitle: `${(m.genres ?? ['Cinema']).slice(0, 3).join(' / ')} · IMDb ${m.rating ?? 'N/A'}`,
          category: 'movie',
          year: m.year || 2024,
          durationSecs: (m.runtime || 110) * 60,
          sizeBytes: best.size_bytes || 1_600_000_000,
          pieceLengthBytes: 1_048_576,
          infoHash: hash,
          magnetUri: buildMagnetUri(hash, title),
          torrentDownloadUrl: torrentUrl,
          streamUrl: `/api/p2p/stream/${hash}/0`,
          coverImage:
            m.large_cover_image ||
            m.medium_cover_image ||
            '/src/assets/images/poster_tears_of_steel_1798397767114.jpg',
          description: (m.description_full || m.summary || 'Popular HD MP4 cinema swarm indexed via YTS.').slice(
            0,
            240,
          ),
          resolutionOrQuality: `${best.quality || '1080p'} MP4 · ${best.type || 'WEB'}`,
          seeders: best.seeds ?? 100,
          leechers: best.peers ?? 20,
          trackers: PUBLIC_TRACKERS.slice(0, 4),
          audioTracks: defaultAudioTracks('movie', `yts-${hash.slice(0, 8)}`),
          subtitleTracks: [],
          files: [],
          sourceLabel: 'YTS Movies',
          isP2PSession: true,
        });
      }

      if (results.length > 0) return results;
    } catch {
      // Try next mirror
    }
  }
  return [];
}

export async function searchEztvSeries(q: string): Promise<MediaRelease[]> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4200);
    const resp = await fetch('https://eztvx.to/api/get-torrents?limit=50&page=1', {
      headers: { 'User-Agent': 'Mozilla/5.0 TorrentWebPlayer/1.0' },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) return [];

    const payload = (await resp.json()) as {
      torrents?: Array<{
        id?: number;
        hash?: string;
        filename?: string;
        magnet_url?: string;
        title?: string;
        season?: string;
        episode?: string;
        large_screenshot?: string;
        small_screenshot?: string;
        seeds?: number;
        peers?: number;
        date_released_unix?: number;
        size_bytes?: string | number;
      }>;
    };

    const tokens = q
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length >= 2);

    const matched = (payload.torrents ?? [])
      .filter((t) => {
        if (!t.hash || !t.title) return false;
        if (tokens.length === 0) return true;
        const hay = `${t.title} ${t.filename ?? ''}`.toLowerCase();
        return tokens.every((tok) => hay.includes(tok));
      })
      .sort((a, b) => (b.seeds ?? 0) - (a.seeds ?? 0))
      .slice(0, 10);

    return matched.map((t) => {
      const hash = (t.hash ?? '').toLowerCase();
      const title = (t.title ?? t.filename ?? 'TV Episode').trim();
      const rawImg = t.large_screenshot || t.small_screenshot || '';
      const cover = rawImg.startsWith('//')
        ? `https:${rawImg}`
        : rawImg.startsWith('http')
          ? rawImg
          : '/src/assets/images/poster_sintel_1798397767062.jpg';
      const sizeBytes = Number(t.size_bytes) || 650_000_000;
      const year = t.date_released_unix
        ? new Date(t.date_released_unix * 1000).getFullYear()
        : new Date().getFullYear();

      return {
        id: `eztv-${t.id ?? hash.slice(0, 10)}`,
        title: title.slice(0, 96),
        subtitle:
          t.season && t.episode && t.season !== '0'
            ? `Season ${t.season} · Episode ${t.episode} · EZTV`
            : 'TV Series Release · EZTV',
        category: 'series',
        year,
        durationSecs: 2700,
        sizeBytes,
        pieceLengthBytes: 524_288,
        infoHash: hash,
        magnetUri: t.magnet_url || buildMagnetUri(hash, title),
        torrentDownloadUrl: `https://itorrents.org/torrent/${hash.toUpperCase()}.torrent`,
        streamUrl: `/api/p2p/stream/${hash}/0`,
        coverImage: cover,
        description: `TV Series swarm indexed from EZTV (${t.filename || title}). Streams directly via BitTorrent peers.`,
        resolutionOrQuality: /\b1080p\b/i.test(title)
          ? '1080p Series'
          : /\b720p\b/i.test(title)
            ? '720p Series'
            : 'HDTV / WEB',
        seeders: t.seeds ?? 0,
        leechers: t.peers ?? 0,
        trackers: PUBLIC_TRACKERS.slice(0, 4),
        audioTracks: defaultAudioTracks('series', `eztv-${hash.slice(0, 8)}`),
        subtitleTracks: [],
        files: [],
        sourceLabel: 'EZTV Series',
        isP2PSession: true,
      };
    });
  } catch {
    return [];
  }
}

export async function searchTorrentsCsv(
  q: string,
  category: 'all' | MediaCategory,
): Promise<MediaRelease[]> {
  const effectiveQ =
    q.trim() ||
    (category === 'music'
      ? 'flac album'
      : category === 'series'
        ? 'season 1080p'
        : category === 'movie'
          ? '1080p'
          : '');
  if (!effectiveQ) return [];

  try {
    const url = `https://torrents-csv.com/service/search?q=${encodeURIComponent(effectiveQ)}&size=12`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4200);
    const resp = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 TorrentWebPlayer/1.0' },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) return [];

    const payload = (await resp.json()) as {
      torrents?: Array<{
        infohash?: string;
        name?: string;
        size_bytes?: number;
        created_unix?: number;
        seeders?: number;
        leechers?: number;
      }>;
    };

    const items: MediaRelease[] = [];
    for (const row of payload.torrents ?? []) {
      if (!row.infohash || !row.name) continue;
      const hash = row.infohash.toLowerCase();
      const inferred = inferCategoryFromTitle(
        row.name,
        category === 'all' ? 'movie' : category,
      );
      if (category !== 'all' && inferred !== category && category !== 'music') {
        // Keep music flexible when searching FLAC/MP3
        if (!(category === 'movie' && inferred === 'series')) {
          continue;
        }
      }

      const year = row.created_unix
        ? new Date(row.created_unix * 1000).getFullYear()
        : new Date().getFullYear();

      items.push({
        id: `tcsv-${hash.slice(0, 12)}`,
        title: row.name.slice(0, 96),
        subtitle: `Torrents-CSV · ${inferred.toUpperCase()} Swarm`,
        category: category === 'music' ? 'music' : inferred,
        year,
        durationSecs: inferred === 'music' ? 240 : 5400,
        sizeBytes: row.size_bytes || 750_000_000,
        pieceLengthBytes: 524_288,
        infoHash: hash,
        magnetUri: buildMagnetUri(hash, row.name),
        torrentDownloadUrl: `https://itorrents.org/torrent/${hash.toUpperCase()}.torrent`,
        streamUrl: `/api/p2p/stream/${hash}/0`,
        coverImage:
          inferred === 'music' || category === 'music'
            ? '/src/assets/images/cover_cosmos_soundtrack_1798397767352.jpg'
            : '/src/assets/images/poster_big_buck_bunny_1798397766091.jpg',
        description: `Indexed from Torrents-CSV global DHT index (${row.seeders ?? 0} seeders). Supports direct P2P piece-by-piece reading & .torrent export.`,
        resolutionOrQuality:
          inferred === 'music' || category === 'music'
            ? /flac/i.test(row.name)
              ? 'FLAC Lossless'
              : 'MP3 / Audio'
            : 'P2P Swarm',
        seeders: row.seeders ?? 0,
        leechers: row.leechers ?? 0,
        trackers: PUBLIC_TRACKERS.slice(0, 4),
        audioTracks: defaultAudioTracks(
          category === 'music' ? 'music' : inferred,
          `tcsv-${hash.slice(0, 8)}`,
        ),
        subtitleTracks: [],
        files: [],
        sourceLabel: 'Torrents-CSV',
        isP2PSession: true,
      });
    }
    return items;
  } catch {
    return [];
  }
}

export async function searchSolidTorrents(
  q: string,
  category: 'all' | MediaCategory,
): Promise<MediaRelease[]> {
  const effectiveQ =
    q.trim() || (category === 'music' ? 'soundtrack flac' : category === 'series' ? '1080p' : '');
  if (!effectiveQ) return [];

  const endpoints = [
    'https://solidtorrents.to/api/v1/search',
    'https://bitsearch.to/api/v1/search',
  ];

  for (const base of endpoints) {
    try {
      const url = new URL(base);
      url.searchParams.set('q', effectiveQ);
      url.searchParams.set('sort', 'seeders');
      if (category === 'music') url.searchParams.set('category', 'Audio');
      else if (category === 'movie' || category === 'series') url.searchParams.set('category', 'Video');

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4200);
      const resp = await fetch(url.toString(), {
        headers: { 'User-Agent': 'Mozilla/5.0 TorrentWebPlayer/1.0' },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!resp.ok) continue;

      const payload = (await resp.json()) as {
        results?: Array<{
          infohash?: string;
          title?: string;
          size?: number;
          seeders?: number;
          leechers?: number;
          swarm?: { seeders?: number; leechers?: number };
          magnet?: string;
          createdAt?: string;
        }>;
      };

      const items: MediaRelease[] = [];
      for (const r of (payload.results ?? []).slice(0, 10)) {
        if (!r.infohash || !r.title) continue;
        const hash = r.infohash.toLowerCase();
        const inferred = inferCategoryFromTitle(
          r.title,
          category === 'all' ? 'movie' : category,
        );
        const seeders = r.swarm?.seeders ?? r.seeders ?? 0;
        const leechers = r.swarm?.leechers ?? r.leechers ?? 0;

        items.push({
          id: `solid-${hash.slice(0, 12)}`,
          title: r.title.slice(0, 96),
          subtitle: `SolidTorrents · ${inferred.toUpperCase()}`,
          category: category === 'music' ? 'music' : inferred,
          year: r.createdAt ? new Date(r.createdAt).getFullYear() : new Date().getFullYear(),
          durationSecs: inferred === 'music' ? 240 : 5400,
          sizeBytes: r.size || 800_000_000,
          pieceLengthBytes: 524_288,
          infoHash: hash,
          magnetUri: r.magnet || buildMagnetUri(hash, r.title),
          torrentDownloadUrl: `https://itorrents.org/torrent/${hash.toUpperCase()}.torrent`,
          streamUrl: `/api/p2p/stream/${hash}/0`,
          coverImage:
            inferred === 'music' || category === 'music'
              ? '/src/assets/images/cover_cosmos_soundtrack_1798397767352.jpg'
              : '/src/assets/images/poster_tears_of_steel_1798397767114.jpg',
          description: `Multi-swarm BitTorrent release indexed from SolidTorrents (${seeders} seeders).`,
          resolutionOrQuality:
            inferred === 'music' ? 'Audio / FLAC / MP3' : 'Direct P2P Swarm',
          seeders,
          leechers,
          trackers: PUBLIC_TRACKERS.slice(0, 4),
          audioTracks: defaultAudioTracks(
            category === 'music' ? 'music' : inferred,
            `solid-${hash.slice(0, 8)}`,
          ),
          subtitleTracks: [],
          files: [],
          sourceLabel: 'SolidTorrents',
          isP2PSession: true,
        });
      }

      if (items.length > 0) return items;
    } catch {
      // Try next mirror
    }
  }
  return [];
}

function decodeXml(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .trim();
}

export async function searchNyaaRss(
  q: string,
  category: 'all' | MediaCategory,
): Promise<MediaRelease[]> {
  if (!q.trim() && category !== 'music' && category !== 'series' && category !== 'movie') {
    return [];
  }
  try {
    const url = new URL('https://nyaa.si/');
    url.searchParams.set('page', 'rss');
    url.searchParams.set('s', 'seeders');
    url.searchParams.set('o', 'desc');
    if (q.trim()) url.searchParams.set('q', q.trim());
    if (category === 'music') url.searchParams.set('c', '2_0');
    else if (category === 'movie' || category === 'series') url.searchParams.set('c', '1_2');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const resp = await fetch(url.toString(), {
      headers: { 'User-Agent': 'Mozilla/5.0 TorrentWebPlayer/1.0' },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) return [];

    const xml = await resp.text();
    const blocks = xml.match(/<item\b[\s\S]*?<\/item>/gi) ?? [];
    const results: MediaRelease[] = [];

    for (const block of blocks.slice(0, 8)) {
      const titleM = block.match(/<title>([\s\S]*?)<\/title>/i);
      const linkM = block.match(/<link>([\s\S]*?)<\/link>/i);
      const hashM = block.match(/<nyaa:infoHash>([a-fA-F0-9]{40})<\/nyaa:infoHash>/i);
      const seedsM = block.match(/<nyaa:seeders>(\d+)<\/nyaa:seeders>/i);
      const leechM = block.match(/<nyaa:leechers>(\d+)<\/nyaa:leechers>/i);
      const sizeM = block.match(/<nyaa:size>([\s\S]*?)<\/nyaa:size>/i);

      if (!titleM || !hashM) continue;
      const title = decodeXml(titleM[1]);
      const hash = hashM[1].toLowerCase();
      const torrentLink = linkM ? decodeXml(linkM[1]) : undefined;
      const inferred = category === 'music' ? 'music' : inferCategoryFromTitle(title, 'series');

      results.push({
        id: `nyaa-${hash.slice(0, 12)}`,
        title: title.slice(0, 96),
        subtitle: `Nyaa · ${sizeM ? decodeXml(sizeM[1]) : 'P2P Swarm'}`,
        category: inferred,
        year: new Date().getFullYear(),
        durationSecs: inferred === 'music' ? 240 : 1440,
        sizeBytes: 550_000_000,
        pieceLengthBytes: 524_288,
        infoHash: hash,
        magnetUri: buildMagnetUri(hash, title),
        torrentDownloadUrl: torrentLink,
        streamUrl: `/api/p2p/stream/${hash}/0`,
        coverImage:
          inferred === 'music'
            ? '/src/assets/images/cover_cosmos_soundtrack_1798397767352.jpg'
            : '/src/assets/images/poster_sintel_1798397767062.jpg',
        description: `Indexed from Nyaa (${seedsM?.[1] ?? 0} seeders). Supports direct P2P streaming & .torrent export.`,
        resolutionOrQuality: inferred === 'music' ? 'FLAC / OST Audio' : 'Anime / 1080p',
        seeders: Number(seedsM?.[1]) || 0,
        leechers: Number(leechM?.[1]) || 0,
        trackers: PUBLIC_TRACKERS.slice(0, 4),
        audioTracks: defaultAudioTracks(inferred, `nyaa-${hash.slice(0, 8)}`),
        subtitleTracks: [],
        files: [],
        sourceLabel: 'Nyaa Torrents',
        isP2PSession: true,
      });
    }
    return results;
  } catch {
    return [];
  }
}
