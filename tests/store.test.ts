import { beforeAll, describe, expect, it } from "vitest";
import type { Track } from "@/lib/types";

// an in-memory libSQL database, one per test file (lib/db.ts keeps a single client)
beforeAll(() => {
  process.env.TURSO_DATABASE_URL = ":memory:";
});

const store = () => import("@/lib/store");
const SECRET = "v1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA";
const track = (title: string): Track => ({ title, artist: "Djavan", links: { deezer: `https://www.deezer.com/track/${title.length}` } });

describe("edit links", () => {
  it("creates a FWD with an edit token that only checks against its own hash", async () => {
    const { createMix, checkEditToken, getMix } = await store();
    const { id, editToken } = await createMix({ secret: SECRET, tracks: [track("Oceano")] });
    expect(editToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await checkEditToken(id, editToken)).toBe(true);
    expect(await checkEditToken(id, editToken.replace(/^./, (c) => (c === "A" ? "B" : "A")))).toBe(false);
    expect(await checkEditToken(id, "short")).toBe(false);
    expect(await checkEditToken("nope123", editToken)).toBe(false);
    const mix = await getMix(id);
    expect(mix).toMatchObject({ editable: true, forwards: 0 });
    expect(JSON.stringify(mix)).not.toContain(editToken);
  });

  it("reorders, keeps, adds and drops tracks, keeping saved tracks' reactions", async () => {
    const { createMix, getMix, updateMix, reactToTrack } = await store();
    const { id } = await createMix({ secret: SECRET, tracks: [track("A"), track("BB"), track("CCC")] });
    const [a, b, c] = (await getMix(id))!.tracks;
    await reactToTrack(c.id, "fire", 1);

    await updateMix(id, { secret: SECRET.replace("v1.A", "v1.B"), tracks: [{ id: c.id }, track("DDDD"), { id: a.id }] });
    const mix = (await getMix(id))!;
    expect(mix.secret).toContain("v1.B");
    expect(mix.tracks.map((t) => t.title)).toEqual(["CCC", "DDDD", "A"]);
    expect(mix.tracks[0]).toMatchObject({ id: c.id, reactions: { fire: 1, skull: 0 } });
    expect(mix.tracks.some((t) => t.id === b.id)).toBe(false);
  });

  it("refuses a track id from another FWD, changing nothing", async () => {
    const { createMix, getMix, updateMix } = await store();
    const one = await createMix({ secret: SECRET, tracks: [track("A")] });
    const two = await createMix({ secret: SECRET, tracks: [track("B")] });
    const foreign = (await getMix(two.id))!.tracks[0].id;
    await expect(updateMix(one.id, { secret: SECRET, tracks: [{ id: foreign }] })).rejects.toThrow();
    expect((await getMix(one.id))!.tracks.map((t) => t.title)).toEqual(["A"]);
  });
});

describe("reactions and forwards", () => {
  it("counts 🔥 / 💀 up and down, never below zero", async () => {
    const { createMix, getMix, reactToTrack } = await store();
    const { id } = await createMix({ secret: SECRET, tracks: [track("A")] });
    const t = (await getMix(id))!.tracks[0];
    expect(await reactToTrack(t.id, "fire", 1)).toEqual({ fire: 1, skull: 0 });
    expect(await reactToTrack(t.id, "skull", 1)).toEqual({ fire: 1, skull: 1 });
    expect(await reactToTrack(t.id, "skull", -1)).toEqual({ fire: 1, skull: 0 });
    expect(await reactToTrack(t.id, "skull", -1)).toEqual({ fire: 1, skull: 0 });
    expect(await reactToTrack("nope", "fire", 1)).toBeNull();
  });

  it("adds one forward at a time", async () => {
    const { createMix, countForward, getMix } = await store();
    const { id } = await createMix({ secret: SECRET, tracks: [track("A")] });
    expect(await countForward(id)).toBe(1);
    expect(await countForward(id)).toBe(2);
    expect((await getMix(id))!.forwards).toBe(2);
    expect(await countForward("nope")).toBeNull();
  });
});
