// السحب والإدخال (المرحلة 5): يعرض ما ينتظر على المستقبِل، ويجلب كل غلاف، ويفكّه بمفتاح الشيخ الخاص،
// ثم يفك الحمولة ويفحصها، ويُدخل كل تسجيل سليم تسليمًا جديدًا ينتظر حكم الشيخ،
// بالطريق نفسه الذي يُدخل به التسجيل داخل الأداة (server/taslim.ts)، مربوطًا بكنية الطالب من القائمة المحلية.
// لا يمسح غلافًا إلا بعد نجاح إدخاله، أو إن كان أُدخل من قبل، أو كان لطالب ملغى.
// ما فشل فكّه أو فحصه يبقى على المستقبِل، ويُذكر برمز سببه.
// الصوت المفكوك في الذاكرة، ولا يُكتب إلا في مكان تخزين الأداة. ولا يُطبع سرّ ولا مفتاح ولا كنية ولا معرّف طالب.
// وبعد الإدخال (المرحلة 6): يُرفع لكل طالب غير ملغى ملف نتائجه، مشفّرًا بسرّ نتائجه (shared/natija.ts)، ويُمسح ملف الملغى.
// وبعد ملفات النتائج (المرحلة 7): صوت ما مضى على حكمه ثلاثون يومًا يُحذف، ويبقى الحكم (server/hadhfSawt.ts).
// والحذف الفعلي مفعّل بـAUDIO_DELETE_ENABLED، ويجري في السحب الفعلي وحده. وفي التجربة يُعدّ ما كان سيُحذف بـWOULD_DELETE_AUDIO.
// وأول ما بعد العرض (المرحلة 8): قائمة الملغَين كاملة إلى المستقبِل، ولو فارغة (shared/mulghun.ts). بها يُرفض رفع الملغى وقراءة نتائجه.
// يشغّله الشيخ بيده، ومتغيراته في README.md، قسم «الأوامر»:
//   npx tsx server/sahb.ts             يجلب ويفك ويفحص ويُدخل ويمسح
//   npx tsx server/sahb.ts --tajriba   يجلب ويفك ويفحص، ولا يُدخل ولا يمسح ولا يحذف صوتًا
// والعنوان بـSIRAJ_ISTIQBAL_URL، والافتراضي المستقبِل التجريبي.

import crypto from "crypto";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import { SURAH_LIST } from "../shared/ayahTexts";
import { parsePayload, PayloadError } from "../shared/hamula";
import {
  ACTION_DELETE,
  ACTION_FETCH,
  ACTION_LIST,
  ACTION_PARAM,
  ACTION_RESULTS_DELETE,
  ACTION_RESULTS_PUT,
  ACTION_REVOKED_PUT,
  ENDPOINT_PATH,
  HEADER_RESULTS,
  HEADER_SHEIKH,
  MAX_ENVELOPE_BYTES,
  NAME_PARAM,
  STORED_NAME_PATTERN,
  UPLOAD_CONTENT_TYPE,
} from "../shared/istiqbalConst";
import { encodeRevokedList, revokedListFor } from "../shared/mulghun";
import { buildSealedResults, resultsName } from "../shared/natija";
import { SECRET_PATTERN } from "../shared/rabitKhassConst";
import { checkSelection, PageError, type SurahChoice } from "../shared/safhatTalib";
import { EnvelopeError, importPrivateKeyPem, openEnvelope } from "../shared/tashfir";
import { BINDING_ID_PATTERN } from "../shared/tashfirConst";
import { clearAudioUrl, closeDb, getDb, getRecitationSubmission, listAudioRetentionRows, listReviewedForResults } from "./db";
import { AUDIO_DELETE_ENABLED, type AudioRow, type ConsentCheck, deleteSubmissionAudioFiles, noConsentYet, planAudioDeletion } from "./hadhfSawt";
import { assertOutsideRepo, privatePaths, readOwnerOnly, RefusedError, runScript } from "./hifzKhass";
import { idhnDirFromEnv, recordIdhnOnce } from "./idhn";
import { parseRoster, type Roster } from "./talaba";
import { audioExtension, type AudioContentType, AudioLeftError, createSubmissionFromAudio } from "./taslim";
import { AI_RUNS_DIR } from "./workerInvocation";

export const DEFAULT_RECEIVER_URL = `http://127.0.0.1:3900${ENDPOINT_PATH}`;
// اسم ملف المفتاح الخاص كما يكتبه server/sheikhKeygen.ts، في المجلد الخاص بجوار الأسرار
export const PRIVATE_KEY_FILE_NAME = "sheikh_private.pkcs8.pem";
// أقصر اسم طالب يقبله الإنشاء داخل الأداة (studentName في server/routers.ts)
export const KUNYA_MIN_LENGTH = 2;
const UID_CONTEXT = "siraj-sahb-v1";
const STUDENT_TAG_CONTEXT = "siraj-sahb-student-v1";
// معرّف لا يكون لتسليم: يُسأل عنه قبل البدء، ليثبت أن القاعدة تجيب
const DB_PROBE_UID = "sub_sahb_db_probe";

// أُدخل أو مُسح كما ينبغي
export const DONE_CODES = ["INSERTED", "DUPLICATE_DELETED", "REVOKED_DELETED"] as const;
// أُدخل أو كان ينبغي مسحه، وفشل المسح: يبقى على المستقبِل، ولا يتكرر في المرة القادمة
export const NOT_DELETED_CODES = ["INSERTED_NOT_DELETED", "DUPLICATE_NOT_DELETED", "REVOKED_NOT_DELETED"] as const;
// وضع التجربة: ما كان سيحدث
export const DRY_RUN_CODES = ["WOULD_INSERT", "WOULD_DELETE_DUPLICATE", "WOULD_DELETE_REVOKED"] as const;
// لم يُدخل ولم يُمسح
export const KEPT_CODES = [
  "BAD_LIST_ITEM",
  "FETCH_FAILED",
  "ENVELOPE_BAD_MAGIC",
  "ENVELOPE_BAD_VERSION",
  "ENVELOPE_TRUNCATED",
  "ENVELOPE_BAD_BINDING",
  "ENVELOPE_DECRYPT_FAILED",
  "PAYLOAD_BAD_MAGIC",
  "PAYLOAD_BAD_VERSION",
  "PAYLOAD_TRUNCATED",
  "PAYLOAD_BAD_INFO",
  "UNKNOWN_STUDENT",
  "BAD_SURAH",
  "BAD_AYAH",
  "RANGE_NOT_SUPPORTED",
  "UNSUPPORTED_AUDIO_TYPE",
  "EMPTY_AUDIO",
  "BAD_KUNYA",
  "DB_CHECK_FAILED",
  "INSERT_FAILED",
  "INSERT_FAILED_AUDIO_LEFT",
  // الإذن لم يُكتب، فلم يُدخل التسليم، وبقي الغلاف ليعيده السحب التالي (المرحلة 7)
  "CONSENT_WRITE_FAILED",
] as const;

export const ALL_CODES = [...DONE_CODES, ...NOT_DELETED_CODES, ...DRY_RUN_CODES, ...KEPT_CODES] as const;
export type OutcomeCode = (typeof ALL_CODES)[number];

// ملفات النتائج (المرحلة 6)، لكل طالب في القائمة: رُفع ملفه، أو مُسح ملف الملغى، أو لم يكن للملغى ملف
export const RESULTS_DONE_CODES = ["RESULTS_PUT", "RESULTS_DELETED", "RESULTS_ABSENT"] as const;
export const RESULTS_DRY_RUN_CODES = ["WOULD_PUT_RESULTS", "WOULD_DELETE_RESULTS"] as const;
// لم يتغير ملفه على الموقع. ولا يمنع هذا باقي الطلاب
export const RESULTS_FAILED_CODES = ["RESULTS_DB_FAILED", "RESULTS_BUILD_FAILED", "RESULTS_PUT_FAILED", "RESULTS_DELETE_FAILED"] as const;
export const ALL_RESULTS_CODES = [...RESULTS_DONE_CODES, ...RESULTS_DRY_RUN_CODES, ...RESULTS_FAILED_CODES] as const;
export type ResultsCode = (typeof ALL_RESULTS_CODES)[number];

// صوت التسليمات (المرحلة 7)، لكل تسليم: حُذف صوته، أو كان ملفه غائبًا فأُفرغ رابطه وحده
export const AUDIO_DONE_CODES = ["AUDIO_DELETED", "AUDIO_ALREADY_GONE"] as const;
// ما كان سيُحذف: في التجربة، وفي السحب الفعلي إن جُعل AUDIO_DELETE_ENABLED معطّلًا
export const AUDIO_DRY_RUN_CODES = ["WOULD_DELETE_AUDIO"] as const;
// لم يُحكم عليه، ومضى على إنشائه أكثر من تسعين يومًا. لا يُحذف، ويُذكر
export const AUDIO_NOTICE_CODES = ["UNREVIEWED_OLD"] as const;
// لم يُقرأ ما يُحذف، أو لم يُحذف الملف، أو حُذف ولم يُفرغ رابطه فيُكمله السحب التالي
export const AUDIO_FAILED_CODES = ["AUDIO_LIST_FAILED", "AUDIO_DELETE_FAILED", "AUDIO_DB_FAILED"] as const;
export const ALL_AUDIO_CODES = [...AUDIO_DONE_CODES, ...AUDIO_DRY_RUN_CODES, ...AUDIO_NOTICE_CODES, ...AUDIO_FAILED_CODES] as const;
export type AudioCode = (typeof ALL_AUDIO_CODES)[number];

// الإذن (المرحلة 7): كُتب مع تسليم أُدخل، أو كان سيُكتب في التجربة. عدد فقط، بلا معرّف
export const CONSENT_CODES = ["SAVED", "WOULD_SAVE"] as const;
export type ConsentCode = (typeof CONSENT_CODES)[number];

// قائمة الملغَين (المرحلة 8): رُفعت، أو كانت سترفع في التجربة، أو فشل رفعها، أو لم تُحاول لأن المستقبِل تعذّر
export const REVOKED_LIST_CODES = ["PUT", "WOULD_PUT", "PUT_FAILED", "SKIPPED"] as const;
export type RevokedListCode = (typeof REVOKED_LIST_CODES)[number];

export type PullErrorCode = "BAD_RECEIVER_URL" | "BAD_SHEIKH_SECRET" | "NO_DATABASE" | "LIST_FAILED";

// فشل يوقف السحب كله. رسالته رمزه وحده
export class PullError extends Error {
  readonly code: PullErrorCode;
  constructor(code: PullErrorCode) {
    super(code);
    this.name = "PullError";
    this.code = code;
  }
}

export type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

export type PullOptions = {
  receiverUrl: string;
  sheikhSecret: string;
  privateKey: CryptoKey;
  roster: Roster;
  surahs: readonly SurahChoice[];
  dryRun: boolean;
  // للاختبارات وحدها
  fetchFn?: FetchFn;
  now?: () => Date;
  // للاختبارات وحدها: مكان التخزين ومجلد العامل، وفحص الإذن، وإذن الحذف الفعلي. والتشغيل اليدوي لا يمرّرها
  storageDir?: string;
  aiRunsDir?: string;
  hasValidConsent?: ConsentCheck;
  audioDeleteEnabled?: boolean;
  // للاختبارات وحدها: مجلد الإذن. والتشغيل اليدوي يأخذه من SIRAJ_IDHN_DIR
  idhnDir?: string;
};

export type PullReport = {
  total: number;
  items: { name: string; code: OutcomeCode }[];
  counts: Record<OutcomeCode, number>;
  results: Record<ResultsCode, number>;
  // أحكام لم يسعها ملف طالبها، في كل الملفات. عدد فقط، بلا اسم
  droppedVerdicts: number;
  audio: Record<AudioCode, number>;
  audioDeleteEnabled: boolean;
  // لم يُجَب طلب العرض: لا جلب ولا ملفات نتائج، وخطوة الحذف عملت. ويخرج الأمر برمز 1
  receiverUnreachable: boolean;
  consent: Record<ConsentCode, number>;
  // قائمة الملغَين على المستقبِل. إن فشل رفعها خرج الأمر برمز 1
  revokedList: RevokedListCode;
};

type Item = { name: string; studentId: string; uploadId: string };
type Context = PullOptions & { fetchFn: FetchFn; consent: Record<ConsentCode, number> };

// عنوان ملف الاستقبال: اتصال آمن، أو 127.0.0.1 للتجربة. بلا معاملات ولا علامة # ولا اسم مستخدم
export function checkReceiverUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new PullError("BAD_RECEIVER_URL");
  }
  const local = url.protocol === "http:" && url.hostname === "127.0.0.1";
  if (!(url.protocol === "https:" || local)) throw new PullError("BAD_RECEIVER_URL");
  if (url.username !== "" || url.password !== "" || url.search !== "" || value.includes("#")) {
    throw new PullError("BAD_RECEIVER_URL");
  }
  if (!url.pathname.endsWith(ENDPOINT_PATH)) throw new PullError("BAD_RECEIVER_URL");
  return url.href;
}

function uidDigest(studentId: string, uploadId: string): string {
  return crypto.createHash("sha256").update(`${UID_CONTEXT}\n${studentId}\n${uploadId}`, "utf8").digest("hex");
}

// بداية معرّفات تسليمات الطالب: sub_ ثم وسمه، 12 حرفًا مشتقة من معرّفه. بها تُختار أحكامه لملف نتائجه
export function studentUidPrefix(studentId: string): string {
  const tag = crypto.createHash("sha256").update(`${STUDENT_TAG_CONTEXT}\n${studentId}`, "utf8").digest("hex");
  return `sub_${tag.slice(0, 12)}`;
}

// معرّف التسليم من معرّف الطالب ومعرّف الرفع: الغلاف نفسه يعطي المعرّف نفسه في كل مرة.
// وسم الطالب، ثم 20 حرفًا من معرّف الرفع (قرار عمر، 2026-11-18). والطول كما كان: sub_ ثم 32 حرفًا
export function submissionUidFor(studentId: string, uploadId: string): string {
  return `${studentUidPrefix(studentId)}${uidDigest(studentId, uploadId).slice(0, 20)}`;
}

// المعرّف قبل المرحلة 6، ليُعرف المكرر من غلاف أُدخل به ولم يُمسح
export function legacySubmissionUidFor(studentId: string, uploadId: string): string {
  return `sub_${uidDigest(studentId, uploadId).slice(0, 32)}`;
}

// نوع الصوت كما ذكره المتصفح، إلى نوع يقبله الإنشاء. الحكم بالجزء الذي قبل الفاصلة المنقوطة
export function audioContentTypeFor(mimeType: string): AudioContentType | null {
  const base = mimeType.split(";")[0].trim().toLowerCase();
  if (base === "audio/webm") return "audio/webm";
  if (base === "audio/ogg") return "audio/ogg";
  if (base === "audio/mp4") return "audio/mp4";
  return null;
}

function actionUrl(receiverUrl: string, action: string, name?: string): string {
  const url = new URL(receiverUrl);
  url.searchParams.set(ACTION_PARAM, action);
  if (name !== undefined) url.searchParams.set(NAME_PARAM, name);
  return url.href;
}

// السرّ في الرأس وحده. ولا تتبُّع لتحويل، فلا يُرسل السرّ إلى عنوان آخر
function sheikhRequest(context: Context, method: "GET" | "POST"): RequestInit {
  return { method, headers: { [HEADER_SHEIKH]: context.sheikhSecret }, redirect: "error" };
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await response.json();
    return typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

async function listPending(context: Context): Promise<unknown[]> {
  let response: Response;
  try {
    response = await context.fetchFn(actionUrl(context.receiverUrl, ACTION_LIST), sheikhRequest(context, "GET"));
  } catch {
    throw new PullError("LIST_FAILED");
  }
  const body = await readJson(response);
  if (!response.ok || body.ok !== true || !Array.isArray(body.items)) throw new PullError("LIST_FAILED");
  return body.items;
}

function asItem(raw: unknown): Item | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { name, studentId, uploadId } = raw as Record<string, unknown>;
  if (typeof name !== "string" || !STORED_NAME_PATTERN.test(name)) return null;
  if (typeof studentId !== "string" || !BINDING_ID_PATTERN.test(studentId)) return null;
  if (typeof uploadId !== "string" || !BINDING_ID_PATTERN.test(uploadId)) return null;
  return { name, studentId, uploadId };
}

async function fetchEnvelope(context: Context, name: string): Promise<Uint8Array | null> {
  try {
    const response = await context.fetchFn(actionUrl(context.receiverUrl, ACTION_FETCH, name), sheikhRequest(context, "GET"));
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (response.status !== 200 || bytes.length > MAX_ENVELOPE_BYTES) return null;
    return bytes;
  } catch {
    return null;
  }
}

async function deleteEnvelope(context: Context, name: string): Promise<boolean> {
  try {
    const response = await context.fetchFn(actionUrl(context.receiverUrl, ACTION_DELETE, name), sheikhRequest(context, "POST"));
    const body = await readJson(response);
    return response.ok && body.ok === true;
  } catch {
    return false;
  }
}

// الاسم في رأسه، والسرّ في رأسه. ولا تتبُّع لتحويل
function resultsRequest(context: Context, name: string, body?: Uint8Array): RequestInit {
  const headers: Record<string, string> = { [HEADER_SHEIKH]: context.sheikhSecret, [HEADER_RESULTS]: name };
  if (body !== undefined) headers["Content-Type"] = UPLOAD_CONTENT_TYPE;
  return { method: "POST", headers, body: body === undefined ? undefined : new Uint8Array(body), redirect: "error" };
}

async function putResults(context: Context, name: string, file: Uint8Array): Promise<boolean> {
  try {
    const response = await context.fetchFn(actionUrl(context.receiverUrl, ACTION_RESULTS_PUT), resultsRequest(context, name, file));
    const body = await readJson(response);
    return response.ok && body.ok === true;
  } catch {
    return false;
  }
}

async function deleteResults(context: Context, name: string): Promise<ResultsCode> {
  try {
    const response = await context.fetchFn(actionUrl(context.receiverUrl, ACTION_RESULTS_DELETE), resultsRequest(context, name));
    const body = await readJson(response);
    if (response.ok && body.ok === true) return "RESULTS_DELETED";
    if (response.status === 404 && body.error === "NOT_FOUND") return "RESULTS_ABSENT";
    return "RESULTS_DELETE_FAILED";
  } catch {
    return "RESULTS_DELETE_FAILED";
  }
}

// قائمة الملغَين كاملة من قائمة الطلاب المحلية، بسرّ الشيخ (المرحلة 8). تحلّ محل السابقة على المستقبِل.
// والتجربة تبنيها ولا ترفعها
async function putRevokedList(context: Context): Promise<RevokedListCode> {
  let bytes: Uint8Array;
  try {
    bytes = encodeRevokedList(await revokedListFor(context.roster.students));
  } catch {
    return "PUT_FAILED";
  }
  if (context.dryRun) return "WOULD_PUT";
  try {
    const response = await context.fetchFn(actionUrl(context.receiverUrl, ACTION_REVOKED_PUT), {
      method: "POST",
      headers: { [HEADER_SHEIKH]: context.sheikhSecret, "Content-Type": UPLOAD_CONTENT_TYPE },
      body: new Uint8Array(bytes),
      redirect: "error",
    });
    const body = await readJson(response);
    return response.ok && body.ok === true ? "PUT" : "PUT_FAILED";
  } catch {
    return "PUT_FAILED";
  }
}

// لكل طالب غير ملغى: يُبنى ملفه من أحكام الشيخ ويُرفع مكان السابق، وإن لم يكن له حكم. وللملغى: يُمسح ملفه.
// كل الطلاب في كل سحب، بمتجه تهيئة جديد، فلا يرى الموقع أي ملف تغيّر
async function publishResults(context: Context): Promise<{ codes: ResultsCode[]; dropped: number }> {
  const codes: ResultsCode[] = [];
  let dropped = 0;
  const builtAt = context.now?.() ?? new Date();
  for (const student of context.roster.students) {
    let name: string;
    try {
      name = await resultsName(student.resultsSecret);
    } catch {
      codes.push("RESULTS_BUILD_FAILED");
      continue;
    }
    if (student.revoked) {
      codes.push(context.dryRun ? "WOULD_DELETE_RESULTS" : await deleteResults(context, name));
      continue;
    }
    let rows: Awaited<ReturnType<typeof listReviewedForResults>>;
    try {
      rows = await listReviewedForResults(studentUidPrefix(student.id));
    } catch {
      codes.push("RESULTS_DB_FAILED");
      continue;
    }
    let sealed: Awaited<ReturnType<typeof buildSealedResults>>;
    try {
      sealed = await buildSealedResults(rows, student.resultsSecret, builtAt);
    } catch {
      codes.push("RESULTS_BUILD_FAILED");
      continue;
    }
    dropped += sealed.content.dropped;
    if (context.dryRun) {
      codes.push("WOULD_PUT_RESULTS");
      continue;
    }
    codes.push((await putResults(context, sealed.name, sealed.file)) ? "RESULTS_PUT" : "RESULTS_PUT_FAILED");
  }
  return { codes, dropped };
}

// صوت ما مضى على حكمه ثلاثون يومًا، إلا ما له إذن صالح (المرحلة 7). لا تحتاج المستقبِل.
// ولا حذف إلا في السحب الفعلي ومع AUDIO_DELETE_ENABLED. وإلا يُعدّ ما كان سيُحذف وحده
async function sweepAudio(context: Context, live: boolean): Promise<AudioCode[]> {
  let rows: AudioRow[];
  try {
    rows = await listAudioRetentionRows();
  } catch {
    return ["AUDIO_LIST_FAILED"];
  }
  const plan = planAudioDeletion(rows, context.now?.() ?? new Date(), context.hasValidConsent ?? noConsentYet);
  const codes: AudioCode[] = plan.unreviewedOld.map(() => "UNREVIEWED_OLD");
  for (const row of plan.due) {
    if (!live) {
      codes.push("WOULD_DELETE_AUDIO");
      continue;
    }
    let fileCode: "DELETED" | "ALREADY_GONE";
    try {
      const storageDir = context.storageDir ?? process.env.SIRAJ_LOCAL_STORAGE_DIR;
      if (!storageDir) throw new Error("SIRAJ_LOCAL_STORAGE_DIR is not set");
      fileCode = await deleteSubmissionAudioFiles(storageDir, context.aiRunsDir ?? AI_RUNS_DIR, row);
    } catch {
      codes.push("AUDIO_DELETE_FAILED");
      continue;
    }
    try {
      await clearAudioUrl(row.submissionUid);
    } catch {
      codes.push("AUDIO_DB_FAILED");
      continue;
    }
    codes.push(fileCode === "DELETED" ? "AUDIO_DELETED" : "AUDIO_ALREADY_GONE");
  }
  return codes;
}

async function removeFromReceiver(context: Context, item: Item, kind: "REVOKED" | "DUPLICATE"): Promise<OutcomeCode> {
  if (context.dryRun) return kind === "REVOKED" ? "WOULD_DELETE_REVOKED" : "WOULD_DELETE_DUPLICATE";
  const deleted = await deleteEnvelope(context, item.name);
  if (kind === "REVOKED") return deleted ? "REVOKED_DELETED" : "REVOKED_NOT_DELETED";
  return deleted ? "DUPLICATE_DELETED" : "DUPLICATE_NOT_DELETED";
}

async function processItem(context: Context, item: Item): Promise<OutcomeCode> {
  const envelope = await fetchEnvelope(context, item.name);
  if (envelope === null) return "FETCH_FAILED";

  // الفك بمعرّفَي الطالب والرفع كما في ملف الوصف: إن غيّرهما الخادم لم ينفك الغلاف
  let plain: Uint8Array;
  try {
    plain = await openEnvelope(envelope, context.privateKey, { studentId: item.studentId, uploadId: item.uploadId });
  } catch (error) {
    return error instanceof EnvelopeError ? `ENVELOPE_${error.code}` : "ENVELOPE_DECRYPT_FAILED";
  }

  let parsed: ReturnType<typeof parsePayload>;
  try {
    parsed = parsePayload(plain);
  } catch (error) {
    return error instanceof PayloadError ? `PAYLOAD_${error.code}` : "PAYLOAD_BAD_INFO";
  } finally {
    plain.fill(0);
  }
  const { info, audio } = parsed;

  try {
    const student = context.roster.students.find((s) => s.id === item.studentId);
    if (!student) return "UNKNOWN_STUDENT";
    if (student.revoked) return await removeFromReceiver(context, item, "REVOKED");

    try {
      checkSelection(info, context.surahs);
    } catch (error) {
      if (error instanceof PageError && (error.code === "BAD_SURAH" || error.code === "BAD_AYAH")) return error.code;
      throw error;
    }
    // التسميع من البيت آية واحدة لكل تسجيل. والمدى يبقى على المستقبِل حتى يُحسم أمر السورة كاملة
    if (info.fromAyah !== info.toAyah) return "RANGE_NOT_SUPPORTED";
    const audioContentType = audioContentTypeFor(info.mimeType);
    if (audioContentType === null) return "UNSUPPORTED_AUDIO_TYPE";
    if (audio.length === 0) return "EMPTY_AUDIO";
    if (student.kunya.length < KUNYA_MIN_LENGTH) return "BAD_KUNYA";

    const submissionUid = submissionUidFor(item.studentId, item.uploadId);
    let existing: unknown;
    try {
      existing = await getRecitationSubmission(submissionUid);
      // والمعرّف القديم: غلاف أُدخل قبل المرحلة 6 ولم يُمسح، لا يُدخل مرة ثانية
      if (existing === undefined) existing = await getRecitationSubmission(legacySubmissionUidFor(item.studentId, item.uploadId));
    } catch {
      return "DB_CHECK_FAILED";
    }
    if (existing !== undefined) return await removeFromReceiver(context, item, "DUPLICATE");
    // الإذن القائم وحده: خانة الإذن مختارة. والإصدار 1 بلا إذن
    const consent = info.consent !== null && info.consent.granted ? info.consent : null;
    if (context.dryRun) {
      if (consent) context.consent.WOULD_SAVE += 1;
      return "WOULD_INSERT";
    }
    // الإذن قبل الإدخال: إن تعذّرت كتابته لم يُدخل التسليم، وبقي الغلاف
    if (consent) {
      try {
        recordIdhnOnce(context.idhnDir ?? idhnDirFromEnv(), {
          submissionUid,
          audioBytes: audio,
          audioExtension: audioExtension(audioContentType),
          grantedAt: info.recordedAt,
          minor: consent.minor,
          source: "STUDENT_PAGE",
        });
      } catch {
        return "CONSENT_WRITE_FAILED";
      }
    }

    try {
      await createSubmissionFromAudio({
        studentName: student.kunya,
        surahNumber: info.surah,
        ayahNumber: info.fromAyah,
        audioBytes: audio,
        audioContentType,
        submissionUid,
        removeAudioIfRecordFails: true,
      });
    } catch (error) {
      return error instanceof AudioLeftError ? "INSERT_FAILED_AUDIO_LEFT" : "INSERT_FAILED";
    }
    if (consent) context.consent.SAVED += 1;
    return (await deleteEnvelope(context, item.name)) ? "INSERTED" : "INSERTED_NOT_DELETED";
  } finally {
    audio.fill(0);
  }
}

export async function pull(options: PullOptions): Promise<PullReport> {
  const receiverUrl = checkReceiverUrl(options.receiverUrl);
  if (!SECRET_PATTERN.test(options.sheikhSecret)) throw new PullError("BAD_SHEIKH_SECRET");

  // القاعدة قبل أي طلب: getRecitationSubmission تعيد «لا شيء» حين لا قاعدة، فيبدو المكرر جديدًا
  if (!(await getDb())) throw new PullError("NO_DATABASE");
  try {
    await getRecitationSubmission(DB_PROBE_UID);
  } catch {
    throw new PullError("NO_DATABASE");
  }

  const consent = Object.fromEntries(CONSENT_CODES.map((code) => [code, 0])) as Record<ConsentCode, number>;
  const context: Context = { ...options, receiverUrl, fetchFn: options.fetchFn ?? ((url, init) => fetch(url, init)), consent };
  // تعذّر المستقبِل لا يوقف خطوة الحذف، لأنها تحتاج القاعدة وحدها. وخطأ الإعداد قبله يبقى يوقف كل شيء
  let rawItems: unknown[] = [];
  let receiverUnreachable = false;
  try {
    rawItems = await listPending(context);
  } catch (error) {
    if (!(error instanceof PullError && error.code === "LIST_FAILED")) throw error;
    receiverUnreachable = true;
  }
  // أول ما بعد العرض: قائمة الملغَين كاملة، ولو فارغة (المرحلة 8). ولا تُحاول إن تعذّر المستقبِل
  const revokedList: RevokedListCode = receiverUnreachable ? "SKIPPED" : await putRevokedList(context);
  const counts = Object.fromEntries(ALL_CODES.map((code) => [code, 0])) as Record<OutcomeCode, number>;
  const items: PullReport["items"] = [];
  for (const raw of rawItems) {
    const item = asItem(raw);
    const code: OutcomeCode = item === null ? "BAD_LIST_ITEM" : await processItem(context, item);
    counts[code] += 1;
    items.push({ name: item === null ? "-" : item.name, code });
  }

  // بعد الإدخال: ملفات النتائج
  // ملفات النتائج تحتاج المستقبِل: لا تُحاول إن تعذّر
  const published = receiverUnreachable ? { codes: [] as ResultsCode[], dropped: 0 } : await publishResults(context);
  const results = Object.fromEntries(ALL_RESULTS_CODES.map((code) => [code, 0])) as Record<ResultsCode, number>;
  for (const code of published.codes) results[code] += 1;

  // بعد ملفات النتائج: صوت ما مضى على حكمه ثلاثون يومًا
  const audioDeleteEnabled = options.audioDeleteEnabled ?? AUDIO_DELETE_ENABLED;
  const audioCodes = await sweepAudio(context, !options.dryRun && audioDeleteEnabled);
  const audio = Object.fromEntries(ALL_AUDIO_CODES.map((code) => [code, 0])) as Record<AudioCode, number>;
  for (const code of audioCodes) audio[code] += 1;
  return { total: rawItems.length, items, counts, results, droppedVerdicts: published.dropped, audio, audioDeleteEnabled, receiverUnreachable, consent, revokedList };
}

// السحب ثم إغلاق القاعدة في كل حال، نجح أو فشل. فيخرج الأمر بعد آخر سطر، ولا يبقى معلّقًا
export async function pullAndClose(options: PullOptions): Promise<PullReport> {
  try {
    return await pull(options);
  } finally {
    await closeDb();
  }
}

// ما يُطبع: اسم كل غلاف على المستقبِل ورمزه، ثم العدد لكل رمز. لا سرّ ولا كنية ولا معرّف طالب
export function formatReport(report: PullReport, dryRun: boolean): string[] {
  const lines = [`MODE: ${dryRun ? "dry run (nothing inserted, nothing deleted)" : "live"}`];
  if (report.receiverUnreachable) {
    lines.push("RECEIVER: LIST_FAILED (unreachable, or it refused the request), nothing fetched, results files not updated");
  }
  // قائمة الملغَين: رمز واحد، بلا معرّف. ولا سطر إن تعذّر المستقبِل
  if (!report.receiverUnreachable) lines.push(`REVOKED_LIST: ${report.revokedList}`);
  for (const item of report.items) lines.push(`ITEM ${item.name} ${item.code}`);
  for (const code of ALL_CODES) {
    if (report.counts[code] > 0) lines.push(`COUNT ${code}: ${report.counts[code]}`);
  }
  lines.push(`TOTAL: ${report.total}`);
  // ملفات النتائج: أعداد فقط، بلا اسم ملف ولا كنية
  for (const code of ALL_RESULTS_CODES) {
    if (report.results[code] > 0) lines.push(`RESULTS ${code}: ${report.results[code]}`);
  }
  if (report.droppedVerdicts > 0) lines.push(`RESULTS DROPPED VERDICTS (oldest, did not fit): ${report.droppedVerdicts}`);
  // الإذن: أعداد فقط، بلا معرّف تسليم
  for (const code of CONSENT_CODES) {
    if (report.consent[code] > 0) lines.push(`CONSENT ${code}: ${report.consent[code]}`);
  }
  // صوت التسليمات: أعداد فقط، بلا معرّف تسليم
  if (!report.audioDeleteEnabled) lines.push("AUDIO: actual deletion is disabled (AUDIO_DELETE_ENABLED = false), due audio is only counted");
  for (const code of ALL_AUDIO_CODES) {
    if (report.audio[code] > 0) lines.push(`AUDIO ${code}: ${report.audio[code]}`);
  }
  const attention = [...KEPT_CODES, ...NOT_DELETED_CODES].some((code) => report.counts[code] > 0);
  const resultsFailed = RESULTS_FAILED_CODES.some((code) => report.results[code] > 0);
  const audioFailed = AUDIO_FAILED_CODES.some((code) => report.audio[code] > 0);
  if (report.receiverUnreachable) lines.push("RESULT: RECEIVER UNREACHABLE");
  else if (report.revokedList === "PUT_FAILED") lines.push("RESULT: REVOKED LIST NOT UPDATED");
  else if (attention) lines.push("RESULT: SOME ENVELOPES REMAIN ON THE RECEIVER");
  else if (resultsFailed) lines.push("RESULT: SOME RESULTS FILES WERE NOT UPDATED");
  else if (audioFailed) lines.push("RESULT: SOME AUDIO WAS NOT DELETED");
  else lines.push("RESULT: DONE");
  return lines;
}

// التشغيل اليدوي
async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== "--tajriba")) {
    throw new RefusedError("usage: npx tsx server/sahb.ts [--tajriba] (environment variables: README.md, section «الأوامر»)");
  }
  const dryRun = args[0] === "--tajriba";
  // عنوان القاعدة من ملف الأسرار في جذر المستودع، كما يقرؤه الخادم
  dotenv.config({ quiet: true });
  if (!dryRun && !process.env.SIRAJ_LOCAL_STORAGE_DIR) {
    throw new RefusedError("SIRAJ_LOCAL_STORAGE_DIR is not set: see README.md, section «الأوامر», for npx tsx server/sahb.ts");
  }

  const paths = privatePaths();
  assertOutsideRepo(paths.root);
  const sheikhSecret = readOwnerOnly(paths.sheikhSecretFile).trim();
  const roster = parseRoster(readOwnerOnly(paths.rosterFile));
  const privateKey = await importPrivateKeyPem(readOwnerOnly(path.join(paths.privateDir, PRIVATE_KEY_FILE_NAME)));

  const report = await pullAndClose({
    receiverUrl: process.env.SIRAJ_ISTIQBAL_URL || DEFAULT_RECEIVER_URL,
    sheikhSecret,
    privateKey,
    roster,
    surahs: SURAH_LIST,
    dryRun,
  });
  for (const line of formatReport(report, dryRun)) console.log(line);
  // لم يكتمل السحب: رمز خروج غير الصفر
  if (report.receiverUnreachable || report.revokedList === "PUT_FAILED") process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runScript(main, ["RosterError", "PullError"]);
}
