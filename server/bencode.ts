import crypto from 'node:crypto';
import type { FilePreviewKind } from '../src/types/torrent.ts';

type BencodeValue = number | Buffer | BencodeValue[] | { [key: string]: BencodeValue };

interface DecodeResult {
  value: BencodeValue;
  nextIndex: number;
  infoStart?: number;
  infoEnd?: number;
}

export interface ParsedTorrentFile {
  infoHash: string;
  name: string;
  pieceLength: number;
  totalSize: number;
  pieceCount: number;
  trackers: string[];
  webSeeds: string[];
  files: Array<{
    path: string;
    sizeBytes: number;
    isPlayable: boolean;
    previewKind: FilePreviewKind;
    directUrl?: string;
  }>;
  magnetUri: string;
}

const VIDEO_EXT = /\.(mp4|mkv|webm|mov|avi|m4v|ogv)$/i;
const AUDIO_EXT = /\.(mp3|flac|ogg|opus|wav|aac|m4a|m4b)$/i;
const PDF_EXT = /\.pdf$/i;
const TEXT_EXT = /\.(txt|md|nfo|json|xml|csv|srt|vtt|log|rs|ts|toml|yml|yaml)$/i;
const IMAGE_EXT = /\.(jpg|jpeg|png|webp|gif|svg)$/i;

export function detectPreviewKind(filePath: string): FilePreviewKind {
  if (VIDEO_EXT.test(filePath)) return 'video';
  if (AUDIO_EXT.test(filePath)) return 'audio';
  if (PDF_EXT.test(filePath)) return 'pdf';
  if (TEXT_EXT.test(filePath)) return 'text';
  if (IMAGE_EXT.test(filePath)) return 'image';
  return 'binary';
}

export function encodeBencode(value: BencodeValue | string): Buffer {
  if (typeof value === 'number') {
    return Buffer.from(`i${Math.trunc(value)}e`, 'utf8');
  }
  if (typeof value === 'string') {
    const buf = Buffer.from(value, 'utf8');
    return Buffer.concat([Buffer.from(`${buf.length}:`, 'utf8'), buf]);
  }
  if (Buffer.isBuffer(value)) {
    return Buffer.concat([Buffer.from(`${value.length}:`, 'utf8'), value]);
  }
  if (Array.isArray(value)) {
    const items = value.map((v) => encodeBencode(v));
    return Buffer.concat([Buffer.from('l', 'utf8'), ...items, Buffer.from('e', 'utf8')]);
  }
  const keys = Object.keys(value).sort();
  const chunks: Buffer[] = [Buffer.from('d', 'utf8')];
  for (const key of keys) {
    chunks.push(encodeBencode(key));
    chunks.push(encodeBencode(value[key]));
  }
  chunks.push(Buffer.from('e', 'utf8'));
  return Buffer.concat(chunks);
}

export function buildTorrentBuffer(opts: {
  name: string;
  pieceLength: number;
  files: Array<{ path: string; sizeBytes: number }>;
  trackers: string[];
  webSeeds?: string[];
  comment?: string;
}): Buffer {
  const pieceLength = Math.max(16384, opts.pieceLength || 262144);
  const totalBytes = Math.max(
    1,
    opts.files.reduce((sum, f) => sum + Math.max(1, f.sizeBytes), 0),
  );
  const pieceCount = Math.min(256, Math.max(1, Math.ceil(totalBytes / pieceLength)));
  const pieces = Buffer.alloc(pieceCount * 20);
  for (let i = 0; i < pieceCount; i++) {
    const digest = crypto
      .createHash('sha1')
      .update(`${opts.name}:${i}:${totalBytes}`)
      .digest();
    digest.copy(pieces, i * 20);
  }

  const infoDict: { [key: string]: BencodeValue } = {
    name: Buffer.from(opts.name, 'utf8'),
    'piece length': pieceLength,
    pieces,
  };

  if (opts.files.length <= 1) {
    infoDict['length'] = Math.max(1, opts.files[0]?.sizeBytes ?? totalBytes);
  } else {
    infoDict['files'] = opts.files.map((f) => ({
      length: Math.max(1, f.sizeBytes),
      path: f.path.split('/').map((seg) => Buffer.from(seg, 'utf8')),
    }));
  }

  const root: { [key: string]: BencodeValue } = {
    announce: Buffer.from(opts.trackers[0] ?? 'udp://tracker.opentrackr.org:1337/announce', 'utf8'),
    'created by': Buffer.from('TorrentWebPlayer/1.0 (Rust Core)', 'utf8'),
    'creation date': Math.floor(Date.now() / 1000),
    info: infoDict,
  };

  if (opts.trackers.length > 0) {
    root['announce-list'] = opts.trackers.map((tr) => [Buffer.from(tr, 'utf8')]);
  }
  if (opts.webSeeds && opts.webSeeds.length > 0) {
    root['url-list'] = opts.webSeeds.map((u) => Buffer.from(u, 'utf8'));
  }
  if (opts.comment) {
    root['comment'] = Buffer.from(opts.comment, 'utf8');
  }

  return encodeBencode(root);
}

function decodeAt(buf: Buffer, offset: number, captureInfoSpan: boolean): DecodeResult {
  const byte = buf[offset];
  if (byte === undefined) {
    throw new Error('Unexpected end of bencoded buffer');
  }

  if (byte === 0x69) {
    const end = buf.indexOf(0x65, offset + 1);
    if (end === -1) throw new Error('Unterminated bencode integer');
    const num = Number(buf.subarray(offset + 1, end).toString('utf8'));
    if (!Number.isFinite(num)) throw new Error('Invalid bencode integer');
    return { value: num, nextIndex: end + 1 };
  }

  if (byte === 0x6c) {
    const list: BencodeValue[] = [];
    let cursor = offset + 1;
    while (cursor < buf.length && buf[cursor] !== 0x65) {
      const item = decodeAt(buf, cursor, false);
      list.push(item.value);
      cursor = item.nextIndex;
    }
    if (buf[cursor] !== 0x65) throw new Error('Unterminated bencode list');
    return { value: list, nextIndex: cursor + 1 };
  }

  if (byte === 0x64) {
    const dict: { [key: string]: BencodeValue } = {};
    let cursor = offset + 1;
    let infoStart: number | undefined;
    let infoEnd: number | undefined;

    while (cursor < buf.length && buf[cursor] !== 0x65) {
      const keyRes = decodeAt(buf, cursor, false);
      if (!Buffer.isBuffer(keyRes.value)) {
        throw new Error('Bencode dictionary key must be a byte string');
      }
      const key = keyRes.value.toString('utf8');
      cursor = keyRes.nextIndex;

      const valStart = cursor;
      const valRes = decodeAt(buf, cursor, false);
      dict[key] = valRes.value;
      cursor = valRes.nextIndex;

      if (captureInfoSpan && key === 'info') {
        infoStart = valStart;
        infoEnd = cursor;
      }
    }
    if (buf[cursor] !== 0x65) throw new Error('Unterminated bencode dictionary');
    return { value: dict, nextIndex: cursor + 1, infoStart, infoEnd };
  }

  if (byte >= 0x30 && byte <= 0x39) {
    const colon = buf.indexOf(0x3a, offset);
    if (colon === -1) throw new Error('Invalid bencode byte string length');
    const len = Number(buf.subarray(offset, colon).toString('utf8'));
    if (!Number.isFinite(len) || len < 0) throw new Error('Negative bencode string length');
    const start = colon + 1;
    const end = start + len;
    if (end > buf.length) throw new Error('Bencode string exceeds buffer length');
    return { value: buf.subarray(start, end), nextIndex: end };
  }

  throw new Error(`Unexpected bencode token at offset ${offset}`);
}

function buildWebSeedDirectUrl(
  webSeedBase: string,
  torrentName: string,
  filePath: string,
  isMultiFile: boolean,
): string {
  const base = webSeedBase.endsWith('/') ? webSeedBase : `${webSeedBase}/`;
  if (!isMultiFile) {
    // If webSeedBase already points to the file or ends with the filename
    if (webSeedBase.toLowerCase().endsWith(filePath.toLowerCase())) {
      return webSeedBase;
    }
    return `${base}${encodeURIComponent(filePath)}`;
  }
  const encodedPath = filePath.split('/').map(encodeURIComponent).join('/');
  return `${base}${encodeURIComponent(torrentName)}/${encodedPath}`;
}

export function parseTorrentBuffer(buf: Buffer): ParsedTorrentFile {
  const decoded = decodeAt(buf, 0, true);
  const root = decoded.value;
  if (
    typeof root !== 'object' ||
    root === null ||
    Array.isArray(root) ||
    Buffer.isBuffer(root)
  ) {
    throw new Error('Torrent root must be a bencoded dictionary');
  }

  const info = root['info'];
  if (
    typeof info !== 'object' ||
    info === null ||
    Array.isArray(info) ||
    Buffer.isBuffer(info) ||
    decoded.infoStart === undefined ||
    decoded.infoEnd === undefined
  ) {
    throw new Error('Missing info dictionary in .torrent file');
  }

  const infoSlice = buf.subarray(decoded.infoStart, decoded.infoEnd);
  const infoHash = crypto.createHash('sha1').update(infoSlice).digest('hex');

  const name = Buffer.isBuffer(info['name']) ? info['name'].toString('utf8') : 'Unnamed Torrent';
  const pieceLength = typeof info['piece length'] === 'number' ? info['piece length'] : 262144;
  const piecesBuf = Buffer.isBuffer(info['pieces']) ? info['pieces'] : Buffer.alloc(0);
  const pieceCount = Math.max(1, Math.floor(piecesBuf.length / 20));

  const webSeeds: string[] = [];
  if (Buffer.isBuffer(root['url-list'])) {
    webSeeds.push(root['url-list'].toString('utf8'));
  } else if (Array.isArray(root['url-list'])) {
    for (const entry of root['url-list']) {
      if (Buffer.isBuffer(entry)) {
        webSeeds.push(entry.toString('utf8'));
      }
    }
  }

  const primaryWebSeed = webSeeds.find((u) => u.startsWith('https://'));
  const isMultiFile = Array.isArray(info['files']);

  const files: ParsedTorrentFile['files'] = [];
  let totalSize = 0;

  if (Array.isArray(info['files'])) {
    for (const entry of info['files']) {
      if (
        typeof entry === 'object' &&
        entry !== null &&
        !Array.isArray(entry) &&
        !Buffer.isBuffer(entry)
      ) {
        const length = typeof entry['length'] === 'number' ? entry['length'] : 0;
        const pathParts = Array.isArray(entry['path'])
          ? entry['path']
              .filter((p): p is Buffer => Buffer.isBuffer(p))
              .map((p) => p.toString('utf8'))
          : [name];
        const filePath = pathParts.join('/');
        const previewKind = detectPreviewKind(filePath);
        totalSize += length;
        files.push({
          path: filePath,
          sizeBytes: length,
          isPlayable: previewKind === 'video' || previewKind === 'audio',
          previewKind,
          directUrl: primaryWebSeed
            ? buildWebSeedDirectUrl(primaryWebSeed, name, filePath, isMultiFile)
            : undefined,
        });
      }
    }
  } else {
    const length = typeof info['length'] === 'number' ? info['length'] : 0;
    const previewKind = detectPreviewKind(name);
    totalSize = length;
    files.push({
      path: name,
      sizeBytes: length,
      isPlayable: previewKind === 'video' || previewKind === 'audio',
      previewKind,
      directUrl: primaryWebSeed
        ? buildWebSeedDirectUrl(primaryWebSeed, name, name, false)
        : undefined,
    });
  }

  const trackers: string[] = [];
  if (Buffer.isBuffer(root['announce'])) {
    trackers.push(root['announce'].toString('utf8'));
  }
  if (Array.isArray(root['announce-list'])) {
    for (const tier of root['announce-list']) {
      if (Array.isArray(tier)) {
        for (const item of tier) {
          if (Buffer.isBuffer(item)) {
            const url = item.toString('utf8');
            if (!trackers.includes(url)) trackers.push(url);
          }
        }
      }
    }
  }

  const trParams = trackers
    .slice(0, 6)
    .map((tr) => `&tr=${encodeURIComponent(tr)}`)
    .join('');
  const wsParams = webSeeds
    .slice(0, 3)
    .map((ws) => `&ws=${encodeURIComponent(ws)}`)
    .join('');
  const magnetUri = `magnet:?xt=urn:btih:${infoHash}&dn=${encodeURIComponent(name)}${trParams}${wsParams}`;

  return {
    infoHash,
    name,
    pieceLength,
    totalSize,
    pieceCount,
    trackers,
    webSeeds,
    files,
    magnetUri,
  };
}
