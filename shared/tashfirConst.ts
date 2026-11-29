// ثوابت الغلاف المشفّر لتسجيلات الطلاب، في ملف واحد.
// أي تغيير في صيغة الغلاف أو في هذه الأطوال يرفع ENVELOPE_VERSION.
//
// صيغة الغلاف (بايتات متتالية بلا فواصل):
//   ENVELOPE_MAGIC | ENVELOPE_VERSION (بايت واحد) | مفتاح AES مغلَّف بـRSA-OAEP | متجه التهيئة | النص المشفّر مع وسم المصادقة
// والبيانات المصاحبة لـAES-GCM: الرأس كله، ثم ENVELOPE_AAD_CONTEXT ومعرّف الطالب ومعرّف الرفع.

export const ENVELOPE_MAGIC = "SRJE";
export const ENVELOPE_VERSION = 1;

export const RSA_ALGORITHM = "RSA-OAEP";
export const RSA_HASH = "SHA-256";
export const RSA_MODULUS_BITS = 3072;
export const RSA_PUBLIC_EXPONENT = [0x01, 0x00, 0x01] as const; // 65537

export const AES_ALGORITHM = "AES-GCM";
export const AES_KEY_BITS = 256;
export const AES_GCM_IV_BYTES = 12;
export const AES_GCM_TAG_BITS = 128;

export const FINGERPRINT_HASH = "SHA-256";

export const ENVELOPE_AAD_CONTEXT = "siraj-tasmee3-envelope";
// معرّفا الطالب والرفع: حروف لاتينية وأرقام وشرطة وشرطة سفلية فقط، فلا فاصل سطر يلتبس في البيانات المصاحبة
export const BINDING_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
