import { isPlatformId, isTrustedLink } from "./platforms";
import type { Links, Track } from "./types";

export function cleanString(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function cleanUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/** Tracks come from the browser, so rebuild them field by field. */
export function cleanTrack(input: unknown): Track | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as Record<string, unknown>;

  const links: Links = {};
  if (raw.links && typeof raw.links === "object") {
    for (const [id, url] of Object.entries(raw.links as Record<string, unknown>)) {
      if (isPlatformId(id) && typeof url === "string" && isTrustedLink(id, url)) links[id] = url;
    }
  }

  const title = cleanString(raw.title, 200);
  const artist = cleanString(raw.artist, 200);
  if (!title || Object.keys(links).length === 0) return null;

  const duration = Number(raw.duration);
  return {
    title,
    artist: artist || "Artista desconhecido",
    album: cleanString(raw.album, 200) || undefined,
    cover: cleanUrl(raw.cover),
    isrc: /^[A-Z0-9]{12}$/i.test(String(raw.isrc ?? "")) ? String(raw.isrc).toUpperCase() : undefined,
    duration: Number.isFinite(duration) && duration > 0 ? Math.round(duration) : undefined,
    links,
  };
}

export type TrackListResult<T> = { ok: true; tracks: T[] } | { ok: false; error: string };

/**
 * Validates a whole track list, keeping every position: the encrypted ratings
 * and notes are keyed by position, so one bad track rejects the list instead of
 * shifting the rest. With `keepIds`, `{ id }` entries (tracks already saved) pass as they are.
 */
export function cleanTrackList(input: unknown, max: number): TrackListResult<Track>;
export function cleanTrackList(input: unknown, max: number, keepIds: true): TrackListResult<Track | { id: string }>;
export function cleanTrackList(input: unknown, max: number, keepIds = false): TrackListResult<Track | { id: string }> {
  if (!Array.isArray(input)) return { ok: false, error: "formato inválido" };
  if (input.length === 0) return { ok: false, error: "adiciona pelo menos uma faixa" };
  if (input.length > max) return { ok: false, error: `no máximo ${max} faixas por FWD` };
  const tracks: (Track | { id: string })[] = [];
  for (const [i, raw] of input.entries()) {
    const id = (raw as { id?: unknown } | null)?.id;
    if (keepIds && typeof id === "string" && /^[a-zA-Z0-9]{10}$/.test(id)) {
      tracks.push({ id });
      continue;
    }
    const track = cleanTrack(raw);
    if (!track) return { ok: false, error: `a faixa ${i + 1} veio quebrada. tira ela e tenta de novo` };
    tracks.push(track);
  }
  return { ok: true, tracks };
}
