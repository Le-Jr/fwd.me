import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { InStatement } from "@libsql/client";
import { getDb } from "./db";
import type { Links, Mix, ReactionKind, Reactions, StoredTrack, Track } from "./types";

const ALPHABET = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function shortId(length: number): string {
  let id = "";
  for (const byte of randomBytes(length)) id += ALPHABET[byte % ALPHABET.length];
  return id;
}

export const TRACK_ID_RE = /^[a-zA-Z0-9]{10}$/;
/** The edit token: 32 random bytes, base64url. Only its SHA-256 is stored. */
export const EDIT_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

interface MixRow {
  id: string;
  title: string;
  note: string | null;
  author: string | null;
  created_at: number;
  secret: string | null;
  forwards: number | null;
  edit_hash: string | null;
}

interface TrackRow {
  id: string;
  position: number;
  title: string;
  artist: string;
  album: string | null;
  cover: string | null;
  isrc: string | null;
  duration: number | null;
  links: string;
  resolved_at: number | null;
  fire: number | null;
  skull: number | null;
}

function toTrack(row: TrackRow): StoredTrack {
  return {
    id: row.id,
    position: Number(row.position),
    title: row.title,
    artist: row.artist,
    album: row.album ?? undefined,
    cover: row.cover ?? undefined,
    isrc: row.isrc ?? undefined,
    duration: row.duration == null ? undefined : Number(row.duration),
    links: JSON.parse(row.links) as Links,
    resolvedAt: row.resolved_at == null ? null : Number(row.resolved_at),
    reactions: { fire: Number(row.fire ?? 0), skull: Number(row.skull ?? 0) },
  };
}

function insertTrack(mixId: string, position: number, t: Track): InStatement {
  return {
    sql: `INSERT INTO tracks (id, mix_id, position, title, artist, album, cover, isrc, duration, links)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      shortId(10),
      mixId,
      position,
      t.title,
      t.artist,
      t.album ?? null,
      t.cover ?? null,
      t.isrc ?? null,
      t.duration ?? null,
      JSON.stringify(t.links),
    ],
  };
}

/**
 * `secret` is the encrypted subject/note/sender envelope; the server never sees them in plaintext.
 * Returns the new id and a one-time edit token (only its hash is kept).
 */
export async function createMix(input: { secret: string; tracks: Track[] }): Promise<{ id: string; editToken: string }> {
  const db = await getDb();
  const id = shortId(7);
  const editToken = randomBytes(32).toString("base64url");

  // one round trip, applied atomically
  await db.batch(
    [
      {
        sql: "INSERT INTO mixes (id, title, note, author, created_at, secret, edit_hash) VALUES (?, '', NULL, NULL, ?, ?, ?)",
        args: [id, Date.now(), input.secret, hashToken(editToken)],
      },
      ...input.tracks.map((t, i) => insertTrack(id, i, t)),
    ],
    "write",
  );
  return { id, editToken };
}

/** Constant-time check of an edit token against the stored hash. */
export async function checkEditToken(mixId: string, token: unknown): Promise<boolean> {
  if (typeof token !== "string" || !EDIT_TOKEN_RE.test(token)) return false;
  const db = await getDb();
  const { rows } = await db.execute({ sql: "SELECT edit_hash FROM mixes WHERE id = ?", args: [mixId] });
  const stored = rows[0]?.edit_hash;
  if (typeof stored !== "string") return false;
  const a = Buffer.from(hashToken(token), "hex");
  const b = Buffer.from(stored, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

/** A track in an edit: an existing one (by id, kept with its links and reactions) or a new one. */
export type EditTrack = { id: string } | Track;

/**
 * Replaces the envelope and the track list in one atomic batch. Existing tracks
 * only move; new ones are inserted; the ones left out are deleted.
 */
export async function updateMix(mixId: string, input: { secret: string; tracks: EditTrack[] }): Promise<void> {
  const db = await getDb();
  const { rows } = await db.execute({ sql: "SELECT id FROM tracks WHERE mix_id = ?", args: [mixId] });
  const existing = new Set(rows.map((r) => String(r.id)));
  const kept = new Set<string>();

  const statements: InStatement[] = [
    { sql: "UPDATE mixes SET secret = ? WHERE id = ?", args: [input.secret, mixId] },
  ];
  input.tracks.forEach((t, position) => {
    if ("title" in t) {
      statements.push(insertTrack(mixId, position, t));
    } else if (existing.has(t.id) && !kept.has(t.id)) {
      kept.add(t.id);
      statements.push({ sql: "UPDATE tracks SET position = ? WHERE id = ? AND mix_id = ?", args: [position, t.id, mixId] });
    } else {
      throw new Error(`faixa ${t.id} não é desse FWD`);
    }
  });
  for (const id of existing) {
    if (!kept.has(id)) statements.push({ sql: "DELETE FROM tracks WHERE id = ? AND mix_id = ?", args: [id, mixId] });
  }
  await db.batch(statements, "write");
}

/** +1 / -1 on a 🔥 or 💀 count (never below zero). Returns the new counts, or null for an unknown track. */
export async function reactToTrack(trackId: string, kind: ReactionKind, delta: 1 | -1): Promise<Reactions | null> {
  const db = await getDb();
  const column = kind === "fire" ? "fire" : "skull";
  const { rows } = await db.execute({
    sql: `UPDATE tracks SET ${column} = MAX(0, ${column} + ?) WHERE id = ? RETURNING fire, skull`,
    args: [delta, trackId],
  });
  const row = rows[0];
  return row ? { fire: Number(row.fire), skull: Number(row.skull) } : null;
}

/** One more "FW:". Returns the new count, or null for an unknown mix. */
export async function countForward(mixId: string): Promise<number | null> {
  const db = await getDb();
  const { rows } = await db.execute({
    sql: "UPDATE mixes SET forwards = forwards + 1 WHERE id = ? RETURNING forwards",
    args: [mixId],
  });
  return rows[0] ? Number(rows[0].forwards) : null;
}

export async function getMix(id: string): Promise<Mix | null> {
  const db = await getDb();
  const [mixes, tracks] = await db.batch(
    [
      { sql: "SELECT * FROM mixes WHERE id = ?", args: [id] },
      { sql: "SELECT * FROM tracks WHERE mix_id = ? ORDER BY position", args: [id] },
    ],
    "read",
  );
  const mix = mixes.rows[0] as unknown as MixRow | undefined;
  if (!mix) return null;
  return {
    id: mix.id,
    secret: mix.secret ?? null,
    title: mix.title,
    note: mix.note,
    author: mix.author,
    createdAt: Number(mix.created_at),
    forwards: Number(mix.forwards ?? 0),
    editable: mix.edit_hash != null,
    tracks: (tracks.rows as unknown as TrackRow[]).map(toTrack),
  };
}

export async function getTrack(id: string): Promise<StoredTrack | null> {
  const db = await getDb();
  const { rows } = await db.execute({ sql: "SELECT * FROM tracks WHERE id = ?", args: [id] });
  return rows[0] ? toTrack(rows[0] as unknown as TrackRow) : null;
}

export async function saveTrackLinks(id: string, links: Links): Promise<void> {
  const db = await getDb();
  await db.execute({
    sql: "UPDATE tracks SET links = ?, resolved_at = ? WHERE id = ?",
    args: [JSON.stringify(links), Date.now(), id],
  });
}

export async function cacheGet<T>(key: string, maxAgeMs: number): Promise<T | null> {
  const db = await getDb();
  const { rows } = await db.execute({ sql: "SELECT value, created_at FROM cache WHERE key = ?", args: [key] });
  const row = rows[0] as unknown as { value: string; created_at: number } | undefined;
  if (!row || Date.now() - Number(row.created_at) > maxAgeMs) return null;
  return JSON.parse(row.value) as T;
}

export async function cacheSet(key: string, value: unknown): Promise<void> {
  const db = await getDb();
  await db.execute({
    sql: "INSERT OR REPLACE INTO cache (key, value, created_at) VALUES (?, ?, ?)",
    args: [key, JSON.stringify(value), Date.now()],
  });
}
