// الرابط الخاص للطالب: بناؤه وقراءته والتحقق من ختمه، بـWeb Crypto المدمجة وحدها (globalThis.crypto).
// يعمل في المتصفح (في سياق آمن) وفي node بالواجهة نفسها، ولا يستورد شيئًا من node.
// الصيغة ونص الختم في shared/rabitKhassConst.ts.
// لا تدخل قيمة سرّ ولا ختم في نص أي خطأ يخرج من هذا الملف.

import {
  FINGERPRINT_PATTERN,
  LINK_FIELD_COUNT,
  LINK_FRAGMENT_TAG,
  LINK_SEPARATOR,
  LINK_VERSION,
  SEAL_ALGORITHM,
  SEAL_CONTEXT,
  SEAL_HASH,
  SEAL_PATTERN,
  SECRET_BYTES,
  SECRET_PATTERN,
  STUDENT_ID_PATTERN,
} from "./rabitKhassConst";

type Bytes = Uint8Array<ArrayBuffer>;

export type PrivateLinkParts = {
  studentId: string;
  seal: string;
  resultsSecret: string;
  keyFingerprint: string;
};

export type LinkErrorCode =
  | "BAD_SITE_URL"
  | "BAD_FORMAT"
  | "BAD_VERSION"
  | "BAD_ID"
  | "BAD_SEAL"
  | "BAD_RESULTS_SECRET"
  | "BAD_FINGERPRINT";

export class LinkError extends Error {
  readonly code: LinkErrorCode;
  constructor(code: LinkErrorCode, message: string) {
    super(message);
    this.name = "LinkError";
    this.code = code;
  }
}

// نتيجة فحص الطالب عند الخادم
export type StudentCheck = "OK" | "BAD_ID" | "BAD_SEAL" | "REVOKED";

const encoder = new TextEncoder();

function subtle(): SubtleCrypto {
  const s = globalThis.crypto?.subtle;
  if (!s) {
    throw new Error("Web Crypto (crypto.subtle) is unavailable: a secure context (HTTPS or localhost) is required");
  }
  return s;
}

function toBase64Url(bytes: Bytes): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// يولّد سرًّا عشوائيًّا في الذاكرة. الكتابة على القرص من شأن السكربتات التي يشغّلها الشيخ بيده
export function generateSecret(): string {
  const bytes: Bytes = globalThis.crypto.getRandomValues(new Uint8Array(SECRET_BYTES));
  const secret = toBase64Url(bytes);
  bytes.fill(0);
  return secret;
}

// مقارنة بزمن ثابت: تمرّ على كل عناصر المقدَّم مهما كان موضع الاختلاف، ولا تخرج مبكرًا.
// عدد الخطوات يتبع طول المقدَّم وحده، وهو معلوم لمن قدّمه
export function constantTimeEqual(presented: ArrayLike<number>, expected: ArrayLike<number>): boolean {
  let diff = presented.length ^ expected.length;
  for (let i = 0; i < presented.length; i++) {
    diff |= presented[i] ^ (expected[i] | 0);
  }
  return diff === 0;
}

// مقارنة نصّين بزمن ثابت، على بايتات UTF-8
export function constantTimeEqualText(presented: string, expected: string): boolean {
  return constantTimeEqual(encoder.encode(presented), encoder.encode(expected));
}

// يحسب ختم معرّف الطالب بسرّ الأختام
export async function computeSeal(sealSecret: string, studentId: string): Promise<string> {
  if (typeof sealSecret !== "string" || !SECRET_PATTERN.test(sealSecret)) {
    throw new Error("the seal secret does not have the expected shape");
  }
  if (typeof studentId !== "string" || !STUDENT_ID_PATTERN.test(studentId)) {
    throw new LinkError("BAD_ID", `student id does not match ${STUDENT_ID_PATTERN}`);
  }
  const key = await subtle().importKey(
    "raw",
    encoder.encode(sealSecret),
    { name: SEAL_ALGORITHM, hash: SEAL_HASH },
    false,
    ["sign"],
  );
  const message = encoder.encode(`${SEAL_CONTEXT}\n${LINK_VERSION}\n${studentId}`);
  return toBase64Url(new Uint8Array(await subtle().sign(SEAL_ALGORITHM, key, message)));
}

// يتحقق من الختم. المقارنة على نص الختم نفسه، فتغيير أي حرف فيه يُرفض، ومنه الحرف الأخير
export async function verifySeal(sealSecret: string, studentId: unknown, seal: unknown): Promise<boolean> {
  if (typeof studentId !== "string" || !STUDENT_ID_PATTERN.test(studentId)) return false;
  if (typeof seal !== "string" || !SEAL_PATTERN.test(seal)) return false;
  const expected = await computeSeal(sealSecret, studentId);
  return constantTimeEqualText(seal, expected);
}

// فحص الطالب كاملًا: النمط، ثم الختم، ثم الإلغاء. الإلغاء لا يُكشف إلا لمن ختمه صحيح
export async function checkStudent(input: {
  sealSecret: string;
  studentId: unknown;
  seal: unknown;
  revokedIds: ReadonlySet<string>;
}): Promise<StudentCheck> {
  const { sealSecret, studentId, seal, revokedIds } = input;
  if (typeof studentId !== "string" || !STUDENT_ID_PATTERN.test(studentId)) return "BAD_ID";
  if (!(await verifySeal(sealSecret, studentId, seal))) return "BAD_SEAL";
  if (revokedIds.has(studentId)) return "REVOKED";
  return "OK";
}

function assertParts(parts: PrivateLinkParts): void {
  if (typeof parts.studentId !== "string" || !STUDENT_ID_PATTERN.test(parts.studentId)) {
    throw new LinkError("BAD_ID", `student id does not match ${STUDENT_ID_PATTERN}`);
  }
  if (typeof parts.seal !== "string" || !SEAL_PATTERN.test(parts.seal)) {
    throw new LinkError("BAD_SEAL", "the seal does not have the expected shape");
  }
  if (typeof parts.resultsSecret !== "string" || !SECRET_PATTERN.test(parts.resultsSecret)) {
    throw new LinkError("BAD_RESULTS_SECRET", "the results secret does not have the expected shape");
  }
  if (typeof parts.keyFingerprint !== "string" || !FINGERPRINT_PATTERN.test(parts.keyFingerprint)) {
    throw new LinkError("BAD_FINGERPRINT", `key fingerprint does not match ${FINGERPRINT_PATTERN}`);
  }
}

// عنوان الموقع: اتصال آمن، أو العنوان المحلي للتجربة. بلا علامة # وبلا اسم مستخدم
function normalizeSiteUrl(siteUrl: string): string {
  let url: URL;
  try {
    url = new URL(siteUrl);
  } catch {
    throw new LinkError("BAD_SITE_URL", "the site address is not a valid URL");
  }
  const local = url.hostname === "127.0.0.1" || url.hostname === "localhost";
  if (!(url.protocol === "https:" || (url.protocol === "http:" && local))) {
    throw new LinkError("BAD_SITE_URL", "the site address must be https, or http on 127.0.0.1 or localhost");
  }
  if (siteUrl.includes("#") || url.username !== "" || url.password !== "") {
    throw new LinkError("BAD_SITE_URL", "the site address must not carry a fragment or credentials");
  }
  return url.href;
}

// يبني الرابط الخاص. عنوان الموقع يُعطى معاملًا
export function buildPrivateLink(siteUrl: string, parts: PrivateLinkParts): string {
  assertParts(parts);
  const fragment = [LINK_FRAGMENT_TAG, parts.studentId, parts.seal, parts.resultsSecret, parts.keyFingerprint].join(LINK_SEPARATOR);
  return `${normalizeSiteUrl(siteUrl)}#${fragment}`;
}

// يقرأ الرابط الخاص: يقبل الرابط كاملًا، أو ما بعد علامة # وحده.
// يفحص الشكل فقط. صحة الختم يتحقق منها الخادم، لأن سرّ الأختام لا يصل إلى المتصفح
export function parsePrivateLink(input: string): PrivateLinkParts {
  if (typeof input !== "string") throw new LinkError("BAD_FORMAT", "the link is not text");
  const hashAt = input.indexOf("#");
  const fragment = hashAt === -1 ? input : input.slice(hashAt + 1);
  const fields = fragment.split(LINK_SEPARATOR);
  if (fields.length !== LINK_FIELD_COUNT) {
    throw new LinkError("BAD_FORMAT", `the link fragment must have ${LINK_FIELD_COUNT} fields`);
  }
  const [tag, studentId, seal, resultsSecret, keyFingerprint] = fields;
  if (tag !== LINK_FRAGMENT_TAG) {
    throw new LinkError("BAD_VERSION", `the link version tag is not ${LINK_FRAGMENT_TAG}`);
  }
  const parts: PrivateLinkParts = { studentId, seal, resultsSecret, keyFingerprint };
  assertParts(parts);
  return parts;
}
