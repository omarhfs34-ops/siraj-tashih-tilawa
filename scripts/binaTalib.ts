// يبني صفحة الطالب: istidafa/talib/safha.ts إلى istidafa/talib/talib.js، بأداة البناء esbuild الموجودة في المشروع.
// قائمة السور تدخل الملف المبني من الملفات المولّدة: الاسم من shared/ayahTexts.json، والعدد من shared/ayahCounts.json،
// ويُرفض البناء إن اختلف العددان. ولا تدخله نصوص الآيات.
// التشغيل:
//   npx tsx scripts/binaTalib.ts            يكتب الملف المبني
//   npx tsx scripts/binaTalib.ts --check    يقارن الملف المحفوظ ببناء جديد، ولا يكتب

import { build } from "esbuild";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { SURAH_LIST } from "../shared/ayahTexts";
import { AYAH_COUNTS } from "../shared/referenceAudio";
import type { SurahChoice } from "../shared/safhatTalib";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const TALIB_DIR = path.join(REPO_ROOT, "istidafa", "talib");
export const ENTRY_FILE = path.join(TALIB_DIR, "safha.ts");
export const BUNDLE_FILE = path.join(TALIB_DIR, "talib.js");

export function surahChoices(): SurahChoice[] {
  return SURAH_LIST.map((surah) => {
    const count = AYAH_COUNTS[surah.id - 1];
    if (count !== surah.ayahs) {
      throw new Error(`surah ${surah.id}: ayahCounts.json says ${count}, ayahTexts.json has ${surah.ayahs}`);
    }
    return { id: surah.id, name: surah.name, ayahs: count };
  });
}

export async function bundleTalib(): Promise<string> {
  const result = await build({
    entryPoints: [ENTRY_FILE],
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    target: ["es2020"],
    minify: true,
    charset: "utf8",
    legalComments: "none",
    logLevel: "silent",
    define: { __SURAHS__: JSON.stringify(surahChoices()) },
  });
  if (result.outputFiles.length !== 1) throw new Error(`expected one output file, got ${result.outputFiles.length}`);
  return result.outputFiles[0].text;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== "--check")) {
    throw new Error("usage: npx tsx scripts/binaTalib.ts [--check]");
  }
  const bundle = await bundleTalib();
  const bytes = Buffer.byteLength(bundle);
  if (args[0] === "--check") {
    const saved = fs.existsSync(BUNDLE_FILE) ? fs.readFileSync(BUNDLE_FILE, "utf8") : null;
    if (saved !== bundle) {
      console.error(`STALE: ${BUNDLE_FILE} differs from a fresh build`);
      process.exit(1);
    }
    console.log(`UP TO DATE: ${BUNDLE_FILE} (${bytes} bytes)`);
    return;
  }
  fs.writeFileSync(BUNDLE_FILE, bundle);
  console.log(`WROTE: ${BUNDLE_FILE} (${bytes} bytes)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error("FAILED:", error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
