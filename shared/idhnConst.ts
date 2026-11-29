// الإذن بحفظ التسجيل لتعليم الآلة (المرحلة 7، قرارات عمر 2026-11-22). النصوص من عمر حرفيًّا، والنسخة 1 وحدها.
// في الصفحة خانة الإذن وحدها. فإن اختيرت ظهر سؤال صاحب الصوت إجباريًّا، وجوابه يحدد minor وgrantedBy.
// والنطاق SIRAJ_ONLY دائمًا في هذه النسخة، ولا خانة للعطاء لغير السراج.

export const IDHN_TEXT_VERSION = 1;
export const IDHN_TEXT_AR =
  "أأذن أن يُحفظ تسجيلي هذا بعد حكم الشيخ، ليُستعمل في تعليم الآلة تصحيح التلاوة وقياس دقتها، داخل مشروع السراج وحده، ولا يُعطى لأحد. ولي أن أسحب إذني متى شئت بطلب إلى الشيخ، فيُحذف التسجيل.";
export const IDHN_OWNER_QUESTION_AR = "صاحب الصوت:";
export const IDHN_OWNER_ADULT_AR = "بالغ، وأنا صاحبه";
export const IDHN_OWNER_MINOR_AR = "صغير، وأنا وليّ أمره";

export const IDHN_SCOPE = "SIRAJ_ONLY";
export const IDHN_RECORD_VERSION = 1;
export const IDHN_SOURCES = ["STUDENT_PAGE", "SHEIKH_RECORDED"] as const;
export const IDHN_GRANTED_BY = ["SELF", "GUARDIAN"] as const;
// امتدادات الصوت كما يكتبها server/taslim.ts
export const IDHN_AUDIO_EXTENSIONS = ["webm", "ogg", "m4a"] as const;
