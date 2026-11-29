import { beforeAll, describe, expect, it } from "vitest";
import {
  EnvelopeError,
  type EnvelopeErrorCode,
  exportPrivateKeyPem,
  exportPublicKeyPem,
  generateSheikhKeyPair,
  importPrivateKeyPem,
  importPublicKeyPem,
  openEnvelope,
  publicKeyFingerprint,
  sealEnvelope,
} from "./tashfir";
import { ENVELOPE_MAGIC, ENVELOPE_VERSION, RSA_HASH } from "./tashfirConst";

// المفاتيح تُولَّد في الذاكرة وحدها، ولا يُكتب في هذا الملف شيء على القرص
let sheikh: CryptoKeyPair;
let other: CryptoKeyPair;
const binding = { studentId: "stu_A1", uploadId: "up_0001" };
const audio = globalThis.crypto.getRandomValues(new Uint8Array(64));
const magicLength = new TextEncoder().encode(ENVELOPE_MAGIC).length;

beforeAll(async () => {
  [sheikh, other] = await Promise.all([generateSheikhKeyPair(), generateSheikhKeyPair()]);
}, 120_000);

async function expectCode(promise: Promise<unknown>, code: EnvelopeErrorCode) {
  await expect(promise).rejects.toBeInstanceOf(EnvelopeError);
  await expect(promise).rejects.toMatchObject({ code });
}

describe("envelope round trip", () => {
  it("seal then open returns the same bytes", async () => {
    const envelope = await sealEnvelope(audio, sheikh.publicKey, binding);
    const opened = await openEnvelope(envelope, sheikh.privateKey, binding);
    expect(Array.from(opened)).toEqual(Array.from(audio));
  });

  it("two seals of the same bytes differ: a fresh AES key and IV each time", async () => {
    const a = await sealEnvelope(audio, sheikh.publicKey, binding);
    const b = await sealEnvelope(audio, sheikh.publicKey, binding);
    expect(Array.from(a)).not.toEqual(Array.from(b));
  });

  it("an empty recording also round-trips", async () => {
    const envelope = await sealEnvelope(new Uint8Array(0), sheikh.publicKey, binding);
    const opened = await openEnvelope(envelope, sheikh.privateKey, binding);
    expect(opened.length).toBe(0);
  });
});

describe("envelope tampering", () => {
  it("changing any single byte, in any part, makes opening fail", async () => {
    const envelope = await sealEnvelope(audio, sheikh.publicKey, binding);
    for (let i = 0; i < envelope.length; i++) {
      const altered = new Uint8Array(envelope);
      altered[i] ^= 0x01;
      const expected: EnvelopeErrorCode = i < magicLength ? "BAD_MAGIC" : i === magicLength ? "BAD_VERSION" : "DECRYPT_FAILED";
      await expectCode(openEnvelope(altered, sheikh.privateKey, binding), expected);
    }
  }, 120_000);

  it("a truncated envelope is rejected", async () => {
    const envelope = await sealEnvelope(audio, sheikh.publicKey, binding);
    await expectCode(openEnvelope(envelope.slice(0, magicLength), sheikh.privateKey, binding), "TRUNCATED");
    await expectCode(openEnvelope(envelope.slice(0, magicLength + 2), sheikh.privateKey, binding), "TRUNCATED");
    await expectCode(openEnvelope(envelope.slice(0, envelope.length - 1), sheikh.privateKey, binding), "DECRYPT_FAILED");
  });
});

describe("envelope binding and keys", () => {
  it("a student's envelope does not open under another student's id", async () => {
    const envelope = await sealEnvelope(audio, sheikh.publicKey, binding);
    await expectCode(openEnvelope(envelope, sheikh.privateKey, { ...binding, studentId: "stu_B2" }), "DECRYPT_FAILED");
  });

  it("an envelope does not open under another upload id", async () => {
    const envelope = await sealEnvelope(audio, sheikh.publicKey, binding);
    await expectCode(openEnvelope(envelope, sheikh.privateKey, { ...binding, uploadId: "up_0002" }), "DECRYPT_FAILED");
  });

  it("another private key does not open the envelope", async () => {
    const envelope = await sealEnvelope(audio, sheikh.publicKey, binding);
    await expectCode(openEnvelope(envelope, other.privateKey, binding), "DECRYPT_FAILED");
  });

  it("ids outside the allowed pattern are refused before any crypto", async () => {
    await expectCode(sealEnvelope(audio, sheikh.publicKey, { ...binding, studentId: "stu\nB2" }), "BAD_BINDING");
    await expectCode(sealEnvelope(audio, sheikh.publicKey, { ...binding, uploadId: "" }), "BAD_BINDING");
    const envelope = await sealEnvelope(audio, sheikh.publicKey, binding);
    await expectCode(openEnvelope(envelope, sheikh.privateKey, { ...binding, studentId: "../x" }), "BAD_BINDING");
  });

  it("an RSA key of another size is refused", async () => {
    const small = await globalThis.crypto.subtle.generateKey(
      { name: "RSA-OAEP", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: RSA_HASH },
      false,
      ["encrypt", "decrypt"],
    );
    await expect(sealEnvelope(audio, small.publicKey, binding)).rejects.toThrow(/bits/);
  }, 60_000);
});

describe("unknown magic or version", () => {
  it("an unknown magic is rejected", async () => {
    const envelope = await sealEnvelope(audio, sheikh.publicKey, binding);
    const altered = new Uint8Array(envelope);
    altered.set(new TextEncoder().encode("XXXX".slice(0, magicLength)), 0);
    await expectCode(openEnvelope(altered, sheikh.privateKey, binding), "BAD_MAGIC");
  });

  it("an unknown version is rejected, higher or lower", async () => {
    const envelope = await sealEnvelope(audio, sheikh.publicKey, binding);
    for (const version of [ENVELOPE_VERSION + 1, ENVELOPE_VERSION - 1]) {
      const altered = new Uint8Array(envelope);
      altered[magicLength] = version;
      await expectCode(openEnvelope(altered, sheikh.privateKey, binding), "BAD_VERSION");
    }
  });
});

describe("PEM and fingerprint", () => {
  it("keys survive a PEM round trip, in memory", async () => {
    const publicPem = await exportPublicKeyPem(sheikh.publicKey);
    const privatePem = await exportPrivateKeyPem(sheikh.privateKey);
    expect(publicPem.startsWith("-----BEGIN PUBLIC KEY-----\n")).toBe(true);
    expect(privatePem.startsWith("-----BEGIN PRIVATE KEY-----\n")).toBe(true);
    const publicKey = await importPublicKeyPem(publicPem);
    const privateKey = await importPrivateKeyPem(privatePem);
    expect(privateKey.extractable).toBe(false);
    const envelope = await sealEnvelope(audio, publicKey, binding);
    const opened = await openEnvelope(envelope, privateKey, binding);
    expect(Array.from(opened)).toEqual(Array.from(audio));
  });

  it("a private PEM is not accepted as a public key", async () => {
    const privatePem = await exportPrivateKeyPem(sheikh.privateKey);
    await expect(importPublicKeyPem(privatePem)).rejects.toThrow(/PUBLIC KEY/);
  });

  it("the fingerprint is stable across PEM and differs between keys", async () => {
    const fingerprint = await publicKeyFingerprint(sheikh.publicKey);
    expect(fingerprint).toMatch(/^[0-9a-f]+$/);
    const reimported = await importPublicKeyPem(await exportPublicKeyPem(sheikh.publicKey));
    expect(await publicKeyFingerprint(reimported)).toBe(fingerprint);
    expect(await publicKeyFingerprint(other.publicKey)).not.toBe(fingerprint);
  });
});
