// ملف النتائج المشفّر (المرحلة 6): يُشفَّر بسرّ نتائج الطالب، واسمه على الموقع مشتق من السرّ نفسه.
// الاسم والمفتاح كلاهما HMAC-SHA-256 بالسرّ على سياقين مختلفين، فمن عرف الاسم لا يعرف المفتاح.
// AES-GCM، وفي المصادقة العلامة والإصدار ومتجه التهيئة والاسم، فلا يُقبل ملف معدَّل ولا ملف تحت اسم غيره.
// والمحتوى يُحشى إلى طول ثابت، فكل ملف بطول RESULTS_FILE_BYTES.
// يعمل في المتصفح (في سياق آمن) وفي node بالواجهة نفسها.
//
// الصيغة: RESULTS_MAGIC، ثم بايت الإصدار، ثم متجه التهيئة، ثم المشفَّر ووسمه.
// والمشفَّر: طول المحتوى في 4 بايتات (الأكبر أولًا)، ثم المحتوى JSON بـUTF-8، ثم أصفار حتى الطول الثابت.

import {
  RESULTS_FILE_BYTES,
  RESULTS_MAGIC,
  RESULTS_NAME_PATTERN,
  RESULTS_OVERHEAD_BYTES,
  RESULTS_VERSION,
} from "./istiqbalConst";
import { buildResultsContent, parseResultsContent, type ResultsContent, type ReviewedRow } from "./natijaMuhtawa";
import { SECRET_PATTERN } from "./rabitKhassConst";
import { AES_ALGORITHM, AES_GCM_IV_BYTES, AES_GCM_TAG_BITS } from "./tashfirConst";

type Bytes = Uint8Array<ArrayBuffer>;

export const RESULTS_LENGTH_PREFIX_BYTES = 4;
// أكبر محتوى يسعه الملف
export const RESULTS_CAPACITY_BYTES = RESULTS_FILE_BYTES - RESULTS_OVERHEAD_BYTES - RESULTS_LENGTH_PREFIX_BYTES;
const PADDED_BYTES = RESULTS_FILE_BYTES - RESULTS_OVERHEAD_BYTES;
const NAME_CONTEXT = "siraj-natija-name";
const KEY_CONTEXT = "siraj-natija-key";
const AAD_CONTEXT = "siraj-natija-aad";

export type ResultsErrorCode = "BAD_SECRET" | "BAD_SIZE" | "BAD_MAGIC" | "BAD_VERSION" | "DECRYPT_FAILED" | "BAD_CONTENT" | "TOO_LARGE";

export class ResultsError extends Error {
  readonly code: ResultsErrorCode;
  constructor(code: ResultsErrorCode) {
    super(code);
    this.name = "ResultsError";
    this.code = code;
  }
}

const encoder = new TextEncoder();
const MAGIC_BYTES: Bytes = encoder.encode(RESULTS_MAGIC);
const VERSION_OFFSET = MAGIC_BYTES.length;
const IV_OFFSET = VERSION_OFFSET + 1;
const HEADER_BYTES = IV_OFFSET + AES_GCM_IV_BYTES;

function subtle(): SubtleCrypto {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error("Web Crypto (crypto.subtle) is unavailable: a secure context (HTTPS or localhost) is required");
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

// HMAC-SHA-256 بحروف السرّ كما هي، كما يُحسب الختم
async function hmac(secret: string, message: string): Promise<Bytes> {
  if (typeof secret !== "string" || !SECRET_PATTERN.test(secret)) throw new ResultsError("BAD_SECRET");
  const key = await subtle().importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await subtle().sign("HMAC", key, encoder.encode(message)));
}

// اسم الملف على الموقع
export async function resultsName(secret: string): Promise<string> {
  const mac = await hmac(secret, `${NAME_CONTEXT}\n${RESULTS_VERSION}`);
  const name = Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
  if (!RESULTS_NAME_PATTERN.test(name)) throw new Error("the derived name is outside the pattern");
  return name;
}

async function resultsKey(secret: string, usage: "encrypt" | "decrypt"): Promise<CryptoKey> {
  const raw = await hmac(secret, `${KEY_CONTEXT}\n${RESULTS_VERSION}`);
  try {
    return await subtle().importKey("raw", raw, { name: AES_ALGORITHM }, false, [usage]);
  } finally {
    raw.fill(0);
  }
}

function additionalData(header: Bytes, name: string): Bytes {
  return concat(header, encoder.encode(`\n${AAD_CONTEXT}\n${name}`));
}

// المحتوى محشوًّا إلى الطول الثابت
export function padResultsContent(content: ResultsContent): Bytes {
  const json = encoder.encode(JSON.stringify(content));
  if (json.length > RESULTS_CAPACITY_BYTES) throw new ResultsError("TOO_LARGE");
  const out = new Uint8Array(PADDED_BYTES);
  new DataView(out.buffer).setUint32(0, json.length);
  out.set(json, RESULTS_LENGTH_PREFIX_BYTES);
  return out;
}

export function unpadResultsContent(padded: Uint8Array): ResultsContent {
  if (padded.length !== PADDED_BYTES) throw new ResultsError("BAD_CONTENT");
  const length = new DataView(padded.buffer, padded.byteOffset, padded.byteLength).getUint32(0);
  if (length > RESULTS_CAPACITY_BYTES) throw new ResultsError("BAD_CONTENT");
  const end = RESULTS_LENGTH_PREFIX_BYTES + length;
  for (let i = end; i < padded.length; i++) if (padded[i] !== 0) throw new ResultsError("BAD_CONTENT");
  try {
    return parseResultsContent(new TextDecoder("utf-8", { fatal: true }).decode(padded.subarray(RESULTS_LENGTH_PREFIX_BYTES, end)));
  } catch {
    throw new ResultsError("BAD_CONTENT");
  }
}

export async function sealResults(content: ResultsContent, secret: string): Promise<{ name: string; file: Bytes }> {
  const name = await resultsName(secret);
  const key = await resultsKey(secret, "encrypt");
  const padded = padResultsContent(content);
  const iv: Bytes = globalThis.crypto.getRandomValues(new Uint8Array(AES_GCM_IV_BYTES));
  const header = concat(MAGIC_BYTES, Uint8Array.of(RESULTS_VERSION), iv);
  const ciphertext: Bytes = new Uint8Array(await subtle().encrypt(
    { name: AES_ALGORITHM, iv, additionalData: additionalData(header, name), tagLength: AES_GCM_TAG_BITS },
    key,
    padded,
  ));
  padded.fill(0);
  const file = concat(header, ciphertext);
  if (file.length !== RESULTS_FILE_BYTES) throw new Error(`the results file is ${file.length} bytes, expected ${RESULTS_FILE_BYTES}`);
  return { name, file };
}

// يفك ملف النتائج بالسرّ. يفشل إن تغيّر أي بايت، أو كان الملف لاسم آخر، أو كان السرّ غيره
export async function openResults(file: Uint8Array, secret: string): Promise<ResultsContent> {
  const name = await resultsName(secret);
  const bytes: Bytes = new Uint8Array(file);
  if (bytes.length < IV_OFFSET) throw new ResultsError("BAD_SIZE");
  if (!MAGIC_BYTES.every((b, i) => bytes[i] === b)) throw new ResultsError("BAD_MAGIC");
  if (bytes[VERSION_OFFSET] !== RESULTS_VERSION) throw new ResultsError("BAD_VERSION");
  if (bytes.length !== RESULTS_FILE_BYTES) throw new ResultsError("BAD_SIZE");
  const header = bytes.subarray(0, HEADER_BYTES);
  const iv = bytes.subarray(IV_OFFSET, HEADER_BYTES);
  const key = await resultsKey(secret, "decrypt");
  let padded: Bytes;
  try {
    padded = new Uint8Array(await subtle().decrypt(
      { name: AES_ALGORITHM, iv, additionalData: additionalData(header, name), tagLength: AES_GCM_TAG_BITS },
      key,
      bytes.subarray(HEADER_BYTES),
    ));
  } catch {
    throw new ResultsError("DECRYPT_FAILED");
  }
  return unpadResultsContent(padded);
}

// يبني محتوى الطالب من صفوف القاعدة ويشفّره
export async function buildSealedResults(
  rows: readonly ReviewedRow[],
  secret: string,
  builtAt: Date,
): Promise<{ name: string; file: Bytes; content: ResultsContent }> {
  const content = buildResultsContent(rows, builtAt, RESULTS_CAPACITY_BYTES);
  return { ...(await sealResults(content, secret)), content };
}
