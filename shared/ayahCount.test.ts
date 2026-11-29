import { describe, expect, it } from "vitest";
import { formatAyahCount, formatHarakatCount, formatPlacesCount } from "./ayahCount";

describe("formatHarakatCount", () => {
  it("matches the counted noun at 1, 2, 3, 10 and 11", () => {
    expect(formatHarakatCount(1)).toBe("حركة واحدة");
    expect(formatHarakatCount(2)).toBe("حركتان");
    expect(formatHarakatCount(3)).toBe("3 حركات");
    expect(formatHarakatCount(10)).toBe("10 حركات");
    expect(formatHarakatCount(11)).toBe("11 حركة");
  });
});

describe("formatPlacesCount", () => {
  it("matches the counted noun at 1, 2, 3, 10 and 11", () => {
    expect(formatPlacesCount(1)).toBe("موضع واحد");
    expect(formatPlacesCount(2)).toBe("موضعان");
    expect(formatPlacesCount(3)).toBe("3 مواضع");
    expect(formatPlacesCount(10)).toBe("10 مواضع");
    expect(formatPlacesCount(11)).toBe("11 موضعًا");
  });
});

describe("formatAyahCount", () => {
  it("uses the singular phrase for one and the dual for two", () => {
    expect(formatAyahCount(1)).toBe("آية واحدة");
    expect(formatAyahCount(2)).toBe("آيتان");
  });

  it("uses the plural when the remainder by 100 is from 3 to 10", () => {
    for (const count of [3, 7, 10, 103, 110]) {
      expect(formatAyahCount(count), String(count)).toBe(`${count} آيات`);
    }
  });

  it("uses the singular noun for every other count", () => {
    for (const count of [11, 40, 100, 101, 111, 286]) {
      expect(formatAyahCount(count), String(count)).toBe(`${count} آية`);
    }
  });
});
