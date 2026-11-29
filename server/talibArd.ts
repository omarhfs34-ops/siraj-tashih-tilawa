// يعرض قائمة الطلاب المحلية: لكل طالب معرّفه، وهل هو ملغى، وكنيته. لا يطبع سرًّا ولا رابطًا ولا ختمًا، ولا يغيّر شيئًا.
// لا يستورده الخادم ولا يدخل في بنائه. يُشغَّل بيد الشيخ:
//   npx tsx server/talibArd.ts
// وأول واجب في المرحلة 8: أن يُرى به أن كل طلاب التجارب ملغَون، قبل أول سحب على الاستضافة.

import { assertOutsideRepo, privatePaths, readOwnerOnly, RefusedError, runScript } from "./hifzKhass";
import { parseRoster, rosterSummaryLines } from "./talaba";

async function main(): Promise<void> {
  if (process.argv.length > 2) {
    throw new RefusedError("usage: npx tsx server/talibArd.ts");
  }
  const paths = privatePaths();
  assertOutsideRepo(paths.root);
  for (const line of rosterSummaryLines(parseRoster(readOwnerOnly(paths.rosterFile)))) console.log(line);
}

runScript(main, ["RosterError"]);
