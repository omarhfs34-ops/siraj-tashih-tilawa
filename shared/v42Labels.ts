// تسميات عمليات V4.2 في صندوق الشيخ، والناتج المعروض له.
// يُعرض الناتج المصحَّح عند حدّ الكلمة إن وُجد، وإلا الخام، كما في المحاذاة المحفوظة قبل الطبقة.
// والقياس في server/reviewAudit.ts يقرأ الخام operations وحده.

import { JALI_BUTTONS } from "./jaliCodebook";

export const V42_OP_TYPE_LABELS_AR: Record<string, string> = {
  replace: "إبدال",
  insert: "زيادة",
  delete: "نقص",
};

export const BOUNDARY_CORRECTED_NOTE_AR = "عُرض إبدالًا لأن المطابقة عبرت حدّ الكلمة";

// وسم غير معروف يُعرض كما هو، حتى لا يختفي
export function opTypeLabelAr(displayType: unknown): string {
  const key = String(displayType ?? "");
  return V42_OP_TYPE_LABELS_AR[key] ?? key;
}

// تفصيل الشدة، يُعرض بخط أصغر بجانب اسم الرمز. والفئات من server/v42_tasnif_ibdal.py
export const REPLACE_KIND_DETAIL_AR: Record<string, string> = {
  SHADDA_DROPPED: "تخفيف المشدَّد",
  SHADDA_ADDED: "تشديد المخفَّف",
};

type OpLike = { display_type?: unknown; jali_code?: unknown; replace_kind?: unknown } | null | undefined;

function classifiedButton(op: unknown) {
  const o = op as OpLike;
  if (o?.display_type !== "replace" || typeof o.jali_code !== "string") return undefined;
  return JALI_BUTTONS.find((button) => button.code === o.jali_code);
}

// اسم رمز الجلي من كتاب الرموز لإبدال صنّفه الخادم، وإلا تسمية نوع العملية كما كانت
export function opLabelAr(op: unknown): string {
  return classifiedButton(op)?.label_ar ?? opTypeLabelAr((op as OpLike)?.display_type);
}

export function opDetailAr(op: unknown): string | null {
  if (!classifiedButton(op)) return null;
  const kind = (op as OpLike)?.replace_kind;
  return typeof kind === "string" ? REPLACE_KIND_DETAIL_AR[kind] ?? null : null;
}

type AlignmentLike = { operations?: unknown; operations_corrected?: unknown } | null | undefined;

export function v42DisplayOperations(alignment: unknown): any[] {
  const a = alignment as AlignmentLike;
  if (Array.isArray(a?.operations_corrected)) return a.operations_corrected;
  return Array.isArray(a?.operations) ? a.operations : [];
}

export function isBoundaryCorrected(op: unknown): boolean {
  return (op as { boundary_corrected?: unknown } | null)?.boundary_corrected === true;
}
