// قائمة الملغَين (المرحلة 8): صيغتها وفحصها، في مكان واحد يقرؤه السحب والمستقبِل التجريبي.
// ملف الاستضافة istidafa/istiqbal.php يفحصها بالشروط نفسها، والعقد في AQD_ISTIQBAL.md، القسم ٩.
// لا سرّ فيها: معرّفات الملغَين، وأسماء ملفات نتائجهم المشتقة، وهي الأسماء نفسها التي يرسلها السحب في results_delete

import { MAX_REVOKED_LIST_BYTES, RESULTS_NAME_PATTERN, REVOKED_LIST_VERSION } from "./istiqbalConst";
import { resultsName } from "./natija";
import { STUDENT_ID_PATTERN } from "./rabitKhassConst";

export type RevokedList = { ids: string[]; resultsNames: string[] };

export class RevokedListError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RevokedListError";
  }
}

const KEYS = ["ids", "resultsNames", "version"];

// كل مدخل على نمطه، ولا تكرار
function checkEntries(values: unknown, pattern: RegExp, what: string): string[] {
  if (!Array.isArray(values)) throw new RevokedListError(`${what} is not a list`);
  const seen = new Set<string>();
  for (const value of values) {
    if (typeof value !== "string" || !pattern.test(value)) throw new RevokedListError(`${what}: an entry is outside the pattern`);
    if (seen.has(value)) throw new RevokedListError(`${what}: an entry is repeated`);
    seen.add(value);
  }
  return Array.from(seen);
}

// الملغَون وحدهم من قائمة الطلاب، بترتيبها
export async function revokedListFor(
  students: readonly { id: string; revoked: boolean; resultsSecret: string }[],
): Promise<RevokedList> {
  const revoked = students.filter((student) => student.revoked);
  return {
    ids: revoked.map((student) => student.id),
    resultsNames: await Promise.all(revoked.map((student) => resultsName(student.resultsSecret))),
  };
}

export function encodeRevokedList(list: RevokedList): Uint8Array {
  const ids = checkEntries(list.ids, STUDENT_ID_PATTERN, "ids");
  const resultsNames = checkEntries(list.resultsNames, RESULTS_NAME_PATTERN, "resultsNames");
  const bytes = new TextEncoder().encode(`${JSON.stringify({ version: REVOKED_LIST_VERSION, ids, resultsNames })}\n`);
  if (bytes.length > MAX_REVOKED_LIST_BYTES) throw new RevokedListError("the revoked list is over its size limit");
  return bytes;
}

// فحص صارم. علامة BOM في أوله تُرفض كما يرفضها PHP
export function parseRevokedList(bytes: Uint8Array): RevokedList {
  if (bytes.length > MAX_REVOKED_LIST_BYTES) throw new RevokedListError("the revoked list is over its size limit");
  let data: unknown;
  try {
    data = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes));
  } catch {
    throw new RevokedListError("the revoked list is not JSON text");
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) throw new RevokedListError("the revoked list is not an object");
  if (Object.keys(data).sort().join(",") !== KEYS.join(",")) throw new RevokedListError("the revoked list has other keys");
  const record = data as Record<string, unknown>;
  if (record.version !== REVOKED_LIST_VERSION) throw new RevokedListError("the revoked list has another version");
  return {
    ids: checkEntries(record.ids, STUDENT_ID_PATTERN, "ids"),
    resultsNames: checkEntries(record.resultsNames, RESULTS_NAME_PATTERN, "resultsNames"),
  };
}
