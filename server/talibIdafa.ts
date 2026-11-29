// يضيف طالبًا إلى قائمة الطلاب المحلية ويطبع رابطه الخاص.
// لا يستورده الخادم ولا يدخل في بنائه. يُشغَّل بيد الشيخ:
//   npx tsx server/talibIdafa.ts <عنوان الموقع> <الكنية>
// عنوان الموقع معامل، لأن الاستضافة لم تُحدَّد بعد.
// الرابط المطبوع يحمل ختم الطالب وسرّ نتائجه: يُعطى للطالب وحده.

import fs from "fs";
import { buildPrivateLink, computeSeal, generateSecret } from "../shared/rabitKhass";
import { FINGERPRINT_PATTERN, SECRET_PATTERN } from "../shared/rabitKhassConst";
import { assertOutsideRepo, pathExists, privatePaths, readOwnerOnly, RefusedError, replaceOwnerOnly, runScript } from "./hifzKhass";
import { addStudent, emptyRoster, newStudentId, parseRoster, serializeRoster } from "./talaba";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length !== 2) {
    throw new RefusedError("usage: npx tsx server/talibIdafa.ts <site address> <kunya>");
  }
  const [siteUrl, kunya] = args;

  const paths = privatePaths();
  assertOutsideRepo(paths.root);

  const sealSecret = readOwnerOnly(paths.sealSecretFile).trim();
  if (!SECRET_PATTERN.test(sealSecret)) {
    throw new RefusedError(`${paths.sealSecretFile} does not hold a secret of the expected shape`);
  }
  if (!pathExists(paths.fingerprintFile)) {
    throw new RefusedError(`${paths.fingerprintFile} does not exist; generate the sheikh key first`);
  }
  const keyFingerprint = fs.readFileSync(paths.fingerprintFile, "utf8").trim();
  if (!FINGERPRINT_PATTERN.test(keyFingerprint)) {
    throw new RefusedError(`${paths.fingerprintFile} does not hold a fingerprint of the expected shape`);
  }

  const roster = pathExists(paths.rosterFile) ? parseRoster(readOwnerOnly(paths.rosterFile)) : emptyRoster();

  let id = newStudentId();
  while (roster.students.some((s) => s.id === id)) id = newStudentId();
  const resultsSecret = generateSecret();
  const seal = await computeSeal(sealSecret, id);

  // الرابط يُبنى والقائمة الجديدة تُفحص قبل الكتابة: إن رُفض أحدهما لم يُكتب شيء
  const link = buildPrivateLink(siteUrl, { studentId: id, seal, resultsSecret, keyFingerprint });
  const next = addStudent(roster, { id, kunya, resultsSecret });
  replaceOwnerOnly(paths.rosterFile, serializeRoster(next));

  const added = next.students[next.students.length - 1];
  console.log(`STUDENT ID: ${added.id}`);
  console.log(`KUNYA: ${added.kunya}`);
  console.log(`ROSTER FILE: ${paths.rosterFile}`);
  console.log(`PRIVATE LINK (give it to this student only): ${link}`);
}

runScript(main, ["LinkError", "RosterError"]);
