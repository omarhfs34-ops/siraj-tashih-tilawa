// ثوابت الرابط الخاص للطالب، في ملف واحد.
// أي تغيير في صيغة الرابط أو في نص الختم يرفع LINK_VERSION.
//
// صيغة الرابط:
//   <عنوان الموقع>#<LINK_FRAGMENT_TAG>.<معرّف الطالب>.<الختم>.<سرّ نتائج الطالب>.<بصمة مفتاح الشيخ العام>
// ما بعد علامة # لا يرسله المتصفح إلى الخادم.
//
// الختم: HMAC-SHA-256 بسرّ الأختام على النص:
//   SEAL_CONTEXT ثم سطر جديد، ثم LINK_VERSION ثم سطر جديد، ثم معرّف الطالب
// ومفتاح HMAC هو حروف سرّ الأختام كما هي (ASCII)، بلا فك ترميز، حتى يطابقه ملف PHP بسطر واحد.
// والختم يُكتب base64url بلا حشو.

import { BINDING_ID_PATTERN } from "./tashfirConst";

export const LINK_VERSION = 1;
export const LINK_FRAGMENT_TAG = `s${LINK_VERSION}`;
export const LINK_SEPARATOR = ".";
export const LINK_FIELD_COUNT = 5;

export const SEAL_ALGORITHM = "HMAC";
export const SEAL_HASH = "SHA-256";
export const SEAL_CONTEXT = "siraj-tasmee3-seal";

// معرّف الطالب هو نفسه الذي يُربط به الغلاف المشفّر، فالنمط واحد. ولا نقطة فيه، فلا يلتبس بفاصل الرابط
export const STUDENT_ID_PATTERN = BINDING_ID_PATTERN;

// كل سرّ: 32 بايتًا عشوائيًّا، تُكتب base64url بلا حشو في 43 حرفًا. والختم (32 بايتًا) بالطول نفسه
export const SECRET_BYTES = 32;
export const SECRET_PATTERN = /^[A-Za-z0-9_-]{43}$/;
export const SEAL_PATTERN = /^[A-Za-z0-9_-]{43}$/;

// بصمة المفتاح العام: SHA-256 بحروف ست عشرية صغيرة، كما يخرجها publicKeyFingerprint
export const FINGERPRINT_PATTERN = /^[0-9a-f]{64}$/;
