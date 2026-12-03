export type PlatformId = "spotify" | "ytmusic" | "youtube" | "deezer" | "amazon";

export type Links = Partial<Record<PlatformId, string>>;

export interface Track {
  title: string;
  artist: string;
  album?: string;
  cover?: string;
  isrc?: string;
  /** seconds */
  duration?: number;
  links: Links;
}

export type ReactionKind = "fire" | "skull";

export type Reactions = Record<ReactionKind, number>;

export interface StoredTrack extends Track {
  id: string;
  position: number;
  resolvedAt: number | null;
  /** 🔥 / 💀 counts, no login: each browser remembers its own taps */
  reactions: Reactions;
}

export interface Mix {
  id: string;
  /**
   * Subject, note and sender, AES-GCM encrypted in the browser (lib/crypto.ts).
   * The key lives only in the share link's #fragment. Null on legacy mixes,
   * created before encryption, which keep those fields in plaintext below.
   */
  secret: string | null;
  /** legacy plaintext fields: empty / null on encrypted mixes */
  title: string;
  note: string | null;
  author: string | null;
  createdAt: number;
  /** times someone other than the sender forwarded it: each one adds a "FW:" to the subject */
  forwards: number;
  /** has an edit link (mixes made before edit links have none) */
  editable: boolean;
  tracks: StoredTrack[];
}
