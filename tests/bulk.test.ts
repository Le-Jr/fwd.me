import { describe, expect, it } from "vitest";
import { batches, pasteLines } from "@/lib/bulk";

describe("pasteLines", () => {
  it("trims, drops blanks and repeats", () => {
    expect(pasteLines("  a - b \n\n A - B\nhttps://deezer.com/track/1\n")).toEqual(["a - b", "https://deezer.com/track/1"]);
  });

  it("reads m3u titles and skips comments and local files", () => {
    const m3u = "#EXTM3U\n#EXTINF:215,Racionais - Negro Drama\n/music/negro drama.mp3\n#EXTINF:-1,Daft Punk - One More Time\nC:\\music\\omt.flac\n";
    expect(pasteLines(m3u)).toEqual(["Racionais - Negro Drama", "Daft Punk - One More Time"]);
  });

  it("caps the number of lines", () => {
    const text = Array.from({ length: 20 }, (_, i) => `song ${i}`).join("\n");
    expect(pasteLines(text, 5)).toHaveLength(5);
  });
});

describe("batches", () => {
  it("splits into fixed-size groups, keeping order", () => {
    expect(batches([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(batches([], 3)).toEqual([]);
  });
});
