// الغلاف المشفّر لتسجيلات الطلاب: تشفير هجين بـWeb Crypto المدمجة وحدها (globalThis.crypto).
// يعمل في المتصفح (في سياق آمن) وفي node بالواجهة نفسها، ولا يستورد شيئًا من node.
// الصيغة والأطوال في shared/tashfirConst.ts.

import {
  AES_ALGORITHM,
  AES_GCM_IV_BYTES,
  AES_GCM_TAG_BITS,
  AES_KEY_BITS,
  BINDING_ID_PATTERN,
  ENVELOPE_AAD_CONTEXT,
  ENVELOPE_MAGIC,
  ENVELOPE_VERSION,
  FINGERPRINT_HASH,
  RSA_ALGORITHM,
  RSA_HASH,
  RSA_MODULUS_BITS,
  RSA_PUBLIC_EXPONENT,
} from "./tashfirConst";

type Bytes = Uint8Array<ArrayBuffer>;

export type EnvelopeBinding = { studentId: string; uploadId: string };

export type EnvelopeErrorCode = "BAD_MAGIC" | "BAD_VERSION" | "TRUNCATED" | "BAD_BINDING" | "DECRYPT_FAILED";

export class EnvelopeError extends Error {
  readonly code: EnvelopeErrorCode;
  constructor(code: EnvelopeErrorCode, message: string) {
    super(message);
    this.name = "EnvelopeError";
    this.code = code;
  }
}

const encoder = new TextEncoder();
const MAGIC_BYTES: Bytes = encoder.encode(ENVELOPE_MAGIC);
const WRAPPED_KEY_BYTES = RSA_MODULUS_BITS / 8;
const VERSION_OFFSET = MAGIC_BYTES.length;
const WRAPPED_KEY_OFFSET = VERSION_OFFSET + 1;
const IV_OFFSET = WRAPPED_KEY_OFFSET + WRAPPED_KEY_BYTES;
const HEADER_BYTES = IV_OFFSET + AES_GCM_IV_BYTES;
const MIN_ENVELOPE_BYTES = HEADER_BYTES + AES_GCM_TAG_BITS / 8;

const RSA_GEN_PARAMS: RsaHashedKeyGenParams = {
  name: RSA_ALGORITHM,
  modulusLength: RSA_MODULUS_BITS,
  publicExponent: Uint8Array.from(RSA_PUBLIC_EXPONENT),
  hash: RSA_HASH,
};
const RSA_IMPORT_PARAMS: RsaHashedImportParams = { name: RSA_ALGORITHM, hash: RSA_HASH };

function subtle(): SubtleCrypto {
  const s = globalThis.crypto?.subtle;
  if (!s) {
    throw new Error("Web Crypto (crypto.subtle) is unavailable: a secure context (HTTPS or localhost) is required");
  }
  return s;
}

function concat(...parts: Bytes[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function assertBinding(binding: EnvelopeBinding): void {
  for (const [name, value] of [["studentId", binding.studentId], ["uploadId", binding.uploadId]] as const) {
    if (typeof value !== "string" || !BINDING_ID_PATTERN.test(value)) {
      throw new EnvelopeError("BAD_BINDING", `${name} does not match ${BINDING_ID_PATTERN}`);
    }
  }
}

function additionalData(header: Bytes, binding: EnvelopeBinding): Bytes {
  return concat(header, encoder.encode(`\n${ENVELOPE_AAD_CONTEXT}\n${binding.studentId}\n${binding.uploadId}`));
}

function assertModulus(key: CryptoKey): void {
  const algorithm = key.algorithm as RsaHashedKeyAlgorithm;
  if (algorithm.name !== RSA_ALGORITHM || algorithm.modulusLength !== RSA_MODULUS_BITS) {
    throw new Error(`expected an ${RSA_ALGORITHM} key of ${RSA_MODULUS_BITS} bits, got ${algorithm.name} of ${algorithm.modulusLength} bits`);
  }
}

// يغلّف بايتات التسجيل لطالب ورفع بعينهما. يُولَّد مفتاح AES جديد لكل غلاف
export async function sealEnvelope(plaintext: Uint8Array, publicKey: CryptoKey, binding: EnvelopeBinding): Promise<Bytes> {
  assertBinding(binding);
  assertModulus(publicKey);
  const s = subtle();
  const aesKey = await s.generateKey({ name: AES_ALGORITHM, length: AES_KEY_BITS }, true, ["encrypt"]);
  const rawAesKey: Bytes = new Uint8Array(await s.exportKey("raw", aesKey));
  const wrappedKey: Bytes = new Uint8Array(await s.encrypt({ name: RSA_ALGORITHM }, publicKey, rawAesKey));
  rawAesKey.fill(0);
  if (wrappedKey.length !== WRAPPED_KEY_BYTES) {
    throw new Error(`wrapped key is ${wrappedKey.length} bytes, expected ${WRAPPED_KEY_BYTES}`);
  }
  const iv: Bytes = globalThis.crypto.getRandomValues(new Uint8Array(AES_GCM_IV_BYTES));
  const header = concat(MAGIC_BYTES, Uint8Array.of(ENVELOPE_VERSION), wrappedKey, iv);
  const ciphertext: Bytes = new Uint8Array(await s.encrypt(
    { name: AES_ALGORITHM, iv, additionalData: additionalData(header, binding), tagLength: AES_GCM_TAG_BITS },
    aesKey,
    new Uint8Array(plaintext),
  ));
  return concat(header, ciphertext);
}

// يفك الغلاف ويعيد البايتات الأصلية. يفشل إن تغيّر أي بايت، أو اختلف الطالب أو الرفع، أو كان المفتاح غيره
export async function openEnvelope(envelope: Uint8Array, privateKey: CryptoKey, binding: EnvelopeBinding): Promise<Bytes> {
  assertBinding(binding);
  assertModulus(privateKey);
  const bytes: Bytes = new Uint8Array(envelope);
  if (bytes.length < WRAPPED_KEY_OFFSET) {
    throw new EnvelopeError("TRUNCATED", `envelope is ${bytes.length} bytes, shorter than its magic and version`);
  }
  if (!MAGIC_BYTES.every((b, i) => bytes[i] === b)) {
    throw new EnvelopeError("BAD_MAGIC", `envelope does not start with ${ENVELOPE_MAGIC}`);
  }
  if (bytes[VERSION_OFFSET] !== ENVELOPE_VERSION) {
    throw new EnvelopeError("BAD_VERSION", `envelope version ${bytes[VERSION_OFFSET]} is not ${ENVELOPE_VERSION}`);
  }
  if (bytes.length < MIN_ENVELOPE_BYTES) {
    throw new EnvelopeError("TRUNCATED", `envelope is ${bytes.length} bytes, expected at least ${MIN_ENVELOPE_BYTES}`);
  }
  const header = bytes.subarray(0, HEADER_BYTES);
  const wrappedKey = bytes.subarray(WRAPPED_KEY_OFFSET, IV_OFFSET);
  const iv = bytes.subarray(IV_OFFSET, HEADER_BYTES);
  const ciphertext = bytes.subarray(HEADER_BYTES);
  const s = subtle();
  try {
    const rawAesKey: Bytes = new Uint8Array(await s.decrypt({ name: RSA_ALGORITHM }, privateKey, wrappedKey));
    if (rawAesKey.length !== AES_KEY_BITS / 8) throw new Error("unwrapped key has the wrong length");
    const aesKey = await s.importKey("raw", rawAesKey, { name: AES_ALGORITHM }, false, ["decrypt"]);
    rawAesKey.fill(0);
    return new Uint8Array(await s.decrypt(
      { name: AES_ALGORITHM, iv, additionalData: additionalData(header, binding), tagLength: AES_GCM_TAG_BITS },
      aesKey,
      ciphertext,
    ));
  } catch {
    throw new EnvelopeError("DECRYPT_FAILED", "envelope could not be opened: altered bytes, another student or upload, or another key");
  }
}

// يولّد زوج مفتاح الشيخ في الذاكرة. الكتابة على القرص من شأن سكربت التوليد وحده
export async function generateSheikhKeyPair(): Promise<CryptoKeyPair> {
  return subtle().generateKey(RSA_GEN_PARAMS, true, ["encrypt", "decrypt"]);
}

function toPem(der: Bytes, label: string): string {
  let binary = "";
  for (let i = 0; i < der.length; i++) binary += String.fromCharCode(der[i]);
  const lines = btoa(binary).match(/.{1,64}/g) ?? [];
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----\n`;
}

function fromPem(pem: string, label: string): Bytes {
  const match = pem.match(new RegExp(`-----BEGIN ${label}-----([A-Za-z0-9+/=\\s]+)-----END ${label}-----`));
  if (!match) throw new Error(`not a ${label} PEM`);
  const binary = atob(match[1].replace(/\s+/g, ""));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export async function exportPublicKeyPem(publicKey: CryptoKey): Promise<string> {
  return toPem(new Uint8Array(await subtle().exportKey("spki", publicKey)), "PUBLIC KEY");
}

export async function exportPrivateKeyPem(privateKey: CryptoKey): Promise<string> {
  return toPem(new Uint8Array(await subtle().exportKey("pkcs8", privateKey)), "PRIVATE KEY");
}

export async function importPublicKeyPem(pem: string): Promise<CryptoKey> {
  const key = await subtle().importKey("spki", fromPem(pem, "PUBLIC KEY"), RSA_IMPORT_PARAMS, true, ["encrypt"]);
  assertModulus(key);
  return key;
}

// المفتاح الخاص يُستورد غير قابل للتصدير
export async function importPrivateKeyPem(pem: string): Promise<CryptoKey> {
  const key = await subtle().importKey("pkcs8", fromPem(pem, "PRIVATE KEY"), RSA_IMPORT_PARAMS, false, ["decrypt"]);
  assertModulus(key);
  return key;
}

// بصمة المفتاح العام: SHA-256 لصيغة SPKI، بحروف ست عشرية صغيرة
export async function publicKeyFingerprint(publicKey: CryptoKey): Promise<string> {
  const spki = new Uint8Array(await subtle().exportKey("spki", publicKey));
  const digest = new Uint8Array(await subtle().digest(FINGERPRINT_HASH, spki));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}
