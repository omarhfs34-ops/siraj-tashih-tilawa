"""
يولّد shared/waqfMarks.json: مواضع علامات الوقف داخل آيات سور صفحة الطالب، من ملف خضري في مستودع المصحف،
لأن نص Aya() في quran_transcript خالٍ من علامات الوقف. ولا تقرأ الأداة ملف خضري وقت التشغيل.
لا نص قرآني في الملف المولَّد: السورة والآية ورقم الكلمة (من صفر) ونقطة ترميز العلامة، ومعها بصمة المصدر.

التشغيل ببيئة معلّم:
  <python بيئة المعلّم> scripts/build_waqf_marks.py --khdry-path <مسار khdry_final.json>          # يكتب الملف
  <python بيئة المعلّم> scripts/build_waqf_marks.py --khdry-path <مسار khdry_final.json> --check  # يفشل إن خالف الملف المصدر
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

from quran_transcript import Aya

ROOT = Path(__file__).resolve().parent.parent
OUT_PATH = ROOT / "shared" / "waqfMarks.json"
AYAH_TEXTS = ROOT / "shared" / "ayahTexts.json"
WAQF_MARKS = range(0x06D6, 0x06DC)
# العلامتان اللتان يقبل المرشّح الوقف عندهما: صلى وج
ACCEPTED_MARKS = ["06D6", "06DA"]

# مطابقة الرسم بين كلمة خضري وكلمة Aya() في الموضع نفسه: تُحذف هذه النقاط
REMOVE = (
    set(range(0x064B, 0x0660))  # التنوين والحركات والشدة والسكون والهمزة المركّبة فوق الحرف وتحته
    | {0x0670}  # الألف الخنجرية
    | set(range(0x06D6, 0x06EE))  # علامات الضبط والوقف الصغيرة
    | {0x0640}  # التطويل
    | set(range(0x200C, 0x2010))  # محارف العرض الصفرية والاتجاه
    | {0x0020, 0x00A0}  # في كلمة خضري مسافة قبل العلامة
)
# وتُوحَّد صور الألف والهمزة والياء
UNIFY = {
    0x0622: 0x0627, 0x0623: 0x0627, 0x0625: 0x0627, 0x0671: 0x0627, 0x0672: 0x0627, 0x0673: 0x0627,
    0x0624: 0x0648,
    0x0626: 0x064A, 0x0649: 0x064A, 0x06CC: 0x064A,
}


def sha256_of(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def rasm(word: str) -> list:
    return [UNIFY.get(ord(c), ord(c)) for c in word if ord(c) not in REMOVE]


def build(khdry_path: Path) -> dict:
    khdry = json.loads(khdry_path.read_text(encoding="utf-8"))["WTEXT"]
    surah_ids = [s["id"] for s in json.loads(AYAH_TEXTS.read_text(encoding="utf-8"))["surahs"]]
    marks = []
    for surah_id in surah_ids:
        count = Aya(surah_id, 1).get().num_ayat_in_sura
        for ayah in range(1, count + 1):
            key = f"{surah_id}_{ayah}"
            if key not in khdry:
                raise SystemExit(f"FAIL {surah_id}:{ayah}: missing from khdry WTEXT")
            khdry_words = khdry[key]
            words = Aya(surah_id, ayah).get().uthmani_words
            if len(khdry_words) != len(words):
                raise SystemExit(f"FAIL {surah_id}:{ayah}: word count khdry={len(khdry_words)} aya={len(words)}")
            for i, word in enumerate(khdry_words):
                found = [ord(c) for c in word if ord(c) in WAQF_MARKS]
                if not found:
                    continue
                # المرشّح للوقف داخل الآية؛ علامة على آخر كلمة أو علامتان على كلمة حالة لم تُدرس
                if i == len(khdry_words) - 1:
                    raise SystemExit(f"FAIL {surah_id}:{ayah}:{i}: mark on the last word")
                if len(found) != 1:
                    raise SystemExit(f"FAIL {surah_id}:{ayah}:{i}: {len(found)} marks on one word")
                if rasm(word) != rasm(words[i]):
                    raise SystemExit(f"FAIL {surah_id}:{ayah}:{i}: rasm differs from Aya().uthmani")
                marks.append({"surah": surah_id, "ayah": ayah, "word_index": i, "mark": f"{found[0]:04X}"})
    return {
        "source": {
            "file": khdry_path.name,
            "field": "WTEXT",
            "sha256": sha256_of(khdry_path),
            "word_index_base": 0,
        },
        "accepted_marks": ACCEPTED_MARKS,
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "marks": marks,
    }


def without_timestamp(doc: dict) -> dict:
    return {key: value for key, value in doc.items() if key != "generated_at"}


def write(khdry_path: Path) -> int:
    doc = build(khdry_path)
    OUT_PATH.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {OUT_PATH}: {len(doc['marks'])} marks, khdry sha256 {doc['source']['sha256']}")
    return 0


def check(khdry_path: Path) -> int:
    if not OUT_PATH.exists():
        print(f"FAIL: {OUT_PATH} does not exist")
        return 1
    saved = json.loads(OUT_PATH.read_text(encoding="utf-8"))
    fresh = build(khdry_path)
    if without_timestamp(saved) != without_timestamp(fresh):
        print(f"FAIL: {OUT_PATH} differs from {khdry_path}")
        return 1
    print(f"OK: {OUT_PATH} matches {khdry_path} ({len(fresh['marks'])} marks)")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--check", action="store_true", help="compare shared/waqfMarks.json with the source; exit 1 on any difference")
    parser.add_argument("--khdry-path", type=Path, required=True, help="khdry_final.json")
    args = parser.parse_args()
    if args.check:
        return check(args.khdry_path)
    return write(args.khdry_path)


if __name__ == "__main__":
    sys.exit(main())
