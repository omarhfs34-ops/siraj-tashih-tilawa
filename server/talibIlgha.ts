// يلغي طالبًا في قائمة الطلاب المحلية. الملغى يبقى في القائمة ولا يُحذف منها.
// لا يستورده الخادم ولا يدخل في بنائه. يُشغَّل بيد الشيخ:
//   npx tsx server/talibIlgha.ts <معرّف الطالب>
// الإلغاء هنا محلي: لا يسري على الموقع المستضاف إلا بعد رفع قائمة الملغَين إليه (المرحلة 8).

import { assertOutsideRepo, privatePaths, readOwnerOnly, RefusedError, replaceOwnerOnly, runScript } from "./hifzKhass";
import { parseRoster, revokedIds, revokeStudent, serializeRoster } from "./talaba";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length !== 1) {
    throw new RefusedError("usage: npx tsx server/talibIlgha.ts <student id>");
  }
  const [id] = args;

  const paths = privatePaths();
  assertOutsideRepo(paths.root);

  const roster = parseRoster(readOwnerOnly(paths.rosterFile));
  const next = revokeStudent(roster, id);
  replaceOwnerOnly(paths.rosterFile, serializeRoster(next));

  const revoked = next.students.find((s) => s.id === id);
  console.log(`REVOKED: ${id} (${revoked?.kunya ?? ""})`);
  console.log(`REVOKED IN TOTAL: ${revokedIds(next).size}`);
  console.log(`ROSTER FILE: ${paths.rosterFile}`);
  console.log("This is local only: the hosted site rejects this student after the revoked list is uploaded to it.");
}

runScript(main, ["RosterError"]);
