/**
 * End-to-end encryption for a mix's personal fields (subject, note, sender).
 *
 * The browser generates a random 256-bit key, encrypts the fields with
 * AES-256-GCM and sends only the ciphertext. The key travels in the share
 * link's fragment (`/m/<id>#k=<key>`), which browsers never send to the server,
 * so neither the database nor the server can read these fields. Tracks stay in
 * plaintext: the server needs them to look up links.
 *
 * Each track's rating and note from the sender ride in the same envelope.
 *
 * Envelope: `v1.<iv>.<ciphertext+tag>`, base64url, 12-byte IV, AAD "fwd.fm/v1".
 * Uses Web Crypto only, so the same code runs in the browser, Node and tests.
 */

/** The sender's take on one track: 0–5 tapes in half steps, and a short note. */
export interface TrackNote {
  rating?: number;
  note?: string;
}

export interface MixSecret {
  title: string;
  note: string;
  author: string;
  /** keyed by track position; absent on mixes made before track notes */
  tracks?: Record<number, TrackNote>;
}

export const MAX_RATING = 5;
export const TRACK_NOTE_MAX = 280;

/** Snaps a rating to 0–5 in half steps; anything else becomes 0 (unrated). */
export function cleanRating(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.min(MAX_RATING, Math.max(0, Math.round(n * 2) / 2));
}

/** Drops empty entries and out-of-range values, so the envelope only carries what was written. */
export function cleanTrackNotes(input: unknown, count = Infinity): Record<number, TrackNote> {
  const out: Record<number, TrackNote> = {};
  if (!input || typeof input !== "object") return out;
  for (const [key, raw] of Object.entries(input as Record<string, unknown>)) {
    const index = Number(key);
    if (!Number.isInteger(index) || index < 0 || index >= count || !raw || typeof raw !== "object") continue;
    const entry = raw as Record<string, unknown>;
    const rating = cleanRating(entry.rating);
    const note = typeof entry.note === "string" ? entry.note.trim().slice(0, TRACK_NOTE_MAX) : "";
    if (!rating && !note) continue;
    out[index] = { ...(rating ? { rating } : {}), ...(note ? { note } : {}) };
  }
  return out;
}

const VERSION = "v1";
const AAD = new TextEncoder().encode("fwd.fm/v1");
const KEY_BYTES = 32;
const IV_BYTES = 12;

/**
 * What the server accepts as a stored envelope (also caps its size). Room for
 * the letter plus a rating and a full note on each of 500 tracks.
 */
export const ENVELOPE_RE = /^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22,320000}$/;
/** A key as it appears in the link fragment. */
export const KEY_RE = /^[A-Za-z0-9_-]{43}$/;

export class DecryptError extends Error {}

function toB64url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function importKey(key: string, usage: KeyUsage): Promise<CryptoKey> {
  if (!KEY_RE.test(key)) throw new DecryptError("chave inválida");
  return crypto.subtle.importKey("raw", fromB64url(key), "AES-GCM", false, [usage]);
}

/** New random key, base64url (43 chars). */
export function generateKey(): string {
  return toB64url(crypto.getRandomValues(new Uint8Array(KEY_BYTES)));
}

export async function encryptSecret(key: string, secret: MixSecret): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const tracks = cleanTrackNotes(secret.tracks);
  const body = Object.keys(tracks).length ? { ...secret, tracks } : { title: secret.title, note: secret.note, author: secret.author };
  const plain = new TextEncoder().encode(JSON.stringify(body));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: AAD },
    await importKey(key, "encrypt"),
    plain,
  );
  return `${VERSION}.${toB64url(iv)}.${toB64url(new Uint8Array(cipher))}`;
}

/** Throws DecryptError on a wrong key, a tampered envelope or a bad format. */
export async function decryptSecret(key: string, envelope: string): Promise<MixSecret> {
  const [version, iv, data] = envelope.split(".");
  if (version !== VERSION || !iv || !data) throw new DecryptError("formato desconhecido");
  let plain: ArrayBuffer;
  try {
    plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromB64url(iv), additionalData: AAD },
      await importKey(key, "decrypt"),
      fromB64url(data),
    );
  } catch (err) {
    if (err instanceof DecryptError) throw err;
    throw new DecryptError("não foi possível descriptografar");
  }
  const parsed = JSON.parse(new TextDecoder().decode(plain)) as Partial<MixSecret>;
  const secret: MixSecret = {
    title: String(parsed.title ?? ""),
    note: String(parsed.note ?? ""),
    author: String(parsed.author ?? ""),
  };
  const tracks = cleanTrackNotes(parsed.tracks);
  if (Object.keys(tracks).length) secret.tracks = tracks;
  return secret;
}

/** Reads `e`, the secret edit token, from a hash like `#k=<key>&e=<token>`. Same shape as a key. */
export function editTokenFromHash(hash: string): string | null {
  const e = new URLSearchParams(hash.replace(/^#/, "")).get("e");
  return e && KEY_RE.test(e) ? e : null;
}

/** Reads `k` from a location hash like `#k=<key>`. */
export function keyFromHash(hash: string): string | null {
  const k = new URLSearchParams(hash.replace(/^#/, "")).get("k");
  return k && KEY_RE.test(k) ? k : null;
}
