export const JALI_CODEBOOK_VERSION = "v3.0";

export const JALI_KIND_LABELS_AR = { add: "زيادة", del: "نقص", chg: "تغيير" } as const;
export const JALI_UNIT_LABELS_AR = { word: "كلمة", letter: "حرف", haraka: "حركة" } as const;

export const JALI_BUTTONS = [
  { code: "jali_add_word", kind: "add", unit: "word", label_ar: "زيادة — كلمة" },
  { code: "jali_add_letter", kind: "add", unit: "letter", label_ar: "زيادة — حرف" },
  { code: "jali_add_haraka", kind: "add", unit: "haraka", label_ar: "زيادة — حركة" },
  { code: "jali_del_word", kind: "del", unit: "word", label_ar: "نقص — كلمة" },
  { code: "jali_del_letter", kind: "del", unit: "letter", label_ar: "نقص — حرف" },
  { code: "jali_del_haraka", kind: "del", unit: "haraka", label_ar: "نقص — حركة" },
  { code: "jali_chg_word", kind: "chg", unit: "word", label_ar: "تغيير — كلمة" },
  { code: "jali_chg_letter", kind: "chg", unit: "letter", label_ar: "تغيير — حرف" },
  { code: "jali_chg_haraka", kind: "chg", unit: "haraka", label_ar: "تغيير — حركة" },
] as const;

// صفوف بالنوع (زيادة، نقص، تغيير)، وأعمدة بالموضع (كلمة، حرف، حركة)
export const JALI_GRID = (Object.keys(JALI_KIND_LABELS_AR) as (keyof typeof JALI_KIND_LABELS_AR)[])
  .map((kind) => JALI_BUTTONS.filter((button) => button.kind === kind));

export const JALI_BUTTON_COUNT_WITH_CLEAN_CONTROL = JALI_BUTTONS.length + 1;

// رموز v2.x: لا تظهر في الواجهة ويرفضها الخادم في المراجعات الجديدة، وتبقى المحفوظة بها صالحة للقراءة والعدّ
export const LEGACY_JALI_BUTTONS = [
  { code: "jali_01", label_ar: "الخطأ" },
  { code: "jali_02", label_ar: "التنبيه" },
  { code: "jali_03", label_ar: "إبدال حرف بآخر" },
  { code: "jali_04", label_ar: "الأحرف اللثوية" },
  { code: "jali_05", label_ar: "عدم الإتيان بالشدة" },
  { code: "jali_06", label_ar: "خطأ في اللام الشمسية والقمرية" },
  { code: "jali_07", label_ar: "تحويل الحركة إلى مد" },
] as const;

export const LEGACY_JALI_CODES: readonly string[] = LEGACY_JALI_BUTTONS.map((button) => button.code);

export const ACTIVE_JALI_BUTTONS = JALI_BUTTONS;

export const ACCEPTED_JALI_CODES: readonly string[] = ["jali_00", ...JALI_BUTTONS.map((button) => button.code)];

export const JALI_DEGREE_VALUES = ["radd", "tanbih"] as const;
export type JaliDegree = (typeof JALI_DEGREE_VALUES)[number];

export const JALI_DEGREE_LABELS_AR: Record<JaliDegree, string> = {
  radd: "رد",
  tanbih: "تنبيه",
};
