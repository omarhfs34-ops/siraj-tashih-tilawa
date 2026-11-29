// ثوابت ملف الاستقبال، في مكان واحد: الحدود، وأسماء الطلبات والرؤوس، ورموز الأخطاء.
// العقد المكتوب في AQD_ISTIQBAL.md. ويتبعه المستقبِل التجريبي server/istiqbalTajribi.ts وملف الاستضافة istidafa/istiqbal.php.
// ملف PHP لا يستورد من هنا، فقيمه مكتوبة فيه، والاختبار server/istiqbalPhp.test.ts يثبت أنها تساوي ما هنا.

import { AES_GCM_IV_BYTES, AES_GCM_TAG_BITS, ENVELOPE_MAGIC, RSA_MODULUS_BITS } from "./tashfirConst";

// ---- الحدود (قرارات عمر، 2026-11-16) ----
export const MEBIBYTE = 1024 * 1024;
// ما يُرفع هو الغلاف المشفّر، فالحد عليه كله
export const MAX_ENVELOPE_BYTES = 10 * MEBIBYTE;
// أكثر ما ينتظر لكل طالب من تسجيلات لم يسحبها الشيخ بعد
export const MAX_PENDING_PER_STUDENT = 20;
// مجموع بايتات الأغلفة المحفوظة على الموقع
export const MAX_TOTAL_BYTES = 500 * MEBIBYTE;

// البقايا: ملفات .part، والأغلفة التي ليس لها ملف وصف. تُمسح عند كل رفع إن مضى عليها أكثر من هذا (قرار عمر، 2026-11-17).
// توقف العملية فجأة لا تلتقطه معالجة الأخطاء، فتُلتقط بقاياه هنا
export const LEFTOVER_MAX_AGE_SECONDS = 60 * 60;

// ما يزيده الغلاف على التسجيل: العلامة، وبايت الإصدار، والمفتاح المغلَّف، ومتجه التهيئة، ووسم المصادقة
export const ENVELOPE_OVERHEAD_BYTES =
  ENVELOPE_MAGIC.length + 1 + RSA_MODULUS_BITS / 8 + AES_GCM_IV_BYTES + AES_GCM_TAG_BITS / 8;
// أصغر غلاف صحيح: غلاف تسجيل فارغ
export const MIN_ENVELOPE_BYTES = ENVELOPE_OVERHEAD_BYTES;
// أكبر تسجيل يسعه الحد، ليفحصه متصفح الطالب قبل التشفير
export const MAX_RECORDING_BYTES = MAX_ENVELOPE_BYTES - ENVELOPE_OVERHEAD_BYTES;

// ---- العنوان والطلبات ----
export const ENDPOINT_FILE = "istiqbal.php";
export const ENDPOINT_PATH = `/${ENDPOINT_FILE}`;
export const ACTION_PARAM = "action";
export const NAME_PARAM = "name";

export const ACTION_UPLOAD = "upload";
export const ACTION_LIST = "list";
export const ACTION_FETCH = "fetch";
export const ACTION_DELETE = "delete";
// ملف النتائج (المرحلة 6): يرفعه الشيخ ويمسحه بسرّه، ويقرؤه أي أحد بالاسم المشتق من سرّ نتائج الطالب
export const ACTION_RESULTS_PUT = "results_put";
export const ACTION_RESULTS_GET = "results_get";
export const ACTION_RESULTS_DELETE = "results_delete";
// قائمة الملغَين (المرحلة 8): يرفعها السحب كاملة بسرّ الشيخ، ويقرؤها المستقبِل عند كل رفع وكل قراءة نتائج
export const ACTION_REVOKED_PUT = "revoked_put";
export const ACTION_METHODS = {
  [ACTION_UPLOAD]: "POST",
  [ACTION_LIST]: "GET",
  [ACTION_FETCH]: "GET",
  [ACTION_DELETE]: "POST",
  [ACTION_RESULTS_PUT]: "POST",
  [ACTION_RESULTS_GET]: "GET",
  [ACTION_RESULTS_DELETE]: "POST",
  [ACTION_REVOKED_PUT]: "POST",
} as const;

// ---- الرؤوس ----
export const HEADER_STUDENT = "X-Siraj-Student";
export const HEADER_SEAL = "X-Siraj-Seal";
export const HEADER_UPLOAD = "X-Siraj-Upload";
export const HEADER_SHEIKH = "X-Siraj-Sheikh";
// اسم ملف النتائج في رأس لا في العنوان، فلا يُكتب في سجلات الخادم
export const HEADER_RESULTS = "X-Siraj-Results";
export const UPLOAD_CONTENT_TYPE = "application/octet-stream";

// ---- الأسماء على القرص ----
// الاسم يولّده الخادم: 16 بايتًا عشوائيًّا بحروف ست عشرية صغيرة. لا يقبل الخادم في طلب اسمًا على غير هذا النمط
export const STORED_NAME_RANDOM_BYTES = 16;
export const STORED_NAME_PATTERN = /^[0-9a-f]{32}$/;
export const ENVELOPE_FILE_SUFFIX = ".srje";
export const META_FILE_SUFFIX = ".json";
export const PART_FILE_SUFFIX = ".part";

// ---- ملف النتائج (المرحلة 6) ----
// الاسم HMAC-SHA-256 من سرّ نتائج الطالب، بحروف ست عشرية صغيرة. طوله غير طول أسماء الأغلفة، فلا يختلطان
export const RESULTS_NAME_PATTERN = /^[0-9a-f]{64}$/;
export const RESULTS_FILE_SUFFIX = ".srjn";
export const RESULTS_MAGIC = "SRJN";
export const RESULTS_VERSION = 1;
// كل ملف نتائج بهذا الطول بالضبط، محشوًّا، فلا يكشف حجمُه عدد الأحكام ولا متى زادت.
// 64 كيلوبايت (قرار عمر، 2026-11-18)، خفيفًا على جوال الطالب وعلى الرفع. وكم حكمًا يسع: scripts/qiyasNatija.ts
export const RESULTS_FILE_BYTES = 65536;
// أكثر ملفات النتائج على الموقع (قرار عمر، 2026-11-18)
export const MAX_RESULT_FILES = 1000;
// ما يزيده ملف النتائج على المحتوى المحشو: العلامة، وبايت الإصدار، ومتجه التهيئة، ووسم المصادقة
export const RESULTS_OVERHEAD_BYTES = RESULTS_MAGIC.length + 1 + AES_GCM_IV_BYTES + AES_GCM_TAG_BITS / 8;

// ---- قائمة الملغَين (المرحلة 8، قرارات عمر 2026-11-25) ----
// كائن له إصدار: معرّفات الملغَين للرفع، وأسماء ملفات نتائجهم لقراءة النتائج. الصيغة وفحصها في shared/mulghun.ts
export const REVOKED_LIST_VERSION = 1;
// 256 كيلوبايت. والقياس في shared/mulghun.test.ts
export const MAX_REVOKED_LIST_BYTES = 262144;

// ---- رموز الأخطاء وحالة HTTP لكل رمز ----
export const ERROR_STATUS = {
  BAD_REQUEST: 400,
  BAD_UPLOAD_ID: 400,
  BAD_NAME: 400,
  TRUNCATED: 400,
  BAD_MAGIC: 400,
  BAD_VERSION: 400,
  // قائمة ملغَين مرفوعة على غير الصيغة (المرحلة 8)
  BAD_REVOKED_LIST: 400,
  FORBIDDEN: 403,
  REVOKED: 403,
  NOT_FOUND: 404,
  METHOD_NOT_ALLOWED: 405,
  TOO_LARGE: 413,
  TOO_MANY_PENDING: 429,
  SERVER_ERROR: 500,
  NO_REVOKED_LIST: 503,
  STORAGE_FULL: 507,
} as const;

export type ReceiverErrorCode = keyof typeof ERROR_STATUS;
