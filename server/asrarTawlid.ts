// يولّد السرّين مرة واحدة: سرّ الأختام، وسرّ الشيخ للقراءة والمسح.
// يكتبهما خارج المستودع بجوار مفتاح الشيخ، بصلاحيات صاحبهما وحده، ولا يكتب فوق موجود أبدًا.
// لا يستورده الخادم ولا يدخل في بنائه. يُشغَّل بيد الشيخ:
//   npx tsx server/asrarTawlid.ts
// لا يطبع قيمة أي سرّ: يطبع مسارَي الملفين فقط.

import { generateSecret } from "../shared/rabitKhass";
import { assertOutsideRepo, ensureOwnerOnlyDir, pathExists, privatePaths, RefusedError, runScript, writeOnce } from "./hifzKhass";

async function main(): Promise<void> {
  const paths = privatePaths();
  assertOutsideRepo(paths.root);
  // الفحص قبل أي كتابة: إن وُجد أحدهما فلا يُكتب الآخر
  for (const file of [paths.sealSecretFile, paths.sheikhSecretFile]) {
    if (pathExists(file)) throw new RefusedError(`${file} already exists; nothing was written`);
  }

  ensureOwnerOnlyDir(paths.root);
  ensureOwnerOnlyDir(paths.privateDir);
  writeOnce(paths.sealSecretFile, `${generateSecret()}\n`);
  writeOnce(paths.sheikhSecretFile, `${generateSecret()}\n`);

  console.log(`SEAL SECRET FILE: ${paths.sealSecretFile}`);
  console.log(`SHEIKH SECRET FILE: ${paths.sheikhSecretFile}`);
  console.log("Both files are readable by their owner only. Their values were not printed.");
}

runScript(main);
