import type { MediaRelease } from '../types/torrent';

export async function downloadDotTorrent(release: MediaRelease): Promise<void> {
  const resp = await fetch('/api/download-torrent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: release.title,
      pieceLengthBytes: release.pieceLengthBytes,
      files: release.files.map((f) => ({ path: f.path, sizeBytes: f.sizeBytes })),
      trackers: release.trackers,
      torrentDownloadUrl: release.torrentDownloadUrl,
      archiveIdentifier: release.archiveIdentifier,
    }),
  });

  if (!resp.ok) {
    throw new Error('Failed to generate .torrent file');
  }

  const blob = await resp.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeName = release.title.replace(/[^\w.-]+/g, '_').slice(0, 64) || 'release';
  a.href = url;
  a.download = `${safeName}.torrent`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
