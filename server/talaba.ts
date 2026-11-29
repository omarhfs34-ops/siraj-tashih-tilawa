// قائمة الطلاب: معرّف وكنية وحالة الإلغاء وسرّ نتائج الطالب.
// دوال خالصة تعمل على القائمة في الذاكرة: لا تقرأ القرص ولا تكتبه.
// الملف نفسه محلي خارج المستودع، ويقرؤه ويكتبه سكربتا الإضافة والإلغاء عبر server/hifzKhass.ts.
// في حقل الكنية كنية لا الاسم الكامل (قرار 2026-11-16).
// سرّ النتائج عشوائي لكل طالب ولا يُشتق من سرّ آخر، فلا يصل إلى الاستضافة (قرار عمر، 2026-11-17).

import { SECRET_PATTERN, STUDENT_ID_PATTERN } from "../shared/rabitKhassConst";

export const ROSTER_VERSION = 1;
export const KUNYA_MAX_CHARS = 64;
export const STUDENT_ID_PREFIX = "t_";
const STUDENT_ID_RANDOM_BYTES = 9;
const STUDENT_KEYS = ["id", "kunya", "resultsSecret", "revoked"] as const;

export type Student = { id: string; kunya: string; revoked: boolean; resultsSecret: string };
export type Roster = { version: typeof ROSTER_VERSION; students: Student[] };

export type RosterErrorCode =
  | "BAD_ROSTER"
  | "BAD_ID"
  | "BAD_KUNYA"
  | "BAD_RESULTS_SECRET"
  | "DUPLICATE_ID"
  | "DUPLICATE_KUNYA"
  | "UNKNOWN_ID"
  | "ALREADY_REVOKED";

export class RosterError extends Error {
  readonly code: RosterErrorCode;
  constructor(code: RosterErrorCode, message: string) {
    super(message);
    this.name = "RosterError";
    this.code = code;
  }
}

export function emptyRoster(): Roster {
  return { version: ROSTER_VERSION, students: [] };
}

// الكنية: تُقصّ أطرافها وتُوحَّد صورتها، ولا تكون فارغة ولا طويلة ولا فيها حرف تحكم
export function normalizeKunya(kunya: unknown): string {
  if (typeof kunya !== "string") throw new RosterError("BAD_KUNYA", "the kunya is not text");
  const normalized = kunya.normalize("NFC").trim();
  if (normalized === "") throw new RosterError("BAD_KUNYA", "the kunya is empty");
  if (Array.from(normalized).length > KUNYA_MAX_CHARS) {
    throw new RosterError("BAD_KUNYA", `the kunya is longer than ${KUNYA_MAX_CHARS} characters`);
  }
  // حروف التحكم (C0 وC1) وفاصل السطر وفاصل الفقرة، بأرقامها
  const hasControl = Array.from(normalized).some((ch) => {
    const code = ch.codePointAt(0) ?? 0;
    return code < 0x20 || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029;
  });
  if (hasControl) {
    throw new RosterError("BAD_KUNYA", "the kunya contains a control character");
  }
  return normalized;
}

function assertId(id: unknown): asserts id is string {
  if (typeof id !== "string" || !STUDENT_ID_PATTERN.test(id)) {
    throw new RosterError("BAD_ID", `student id does not match ${STUDENT_ID_PATTERN}`);
  }
}

function assertResultsSecret(secret: unknown): asserts secret is string {
  if (typeof secret !== "string" || !SECRET_PATTERN.test(secret)) {
    throw new RosterError("BAD_RESULTS_SECRET", "the results secret does not have the expected shape");
  }
}

// يولّد معرّف طالب عشوائيًّا على النمط المعتمد. المعرّف ليس سرًّا
export function newStudentId(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(STUDENT_ID_RANDOM_BYTES));
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return STUDENT_ID_PREFIX + btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// يقرأ نص القائمة ويفحصه فحصًا صارمًا. أي حقل ناقص أو زائد أو من نوع آخر يُرفض
export function parseRoster(text: string): Roster {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new RosterError("BAD_ROSTER", "the roster is not valid JSON");
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw new RosterError("BAD_ROSTER", "the roster is not an object");
  }
  const record = data as Record<string, unknown>;
  if (Object.keys(record).sort().join(",") !== "students,version") {
    throw new RosterError("BAD_ROSTER", "the roster must have exactly the fields version and students");
  }
  if (record.version !== ROSTER_VERSION) {
    throw new RosterError("BAD_ROSTER", `the roster version is not ${ROSTER_VERSION}`);
  }
  if (!Array.isArray(record.students)) {
    throw new RosterError("BAD_ROSTER", "students is not a list");
  }
  const students: Student[] = [];
  const seen = new Set<string>();
  const entries: unknown[] = record.students;
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index];
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      throw new RosterError("BAD_ROSTER", `student ${index} is not an object`);
    }
    const student = entry as Record<string, unknown>;
    if (Object.keys(student).sort().join(",") !== [...STUDENT_KEYS].sort().join(",")) {
      throw new RosterError("BAD_ROSTER", `student ${index} must have exactly the fields ${STUDENT_KEYS.join(", ")}`);
    }
    assertId(student.id);
    assertResultsSecret(student.resultsSecret);
    if (typeof student.revoked !== "boolean") {
      throw new RosterError("BAD_ROSTER", `student ${index}: revoked is not true or false`);
    }
    const kunya = normalizeKunya(student.kunya);
    if (kunya !== student.kunya) {
      throw new RosterError("BAD_KUNYA", `student ${index}: the kunya is not in its normalized form`);
    }
    if (seen.has(student.id)) throw new RosterError("DUPLICATE_ID", `student id ${student.id} appears twice`);
    seen.add(student.id);
    students.push({ id: student.id, kunya, revoked: student.revoked, resultsSecret: student.resultsSecret });
  }
  return { version: ROSTER_VERSION, students };
}

// نص القائمة بترتيب حقول ثابت
export function serializeRoster(roster: Roster): string {
  const students = roster.students.map((s) => ({ id: s.id, kunya: s.kunya, revoked: s.revoked, resultsSecret: s.resultsSecret }));
  return `${JSON.stringify({ version: ROSTER_VERSION, students }, null, 2)}\n`;
}

// يضيف طالبًا ويعيد قائمة جديدة. لا يغيّر القائمة المعطاة
export function addStudent(roster: Roster, input: { id: string; kunya: string; resultsSecret: string }): Roster {
  assertId(input.id);
  assertResultsSecret(input.resultsSecret);
  const kunya = normalizeKunya(input.kunya);
  if (roster.students.some((s) => s.id === input.id)) {
    throw new RosterError("DUPLICATE_ID", `student id ${input.id} is already in the roster`);
  }
  if (roster.students.some((s) => !s.revoked && s.kunya === kunya)) {
    throw new RosterError("DUPLICATE_KUNYA", "an active student already has this kunya");
  }
  return {
    version: ROSTER_VERSION,
    students: [...roster.students, { id: input.id, kunya, revoked: false, resultsSecret: input.resultsSecret }],
  };
}

// يلغي طالبًا ويعيد قائمة جديدة. الملغى يبقى في القائمة، ولا يُحذف منها
export function revokeStudent(roster: Roster, id: string): Roster {
  assertId(id);
  const target = roster.students.find((s) => s.id === id);
  if (!target) throw new RosterError("UNKNOWN_ID", `student id ${id} is not in the roster`);
  if (target.revoked) throw new RosterError("ALREADY_REVOKED", `student id ${id} is already revoked`);
  return {
    version: ROSTER_VERSION,
    students: roster.students.map((s) => (s.id === id ? { ...s, revoked: true } : { ...s })),
  };
}

export function revokedIds(roster: Roster): Set<string> {
  return new Set(roster.students.filter((s) => s.revoked).map((s) => s.id));
}

// ما يطبعه أمر العرض server/talibArd.ts: لكل طالب معرّفه، ثم ملغى أو قائم، ثم كنيته. ثم الأعداد.
// لا يقرأ سرّ النتائج أصلًا، فلا يخرج منه سرّ ولا رابط ولا ختم
export function rosterSummaryLines(roster: Roster): string[] {
  const lines = roster.students.map((s) => `STUDENT ${s.id} ${s.revoked ? "REVOKED" : "ACTIVE"} ${s.kunya}`);
  const revoked = roster.students.filter((s) => s.revoked).length;
  lines.push(`TOTAL: ${roster.students.length}`);
  lines.push(`REVOKED: ${revoked}`);
  lines.push(`ACTIVE: ${roster.students.length - revoked}`);
  return lines;
}
