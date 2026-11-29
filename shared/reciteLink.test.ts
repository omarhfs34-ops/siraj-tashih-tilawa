import { describe, expect, it } from "vitest";
import { canRecord, parseReciteLink } from "./reciteLink";

describe("recite link from the mushaf", () => {
  const surahs = [{ id: 1, ayahs: 7 }, { id: 112, ayahs: 4 }];

  it("returns none when the link has no parameters", () => {
    expect(parseReciteLink("", surahs)).toEqual({ kind: "none" });
    expect(parseReciteLink("?other=1", surahs)).toEqual({ kind: "none" });
  });

  it("returns a valid selection from the list", () => {
    expect(parseReciteLink("?surah=112&ayah=4", surahs)).toEqual({ kind: "valid", surah: 112, ayah: 4 });
  });

  it("marks surahs or ayahs outside the list as unavailable", () => {
    expect(parseReciteLink("?surah=2&ayah=255", surahs)).toEqual({ kind: "unavailable" });
    expect(parseReciteLink("?surah=1&ayah=8", surahs)).toEqual({ kind: "unavailable" });
  });

  it("marks invalid values as unavailable", () => {
    for (const search of ["?surah=1&ayah=0", "?surah=1&ayah=abc", "?surah=x&ayah=1", "?surah=1", "?ayah=1", "?surah=1&ayah=1.5", "?surah=1&ayah=-1"]) {
      expect(parseReciteLink(search, surahs)).toEqual({ kind: "unavailable" });
    }
  });
});

describe("recording permission after a recite link", () => {
  const text = "نص تجريبي غير قرآني";

  it("blocks recording after an unavailable link until the student changes the selection", () => {
    expect(canRecord({ kind: "unavailable" }, false, text)).toBe(false);
    expect(canRecord({ kind: "unavailable" }, true, text)).toBe(true);
  });

  it("keeps a valid link and a page without a link open for recording", () => {
    expect(canRecord({ kind: "valid", surah: 112, ayah: 4 }, false, text)).toBe(true);
    expect(canRecord({ kind: "none" }, false, text)).toBe(true);
  });

  it("blocks recording when the ayah has no source text", () => {
    expect(canRecord({ kind: "none" }, false, null)).toBe(false);
    expect(canRecord({ kind: "unavailable" }, true, null)).toBe(false);
  });
});
