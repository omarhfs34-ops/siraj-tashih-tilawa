// حمولة الغلاف: ما يُشفَّر داخله. وصف التسجيل ثم بايتات الصوت، في بايتات واحدة.
// الصيغة: PAYLOAD_MAGIC (أربعة بايتات ASCII)، ثم بايت الإصدار، ثم طول الوصف (أربعة بايتات، الأكبر أولًا)،
// ثم الوصف JSON بـUTF-8، ثم الصوت كما سجّله المتصفح.
// الوصف داخل التشفير، فلا يرى الموقع السورة ولا الآيات ولا نوع الصوت.
// تبنيها صفحة الطالب (المرحلة 4)، ويفكّها حاسوب الشيخ (المرحلة 5). لا تستورد شيئًا من node.

import { IDHN_TEXT_VERSION } from "./idhnConst";

type Bytes = Uint8Array<ArrayBuffer>;

export const PAYLOAD_MAGIC = "SRJP";
// الإصدار 2 فيه الإذن (المرحلة 7). والصفحة تكتبه وحده
export const PAYLOAD_VERSION = 2;
// الإصدار 1 قبل الإذن: يُقبل عند القراءة، ويُعامل بلا إذن
export const PAYLOAD_VERSION_NO_CONSENT = 1;
// العلامة، وبايت الإصدار، وطول الوصف
export const PAYLOAD_PREFIX_BYTES = PAYLOAD_MAGIC.length + 1 + 4;
// أكبر وصف يُقبل. الوصف الصحيح أصغر من هذا بكثير، والحد يمنع طولًا مزوّرًا من أن يُقرأ
export const PAYLOAD_DESC_MAX_BYTES = 1024;

// نوع الصوت كما يذكره المتصفح، ومعه الترميز إن ذكره: الأندرويد والآيفون يختلفان
export const MIME_TYPE_PATTERN = /^audio\/[A-Za-z0-9.+-]{1,40}(;[ A-Za-z0-9=.,+"-]{0,80})?$/;
// وقت التسجيل بالتوقيت العالمي، بالثواني
export const RECORDED_AT_PATTERN = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$/;

// الإذن كما اختاره الطالب (المرحلة 7): خانة الإذن، وجواب سؤال صاحب الصوت إن اختيرت.
// وبلا إذن: granted وminor كلاهما false
export type PayloadConsent = {
  textVersion: number;
  granted: boolean;
  minor: boolean;
};

export type PayloadInfo = {
  surah: number;
  fromAyah: number;
  toAyah: number;
  mimeType: string;
  recordedAt: string;
  // null للإصدار 1 وحده، عند القراءة. ولا يُبنى بها
  consent: PayloadConsent | null;
};

const INFO_KEYS_V1 = ["fromAyah", "mimeType", "recordedAt", "surah", "toAyah"];
const INFO_KEYS_V2 = [...INFO_KEYS_V1, "consent"].sort();
const CONSENT_KEYS = ["granted", "minor", "textVersion"];

export type PayloadErrorCode = "BAD_MAGIC" | "BAD_VERSION" | "TRUNCATED" | "BAD_INFO";

export class PayloadError extends Error {
  readonly code: PayloadErrorCode;
  constructor(code: PayloadErrorCode, message: string) {
    super(message);
    this.name = "PayloadError";
    this.code = code;
  }
}

const encoder = new TextEncoder();
const MAGIC_BYTES = encoder.encode(PAYLOAD_MAGIC);
const VERSION_OFFSET = MAGIC_BYTES.length;
const LENGTH_OFFSET = VERSION_OFFSET + 1;

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1;
}

function assertConsent(value: unknown): PayloadConsent {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new PayloadError("BAD_INFO", "consent is not an object");
  const keys = Object.keys(value).sort();
  if (keys.length !== CONSENT_KEYS.length || keys.some((key, i) => key !== CONSENT_KEYS[i])) {
    throw new PayloadError("BAD_INFO", `consent must have exactly the keys ${CONSENT_KEYS.join(", ")}`);
  }
  const { textVersion, granted, minor } = value as Record<string, unknown>;
  if (textVersion !== IDHN_TEXT_VERSION) throw new PayloadError("BAD_INFO", "unknown consent text version");
  if (typeof granted !== "boolean" || typeof minor !== "boolean") throw new PayloadError("BAD_INFO", "granted and minor must be booleans");
  // سؤال صاحب الصوت لا يظهر إلا مع الإذن
  if (!granted && minor) throw new PayloadError("BAD_INFO", "minor is answered only with consent");
  return { textVersion, granted, minor };
}

// يفحص الوصف ويعيده بمفاتيحه وحدها، بترتيب ثابت. والإصدار 1 بلا إذن
function assertInfo(info: unknown, version: number): PayloadInfo {
  if (typeof info !== "object" || info === null || Array.isArray(info)) {
    throw new PayloadError("BAD_INFO", "the description is not an object");
  }
  const expected = version === PAYLOAD_VERSION_NO_CONSENT ? INFO_KEYS_V1 : INFO_KEYS_V2;
  const keys = Object.keys(info).sort();
  if (keys.length !== expected.length || keys.some((key, i) => key !== expected[i])) {
    throw new PayloadError("BAD_INFO", `the description must have exactly the keys ${expected.join(", ")}`);
  }
  const { surah, fromAyah, toAyah, mimeType, recordedAt } = info as Record<string, unknown>;
  if (!isPositiveInteger(surah)) throw new PayloadError("BAD_INFO", "surah is not a positive integer");
  if (!isPositiveInteger(fromAyah) || !isPositiveInteger(toAyah)) {
    throw new PayloadError("BAD_INFO", "the ayah range is not made of positive integers");
  }
  if (fromAyah > toAyah) throw new PayloadError("BAD_INFO", "fromAyah is after toAyah");
  if (typeof mimeType !== "string" || !MIME_TYPE_PATTERN.test(mimeType)) {
    throw new PayloadError("BAD_INFO", `mimeType does not match ${MIME_TYPE_PATTERN}`);
  }
  if (typeof recordedAt !== "string" || !RECORDED_AT_PATTERN.test(recordedAt)) {
    throw new PayloadError("BAD_INFO", `recordedAt does not match ${RECORDED_AT_PATTERN}`);
  }
  const consent = version === PAYLOAD_VERSION_NO_CONSENT ? null : assertConsent((info as Record<string, unknown>).consent);
  return { surah, fromAyah, toAyah, mimeType, recordedAt, consent };
}

// يُبنى بالإصدار 2 وحده، فلا وصف بلا consent
function describe(info: PayloadInfo): Bytes {
  const desc = encoder.encode(JSON.stringify(assertInfo(info, PAYLOAD_VERSION)));
  if (desc.length > PAYLOAD_DESC_MAX_BYTES) {
    throw new PayloadError("BAD_INFO", `the description is ${desc.length} bytes, more than ${PAYLOAD_DESC_MAX_BYTES}`);
  }
  return desc;
}

// ما تزيده الحمولة على الصوت لهذا الوصف
export function payloadOverheadBytes(info: PayloadInfo): number {
  return PAYLOAD_PREFIX_BYTES + describe(info).length;
}

export function buildPayload(info: PayloadInfo, audio: Uint8Array): Bytes {
  const desc = describe(info);
  const out: Bytes = new Uint8Array(PAYLOAD_PREFIX_BYTES + desc.length + audio.length);
  out.set(MAGIC_BYTES, 0);
  out[VERSION_OFFSET] = PAYLOAD_VERSION;
  new DataView(out.buffer).setUint32(LENGTH_OFFSET, desc.length);
  out.set(desc, PAYLOAD_PREFIX_BYTES);
  out.set(audio, PAYLOAD_PREFIX_BYTES + desc.length);
  return out;
}

export function parsePayload(bytes: Uint8Array): { info: PayloadInfo; audio: Bytes } {
  if (bytes.length < PAYLOAD_PREFIX_BYTES) {
    throw new PayloadError("TRUNCATED", `payload is ${bytes.length} bytes, shorter than its prefix`);
  }
  if (!MAGIC_BYTES.every((b, i) => bytes[i] === b)) {
    throw new PayloadError("BAD_MAGIC", `payload does not start with ${PAYLOAD_MAGIC}`);
  }
  const version = bytes[VERSION_OFFSET];
  if (version !== PAYLOAD_VERSION && version !== PAYLOAD_VERSION_NO_CONSENT) {
    throw new PayloadError("BAD_VERSION", `payload version ${version} is not ${PAYLOAD_VERSION_NO_CONSENT} or ${PAYLOAD_VERSION}`);
  }
  const descLength = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(LENGTH_OFFSET);
  if (descLength > PAYLOAD_DESC_MAX_BYTES) {
    throw new PayloadError("BAD_INFO", `the description is ${descLength} bytes, more than ${PAYLOAD_DESC_MAX_BYTES}`);
  }
  const audioOffset = PAYLOAD_PREFIX_BYTES + descLength;
  if (bytes.length < audioOffset) {
    throw new PayloadError("TRUNCATED", "payload is shorter than its description");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(PAYLOAD_PREFIX_BYTES, audioOffset)));
  } catch {
    throw new PayloadError("BAD_INFO", "the description is not valid UTF-8 JSON");
  }
  return { info: assertInfo(parsed, version), audio: new Uint8Array(bytes.subarray(audioOffset)) };
}
