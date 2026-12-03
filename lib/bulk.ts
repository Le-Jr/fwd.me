/**
 * Bulk paste: turns whatever was pasted or dropped (links, "artista - música",
 * an .m3u playlist) into clean lines, and splits them into small batches so the
 * composer can show progress and fill the tape as each batch comes back.
 */

/** Tracks one FWD can hold. */
export const MAX_TRACKS = 500;
/** Lines one paste can hold; /api/resolve still takes at most 100 per request. */
export const MAX_PASTE_LINES = 500;
/** Lines per /api/resolve call: small enough to show progress, big enough to stay quick. */
export const BATCH_LINES = 8;

const EXTINF = /^#EXTINF:[^,]*,(.+)$/i;

/** Trims, keeps m3u track titles, drops comments, blanks and repeats (case-insensitive). */
export function pasteLines(text: string, max = MAX_PASTE_LINES): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.trim();
    const extinf = line.match(EXTINF);
    if (extinf) line = extinf[1].trim();
    else if (line.startsWith("#")) continue;
    // a local file path from an .m3u is useless here; its #EXTINF line already counted
    if (!line || /^(file:|[a-z]:\\|\/)/i.test(line) || /\.(mp3|flac|m4a|ogg|wav|aac)$/i.test(line)) continue;
    const key = line.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(line);
    if (out.length >= max) break;
  }
  return out;
}

export function batches<T>(items: T[], size = BATCH_LINES): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
