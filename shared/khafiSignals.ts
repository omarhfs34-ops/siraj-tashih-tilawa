import khafiCodes from "./khafiCodes.json";

// رموز اللحن الخفي التي يسجّلها الشيخ، وأنواع المد في سجل الخفي. ويقرأ الملفَ نفسه server/v42_alignment_adapter.py،
// فتُكتب إشارات الآلة برموز الشيخ نفسها، وتصلح للمقارنة بتصحيحه لاحقًا
export const KHAFI_CODES = khafiCodes.codes;
export const KHAFI_CODE_VALUES: readonly string[] = KHAFI_CODES.map((c) => c.code);
export const KHAFI_MADD_TYPE_LABELS_AR: Record<string, string> = khafiCodes.madd_types;
export const KHAFI_SIGNALS_TITLE_AR = "للاستئناس: إشارات من اللحن الخفي";

export type KhafiSignal = {
  code: string;
  label: string;
  maddType: string | null;
  wordIndex: number;
  words: string[];
  refValue: number;
  studentValue: number;
};

type AlignmentLike = { status?: unknown; khafi_signals?: { signals?: unknown } } | null | undefined;
type AiLike = { candidate_proposal?: { v42_alignment?: AlignmentLike } } | null | undefined;

function rawSignals(alignment: unknown): any[] {
  const a = alignment as AlignmentLike;
  if (a?.status !== "COMPLETED") return [];
  const signals = a.khafi_signals?.signals;
  return Array.isArray(signals) ? signals : [];
}

function labelOf(code: string, maddType: string | null): string {
  const codeLabel = KHAFI_CODES.find((c) => c.code === code)?.label_ar ?? code;
  const typeLabel = maddType ? KHAFI_MADD_TYPE_LABELS_AR[maddType] : undefined;
  return typeLabel ? `${codeLabel} — ${typeLabel}` : codeLabel;
}

// لصفحة الشيخ: إشارات الخفي في محاذاة مكتملة، وما لا رقم كلمة صحيحًا له أو لا رمز معروفًا لا يُعرض
export function khafiSignals(alignment: unknown): KhafiSignal[] {
  return rawSignals(alignment)
    .filter((s) => KHAFI_CODE_VALUES.includes(s?.code) && Number.isInteger(s?.word_index) && s.word_index >= 0)
    .map((s) => {
      const maddType = typeof s.madd_type === "string" ? s.madd_type : null;
      return {
        code: s.code,
        label: labelOf(s.code, maddType),
        maddType,
        wordIndex: s.word_index,
        words: Array.isArray(s.affected_words) ? s.affected_words.map(String) : [],
        refValue: Number(s.ref_value),
        studentValue: Number(s.student_value),
      };
    });
}

// للأرشيف: إشارات الآلة كما حُفظت، بجانب أوسام الشيخ للخفي في الجلسة نفسها، ولا مقارنة رقمية بعد
export function machineKhafiSignals(aiSuggestion: unknown): unknown[] {
  return rawSignals((aiSuggestion as AiLike)?.candidate_proposal?.v42_alignment);
}
