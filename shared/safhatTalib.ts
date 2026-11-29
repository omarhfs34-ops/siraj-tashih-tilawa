// منطق صفحة الطالب الثابتة (المرحلة 4)، بلا واجهة: يُختبر في node ويعمل في المتصفح بالواجهة نفسها.
// الواجهة في istidafa/talib/safha.ts. ولا يُحفظ في المتصفح إلا الرابط الخاص، برضا الطالب، بمفتاح واحد ثابت.
// والمخزن يُعطى معاملًا، فلا يمسّ هذا الملف تخزين المتصفح بنفسه.
// قائمة السور تُعطى معاملًا، فلا يستورد هذا الملف نصوص الآيات، ولا تدخل الصفحةَ.

import { buildPayload, MIME_TYPE_PATTERN, PAYLOAD_DESC_MAX_BYTES, PAYLOAD_PREFIX_BYTES, payloadOverheadBytes, type PayloadConsent, type PayloadInfo } from "./hamula";
import { IDHN_TEXT_VERSION } from "./idhnConst";
import {
  ACTION_PARAM,
  ACTION_RESULTS_GET,
  ACTION_UPLOAD,
  ENDPOINT_FILE,
  ERROR_STATUS,
  HEADER_RESULTS,
  HEADER_SEAL,
  HEADER_STUDENT,
  HEADER_UPLOAD,
  MAX_ENVELOPE_BYTES,
  MAX_PENDING_PER_STUDENT,
  MAX_RECORDING_BYTES,
  MEBIBYTE,
  UPLOAD_CONTENT_TYPE,
} from "./istiqbalConst";
import { JALI_DEGREE_LABELS_AR } from "./jaliCodebook";
import { openResults, ResultsError, resultsName } from "./natija";
import type { ResultsContent } from "./natijaMuhtawa";
import { constantTimeEqualText, parsePrivateLink } from "./rabitKhass";
import { importPublicKeyPem, publicKeyFingerprint, sealEnvelope } from "./tashfir";

type Bytes = Uint8Array<ArrayBuffer>;

// المفتاح العام على الموقع نفسه، بجوار ملف الاستقبال
export const PUBLIC_KEY_FILE = "sheikh_public.spki.pem";
// مساره على خادم الصفحة المحلية، وهو في جذره
export const PUBLIC_KEY_PATH = `/${PUBLIC_KEY_FILE}`;
// ما تطلبه الصفحة نسبيٌّ إلى مجلدها talib/: المفتاح وملف الاستقبال بجوار المجلد، في جذر الموقع كان أو في مجلد فرعي.
// فتُفتح الصفحة بعنوان ينتهي بـ/talib/ أو /talib/index.html
export const PUBLIC_KEY_URL = `../${PUBLIC_KEY_FILE}`;
export const UPLOAD_PATH = `../${ENDPOINT_FILE}?${ACTION_PARAM}=${ACTION_UPLOAD}`;
export const RESULTS_PATH = `../${ENDPOINT_FILE}?${ACTION_PARAM}=${ACTION_RESULTS_GET}`;
// يتوقف التسجيل عنده تلقائيًّا: الحد ناقصًا أكبر ما تزيده الحمولة. والفحص الدقيق في lockRecording
export const RECORDING_STOP_BYTES = MAX_RECORDING_BYTES - PAYLOAD_PREFIX_BYTES - PAYLOAD_DESC_MAX_BYTES;

export type SurahChoice = { id: number; name: string; ayahs: number };
// ما تحتاجه الصفحة من الرابط. سرّ النتائج لا تحتاجه، فلا يُحمل
export type Student = { studentId: string; seal: string; keyFingerprint: string };
export type SheikhKey = { key: CryptoKey; fingerprint: string };
export type Selection = { surah: number; fromAyah: number; toAyah: number };
export type Locked = { envelope: Bytes; uploadId: string };
export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export type PageErrorCode =
  | "BAD_LINK"
  | "NO_LINK"
  | "KEY_UNAVAILABLE"
  | "KEY_BAD"
  | "KEY_MISMATCH"
  | "BAD_SURAH"
  | "BAD_AYAH"
  | "ONE_AYAH"
  | "EMPTY"
  | "NO_AUDIO_TYPE"
  | "OWNER_REQUIRED"
  | "TOO_LARGE"
  | "RESULTS_UNAVAILABLE"
  | "RESULTS_BAD";

export class PageError extends Error {
  readonly code: PageErrorCode;
  constructor(code: PageErrorCode) {
    super(code);
    this.name = "PageError";
    this.code = code;
  }
}

// يقرأ الطالب من الجزء الذي بعد # وحده. المسار والمعاملات لا تُقرأ أصلًا
export function studentFromLocation(location: { hash: string }): Student {
  const hash = location.hash;
  if (typeof hash !== "string" || !hash.startsWith("#") || hash.length < 2 || hash.indexOf("#", 1) !== -1) {
    throw new PageError("BAD_LINK");
  }
  let parts;
  try {
    parts = parsePrivateLink(hash.slice(1));
  } catch {
    throw new PageError("BAD_LINK");
  }
  return { studentId: parts.studentId, seal: parts.seal, keyFingerprint: parts.keyFingerprint };
}

// سرّ النتائج من الجزء الذي بعد #، لملف النتائج وحده (المرحلة 6). لا يُرسل إلى الموقع، ولا يُحفظ
export function resultsSecretFromLocation(location: { hash: string }): string {
  studentFromLocation(location);
  return parsePrivateLink(location.hash.slice(1)).resultsSecret;
}

// حفظ الرابط الخاص في جهاز الطالب برضاه (قرار عمر، 2026-11-16): مفتاح واحد ثابت، وقيمته ما بعد # وحده
export const SAVED_LINK_KEY = "siraj_talib_rabit";
export type LinkStore = { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void };

// يمسح المحفوظ. false: تعذّر المسح
export function forgetLink(store: LinkStore | null): boolean {
  if (!store) return false;
  try {
    store.removeItem(SAVED_LINK_KEY);
    return store.getItem(SAVED_LINK_KEY) === null;
  } catch {
    return false;
  }
}

// الرابط المحفوظ بصورة #…، إن كان صالحًا. والمعطوب يُمسح ولا يُستعمل
export function savedLink(store: LinkStore | null): string | null {
  if (!store) return null;
  let value: string | null;
  try {
    value = store.getItem(SAVED_LINK_KEY);
  } catch {
    return null;
  }
  if (value === null) return null;
  const hash = `#${value}`;
  try {
    studentFromLocation({ hash });
  } catch {
    forgetLink(store);
    return null;
  }
  return hash;
}

// يحفظ الرابط بعد فحصه. false: تعذّر الحفظ
export function saveLink(store: LinkStore | null, hash: string): boolean {
  studentFromLocation({ hash });
  if (!store) return false;
  try {
    store.setItem(SAVED_LINK_KEY, hash.slice(1));
    return store.getItem(SAVED_LINK_KEY) === hash.slice(1);
  } catch {
    return false;
  }
}

// الرابط الذي تعمل به الصفحة: ما بعد # إن وُجد، وإلا المحفوظ. ولا يوضع المحفوظ في العنوان
export function chooseLink(location: { hash: string }, store: LinkStore | null): { hash: string } {
  if (location.hash !== "" && location.hash !== "#") return { hash: location.hash };
  const saved = savedLink(store);
  if (saved === null) throw new PageError("NO_LINK");
  return { hash: saved };
}

// الآية التي جاء بها زر «اقرأ على الشيخ» من المصحف: ?surah=…&ayah=…
// none: لا معاملين، أو قيمة غير صالحة. unavailable: سورة صحيحة خارج القائمة المقبولة
export type RequestedAyah = { kind: "none" } | { kind: "ok"; surah: number; ayah: number } | { kind: "unavailable"; surah: number };
const NUMBER_PATTERN = /^[1-9][0-9]{0,2}$/;
const SURAH_COUNT = 114;

export function requestedAyah(search: string, surahs: readonly SurahChoice[]): RequestedAyah {
  const params = new URLSearchParams(search);
  const surahParams = params.getAll("surah");
  const ayahParams = params.getAll("ayah");
  if (surahParams.length !== 1 || ayahParams.length !== 1 || !NUMBER_PATTERN.test(surahParams[0]) || !NUMBER_PATTERN.test(ayahParams[0])) {
    return { kind: "none" };
  }
  const surahId = Number(surahParams[0]);
  const ayah = Number(ayahParams[0]);
  if (surahId > SURAH_COUNT) return { kind: "none" };
  const surah = surahs.find((item) => item.id === surahId);
  if (!surah) return { kind: "unavailable", surah: surahId };
  if (ayah > surah.ayahs) return { kind: "none" };
  return { kind: "ok", surah: surahId, ayah };
}

// يجلب ملف النتائج بالاسم المشتق ويفكّه. null: لا ملف بعد
export async function loadResults(fetchFn: FetchLike, resultsUrl: string, secret: string): Promise<ResultsContent | null> {
  let bytes: Uint8Array;
  try {
    const response = await fetchFn(resultsUrl, {
      method: "GET",
      headers: { [HEADER_RESULTS]: await resultsName(secret) },
      cache: "no-store",
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
    if (response.status === 404) {
      let body: unknown = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }
      if (typeof body === "object" && body !== null && (body as Record<string, unknown>).error === "NOT_FOUND") return null;
      throw new Error("not found, without the contract's code");
    }
    if (!response.ok) throw new Error(`status ${response.status}`);
    bytes = new Uint8Array(await response.arrayBuffer());
  } catch {
    throw new PageError("RESULTS_UNAVAILABLE");
  }
  try {
    return await openResults(bytes, secret);
  } catch (error) {
    throw new PageError(error instanceof ResultsError ? "RESULTS_BAD" : "RESULTS_UNAVAILABLE");
  }
}

// يعزل نصًّا لاتيني الاتجاه داخل السطر العربي، فلا تقلبه خوارزمية الاتجاه
export function ltr(text: string): string {
  return `⁦${text}⁩`;
}

// webm/opus إن دعمه المتصفح، وإلا mp4 لأجل iPhone. وإن لم يُعرف الدعم يُترك الاختيار للمتصفح
export const PREFERRED_AUDIO_TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"] as const;
export function pickAudioType(isTypeSupported: ((type: string) => boolean) | undefined): string | undefined {
  if (typeof isTypeSupported !== "function") return undefined;
  return PREFERRED_AUDIO_TYPES.find((type) => isTypeSupported(type));
}

export type ResultView = { title: string; lines: string[] };

// ما يُعرض من كل حكم، نصًّا يوضع بـtextContent وحده
export function resultViews(content: ResultsContent, surahs: readonly SurahChoice[]): ResultView[] {
  return content.items.map((item) => {
    const surah = surahs.find((s) => s.id === item.surah);
    const title = `${surah ? surah.name : `السورة ${item.surah}`}، الآية ${item.ayah}، حُكم في ${ltr(item.reviewedAt)}`;
    const lines: string[] = [];
    for (const mark of item.marks) {
      const degree = mark.degree !== null && Object.prototype.hasOwnProperty.call(JALI_DEGREE_LABELS_AR, mark.degree)
        ? ` (${JALI_DEGREE_LABELS_AR[mark.degree as keyof typeof JALI_DEGREE_LABELS_AR]})`
        : "";
      const where = mark.word !== null ? `، الكلمة ${mark.word + 1}${mark.wordText ? `: ${mark.wordText}` : ""}` : "";
      lines.push(`${mark.scope === "JALI" ? "جليّ" : "خفيّ"}: ${mark.label}${degree}${where}`);
    }
    if (item.note !== null) lines.push(`ملاحظة الشيخ: ${item.note}${item.noteCut ? " … (قُطعت الملاحظة لطولها)" : ""}`);
    if (lines.length === 0) lines.push("لا وسوم ولا ملاحظة.");
    return { title, lines };
  });
}

// يجلب المفتاح العام من الموقع، ويقبله إن طابقت بصمته بصمة الرابط وحدها
export async function loadSheikhKey(fetchFn: FetchLike, keyUrl: string, expectedFingerprint: string): Promise<SheikhKey> {
  let pem: string;
  try {
    const response = await fetchFn(keyUrl, { method: "GET", cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" });
    if (!response.ok) throw new Error(`status ${response.status}`);
    pem = await response.text();
  } catch {
    throw new PageError("KEY_UNAVAILABLE");
  }
  let key: CryptoKey;
  try {
    key = await importPublicKeyPem(pem);
  } catch {
    throw new PageError("KEY_BAD");
  }
  const fingerprint = await publicKeyFingerprint(key);
  if (!constantTimeEqualText(fingerprint, expectedFingerprint)) throw new PageError("KEY_MISMATCH");
  return { key, fingerprint };
}

// السورة من القائمة المقبولة، والآيات داخل عددها، والبداية لا بعد النهاية
export function checkSelection(selection: Selection, surahs: readonly SurahChoice[]): SurahChoice {
  const surah = surahs.find((item) => item.id === selection.surah);
  if (!surah) throw new PageError("BAD_SURAH");
  const { fromAyah, toAyah } = selection;
  if (!Number.isInteger(fromAyah) || !Number.isInteger(toAyah) || fromAyah < 1 || toAyah > surah.ayahs || fromAyah > toAyah) {
    throw new PageError("BAD_AYAH");
  }
  return surah;
}

// التسميع من البيت آية واحدة لكل تسجيل (قرار عمر، 2026-11-17). والسورة كاملة قرار مؤجل.
// الحمولة تبقى بالبداية والنهاية، وهما هنا آية واحدة. والسحب يستعمل checkSelection ثم يرفض المدى برمز خاص
export function checkOneAyah(selection: Selection, surahs: readonly SurahChoice[]): SurahChoice {
  const surah = checkSelection(selection, surahs);
  if (selection.fromAyah !== selection.toAyah) throw new PageError("ONE_AYAH");
  return surah;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// معرّف رفع عشوائي لكل تسجيل، على نمط BINDING_ID_PATTERN
export function newUploadId(): string {
  return `u${toBase64Url(globalThis.crypto.getRandomValues(new Uint8Array(16)))}`;
}

// جواب سؤال صاحب الصوت: بالغ وهو صاحبه، أو صغير ومرسله وليّه. ولا جواب قبل اختيار الإذن
export type OwnerAnswer = "baligh" | "saghir" | null;

// خانة الإذن وجواب صاحب الصوت إلى ما يدخل الحمولة. لا إذن بلا جواب (قرار عمر، 2026-11-22)
export function consentFromChoice(granted: boolean, owner: OwnerAnswer): PayloadConsent {
  if (!granted) return { textVersion: IDHN_TEXT_VERSION, granted: false, minor: false };
  if (owner === null) throw new PageError("OWNER_REQUIRED");
  return { textVersion: IDHN_TEXT_VERSION, granted: true, minor: owner === "saghir" };
}

// أكبر صوت يسعه الحد مع هذا الوصف
export function maxAudioBytes(info: PayloadInfo): number {
  return MAX_RECORDING_BYTES - payloadOverheadBytes(info);
}

// يقفل التسجيل: يفحص، ثم يشفّر بمفتاح الشيخ. لا يخرج الصوت من هذه الدالة إلا مقفلًا
export async function lockRecording(
  audio: Uint8Array,
  info: PayloadInfo,
  sheikhKey: SheikhKey,
  student: Student,
  surahs: readonly SurahChoice[],
): Promise<Locked> {
  checkOneAyah(info, surahs);
  if (audio.length === 0) throw new PageError("EMPTY");
  if (typeof info.mimeType !== "string" || !MIME_TYPE_PATTERN.test(info.mimeType)) throw new PageError("NO_AUDIO_TYPE");
  // البصمة تُحسب هنا مرة أخرى، فلا يُشفَّر بمفتاح لم يطابق الرابط ولو استُدعيت الدالة وحدها
  const fingerprint = await publicKeyFingerprint(sheikhKey.key);
  if (!constantTimeEqualText(fingerprint, student.keyFingerprint)) throw new PageError("KEY_MISMATCH");
  // قبل التشفير
  if (audio.length > maxAudioBytes(info)) throw new PageError("TOO_LARGE");
  const payload = buildPayload(info, audio);
  const uploadId = newUploadId();
  const envelope = await sealEnvelope(payload, sheikhKey.key, { studentId: student.studentId, uploadId });
  payload.fill(0);
  // وبعده، على الغلاف نفسه
  if (envelope.length > MAX_ENVELOPE_BYTES) throw new PageError("TOO_LARGE");
  return { envelope, uploadId };
}

export type UploadResult = { ok: true } | { ok: false; code: string; retry: boolean };

// ما يُعاد رفعه بالغلاف المقفل نفسه. وإعادة الرفع قد تحفظه مرتين، ومعرّف الرفع واحد فيهما
const RETRY_CODES = new Set(["NETWORK", "SERVER_ERROR", "STORAGE_FULL", "TRUNCATED", "UNKNOWN"]);

function failed(code: string): UploadResult {
  return { ok: false, code, retry: RETRY_CODES.has(code) };
}

// يرفع الغلاف المقفل بالرؤوس التي في العقد وحدها
export async function uploadEnvelope(fetchFn: FetchLike, uploadUrl: string, student: Student, locked: Locked): Promise<UploadResult> {
  // قبل الرفع
  if (locked.envelope.length > MAX_ENVELOPE_BYTES) return failed("TOO_LARGE");
  let response: Response;
  try {
    response = await fetchFn(uploadUrl, {
      method: "POST",
      headers: {
        [HEADER_STUDENT]: student.studentId,
        [HEADER_SEAL]: student.seal,
        [HEADER_UPLOAD]: locked.uploadId,
        "Content-Type": UPLOAD_CONTENT_TYPE,
      },
      body: locked.envelope,
      cache: "no-store",
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
  } catch {
    return failed("NETWORK");
  }
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  const reply = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  if (response.ok && reply.ok === true) return { ok: true };
  const error = reply.error;
  const code = typeof error === "string" && Object.prototype.hasOwnProperty.call(ERROR_STATUS, error) ? error : "UNKNOWN";
  return failed(code);
}

const LIMIT_MB = MAX_ENVELOPE_BYTES / MEBIBYTE;
const PAGE_FAULT = "رفض الموقع التسجيل لخلل في الصفحة. أخبر الشيخ.";

// رسالة لكل رمز: رموز الصفحة، ورموز العقد كلها، والنجاح
export const MESSAGES: Record<string, string> = {
  SENT: "وصل التسجيل مقفلًا إلى الموقع. لا يقدر على فتحه إلا الشيخ.",
  BAD_LINK: "الرابط غير صحيح أو ناقص. افتح الرابط الذي أعطاك إياه الشيخ كما هو.",
  NO_LINK: "افتح رابطك الخاص مرة واحدة على هذا الجهاز، واختر «احفظ رابطي»، ثم عد إلى المصحف.",
  SURAH_UNAVAILABLE: "هذه السورة غير متاحة للتسجيل بعد. اختر سورة من القائمة.",
  SAVE_FAILED: "تعذّر حفظ رابطك على هذا الجهاز. احتفظ بالرابط الذي أعطاك إياه الشيخ.",
  FORGET_FAILED: "تعذّر نسيان رابطك على هذا الجهاز. امسح بيانات هذا الموقع من إعدادات المتصفح.",
  INSECURE: "الصفحة تحتاج اتصالًا آمنًا، فلا يمكن التسجيل هنا.",
  KEY_UNAVAILABLE: "تعذّر جلب مفتاح الشيخ من الموقع. أعد فتح الصفحة بعد قليل.",
  KEY_BAD: "مفتاح الشيخ على الموقع غير صالح، فلا يمكن التسجيل. أخبر الشيخ.",
  KEY_MISMATCH: "مفتاح الشيخ على الموقع لا يطابق رابطك، فلا يمكن التسجيل. أخبر الشيخ.",
  NO_MIC: "المتصفح لا يدعم التسجيل، أو لم يُسمح له بالميكروفون.",
  NO_AUDIO_TYPE: "المتصفح لم يذكر نوع التسجيل، فلا يمكن إرساله.",
  OWNER_REQUIRED: "اخترتَ الإذن، فاختر صاحب الصوت قبل الإرسال.",
  EMPTY: "التسجيل فارغ.",
  BAD_SURAH: "اختر سورة من القائمة.",
  BAD_AYAH: "رقم الآية خارج السورة.",
  ONE_AYAH: "التسجيل لآية واحدة فقط. اختر آية واحدة.",
  TOO_LARGE: `التسجيل أكبر من الحد، وهو ${LIMIT_MB} ميغابايت. سجّل جزءًا أقصر.`,
  STOPPED_AT_LIMIT: `بلغ التسجيل حده (${LIMIT_MB} ميغابايت) فتوقف.`,
  RESULTS_NONE: "لا أحكام بعد.",
  RESULTS_UNAVAILABLE: "تعذّر جلب أحكام الشيخ. أعد فتح الصفحة بعد قليل.",
  RESULTS_BAD: "ملف الأحكام على الموقع لا يُفتح برابطك. أخبر الشيخ.",
  NETWORK: "تعذّر الاتصال بالموقع. التسجيل مقفل وباقٍ في الصفحة ما دامت مفتوحة، فأعد المحاولة.",
  UNKNOWN: "حدث خطأ غير متوقع. أعد المحاولة.",
  FORBIDDEN: "الموقع لم يقبل رابطك. أخبر الشيخ.",
  REVOKED: "أُلغي هذا الرابط. أخبر الشيخ.",
  NO_REVOKED_LIST: "الموقع غير مهيّأ لاستقبال التسجيلات الآن. أخبر الشيخ.",
  TOO_MANY_PENDING: `لك ${MAX_PENDING_PER_STUDENT} تسجيلًا تنتظر الشيخ، وهو الحد. انتظر حتى يسمعها.`,
  STORAGE_FULL: "الموقع ممتلئ الآن. أعد المحاولة لاحقًا.",
  SERVER_ERROR: "خطأ في الموقع. أعد المحاولة.",
  TRUNCATED: "انقطع الرفع قبل آخره. أعد المحاولة.",
  BAD_REQUEST: PAGE_FAULT,
  BAD_UPLOAD_ID: PAGE_FAULT,
  BAD_NAME: PAGE_FAULT,
  BAD_MAGIC: PAGE_FAULT,
  BAD_VERSION: PAGE_FAULT,
  // لا يُردّ إلا على طلب الشيخ revoked_put، فلا يصل إلى الطالب. والجدول مشترك (المرحلة 8)
  BAD_REVOKED_LIST: "تعذّر الطلب على الموقع. أخبر الشيخ.",
  NOT_FOUND: PAGE_FAULT,
  METHOD_NOT_ALLOWED: PAGE_FAULT,
};

export function messageFor(code: string): string {
  return Object.prototype.hasOwnProperty.call(MESSAGES, code) ? MESSAGES[code] : MESSAGES.UNKNOWN;
}
