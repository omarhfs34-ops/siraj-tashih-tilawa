import { describe, expect, it } from "vitest";
import {
  buildPayload,
  PAYLOAD_DESC_MAX_BYTES,
  PAYLOAD_MAGIC,
  PAYLOAD_PREFIX_BYTES,
  PAYLOAD_VERSION,
  PAYLOAD_VERSION_NO_CONSENT,
  payloadOverheadBytes,
  type PayloadInfo,
  parsePayload,
} from "./hamula";

const info: PayloadInfo = {
  surah: 112,
  fromAyah: 1,
  toAyah: 4,
  mimeType: "audio/webm;codecs=opus",
  recordedAt: "2026-11-17T10:11:12Z",
  consent: { textVersion: 1, granted: false, minor: false },
};

function audio(size: number): Uint8Array {
  return globalThis.crypto.getRandomValues(new Uint8Array(size));
}

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return undefined;
}

describe("payload: round trip", () => {
  it("what is built is read back exactly, the description and the audio", () => {
    const sound = audio(5000);
    const payload = buildPayload(info, sound);
    const back = parsePayload(payload);
    expect(back.info).toEqual(info);
    expect(Buffer.from(back.audio).equals(Buffer.from(sound))).toBe(true);
    expect(payload.length).toBe(payloadOverheadBytes(info) + sound.length);
  });

  it("the audio type of both phone families is kept as given", () => {
    for (const mimeType of ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg; codecs=opus", "audio/mp4;codecs=mp4a.40.2", 'audio/webm; codecs="opus"']) {
      expect(parsePayload(buildPayload({ ...info, mimeType }, audio(10))).info.mimeType).toBe(mimeType);
    }
  });

  it("the layout is the documented one", () => {
    const payload = buildPayload(info, audio(3));
    expect(new TextDecoder().decode(payload.subarray(0, 4))).toBe(PAYLOAD_MAGIC);
    expect(payload[4]).toBe(PAYLOAD_VERSION);
    const length = new DataView(payload.buffer).getUint32(5);
    expect(PAYLOAD_PREFIX_BYTES).toBe(9);
    expect(JSON.parse(new TextDecoder().decode(payload.subarray(9, 9 + length)))).toEqual(info);
    expect(payload.length).toBe(9 + length + 3);
  });

  it("a payload read from the middle of a larger buffer is read correctly", () => {
    const payload = buildPayload(info, audio(20));
    const larger = new Uint8Array(payload.length + 7);
    larger.set(payload, 7);
    expect(parsePayload(larger.subarray(7)).info).toEqual(info);
  });

  it("empty audio is allowed by the format; the page refuses it separately", () => {
    expect(parsePayload(buildPayload(info, new Uint8Array(0))).audio.length).toBe(0);
  });
});

describe("payload: what is refused", () => {
  it("a bad description is refused when building", () => {
    const bad: unknown[] = [
      { ...info, surah: 0 },
      { ...info, surah: 1.5 },
      { ...info, fromAyah: 0 },
      { ...info, fromAyah: 5, toAyah: 4 },
      { ...info, mimeType: "" },
      { ...info, mimeType: "video/mp4" },
      { ...info, mimeType: "audio/" },
      { ...info, mimeType: `audio/webm;${"x".repeat(200)}` },
      { ...info, recordedAt: "2026-11-17" },
      { ...info, extra: "field" },
      { surah: 1, fromAyah: 1, toAyah: 1, mimeType: "audio/mp4" },
    ];
    for (const one of bad) {
      expect(codeOf(() => buildPayload(one as PayloadInfo, audio(1))), JSON.stringify(one)).toBe("BAD_INFO");
    }
  });

  it("a short, foreign, or later payload is refused when reading", () => {
    const payload = buildPayload(info, audio(10));
    expect(codeOf(() => parsePayload(payload.subarray(0, PAYLOAD_PREFIX_BYTES - 1)))).toBe("TRUNCATED");
    const foreign = new Uint8Array(payload);
    foreign[0] = "X".charCodeAt(0);
    expect(codeOf(() => parsePayload(foreign))).toBe("BAD_MAGIC");
    const later = new Uint8Array(payload);
    later[4] = PAYLOAD_VERSION + 1;
    expect(codeOf(() => parsePayload(later))).toBe("BAD_VERSION");
    const length = new DataView(payload.buffer).getUint32(5);
    expect(codeOf(() => parsePayload(payload.subarray(0, PAYLOAD_PREFIX_BYTES + length - 1)))).toBe("TRUNCATED");
  });

  it("a declared description length over the limit is refused before reading it", () => {
    const payload = new Uint8Array(buildPayload(info, audio(10)));
    new DataView(payload.buffer).setUint32(5, PAYLOAD_DESC_MAX_BYTES + 1);
    expect(codeOf(() => parsePayload(payload))).toBe("BAD_INFO");
  });

  it("a description that is not UTF-8 JSON, or has the wrong fields, is refused when reading", () => {
    const payload = new Uint8Array(buildPayload(info, audio(10)));
    payload[PAYLOAD_PREFIX_BYTES] = 0xff;
    expect(codeOf(() => parsePayload(payload))).toBe("BAD_INFO");

    const desc = new TextEncoder().encode(JSON.stringify({ ...info, surah: "112" }));
    const forged = new Uint8Array(PAYLOAD_PREFIX_BYTES + desc.length);
    forged.set(new TextEncoder().encode(PAYLOAD_MAGIC), 0);
    forged[4] = PAYLOAD_VERSION;
    new DataView(forged.buffer).setUint32(5, desc.length);
    forged.set(desc, PAYLOAD_PREFIX_BYTES);
    expect(codeOf(() => parsePayload(forged))).toBe("BAD_INFO");
  });
});

// حمولة الإصدار 1 كما كانت الصفحة تبنيها قبل الإذن
function legacyV1(desc: Record<string, unknown>, sound: Uint8Array): Uint8Array {
  const bytes = new TextEncoder().encode(JSON.stringify(desc));
  const out = new Uint8Array(PAYLOAD_PREFIX_BYTES + bytes.length + sound.length);
  out.set(new TextEncoder().encode(PAYLOAD_MAGIC), 0);
  out[4] = PAYLOAD_VERSION_NO_CONSENT;
  new DataView(out.buffer).setUint32(5, bytes.length);
  out.set(bytes, PAYLOAD_PREFIX_BYTES);
  out.set(sound, PAYLOAD_PREFIX_BYTES + bytes.length);
  return out;
}

const { consent: _noConsent, ...infoV1 } = info;

describe("payload: consent (version 2)", () => {
  it("version 2 is written, and the consent is read back as chosen", () => {
    expect(PAYLOAD_VERSION).toBe(2);
    for (const consent of [
      { textVersion: 1, granted: false, minor: false },
      { textVersion: 1, granted: true, minor: false },
      { textVersion: 1, granted: true, minor: true },
    ]) {
      const payload = buildPayload({ ...info, consent }, audio(10));
      expect(payload[4]).toBe(2);
      expect(parsePayload(payload).info.consent).toEqual(consent);
    }
  });

  it("version 1 is still read, as without consent", () => {
    const sound = audio(50);
    const back = parsePayload(legacyV1(infoV1, sound));
    expect(back.info).toEqual({ ...infoV1, consent: null });
    expect(Buffer.from(back.audio).equals(Buffer.from(sound))).toBe(true);
  });

  it("version 1 with a consent key, or version 2 without one, is refused", () => {
    expect(codeOf(() => parsePayload(legacyV1({ ...infoV1, consent: { textVersion: 1, granted: true, minor: false } }, audio(5))))).toBe("BAD_INFO");
    const v2WithoutConsent = legacyV1(infoV1, audio(5));
    v2WithoutConsent[4] = PAYLOAD_VERSION;
    expect(codeOf(() => parsePayload(v2WithoutConsent))).toBe("BAD_INFO");
  });

  it("consent has exactly its keys, a known text version, and minor only with consent; and none cannot be built", () => {
    const bad: unknown[] = [
      null,
      undefined,
      { textVersion: 1, granted: true },
      { textVersion: 1, granted: true, minor: false, scope: "SIRAJ_AND_OTHERS" },
      { textVersion: 2, granted: true, minor: false },
      { textVersion: 1, granted: "yes", minor: false },
      { textVersion: 1, granted: false, minor: true },
    ];
    for (const consent of bad) {
      expect(codeOf(() => buildPayload({ ...info, consent } as PayloadInfo, audio(1))), JSON.stringify(consent)).toBe("BAD_INFO");
    }
  });
});
