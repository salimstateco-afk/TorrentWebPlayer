export interface ParsedMagnet {
  infoHash: string;
  displayName: string;
  trackers: string[];
  exactLengthBytes?: number;
}

export function parseMagnetUri(uri: string): ParsedMagnet | null {
  const trimmed = uri.trim();
  if (!trimmed.toLowerCase().startsWith('magnet:?')) return null;

  const query = trimmed.slice('magnet:?'.length);
  const params = query.split('&');
  let infoHash = '';
  let displayName = '';
  const trackers: string[] = [];
  let exactLengthBytes: number | undefined;

  for (const param of params) {
    const eqIndex = param.indexOf('=');
    if (eqIndex === -1) continue;
    const key = param.slice(0, eqIndex);
    const rawVal = param.slice(eqIndex + 1);
    let val = rawVal;
    try {
      val = decodeURIComponent(rawVal.replace(/\+/g, ' '));
    } catch {
      val = rawVal;
    }

    if (key === 'xt' && val.toLowerCase().startsWith('urn:btih:')) {
      const candidate = val.slice('urn:btih:'.length).toLowerCase();
      if (candidate.length === 40 || candidate.length === 32) {
        infoHash = candidate;
      }
    } else if (key === 'dn' && !displayName) {
      displayName = val;
    } else if (key === 'tr') {
      trackers.push(val);
    } else if (key === 'xl') {
      const parsed = Number(val);
      if (Number.isFinite(parsed) && parsed > 0) exactLengthBytes = parsed;
    }
  }

  if (!infoHash) return null;
  return {
    infoHash,
    displayName: displayName || `Torrent ${infoHash.slice(0, 8)}`,
    trackers:
      trackers.length > 0
        ? trackers
        : ['wss://tracker.openwebtorrent.com', 'udp://tracker.opentrackr.org:1337/announce'],
    exactLengthBytes,
  };
}
