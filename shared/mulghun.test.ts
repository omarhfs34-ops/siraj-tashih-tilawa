import { describe, expect, it } from "vitest";
import { MAX_RESULT_FILES, MAX_REVOKED_LIST_BYTES } from "./istiqbalConst";
import { encodeRevokedList, parseRevokedList, RevokedListError, revokedListFor, type RevokedList } from "./mulghun";
import { resultsName } from "./natija";
import { generateSecret } from "./rabitKhass";

// أسوأ حال للحجم: كل معرّف بأطول ما يقبله النمط، 64 حرفًا، وكل اسم ملف نتائج 64 حرفًا
const worstId = (i: number) => `t_${String(i).padStart(62, "0")}`;
const worstName = (i: number) => i.toString(16).padStart(64, "0");
const worstList = (n: number): RevokedList => ({
  ids: Array.from({ length: n }, (_, i) => worstId(i)),
  resultsNames: Array.from({ length: n }, (_, i) => worstName(i)),
});

function fits(n: number): boolean {
  try {
    encodeRevokedList(worstList(n));
    return true;
  } catch (error) {
    if (error instanceof RevokedListError) return false;
    throw error;
  }
}

// أكبر عدد من الملغَين يسعه الحد في أسوأ حال، بالبحث الثنائي
function largestFitting(): number {
  let low = 0;
  let high = 1;
  while (fits(high)) high *= 2;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (fits(middle)) low = middle;
    else high = middle;
  }
  return low;
}

const thousandBytes = encodeRevokedList(worstList(MAX_RESULT_FILES)).length;
const largest = largestFitting();
const bytesOf = (text: string) => new TextEncoder().encode(text);

describe("the revoked list format", () => {
  it("takes the revoked students alone, in roster order, with their derived results names", async () => {
    const secrets = [generateSecret(), generateSecret(), generateSecret()];
    const students = [
      { id: "t_one", revoked: true, resultsSecret: secrets[0] },
      { id: "t_two", revoked: false, resultsSecret: secrets[1] },
      { id: "t_three", revoked: true, resultsSecret: secrets[2] },
    ];
    expect(await revokedListFor(students)).toEqual({
      ids: ["t_one", "t_three"],
      resultsNames: [await resultsName(secrets[0]), await resultsName(secrets[2])],
    });
  });

  it("an empty list is valid, and is written exactly so", () => {
    const bytes = encodeRevokedList({ ids: [], resultsNames: [] });
    expect(new TextDecoder().decode(bytes)).toBe('{"version":1,"ids":[],"resultsNames":[]}\n');
    expect(parseRevokedList(bytes)).toEqual({ ids: [], resultsNames: [] });
  });

  it("what is written is read back as it was", () => {
    const list = { ids: ["t_a", "t_b"], resultsNames: [worstName(1), worstName(2)] };
    expect(parseRevokedList(encodeRevokedList(list))).toEqual(list);
  });

  it("writing refuses an entry outside its pattern, or repeated", () => {
    for (const list of [
      { ids: ["a.b"], resultsNames: [] },
      { ids: ["t_a", "t_a"], resultsNames: [] },
      { ids: [], resultsNames: ["abc"] },
      { ids: [], resultsNames: [worstName(1), worstName(1)] },
    ]) {
      expect(() => encodeRevokedList(list), JSON.stringify(list)).toThrow(RevokedListError);
    }
  });

  it("reading refuses anything off the format", () => {
    const valid = '{"version":1,"ids":[],"resultsNames":[]}';
    const bad: Uint8Array[] = [
      "[]",
      "{}",
      "null",
      "not json",
      '{"version":2,"ids":[],"resultsNames":[]}',
      '{"version":"1","ids":[],"resultsNames":[]}',
      '{"version":1,"ids":[]}',
      '{"version":1,"ids":[],"resultsNames":[],"extra":1}',
      '{"version":1,"ids":{},"resultsNames":[]}',
      '{"version":1,"ids":[1],"resultsNames":[]}',
    ].map(bytesOf);
    bad.push(new Uint8Array([0xef, 0xbb, 0xbf, ...bytesOf(valid)]));
    bad.push(new Uint8Array([0x7b, 0xff, 0x7d]));
    for (const bytes of bad) {
      expect(() => parseRevokedList(bytes), new TextDecoder().decode(bytes)).toThrow(RevokedListError);
    }
  });
});

describe(`the size limit, measured at worst: ${MAX_RESULT_FILES} revoked students take ${thousandBytes} bytes, and at most ${largest} fit`, () => {
  it("as many revoked students as results files fit, at worst", () => {
    expect(thousandBytes).toBeLessThanOrEqual(MAX_REVOKED_LIST_BYTES);
  });

  it("the largest that fits is written and read back, and one more is refused", () => {
    expect(largest).toBeGreaterThanOrEqual(MAX_RESULT_FILES);
    const bytes = encodeRevokedList(worstList(largest));
    expect(bytes.length).toBeLessThanOrEqual(MAX_REVOKED_LIST_BYTES);
    expect(parseRevokedList(bytes).ids).toHaveLength(largest);
    expect(() => encodeRevokedList(worstList(largest + 1))).toThrow(RevokedListError);
  });

  it("reading refuses a file over the limit", () => {
    expect(() => parseRevokedList(new Uint8Array(MAX_REVOKED_LIST_BYTES + 1).fill(0x20))).toThrow(RevokedListError);
  });
});
