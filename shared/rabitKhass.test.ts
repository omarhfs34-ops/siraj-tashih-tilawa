import { createHmac } from "crypto";
import { describe, expect, it } from "vitest";
import {
  buildPrivateLink,
  checkStudent,
  computeSeal,
  constantTimeEqual,
  constantTimeEqualText,
  generateSecret,
  LinkError,
  type LinkErrorCode,
  parsePrivateLink,
  verifySeal,
} from "./rabitKhass";
import {
  FINGERPRINT_PATTERN,
  LINK_FRAGMENT_TAG,
  LINK_VERSION,
  SEAL_CONTEXT,
  SEAL_PATTERN,
  SECRET_PATTERN,
} from "./rabitKhassConst";

// الأسرار تُولَّد في الذاكرة وحدها، ولا يُكتب في هذا الملف شيء على القرص
const sealSecret = generateSecret();
const otherSealSecret = generateSecret();
const resultsSecret = generateSecret();
const fingerprint = "0123456789abcdef".repeat(4);
const studentId = "t_Ab3-xY9_kLm2";
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const NO_REVOKED: ReadonlySet<string> = new Set();

function expectLinkError(fn: () => unknown, code: LinkErrorCode) {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(LinkError);
    expect((error as LinkError).code).toBe(code);
    return;
  }
  throw new Error(`expected a LinkError ${code}, but nothing was thrown`);
}

describe("secrets", () => {
  it("a generated secret has the expected shape, and two differ", () => {
    expect(sealSecret).toMatch(SECRET_PATTERN);
    expect(generateSecret()).not.toBe(generateSecret());
  });
});

describe("seal", () => {
  it("the correct seal is accepted", async () => {
    const seal = await computeSeal(sealSecret, studentId);
    expect(seal).toMatch(SEAL_PATTERN);
    expect(await verifySeal(sealSecret, studentId, seal)).toBe(true);
    expect(await checkStudent({ sealSecret, studentId, seal, revokedIds: NO_REVOKED })).toBe("OK");
  });

  it("the seal equals an independent HMAC-SHA-256 over the documented text", async () => {
    const independent = createHmac("sha256", Buffer.from(sealSecret, "ascii"))
      .update(`${SEAL_CONTEXT}\n${LINK_VERSION}\n${studentId}`, "utf8")
      .digest("base64url");
    expect(await computeSeal(sealSecret, studentId)).toBe(independent);
  });

  it("a seal altered in any single character is rejected", async () => {
    const seal = await computeSeal(sealSecret, studentId);
    for (let i = 0; i < seal.length; i++) {
      for (const replacement of ALPHABET) {
        if (replacement === seal[i]) continue;
        const altered = seal.slice(0, i) + replacement + seal.slice(i + 1);
        expect(await verifySeal(sealSecret, studentId, altered)).toBe(false);
      }
    }
  }, 120_000);

  it("a student id altered in any single character is rejected", async () => {
    const seal = await computeSeal(sealSecret, studentId);
    for (let i = 0; i < studentId.length; i++) {
      const replacement = studentId[i] === "A" ? "B" : "A";
      const altered = studentId.slice(0, i) + replacement + studentId.slice(i + 1);
      expect(await verifySeal(sealSecret, altered, seal)).toBe(false);
      expect(await checkStudent({ sealSecret, studentId: altered, seal, revokedIds: NO_REVOKED })).toBe("BAD_SEAL");
    }
  });

  it("a seal that is longer, shorter, empty or not text is rejected", async () => {
    const seal = await computeSeal(sealSecret, studentId);
    for (const bad of [seal + "A", seal.slice(0, -1), "", seal + "=", ` ${seal}`, undefined, null, 7, [seal]]) {
      expect(await verifySeal(sealSecret, studentId, bad)).toBe(false);
    }
  });

  it("a seal made with another secret is rejected", async () => {
    const foreign = await computeSeal(otherSealSecret, studentId);
    expect(await verifySeal(sealSecret, studentId, foreign)).toBe(false);
  });

  it("one student's seal does not pass for another student", async () => {
    const seal = await computeSeal(sealSecret, studentId);
    expect(await verifySeal(sealSecret, "t_other", seal)).toBe(false);
  });

  it("a malformed seal secret is refused, and the message does not carry it", async () => {
    const bad = "short-secret";
    await expect(computeSeal(bad, studentId)).rejects.toThrow(/expected shape/);
    await expect(computeSeal(bad, studentId)).rejects.not.toThrow(new RegExp(bad));
  });
});

describe("revocation", () => {
  it("a revoked student is rejected even with a correct seal", async () => {
    const seal = await computeSeal(sealSecret, studentId);
    const revokedIds = new Set([studentId]);
    expect(await checkStudent({ sealSecret, studentId, seal, revokedIds })).toBe("REVOKED");
  });

  it("revoking one student does not reject another", async () => {
    const seal = await computeSeal(sealSecret, "t_other");
    const revokedIds = new Set([studentId]);
    expect(await checkStudent({ sealSecret, studentId: "t_other", seal, revokedIds })).toBe("OK");
  });

  it("revocation is not disclosed to a wrong seal", async () => {
    const foreign = await computeSeal(otherSealSecret, studentId);
    const revokedIds = new Set([studentId]);
    expect(await checkStudent({ sealSecret, studentId, seal: foreign, revokedIds })).toBe("BAD_SEAL");
  });
});

describe("student id pattern", () => {
  const outside = ["", "a.b", "../x", "/etc/passwd", "a b", "a\nb", "a/b", "a#b", "é", "x".repeat(65), undefined, null, 5];

  it("an id outside the pattern is rejected before any seal check", async () => {
    const seal = await computeSeal(sealSecret, studentId);
    for (const bad of outside) {
      expect(await verifySeal(sealSecret, bad, seal)).toBe(false);
      expect(await checkStudent({ sealSecret, studentId: bad, seal, revokedIds: NO_REVOKED })).toBe("BAD_ID");
    }
  });

  it("no seal can be computed for an id outside the pattern", async () => {
    for (const bad of outside) {
      await expect(computeSeal(sealSecret, bad as string)).rejects.toMatchObject({ code: "BAD_ID" });
    }
  });

  it("an id of the longest allowed length is accepted", async () => {
    const longest = "x".repeat(64);
    const seal = await computeSeal(sealSecret, longest);
    expect(await verifySeal(sealSecret, longest, seal)).toBe(true);
  });
});

describe("constant-time comparison", () => {
  // يعدّ القراءات من كل عنصر، ليثبت أن المقارنة لا تخرج مبكرًا
  function counted(values: number[]) {
    const counter = { reads: 0 };
    const proxy = new Proxy(values, {
      get(target, key, receiver) {
        if (typeof key === "string" && /^\d+$/.test(key)) counter.reads++;
        return Reflect.get(target, key, receiver);
      },
    });
    return { proxy: proxy as ArrayLike<number>, counter };
  }

  it("gives the right answer", () => {
    expect(constantTimeEqual([1, 2, 3], [1, 2, 3])).toBe(true);
    expect(constantTimeEqual([1, 2, 3], [1, 2, 4])).toBe(false);
    expect(constantTimeEqual([9, 2, 3], [1, 2, 3])).toBe(false);
    expect(constantTimeEqual([1, 2, 3], [1, 2])).toBe(false);
    expect(constantTimeEqual([1, 2], [1, 2, 3])).toBe(false);
    expect(constantTimeEqual([1, 2, 0], [1, 2])).toBe(false);
    expect(constantTimeEqual([], [])).toBe(true);
    expect(constantTimeEqualText("abc", "abc")).toBe(true);
    expect(constantTimeEqualText("abc", "abd")).toBe(false);
    expect(constantTimeEqualText("abc", "abcd")).toBe(false);
  });

  it("reads every element whether the difference is first, last, or absent", () => {
    const expected = Array.from({ length: 43 }, (_, i) => i + 1);
    const cases = {
      equal: [...expected],
      firstDiffers: [0, ...expected.slice(1)],
      lastDiffers: [...expected.slice(0, -1), 0],
      allDiffer: expected.map(() => 0),
    };
    const reads: Record<string, [number, number]> = {};
    for (const [name, presented] of Object.entries(cases)) {
      const a = counted(presented);
      const b = counted([...expected]);
      constantTimeEqual(a.proxy, b.proxy);
      reads[name] = [a.counter.reads, b.counter.reads];
    }
    for (const name of Object.keys(cases)) {
      expect(reads[name]).toEqual([expected.length, expected.length]);
    }
  });
});

describe("private link", () => {
  const site = "https://example.org/tasmee3/";

  it("build then parse returns the same parts, and the site address is a parameter", async () => {
    const seal = await computeSeal(sealSecret, studentId);
    const parts = { studentId, seal, resultsSecret, keyFingerprint: fingerprint };
    for (const address of [site, "https://another.example/", "http://127.0.0.1:3000/t.html", "http://localhost:3000/"]) {
      const link = buildPrivateLink(address, parts);
      expect(link.startsWith(`${address}#${LINK_FRAGMENT_TAG}.`)).toBe(true);
      expect(parsePrivateLink(link)).toEqual(parts);
      expect(parsePrivateLink(link.slice(link.indexOf("#")))).toEqual(parts);
      expect(parsePrivateLink(link.slice(link.indexOf("#") + 1))).toEqual(parts);
    }
  });

  it("everything secret sits after the # sign", async () => {
    const seal = await computeSeal(sealSecret, studentId);
    const link = buildPrivateLink(site, { studentId, seal, resultsSecret, keyFingerprint: fingerprint });
    const beforeHash = link.slice(0, link.indexOf("#"));
    expect(beforeHash).toBe(site);
    for (const value of [studentId, seal, resultsSecret, fingerprint]) {
      expect(beforeHash.includes(value)).toBe(false);
    }
    expect(new URL(link).search).toBe("");
  });

  it("the parsed seal still verifies, and a link altered in id or seal does not", async () => {
    const seal = await computeSeal(sealSecret, studentId);
    const link = buildPrivateLink(site, { studentId, seal, resultsSecret, keyFingerprint: fingerprint });
    const parsed = parsePrivateLink(link);
    expect(await verifySeal(sealSecret, parsed.studentId, parsed.seal)).toBe(true);

    const start = link.indexOf("#") + 1 + LINK_FRAGMENT_TAG.length + 1;
    const end = start + studentId.length + 1 + seal.length;
    for (let i = start; i < end; i++) {
      if (link[i] === ".") continue;
      const replacement = link[i] === "A" ? "B" : "A";
      const altered = link.slice(0, i) + replacement + link.slice(i + 1);
      const alteredParts = parsePrivateLink(altered);
      expect(await verifySeal(sealSecret, alteredParts.studentId, alteredParts.seal)).toBe(false);
    }
  });

  it("an unsafe or malformed site address is refused", async () => {
    const seal = await computeSeal(sealSecret, studentId);
    const parts = { studentId, seal, resultsSecret, keyFingerprint: fingerprint };
    for (const bad of [
      "http://example.org/",
      "ftp://example.org/",
      "example.org",
      "",
      "https://example.org/#x",
      "https://example.org/#",
      "https://user:pass@example.org/",
      "javascript:alert(1)",
    ]) {
      expectLinkError(() => buildPrivateLink(bad, parts), "BAD_SITE_URL");
    }
  });

  it("parts of the wrong shape are refused when building", async () => {
    const seal = await computeSeal(sealSecret, studentId);
    const parts = { studentId, seal, resultsSecret, keyFingerprint: fingerprint };
    expectLinkError(() => buildPrivateLink(site, { ...parts, studentId: "a.b" }), "BAD_ID");
    expectLinkError(() => buildPrivateLink(site, { ...parts, seal: seal.slice(1) }), "BAD_SEAL");
    expectLinkError(() => buildPrivateLink(site, { ...parts, resultsSecret: "short" }), "BAD_RESULTS_SECRET");
    expectLinkError(() => buildPrivateLink(site, { ...parts, keyFingerprint: fingerprint.toUpperCase() }), "BAD_FINGERPRINT");
    expectLinkError(() => buildPrivateLink(site, { ...parts, keyFingerprint: fingerprint.slice(1) }), "BAD_FINGERPRINT");
  });

  it("a fragment of the wrong shape is refused when parsing", async () => {
    const seal = await computeSeal(sealSecret, studentId);
    const good = [LINK_FRAGMENT_TAG, studentId, seal, resultsSecret, fingerprint];
    expect(fingerprint).toMatch(FINGERPRINT_PATTERN);
    expectLinkError(() => parsePrivateLink(""), "BAD_FORMAT");
    expectLinkError(() => parsePrivateLink(site), "BAD_FORMAT");
    expectLinkError(() => parsePrivateLink(good.slice(0, 4).join(".")), "BAD_FORMAT");
    expectLinkError(() => parsePrivateLink([...good, "extra"].join(".")), "BAD_FORMAT");
    expectLinkError(() => parsePrivateLink(["s0", ...good.slice(1)].join(".")), "BAD_VERSION");
    expectLinkError(() => parsePrivateLink([`s${LINK_VERSION + 1}`, ...good.slice(1)].join(".")), "BAD_VERSION");
    expectLinkError(() => parsePrivateLink([good[0], "bad id", ...good.slice(2)].join(".")), "BAD_ID");
    expectLinkError(() => parsePrivateLink([good[0], good[1], "x", good[3], good[4]].join(".")), "BAD_SEAL");
    expectLinkError(() => parsePrivateLink([good[0], good[1], good[2], "x", good[4]].join(".")), "BAD_RESULTS_SECRET");
    expectLinkError(() => parsePrivateLink([good[0], good[1], good[2], good[3], "x"].join(".")), "BAD_FINGERPRINT");
  });

  it("no error message carries a secret or a seal", async () => {
    const seal = await computeSeal(sealSecret, studentId);
    const fragment = [LINK_FRAGMENT_TAG, "bad id", seal, resultsSecret, fingerprint].join(".");
    try {
      parsePrivateLink(fragment);
      throw new Error("expected a LinkError");
    } catch (error) {
      const message = (error as Error).message;
      expect(message.includes(seal)).toBe(false);
      expect(message.includes(resultsSecret)).toBe(false);
    }
  });
});
