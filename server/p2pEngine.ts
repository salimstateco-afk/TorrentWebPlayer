import crypto from 'node:crypto';
import dgram from 'node:dgram';
import net from 'node:net';
import { Readable } from 'node:stream';
import bencode from 'bencode';
import DHT from 'bittorrent-dht';
import Wire from 'bittorrent-protocol';
import utMetadata from 'ut_metadata';
import utPex from 'ut_pex';
import { detectPreviewKind } from './bencode.ts';
import type { FilePreviewKind, PieceState } from '../src/types/torrent.ts';

const BLOCK_SIZE = 16 * 1024;
const MAX_CONCURRENT_PEERS = 128;
const MAX_CACHED_PIECES = 256;
const LOOKAHEAD_PIECES = 20;
const INITIAL_INFLIGHT_PER_PEER = 12;
const MAX_INFLIGHT_PER_PEER = 48;
const PARALLEL_LOOKAHEAD_COUNT = 5;

interface PieceProgress {
  pieceLen: number;
  receivedBlocks: Array<Buffer | null>;
  emittedUpTo: number;
  completed: boolean;
  failedError: Error | null;
  listeners: Set<() => void>;
}

export interface P2PFileEntry {
  index: number;
  path: string;
  sizeBytes: number;
  offset: number;
  isPlayable: boolean;
  previewKind: FilePreviewKind;
  mimeType: string;
}

export interface P2PSessionSnapshot {
  infoHash: string;
  name: string;
  metadataReady: boolean;
  pieceLength: number;
  pieceCount: number;
  totalSize: number;
  files: P2PFileEntry[];
  discoveredPeers: number;
  connectedPeers: number;
  unchokedPeers: number;
  downloadBps: number;
  uploadBps: number;
  verifiedPiecesCount: number;
  seekCursorPiece: number;
  pieceSlots: PieceState[];
  statusMessage: string;
}

interface PeerConnection {
  addr: string;
  socket: net.Socket;
  wire: Wire;
  unchoked: boolean;
  inFlightBlocks: number;
  failCount: number;
  completedBlocks: number;
  connectedAt: number;
  lastActivityAt: number;
}

function guessMimeType(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.mp4') || lower.endsWith('.m4v')) return 'video/mp4';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.ogv')) return 'video/ogg';
  if (lower.endsWith('.mkv')) return 'video/x-matroska';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.ogg') || lower.endsWith('.opus')) return 'audio/ogg';
  if (lower.endsWith('.flac')) return 'audio/flac';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.m4a') || lower.endsWith('.m4b')) return 'audio/mp4';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.json')) return 'application/json; charset=utf-8';
  if (lower.endsWith('.txt') || lower.endsWith('.md') || lower.endsWith('.nfo') || lower.endsWith('.srt') || lower.endsWith('.vtt')) {
    return 'text/plain; charset=utf-8';
  }
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'application/octet-stream';
}

function base32ToHex(base32: string): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = base32.toUpperCase().replace(/=+$/, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = alphabet.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out).toString('hex');
}

function normalizeInfoHash(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (/^[0-9a-f]{40}$/.test(trimmed)) return trimmed;
  if (/^[a-z2-7]{32}$/i.test(trimmed)) return base32ToHex(trimmed);
  return trimmed;
}

function parseMagnetInputs(magnetUri: string): {
  infoHash: string;
  name: string;
  trackers: string[];
  webSeeds: string[];
} {
  const query = magnetUri.trim().slice('magnet:?'.length);
  const parts = query.split('&');
  let infoHash = '';
  let name = '';
  const trackers: string[] = [];
  const webSeeds: string[] = [];

  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq);
    const val = decodeURIComponent(part.slice(eq + 1).replace(/\+/g, ' '));
    if (key === 'xt' && val.toLowerCase().startsWith('urn:btih:')) {
      infoHash = normalizeInfoHash(val.slice('urn:btih:'.length));
    } else if (key === 'dn' && !name) {
      name = val;
    } else if (key === 'tr') {
      trackers.push(val);
    } else if (key === 'ws') {
      webSeeds.push(val);
    }
  }

  return {
    infoHash,
    name: name || `Swarm ${infoHash.slice(0, 8)}`,
    trackers,
    webSeeds,
  };
}

function parseCompactPeers(buf: Buffer): Array<{ host: string; port: number }> {
  const peers: Array<{ host: string; port: number }> = [];
  for (let i = 0; i + 6 <= buf.length; i += 6) {
    const host = `${buf[i]}.${buf[i + 1]}.${buf[i + 2]}.${buf[i + 3]}`;
    const port = buf.readUInt16BE(i + 4);
    if (port > 0 && host !== '0.0.0.0') {
      peers.push({ host, port });
    }
  }
  return peers;
}

class P2PTorrentSession {
  public readonly infoHash: string;
  public name: string;
  public trackers: string[];
  public webSeeds: string[];

  public metadataReady = false;
  public pieceLength = 262_144;
  public pieceCount = 0;
  public totalSize = 0;
  public files: P2PFileEntry[] = [];
  public seekCursorPiece = 0;
  public statusMessage = 'Initializing DHT & tracker peer discovery...';

  private rawInfoBuffer: Uint8Array | null = null;
  private pieceHashes: Buffer = Buffer.alloc(0);
  private verifiedCache = new Map<number, Buffer>();
  private inFlightPieces = new Map<number, Promise<Buffer>>();
  private activePieceProgress = new Map<number, PieceProgress>();
  private prioritySet = new Set<number>();
  private discoveredPeers = new Set<string>();
  private deadPeerCooldown = new Map<string, number>();
  private pendingPeerQueue: Array<{ host: string; port: number }> = [];
  private peers = new Map<string, PeerConnection>();
  private peerId: Buffer;
  private destroyed = false;

  private bytesReceivedWindow = 0;
  private bytesSentWindow = 0;
  private lastDownloadBps = 0;
  private lastUploadBps = 0;
  private speedTimer: ReturnType<typeof setInterval>;
  private metadataWaiters: Array<() => void> = [];
  private swarmWakeListeners = new Set<() => void>();
  private dhtRef: DHT | null = null;
  private lastReplenishAt = 0;

  private notifySwarmWake(): void {
    for (const fn of this.swarmWakeListeners) {
      fn();
    }
  }

  private torrentUrl?: string;

  constructor(opts: {
    infoHash: string;
    name: string;
    trackers: string[];
    webSeeds?: string[];
    rawInfoBuffer?: Uint8Array;
    torrentUrl?: string;
  }) {
    this.infoHash = opts.infoHash;
    this.name = opts.name;
    this.torrentUrl = opts.torrentUrl;
    this.trackers = [
      ...new Set([
        ...opts.trackers,
        'udp://tracker.opentrackr.org:1337/announce',
        'udp://open.tracker.cl:1337/announce',
        'udp://p4p.arenabg.ch:1337/announce',
        'udp://open.stealth.si:80/announce',
        'udp://tracker.torrent.eu.org:451/announce',
        'udp://tracker.dler.org:6969/announce',
        'udp://exodus.desync.com:6969/announce',
        'udp://open.demonii.com:1337/announce',
        'udp://tracker.tiny-vps.com:6969/announce',
        'udp://tracker.cyberia.is:6969/announce',
        'udp://explodie.org:6969/announce',
        'udp://bt1.archive.org:6969/announce',
        'udp://bt2.archive.org:6969/announce',
        'https://tracker.moeblog.cn:443/announce',
      ]),
    ];
    this.webSeeds = opts.webSeeds ?? [];
    this.peerId = Buffer.concat([Buffer.from('-qB4650-'), crypto.randomBytes(12)]);

    if (opts.rawInfoBuffer) {
      this.applyMetadata(opts.rawInfoBuffer);
    }

    this.speedTimer = setInterval(() => {
      this.lastDownloadBps = this.bytesReceivedWindow;
      this.lastUploadBps = this.bytesSentWindow;
      this.bytesReceivedWindow = 0;
      this.bytesSentWindow = 0;
      this.rotateStalePeers();
    }, 1000);
  }

  private rotateStalePeers(): void {
    if (this.destroyed) return;
    const now = Date.now();
    let dropped = 0;
    let unchokedCount = 0;
    for (const p of this.peers.values()) {
      if (p.unchoked) unchokedCount++;
    }

    if (this.pendingPeerQueue.length > 0 || (unchokedCount === 0 && this.peers.size > 0)) {
      for (const [addr, p] of this.peers.entries()) {
        if (dropped >= 16) break;
        const staleChoked = !p.unchoked && now - p.connectedAt > 9000;
        const deadNonSeeder = p.completedBlocks === 0 && p.failCount >= 6 && now - p.lastActivityAt > 8000;
        if (staleChoked || deadNonSeeder) {
          this.peers.delete(addr);
          if (p.completedBlocks === 0) {
            this.deadPeerCooldown.set(addr, now + 45_000);
          }
          if (!p.socket.destroyed) p.socket.destroy();
          if (!p.wire.destroyed) p.wire.destroy();
          dropped++;
        }
      }
      if (dropped > 0) this.pumpPeerQueue();
    }

    if (
      (this.peers.size < 16 || (unchokedCount === 0 && this.pendingPeerQueue.length === 0)) &&
      now - this.lastReplenishAt > 6_000
    ) {
      this.lastReplenishAt = now;
      this.replenishSwarm();
    }
  }

  private replenishSwarm(): void {
    if (this.destroyed) return;
    const now = Date.now();
    // Prune expired cooldowns and keep only active + cooling addresses blocked
    const nextDiscovered = new Set<string>(this.peers.keys());
    for (const [addr, until] of this.deadPeerCooldown.entries()) {
      if (until <= now) {
        this.deadPeerCooldown.delete(addr);
      } else {
        nextDiscovered.add(addr);
      }
    }
    this.discoveredPeers = nextDiscovered;
    if (this.dhtRef) {
      try {
        this.dhtRef.lookup(this.infoHash);
      } catch {
        // Ignore DHT lookup errors
      }
    }
    for (const tr of this.trackers.slice(0, 8)) {
      if (tr.startsWith('udp://')) void this.announceUdpTracker(tr);
      else if (tr.startsWith('http://') || tr.startsWith('https://')) void this.announceHttpTracker(tr);
    }
  }

  public start(dht: DHT): void {
    if (this.destroyed) return;
    this.dhtRef = dht;
    this.lastReplenishAt = Date.now();
    this.statusMessage = 'Searching DHT & BitTorrent trackers for peers...';

    if (!this.metadataReady) {
      void this.fetchPublicTorrentMetadata();
    }

    try {
      dht.lookup(this.infoHash);
    } catch {
      // Ignore DHT lookup errors
    }

    for (const tr of this.trackers.slice(0, 14)) {
      if (tr.startsWith('udp://')) {
        void this.announceUdpTracker(tr);
      } else if (tr.startsWith('http://') || tr.startsWith('https://')) {
        void this.announceHttpTracker(tr);
      }
    }

    // Trigger a second DHT wave after routing table warms up
    setTimeout(() => {
      if (this.destroyed) return;
      if (this.peers.size < 28) {
        try {
          dht.lookup(this.infoHash);
        } catch {
          // Ignore
        }
      }
    }, 3500);
  }

  private async fetchPublicTorrentMetadata(): Promise<void> {
    const candidates: string[] = [];
    if (this.torrentUrl && this.isSafeWebSeedUrl(this.torrentUrl)) {
      candidates.push(this.torrentUrl);
    }
    const upperHash = this.infoHash.toUpperCase();
    candidates.push(`https://itorrents.org/torrent/${upperHash}.torrent`);
    candidates.push(`https://btcache.me/torrent/${upperHash}`);
    candidates.push(`https://torrage.info/torrent.php?h=${upperHash}`);

    const tryMirror = async (url: string): Promise<boolean> => {
      if (this.metadataReady || this.destroyed) return false;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3200);
      try {
        const resp = await fetch(url, {
          headers: { 'User-Agent': 'Mozilla/5.0 TorrentWebPlayer/1.0' },
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (!resp.ok || this.metadataReady || this.destroyed) return false;

        const buf = Buffer.from(await resp.arrayBuffer());
        if (buf.length < 32 || buf[0] !== 0x64) return false;

        const decoded = bencode.decode(buf) as {
          announce?: Uint8Array;
          'announce-list'?: Uint8Array[][];
          'url-list'?: Uint8Array | Uint8Array[];
          info?: Record<string, unknown>;
        };
        if (!decoded?.info || this.metadataReady || this.destroyed) return false;

        if (decoded['url-list'] instanceof Uint8Array) {
          const ws = Buffer.from(decoded['url-list']).toString('utf8');
          if (ws && !this.webSeeds.includes(ws)) this.webSeeds.push(ws);
        } else if (Array.isArray(decoded['url-list'])) {
          for (const item of decoded['url-list']) {
            const ws = Buffer.from(item).toString('utf8');
            if (ws && !this.webSeeds.includes(ws)) this.webSeeds.push(ws);
          }
        }

        if (Array.isArray(decoded['announce-list'])) {
          for (const tier of decoded['announce-list']) {
            if (!Array.isArray(tier)) continue;
            for (const item of tier) {
              const tr = Buffer.from(item).toString('utf8');
              if (tr && !this.trackers.includes(tr)) {
                this.trackers.push(tr);
                if (tr.startsWith('udp://')) void this.announceUdpTracker(tr);
                else if (tr.startsWith('http://') || tr.startsWith('https://')) void this.announceHttpTracker(tr);
              }
            }
          }
        }

        this.applyMetadata(bencode.encode(decoded.info));
        return true;
      } catch {
        clearTimeout(timer);
        return false;
      }
    };

    // Race all metadata mirrors in parallel so the fastest mirror wins immediately
    await Promise.allSettled(candidates.map((u) => tryMirror(u)));
  }

  public addDiscoveredPeer(host: string, port: number): void {
    if (this.destroyed) return;
    const addr = `${host}:${port}`;
    if (this.discoveredPeers.has(addr)) return;
    const cooldownUntil = this.deadPeerCooldown.get(addr);
    if (cooldownUntil && cooldownUntil > Date.now()) return;
    this.discoveredPeers.add(addr);

    if (this.peers.size < MAX_CONCURRENT_PEERS) {
      this.connectPeer(host, port);
    } else if (this.pendingPeerQueue.length < 500) {
      this.pendingPeerQueue.push({ host, port });
    }
  }

  private pumpPeerQueue(): void {
    if (this.destroyed) return;
    while (this.peers.size < MAX_CONCURRENT_PEERS && this.pendingPeerQueue.length > 0) {
      const next = this.pendingPeerQueue.shift();
      if (next) {
        this.connectPeer(next.host, next.port);
      }
    }
  }

  private connectPeer(host: string, port: number): void {
    if (this.destroyed) return;
    const addr = `${host}:${port}`;
    if (this.peers.has(addr)) return;

    const socket = net.createConnection({ host, port });
    socket.setNoDelay(true);
    socket.setTimeout(4500);

    const now = Date.now();
    const wire = new Wire();
    const conn: PeerConnection = {
      addr,
      socket,
      wire,
      unchoked: false,
      inFlightBlocks: 0,
      failCount: 0,
      completedBlocks: 0,
      connectedAt: now,
      lastActivityAt: now,
    };
    this.peers.set(addr, conn);

    wire.use(utMetadata(this.rawInfoBuffer ?? undefined));
    wire.use(utPex());

    socket.pipe(wire).pipe(socket);

    const cleanup = () => {
      if (!this.peers.has(addr)) return;
      this.peers.delete(addr);
      if (conn.completedBlocks === 0 && !conn.unchoked) {
        this.deadPeerCooldown.set(addr, Date.now() + 60_000);
      }
      if (!socket.destroyed) socket.destroy();
      if (!wire.destroyed) wire.destroy();
      this.pumpPeerQueue();
    };

    wire.on('handshake', () => {
      if (this.destroyed) return;
      conn.lastActivityAt = Date.now();
      socket.setTimeout(90_000);
      wire.setKeepAlive(true);
      wire.interested();
      if (!this.metadataReady && wire.ut_metadata) {
        wire.ut_metadata.fetch();
      }
    });

    wire.on('unchoke', () => {
      conn.unchoked = true;
      conn.failCount = 0;
      conn.lastActivityAt = Date.now();
      this.statusMessage = this.metadataReady
        ? 'Connected to peers — streaming pieces on demand'
        : 'Connected to peers — fetching torrent metadata...';
      this.notifySwarmWake();
    });

    wire.on('bitfield', () => {
      if (conn.unchoked) this.notifySwarmWake();
    });

    wire.on('have', () => {
      if (conn.unchoked) this.notifySwarmWake();
    });

    wire.on('choke', () => {
      conn.unchoked = false;
    });

    if (wire.ut_metadata) {
      wire.ut_metadata.on('metadata', (metadataBytes: Uint8Array) => {
        if (!this.metadataReady) {
          this.applyMetadata(metadataBytes);
        }
      });
    }

    if (wire.ut_pex) {
      wire.ut_pex.on('peer', (peerAddr: string) => {
        const lastColon = peerAddr.lastIndexOf(':');
        if (lastColon === -1) return;
        const pHost = peerAddr.slice(0, lastColon);
        const pPort = Number(peerAddr.slice(lastColon + 1));
        if (pHost && pPort > 0) {
          this.addDiscoveredPeer(pHost, pPort);
        }
      });
    }

    socket.on('timeout', cleanup);
    socket.on('error', cleanup);
    socket.on('close', cleanup);
    wire.on('error', cleanup);

    try {
      wire.handshake(this.infoHash, this.peerId, { dht: true, fast: true });
    } catch {
      cleanup();
    }
  }

  private applyMetadata(rawBytes: Uint8Array): void {
    try {
      const decoded = bencode.decode(rawBytes) as {
        name?: Uint8Array;
        'piece length'?: number;
        pieces?: Uint8Array;
        length?: number;
        files?: Array<{ length?: number; path?: Uint8Array[] }>;
      };

      const root = decoded && typeof decoded === 'object' && 'info' in decoded
        ? (decoded as unknown as { info: typeof decoded }).info
        : decoded;

      // Re-encode info dict if metadata wrapped full torrent root
      const infoRaw = decoded && typeof decoded === 'object' && 'info' in decoded
        ? bencode.encode(root)
        : rawBytes;

      const digest = crypto.createHash('sha1').update(infoRaw).digest('hex');
      if (digest !== this.infoHash && !(decoded && 'info' in decoded)) {
        return;
      }

      this.rawInfoBuffer = infoRaw;
      const nameBuf = root.name ? Buffer.from(root.name) : null;
      if (nameBuf) this.name = nameBuf.toString('utf8');

      this.pieceLength = Number(root['piece length']) || 262_144;
      this.pieceHashes = root.pieces ? Buffer.from(root.pieces) : Buffer.alloc(0);

      const entries: P2PFileEntry[] = [];
      let runningOffset = 0;

      if (Array.isArray(root.files)) {
        root.files.forEach((f, idx) => {
          const sizeBytes = Number(f.length) || 0;
          const filePath = Array.isArray(f.path)
            ? f.path.map((seg) => Buffer.from(seg).toString('utf8')).join('/')
            : `${this.name}_${idx}`;
          const previewKind = detectPreviewKind(filePath);
          entries.push({
            index: idx,
            path: filePath,
            sizeBytes,
            offset: runningOffset,
            isPlayable: previewKind === 'video' || previewKind === 'audio',
            previewKind,
            mimeType: guessMimeType(filePath),
          });
          runningOffset += sizeBytes;
        });
      } else {
        const sizeBytes = Number(root.length) || 0;
        const previewKind = detectPreviewKind(this.name);
        entries.push({
          index: 0,
          path: this.name,
          sizeBytes,
          offset: 0,
          isPlayable: previewKind === 'video' || previewKind === 'audio',
          previewKind,
          mimeType: guessMimeType(this.name),
        });
        runningOffset = sizeBytes;
      }

      this.totalSize = runningOffset;
      this.pieceCount = Math.max(
        1,
        Math.floor(this.pieceHashes.length / 20) || Math.ceil(this.totalSize / this.pieceLength),
      );
      this.files = entries;
      this.metadataReady = true;
      this.statusMessage = 'Metadata ready — streaming files directly on demand';

      const waiters = [...this.metadataWaiters];
      this.metadataWaiters = [];
      for (const resolve of waiters) resolve();

      // Pre-warm primary media's opening pieces AND EOF moov-atom piece simultaneously
      const primaryMedia =
        entries.find((f) => /\.(mp4|m4v|webm|mp3|m4a|ogg|wav|flac)$/i.test(f.path)) ??
        entries.find((f) => f.isPlayable) ??
        entries[0];
      if (primaryMedia && primaryMedia.sizeBytes > 0) {
        const startPiece = Math.floor(primaryMedia.offset / this.pieceLength);
        const endPiece = Math.min(
          this.pieceCount - 1,
          Math.floor((primaryMedia.offset + primaryMedia.sizeBytes - 1) / this.pieceLength),
        );
        this.seekCursorPiece = startPiece;
        const prewarmTargets = [startPiece, endPiece].filter(
          (p, i, arr) => p >= 0 && p < this.pieceCount && arr.indexOf(p) === i,
        );
        for (const p of prewarmTargets) {
          this.prioritySet.add(p);
          if (!this.verifiedCache.has(p) && !this.inFlightPieces.has(p)) {
            void this.fetchPiece(p, false).catch(() => undefined);
          }
        }
      }
    } catch {
      // Ignore malformed metadata
    }
  }

  public async waitForMetadata(timeoutMs = 7000): Promise<boolean> {
    if (this.metadataReady) return true;
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(this.metadataReady), timeoutMs);
      this.metadataWaiters.push(() => {
        clearTimeout(timer);
        resolve(true);
      });
    });
  }

  private isSafeWebSeedUrl(rawUrl: string): boolean {
    try {
      const u = new URL(rawUrl);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
      const host = u.hostname.toLowerCase();
      if (
        host === 'localhost' ||
        host === '::1' ||
        host === '[::1]' ||
        host.startsWith('127.') ||
        host.startsWith('10.') ||
        host.startsWith('192.168.') ||
        host.startsWith('169.254.') ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(host)
      ) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  public seekToRatio(ratio: number): void {
    if (!this.metadataReady || this.pieceCount <= 0) return;
    const clamped = Math.min(0.99, Math.max(0, ratio));
    const targetPiece = Math.floor(clamped * this.pieceCount);
    this.seekCursorPiece = targetPiece;
    this.prioritySet.clear();
    for (let i = 0; i < LOOKAHEAD_PIECES; i++) {
      const nextIdx = targetPiece + i;
      if (nextIdx < this.pieceCount) {
        this.prioritySet.add(nextIdx);
        if (!this.verifiedCache.has(nextIdx) && !this.inFlightPieces.has(nextIdx)) {
          void this.fetchPiece(nextIdx).catch(() => undefined);
        }
      }
    }
  }

  public async fetchPiece(pieceIndex: number, withLookahead = true): Promise<Buffer> {
    const cached = this.verifiedCache.get(pieceIndex);
    if (cached) {
      // Refresh LRU order
      this.verifiedCache.delete(pieceIndex);
      this.verifiedCache.set(pieceIndex, cached);
      return cached;
    }

    const existing = this.inFlightPieces.get(pieceIndex);
    if (existing) return existing;

    const promise = this.downloadPieceFromPeers(pieceIndex, withLookahead).finally(() => {
      this.inFlightPieces.delete(pieceIndex);
    });
    this.inFlightPieces.set(pieceIndex, promise);
    return promise;
  }

  private getExpectedPieceLength(pieceIndex: number): number {
    if (this.totalSize <= 0) return this.pieceLength;
    const startByte = pieceIndex * this.pieceLength;
    return Math.min(this.pieceLength, Math.max(0, this.totalSize - startByte));
  }

  private verifyPieceHash(pieceIndex: number, pieceBuf: Buffer): boolean {
    if (this.pieceHashes.length < (pieceIndex + 1) * 20) return true;
    const expected = this.pieceHashes.subarray(pieceIndex * 20, (pieceIndex + 1) * 20);
    const actual = crypto.createHash('sha1').update(pieceBuf).digest();
    return actual.equals(expected);
  }

  private cacheVerifiedPiece(pieceIndex: number, pieceBuf: Buffer): void {
    if (this.verifiedCache.size >= MAX_CACHED_PIECES) {
      const oldestKey = this.verifiedCache.keys().next().value;
      if (oldestKey !== undefined) this.verifiedCache.delete(oldestKey);
    }
    this.verifiedCache.set(pieceIndex, pieceBuf);
  }

  private async fetchPieceFromWebSeeds(pieceIndex: number, pieceLen: number): Promise<Buffer | null> {
    const validSeeds = this.webSeeds.filter((ws) => this.isSafeWebSeedUrl(ws));
    if (validSeeds.length === 0 || this.files.length === 0) return null;

    const absStart = pieceIndex * this.pieceLength;
    const absEnd = absStart + pieceLen - 1;

    const overlappingFiles = this.files.filter((f) => {
      const fEnd = f.offset + f.sizeBytes - 1;
      return f.sizeBytes > 0 && absStart <= fEnd && absEnd >= f.offset;
    });
    if (overlappingFiles.length === 0) return null;

    for (const seedBase of validSeeds) {
      try {
        const pieceBuf = Buffer.alloc(pieceLen);
        let allPartsOk = true;

        for (const f of overlappingFiles) {
          const reqStart = Math.max(0, absStart - f.offset);
          const reqEnd = Math.min(f.sizeBytes - 1, absEnd - f.offset);
          const writeOffset = Math.max(0, f.offset - absStart);

          const candidateUrls: string[] = [];
          if (this.files.length === 1 && !seedBase.endsWith('/')) {
            candidateUrls.push(seedBase);
          } else {
            const base = seedBase.replace(/\/+$/, '');
            const encodedRel = f.path.split('/').map(encodeURIComponent).join('/');
            candidateUrls.push(`${base}/${encodedRel}`);
            if (this.files.length > 1) {
              candidateUrls.push(`${base}/${encodeURIComponent(this.name)}/${encodedRel}`);
            }
          }

          let fetchedSlice: Buffer | null = null;
          for (const url of candidateUrls) {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 8000);
            try {
              const resp = await fetch(url, {
                headers: { Range: `bytes=${reqStart}-${reqEnd}` },
                signal: controller.signal,
              });
              clearTimeout(timer);
              if (resp.status === 206 || resp.ok) {
                const raw = Buffer.from(await resp.arrayBuffer());
                const expectedLen = reqEnd - reqStart + 1;
                if (raw.length === expectedLen) {
                  fetchedSlice = raw;
                } else if (raw.length > reqEnd) {
                  fetchedSlice = raw.subarray(reqStart, reqEnd + 1);
                }
                if (fetchedSlice) break;
              }
            } catch {
              clearTimeout(timer);
            }
          }

          if (!fetchedSlice) {
            allPartsOk = false;
            break;
          }
          fetchedSlice.copy(pieceBuf, writeOffset);
          this.bytesReceivedWindow += fetchedSlice.length;
        }

        if (allPartsOk && this.verifyPieceHash(pieceIndex, pieceBuf)) {
          this.statusMessage = 'Hybrid P2P + WebSeed byte-range stream active';
          return pieceBuf;
        }
      } catch {
        // Try next webseed
      }
    }
    return null;
  }

  private getPeerPipelineLimit(p: PeerConnection): number {
    if (p.completedBlocks >= 20 && p.failCount === 0) return MAX_INFLIGHT_PER_PEER;
    if (p.completedBlocks >= 6) return 24;
    return INITIAL_INFLIGHT_PER_PEER;
  }

  private scheduleLookahead(completedPiece: number): void {
    let unchokedCount = 0;
    for (const p of this.peers.values()) {
      if (p.unchoked && !p.wire.destroyed) unchokedCount++;
    }
    const maxParallel =
      unchokedCount >= 3 ? PARALLEL_LOOKAHEAD_COUNT : unchokedCount === 2 ? 2 : 1;
    const windowStart = Math.max(this.seekCursorPiece + 1, completedPiece + 1);
    const windowEnd = Math.min(this.pieceCount - 1, this.seekCursorPiece + LOOKAHEAD_PIECES);
    let launchedOrActive = 0;
    for (let idx = windowStart; idx <= windowEnd; idx++) {
      this.prioritySet.add(idx);
      if (this.verifiedCache.has(idx)) continue;
      if (this.inFlightPieces.has(idx)) {
        launchedOrActive++;
        if (launchedOrActive >= maxParallel) break;
        continue;
      }
      void this.fetchPiece(idx, false).catch(() => undefined);
      launchedOrActive++;
      if (launchedOrActive >= maxParallel) break;
    }
  }

  private async downloadPieceFromPeers(pieceIndex: number, withLookahead = true): Promise<Buffer> {
    const pieceLen = this.getExpectedPieceLength(pieceIndex);
    if (pieceLen <= 0) return Buffer.alloc(0);

    if (withLookahead) {
      this.seekCursorPiece = pieceIndex;
      this.prioritySet.clear();
      for (let i = 0; i <= LOOKAHEAD_PIECES; i++) {
        if (pieceIndex + i < this.pieceCount) this.prioritySet.add(pieceIndex + i);
      }
    }

    const numBlocks = Math.ceil(pieceLen / BLOCK_SIZE);
    const receivedBlocks: Array<Buffer | null> = Array.from({ length: numBlocks }, () => null);
    const progress: PieceProgress = {
      pieceLen,
      receivedBlocks,
      emittedUpTo: 0,
      completed: false,
      failedError: null,
      listeners: new Set(),
    };
    this.activePieceProgress.set(pieceIndex, progress);

    const notifyProgress = () => {
      for (const fn of progress.listeners) fn();
    };

    const inFlightSince = new Map<number, number>();
    const lastPeerForBlock = new Map<number, string>();
    const startedAt = Date.now();
    const deadline = startedAt + 45_000;
    let triedWebSeed = false;

    let wakeResolve: (() => void) | null = null;
    const wakeDispatch = () => {
      if (wakeResolve) {
        const fn = wakeResolve;
        wakeResolve = null;
        fn();
      }
    };

    try {
      while (!this.destroyed && Date.now() < deadline) {
        let missingCount = 0;
        for (let i = 0; i < numBlocks; i++) {
          if (!receivedBlocks[i]) missingCount++;
        }

        if (missingCount === 0) {
          const pieceBuf = Buffer.concat(receivedBlocks as Buffer[], pieceLen);
          if (this.verifyPieceHash(pieceIndex, pieceBuf)) {
            this.cacheVerifiedPiece(pieceIndex, pieceBuf);
            progress.completed = true;
            notifyProgress();
            this.scheduleLookahead(pieceIndex);
            return pieceBuf;
          }
          // If bytes were already streamed progressively, fail cleanly so client retries
          if (progress.emittedUpTo > 0) {
            const err = new Error(`Piece #${pieceIndex} failed SHA-1 verification`);
            progress.failedError = err;
            notifyProgress();
            throw err;
          }
          for (let i = 0; i < numBlocks; i++) receivedBlocks[i] = null;
          inFlightSince.clear();
          lastPeerForBlock.clear();
          continue;
        }

        const rankNow = Date.now();
        const peerRate = (p: PeerConnection) =>
          p.completedBlocks / Math.max(0.5, (rankNow - p.connectedAt) / 1000);
        const candidates = Array.from(this.peers.values())
          .filter(
            (p) =>
              p.unchoked &&
              !p.wire.destroyed &&
              p.wire.peerPieces.get(pieceIndex) &&
              p.inFlightBlocks < this.getPeerPipelineLimit(p),
          )
          .sort(
            (a, b) =>
              peerRate(b) - peerRate(a) ||
              a.failCount - b.failCount ||
              a.inFlightBlocks - b.inFlightBlocks,
          );

        if (candidates.length === 0) {
          if (Date.now() - startedAt > 4000) {
            this.statusMessage = 'Waiting for unchoked seeders — searching DHT & trackers...';
          }
          if (Date.now() - startedAt > 2500 && Date.now() - this.lastReplenishAt > 6_000) {
            this.lastReplenishAt = Date.now();
            this.replenishSwarm();
          }
          if (!triedWebSeed && this.webSeeds.length > 0 && Date.now() - startedAt >= 1200) {
            triedWebSeed = true;
            const wsBuf = await this.fetchPieceFromWebSeeds(pieceIndex, pieceLen);
            if (wsBuf) {
              for (let i = 0; i < numBlocks; i++) {
                if (!receivedBlocks[i]) {
                  const s = i * BLOCK_SIZE;
                  receivedBlocks[i] = wsBuf.subarray(s, Math.min(pieceLen, s + BLOCK_SIZE));
                }
              }
              this.cacheVerifiedPiece(pieceIndex, wsBuf);
              progress.completed = true;
              notifyProgress();
              this.scheduleLookahead(pieceIndex);
              return wsBuf;
            }
          }
          await new Promise<void>((resolve) => {
            let done = false;
            const finish = () => {
              if (done) return;
              done = true;
              clearTimeout(timer);
              this.swarmWakeListeners.delete(finish);
              resolve();
            };
            const timer = setTimeout(finish, 80);
            this.swarmWakeListeners.add(finish);
          });
          continue;
        }

        const now = Date.now();
        const endgame = missingCount <= 16;
        const hedgeWaitMs = endgame ? 180 : 420;
        const reqTimeoutMs = candidates.length >= 2 ? 2200 : 3000;
        let peerCursor = 0;

        for (let blockIdx = 0; blockIdx < numBlocks; blockIdx++) {
          if (receivedBlocks[blockIdx]) continue;
          const sentAt = inFlightSince.get(blockIdx);
          const isHedge = sentAt !== undefined;
          if (isHedge && now - sentAt < hedgeWaitMs) continue;

          let peer: PeerConnection | null = null;
          const prevAddr = lastPeerForBlock.get(blockIdx);
          for (let tries = 0; tries < candidates.length; tries++) {
            const p = candidates[(peerCursor + tries) % candidates.length];
            if (p.inFlightBlocks >= this.getPeerPipelineLimit(p)) continue;
            if (isHedge && candidates.length > 1 && p.addr === prevAddr) continue;
            peer = p;
            peerCursor = (peerCursor + tries + 1) % candidates.length;
            break;
          }
          if (!peer) continue;

          const chosenPeer = peer;
          const offset = blockIdx * BLOCK_SIZE;
          const len = Math.min(BLOCK_SIZE, pieceLen - offset);
          chosenPeer.inFlightBlocks++;
          inFlightSince.set(blockIdx, now);
          lastPeerForBlock.set(blockIdx, chosenPeer.addr);

          let settled = false;
          const reqTimer = setTimeout(() => {
            if (settled) return;
            settled = true;
            chosenPeer.inFlightBlocks = Math.max(0, chosenPeer.inFlightBlocks - 1);
            chosenPeer.failCount = Math.min(8, chosenPeer.failCount + 1);
            inFlightSince.delete(blockIdx);
            wakeDispatch();
          }, reqTimeoutMs);

          chosenPeer.wire.request(pieceIndex, offset, len, (err, block) => {
            if (settled) return;
            settled = true;
            clearTimeout(reqTimer);
            chosenPeer.inFlightBlocks = Math.max(0, chosenPeer.inFlightBlocks - 1);
            if (err || !block) {
              chosenPeer.failCount = Math.min(8, chosenPeer.failCount + 1);
              inFlightSince.delete(blockIdx);
              wakeDispatch();
              return;
            }
            chosenPeer.failCount = 0;
            chosenPeer.completedBlocks++;
            chosenPeer.lastActivityAt = Date.now();
            if (!receivedBlocks[blockIdx]) {
              receivedBlocks[blockIdx] = Buffer.from(block);
              this.bytesReceivedWindow += block.length;
              notifyProgress();
            }
            inFlightSince.delete(blockIdx);
            wakeDispatch();
          });
        }

        await new Promise<void>((resolve) => {
          let done = false;
          const listener = () => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            this.swarmWakeListeners.delete(listener);
            if (wakeResolve === listener) {
              wakeResolve = null;
            }
            resolve();
          };
          const timer = setTimeout(listener, 120);
          wakeResolve = listener;
          this.swarmWakeListeners.add(listener);
        });
      }

      if (!triedWebSeed && this.webSeeds.length > 0) {
        const wsBuf = await this.fetchPieceFromWebSeeds(pieceIndex, pieceLen);
        if (wsBuf) {
          for (let i = 0; i < numBlocks; i++) {
            if (!receivedBlocks[i]) {
              const s = i * BLOCK_SIZE;
              receivedBlocks[i] = wsBuf.subarray(s, Math.min(pieceLen, s + BLOCK_SIZE));
            }
          }
          this.cacheVerifiedPiece(pieceIndex, wsBuf);
          progress.completed = true;
          notifyProgress();
          this.scheduleLookahead(pieceIndex);
          return wsBuf;
        }
      }

      const timeoutErr = new Error(`Timed out fetching piece #${pieceIndex} from swarm peers`);
      progress.failedError = timeoutErr;
      notifyProgress();
      throw timeoutErr;
    } finally {
      if (!progress.completed && !progress.failedError) {
        progress.failedError = new Error(`Piece #${pieceIndex} download interrupted`);
        notifyProgress();
      }
      this.activePieceProgress.delete(pieceIndex);
    }
  }

  public async readByteRange(fileIndex: number, startByte: number, endByte: number): Promise<Buffer> {
    const file = this.files[fileIndex];
    if (!file) throw new Error('File index not found in torrent');

    const clampedStart = Math.max(0, startByte);
    const clampedEnd = Math.min(file.sizeBytes - 1, endByte);
    if (clampedEnd < clampedStart) return Buffer.alloc(0);

    const absStart = file.offset + clampedStart;
    const absEnd = file.offset + clampedEnd;
    const firstPiece = Math.floor(absStart / this.pieceLength);
    const lastPiece = Math.floor(absEnd / this.pieceLength);

    const chunks: Buffer[] = [];
    for (let p = firstPiece; p <= lastPiece; p++) {
      const pieceData = await this.fetchPiece(p);
      const pieceAbsStart = p * this.pieceLength;
      const sliceStart = Math.max(0, absStart - pieceAbsStart);
      const sliceEnd = Math.min(pieceData.length, absEnd - pieceAbsStart + 1);
      chunks.push(pieceData.subarray(sliceStart, sliceEnd));
    }
    return Buffer.concat(chunks);
  }

  public createByteStream(fileIndex: number, startByte: number, endByte: number): Readable {
    const file = this.files[fileIndex];
    if (!file) {
      throw new Error('File index not found');
    }

    const clampedStart = Math.max(0, startByte);
    const clampedEnd = Math.min(file.sizeBytes - 1, endByte);
    const absStart = file.offset + clampedStart;
    const absEnd = file.offset + clampedEnd;
    const firstPiece = Math.floor(absStart / this.pieceLength);
    const lastPiece = Math.floor(absEnd / this.pieceLength);

    // Eagerly start lookahead pieces in parallel with the opening piece
    this.seekCursorPiece = firstPiece;
    if (lastPiece > firstPiece) {
      this.scheduleLookahead(firstPiece);
    }

    let cancelled = false;
    let pumping = false;
    let nextP = firstPiece;
    let nextB = -1;
    let cancelWait: (() => void) | null = null;
    const session = this;

    const stream = new Readable({
      highWaterMark: 512 * 1024,
      read() {
        if (pumping || cancelled) return;
        pumping = true;
        void (async () => {
          try {
            while (nextP <= lastPiece && !cancelled) {
              const p = nextP;
              const pieceAbsStart = p * session.pieceLength;
              const pieceLen = session.getExpectedPieceLength(p);
              const sliceStart = Math.max(0, absStart - pieceAbsStart);
              const sliceEnd = Math.min(pieceLen, absEnd - pieceAbsStart + 1);
              if (sliceEnd <= sliceStart) {
                nextP++;
                nextB = -1;
                continue;
              }

              // Fast path: already SHA-1 verified in RAM cache
              const cached = session.verifiedCache.get(p);
              if (cached) {
                session.verifiedCache.delete(p);
                session.verifiedCache.set(p, cached);
                nextP++;
                nextB = -1;
                if (!stream.push(cached.subarray(sliceStart, sliceEnd))) {
                  return;
                }
                continue;
              }

              // Progressive path: flush contiguous 16KB blocks as soon as they arrive
              const fetchPromise = session.fetchPiece(p, p === firstPiece);
              fetchPromise.catch(() => undefined);

              const progress = session.activePieceProgress.get(p);
              if (!progress) {
                const pieceData = await fetchPromise;
                if (cancelled) return;
                nextP++;
                nextB = -1;
                if (!stream.push(pieceData.subarray(sliceStart, sliceEnd))) {
                  return;
                }
                continue;
              }

              const startBlock = Math.floor(sliceStart / BLOCK_SIZE);
              const endBlock = Math.floor((sliceEnd - 1) / BLOCK_SIZE);
              const bStart = nextB >= startBlock ? nextB : startBlock;

              for (let b = bStart; b <= endBlock; b++) {
                if (cancelled) return;
                while (!cancelled && !progress.receivedBlocks[b] && !progress.completed && !progress.failedError) {
                  await new Promise<void>((resolve) => {
                    const onUpdate = () => {
                      progress.listeners.delete(onUpdate);
                      if (cancelWait === onUpdate) cancelWait = null;
                      resolve();
                    };
                    cancelWait = onUpdate;
                    progress.listeners.add(onUpdate);
                  });
                }
                if (cancelled) return;
                if (progress.failedError && !progress.receivedBlocks[b]) {
                  throw progress.failedError;
                }
                const blockBuf = progress.receivedBlocks[b];
                if (!blockBuf) {
                  const fallbackData = await fetchPromise;
                  if (cancelled) return;
                  const blockAbsStart = b * BLOCK_SIZE;
                  const bSliceStart = Math.max(sliceStart, blockAbsStart) - blockAbsStart;
                  const bSliceEnd = Math.min(sliceEnd, blockAbsStart + BLOCK_SIZE) - blockAbsStart;
                  nextB = b + 1 <= endBlock ? b + 1 : -1;
                  if (nextB === -1) nextP++;
                  if (!stream.push(fallbackData.subarray(blockAbsStart + bSliceStart, blockAbsStart + bSliceEnd))) {
                    return;
                  }
                  continue;
                }

                const blockAbsStart = b * BLOCK_SIZE;
                const bSliceStart = Math.max(sliceStart, blockAbsStart) - blockAbsStart;
                const bSliceEnd = Math.min(sliceEnd, blockAbsStart + blockBuf.length) - blockAbsStart;
                nextB = b + 1 <= endBlock ? b + 1 : -1;
                if (nextB === -1) nextP++;
                if (bSliceEnd > bSliceStart) {
                  if (b + 1 > progress.emittedUpTo) progress.emittedUpTo = b + 1;
                  if (!stream.push(blockBuf.subarray(bSliceStart, bSliceEnd))) {
                    return;
                  }
                }
              }
            }
            if (!cancelled) stream.push(null);
          } catch (err) {
            if (!cancelled) {
              stream.destroy(err instanceof Error ? err : new Error('Stream error'));
            }
          } finally {
            pumping = false;
          }
        })();
      },
      destroy(err, cb) {
        cancelled = true;
        if (cancelWait) {
          const fn = cancelWait;
          cancelWait = null;
          fn();
        }
        cb(err);
      },
    });

    return stream;
  }

  public getSnapshot(): P2PSessionSnapshot {
    const slotCount = 64;
    const pieceSlots: PieceState[] = Array.from({ length: slotCount }, (_, slotIdx) => {
      if (this.pieceCount <= 0) return 'missing';
      const mappedPiece = Math.floor((slotIdx / slotCount) * this.pieceCount);
      if (this.verifiedCache.has(mappedPiece)) return 'verified';
      if (this.inFlightPieces.has(mappedPiece)) return 'fetching';
      if (this.prioritySet.has(mappedPiece)) return 'priority';
      return 'missing';
    });

    const unchokedPeers = Array.from(this.peers.values()).filter((p) => p.unchoked).length;

    return {
      infoHash: this.infoHash,
      name: this.name,
      metadataReady: this.metadataReady,
      pieceLength: this.pieceLength,
      pieceCount: this.pieceCount,
      totalSize: this.totalSize,
      files: this.files,
      discoveredPeers: this.discoveredPeers.size,
      connectedPeers: this.peers.size,
      unchokedPeers,
      downloadBps: this.lastDownloadBps,
      uploadBps: this.lastUploadBps,
      verifiedPiecesCount: this.verifiedCache.size,
      seekCursorPiece: this.seekCursorPiece,
      pieceSlots,
      statusMessage: this.statusMessage,
    };
  }

  private async announceHttpTracker(trackerUrl: string): Promise<void> {
    try {
      const infoHashBytes = Buffer.from(this.infoHash, 'hex');
      const encodeRawBytes = (buf: Buffer) =>
        Array.from(buf)
          .map((b) => `%${b.toString(16).padStart(2, '0')}`)
          .join('');

      const sep = trackerUrl.includes('?') ? '&' : '?';
      const url = `${trackerUrl}${sep}info_hash=${encodeRawBytes(infoHashBytes)}&peer_id=${encodeRawBytes(this.peerId)}&port=6881&uploaded=0&downloaded=0&left=1000000&compact=1&event=started`;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4000);
      const resp = await fetch(url, { signal: controller.signal });
      clearTimeout(timer);
      if (!resp.ok) return;

      const raw = Buffer.from(await resp.arrayBuffer());
      const decoded = bencode.decode(raw) as { peers?: Uint8Array };
      if (decoded?.peers && decoded.peers instanceof Uint8Array) {
        for (const peer of parseCompactPeers(Buffer.from(decoded.peers))) {
          this.addDiscoveredPeer(peer.host, peer.port);
        }
      }
    } catch {
      // Ignore unreachable HTTP tracker
    }
  }

  private async announceUdpTracker(trackerUrl: string): Promise<void> {
    try {
      const parsed = new URL(trackerUrl);
      const host = parsed.hostname;
      const port = Number(parsed.port) || 80;
      const socket = dgram.createSocket('udp4');
      const txId = crypto.randomInt(0, 0x7fffffff);

      const timer = setTimeout(() => {
        try {
          socket.close();
        } catch {
          // Ignore
        }
      }, 4500);

      socket.on('error', () => {
        clearTimeout(timer);
        try {
          socket.close();
        } catch {
          // Ignore
        }
      });

      socket.on('message', (msg) => {
        if (msg.length < 16) return;
        const action = msg.readUInt32BE(0);
        const rxTxId = msg.readUInt32BE(4);
        if (rxTxId !== txId) return;

        if (action === 0 && msg.length >= 16) {
          // Connect response -> send announce
          const connectionId = msg.subarray(8, 16);
          const req = Buffer.alloc(98);
          connectionId.copy(req, 0);
          req.writeUInt32BE(1, 8); // action: announce
          req.writeUInt32BE(txId, 12);
          Buffer.from(this.infoHash, 'hex').copy(req, 16);
          this.peerId.copy(req, 36);
          req.writeBigUInt64BE(0n, 56); // downloaded
          req.writeBigUInt64BE(1000000n, 64); // left
          req.writeBigUInt64BE(0n, 72); // uploaded
          req.writeUInt32BE(2, 80); // event: started
          req.writeUInt32BE(0, 84); // IP
          req.writeUInt32BE(crypto.randomInt(0, 0x7fffffff), 88); // key
          req.writeInt32BE(-1, 92); // num_want
          req.writeUInt16BE(6881, 96);
          socket.send(req, port, host);
        } else if (action === 1 && msg.length >= 20) {
          clearTimeout(timer);
          const peersBuf = msg.subarray(20);
          for (const peer of parseCompactPeers(peersBuf)) {
            this.addDiscoveredPeer(peer.host, peer.port);
          }
          try {
            socket.close();
          } catch {
            // Ignore
          }
        }
      });

      const connectReq = Buffer.alloc(16);
      connectReq.writeBigUInt64BE(0x41727101980n, 0);
      connectReq.writeUInt32BE(0, 8); // action: connect
      connectReq.writeUInt32BE(txId, 12);
      socket.send(connectReq, port, host);
    } catch {
      // Ignore invalid UDP tracker
    }
  }

  public destroy(): void {
    this.destroyed = true;
    clearInterval(this.speedTimer);
    for (const conn of this.peers.values()) {
      if (!conn.socket.destroyed) conn.socket.destroy();
      if (!conn.wire.destroyed) conn.wire.destroy();
    }
    this.peers.clear();
    this.verifiedCache.clear();
  }
}

class P2PEngine {
  private dht: DHT;
  private sessions = new Map<string, P2PTorrentSession>();

  constructor() {
    this.dht = new DHT();
    this.dht.listen(0);
    this.dht.on('peer', (peer: { host: string; port: number }, infoHash: Buffer) => {
      const hex = Buffer.from(infoHash).toString('hex').toLowerCase();
      const session = this.sessions.get(hex);
      if (session) {
        session.addDiscoveredPeer(peer.host, peer.port);
      }
    });
  }

  public addMagnet(magnetUri: string, torrentUrl?: string): P2PTorrentSession {
    const parsed = parseMagnetInputs(magnetUri);
    if (!parsed.infoHash) {
      throw new Error('Invalid magnet URI: missing btih infohash');
    }

    const existing = this.sessions.get(parsed.infoHash);
    if (existing) return existing;

    const session = new P2PTorrentSession({
      infoHash: parsed.infoHash,
      name: parsed.name,
      trackers: parsed.trackers,
      webSeeds: parsed.webSeeds,
      torrentUrl,
    });
    this.sessions.set(parsed.infoHash, session);
    session.start(this.dht);
    return session;
  }

  public addTorrentBuffer(torrentBuf: Buffer): P2PTorrentSession {
    const decoded = bencode.decode(torrentBuf) as {
      announce?: Uint8Array;
      'announce-list'?: Uint8Array[][];
      'url-list'?: Uint8Array | Uint8Array[];
      info?: Record<string, unknown>;
    };

    if (!decoded || !decoded.info) {
      throw new Error('Invalid .torrent file: missing info dictionary');
    }

    const rawInfo = bencode.encode(decoded.info);
    const infoHash = crypto.createHash('sha1').update(rawInfo).digest('hex').toLowerCase();

    const existing = this.sessions.get(infoHash);
    if (existing) return existing;

    const trackers: string[] = [];
    if (decoded.announce) trackers.push(Buffer.from(decoded.announce).toString('utf8'));
    if (Array.isArray(decoded['announce-list'])) {
      for (const tier of decoded['announce-list']) {
        if (Array.isArray(tier)) {
          for (const item of tier) {
            const url = Buffer.from(item).toString('utf8');
            if (!trackers.includes(url)) trackers.push(url);
          }
        }
      }
    }

    const webSeeds: string[] = [];
    if (decoded['url-list'] instanceof Uint8Array) {
      webSeeds.push(Buffer.from(decoded['url-list']).toString('utf8'));
    } else if (Array.isArray(decoded['url-list'])) {
      for (const ws of decoded['url-list']) {
        webSeeds.push(Buffer.from(ws).toString('utf8'));
      }
    }

    const name =
      decoded.info.name instanceof Uint8Array
        ? Buffer.from(decoded.info.name).toString('utf8')
        : `Torrent ${infoHash.slice(0, 8)}`;

    const session = new P2PTorrentSession({
      infoHash,
      name,
      trackers,
      webSeeds,
      rawInfoBuffer: rawInfo,
    });
    this.sessions.set(infoHash, session);
    session.start(this.dht);
    return session;
  }

  public getSession(infoHash: string): P2PTorrentSession | undefined {
    return this.sessions.get(normalizeInfoHash(infoHash));
  }

  public removeSession(infoHash: string): void {
    const norm = normalizeInfoHash(infoHash);
    const session = this.sessions.get(norm);
    if (session) {
      session.destroy();
      this.sessions.delete(norm);
    }
  }
}

export const p2pEngine = new P2PEngine();
