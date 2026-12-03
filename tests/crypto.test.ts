import { describe, expect, it } from "vitest";
import {
  DecryptError,
  decryptSecret,
  encryptSecret,
  ENVELOPE_RE,
  generateKey,
  KEY_RE,
  keyFromHash,
  editTokenFromHash,
  cleanRating,
  cleanTrackNotes,
  TRACK_NOTE_MAX,
} from "@/lib/crypto";

const secret = { title: "daft punk pra viagem 🚗", note: "ouve no talo\nsério", author: "Leandro" };

describe("generateKey", () => {
  it("makes distinct 256-bit base64url keys", () => {
    const a = generateKey();
    const b = generateKey();
    expect(a).toMatch(KEY_RE);
    expect(a).not.toBe(b);
  });
});

describe("encryptSecret / decryptSecret", () => {
  it("round-trips unicode fields", async () => {
    const key = generateKey();
    const env = await encryptSecret(key, secret);
    expect(env).toMatch(ENVELOPE_RE);
    expect(await decryptSecret(key, env)).toEqual(secret);
  });

  it("never leaks plaintext and uses a fresh IV each time", async () => {
    const key = generateKey();
    const a = await encryptSecret(key, secret);
    const b = await encryptSecret(key, secret);
    expect(a).not.toBe(b);
    expect(a).not.toContain("Leandro");
    expect(atob(a.split(".")[2].replace(/-/g, "+").replace(/_/g, "/"))).not.toContain("Leandro");
  });

  it("rejects the wrong key", async () => {
    const env = await encryptSecret(generateKey(), secret);
    await expect(decryptSecret(generateKey(), env)).rejects.toBeInstanceOf(DecryptError);
  });

  it("rejects a tampered ciphertext", async () => {
    const key = generateKey();
    const env = await encryptSecret(key, secret);
    const [v, iv, data] = env.split(".");
    const flipped = (data[5] === "A" ? "B" : "A") + "";
    const tampered = `${v}.${iv}.${data.slice(0, 5)}${flipped}${data.slice(6)}`;
    await expect(decryptSecret(key, tampered)).rejects.toBeInstanceOf(DecryptError);
  });

  it("rejects malformed keys and envelopes", async () => {
    const key = generateKey();
    await expect(decryptSecret("short", await encryptSecret(key, secret))).rejects.toBeInstanceOf(DecryptError);
    await expect(decryptSecret(key, "v2.abc.def")).rejects.toBeInstanceOf(DecryptError);
    await expect(decryptSecret(key, "garbage")).rejects.toBeInstanceOf(DecryptError);
  });
});

describe("keyFromHash", () => {
  it("reads a valid k from the fragment", () => {
    const key = generateKey();
    expect(keyFromHash(`#k=${key}`)).toBe(key);
    expect(keyFromHash(`k=${key}`)).toBe(key);
  });

  it("ignores missing or malformed keys", () => {
    expect(keyFromHash("")).toBeNull();
    expect(keyFromHash("#x=1")).toBeNull();
    expect(keyFromHash("#k=tooshort")).toBeNull();
  });
});

describe("track notes", () => {
  it("round-trips ratings and notes keyed by position", async () => {
    const key = generateKey();
    const tracks = { 0: { rating: 4.5, note: "o refrão 🔥" }, 3: { rating: 2 }, 7: { note: "pula o intro" } };
    const env = await encryptSecret(key, { ...secret, tracks });
    expect(env).toMatch(ENVELOPE_RE);
    expect(await decryptSecret(key, env)).toEqual({ ...secret, tracks });
  });

  it("leaves tracks out when nothing was rated or noted", async () => {
    const key = generateKey();
    const env = await encryptSecret(key, { ...secret, tracks: { 0: { rating: 0, note: "  " } } });
    expect(await decryptSecret(key, env)).toEqual(secret);
  });

  it("fits a full note and rating on 500 tracks", async () => {
    const tracks = Object.fromEntries(
      Array.from({ length: 500 }, (_, i) => [i, { rating: 3.5, note: "x".repeat(TRACK_NOTE_MAX) }]),
    );
    expect(await encryptSecret(generateKey(), { ...secret, tracks })).toMatch(ENVELOPE_RE);
  });
});

describe("cleanRating / cleanTrackNotes", () => {
  it("snaps ratings to half steps within 0–5", () => {
    expect(cleanRating(3.3)).toBe(3.5);
    expect(cleanRating(3.2)).toBe(3);
    expect(cleanRating(9)).toBe(5);
    expect(cleanRating(-1)).toBe(0);
    expect(cleanRating("abc")).toBe(0);
  });

  it("drops bad keys, out-of-range positions and empty entries, and caps notes", () => {
    const out = cleanTrackNotes(
      { "-1": { rating: 3 }, x: { rating: 3 }, 1: { rating: 0 }, 2: { note: "y".repeat(400) }, 9: { rating: 5 } },
      5,
    );
    expect(Object.keys(out)).toEqual(["2"]);
    expect(out[2].note).toHaveLength(TRACK_NOTE_MAX);
  });
});

describe("editTokenFromHash", () => {
  it("reads e next to k, and ignores bad values", () => {
    const k = generateKey();
    const e = generateKey();
    expect(editTokenFromHash(`#k=${k}&e=${e}`)).toBe(e);
    expect(keyFromHash(`#k=${k}&e=${e}`)).toBe(k);
    expect(editTokenFromHash(`#k=${k}`)).toBeNull();
    expect(editTokenFromHash("#e=short")).toBeNull();
  });
});
