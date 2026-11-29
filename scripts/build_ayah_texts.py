"""
يولّد shared/ayahTexts.json: نص uthmani لكل آيات سور صفحة الطالب من Aya() في quran_transcript،
وهو المصدر نفسه الذي يبني منه العامل مرجعه (server/muaalem_worker.py:88، server/v42_alignment_adapter.py:56).
لا نص قرآني مكتوب هنا؛ كل نص يأتي من الحزمة. ولا تُضاف البسملة إلى أي آية: يؤخذ حقل uthmani كما هو.

التشغيل ببيئة معلّم:
  <python بيئة المعلّم> scripts/build_ayah_texts.py                  # يكتب الملف
  <python بيئة المعلّم> scripts/build_ayah_texts.py --check          # يفشل إن خالف الملف المصدر
  <python بيئة المعلّم> scripts/build_ayah_texts.py --compare-khdry --khdry-path <مسار khdry_final.json>  # أعداد الكلمات فقط، بلا نص
  <python بيئة المعلّم> scripts/build_ayah_texts.py --write-counts   # يكتب shared/ayahCounts.json: عدد آيات كل سورة، أرقام فقط
  <python بيئة المعلّم> scripts/build_ayah_texts.py --check-counts   # يفشل إن خالف shared/ayahCounts.json المصدر
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
from datetime import datetime, timezone
from importlib import metadata
from pathlib import Path

import quran_transcript
from quran_transcript import Aya

ROOT = Path(__file__).resolve().parent.parent
OUT_PATH = ROOT / "shared" / "ayahTexts.json"
DATA_REL = "quran-script/quran-uthmani-imlaey.json"
# سور صفحة الطالب بترتيب عرضها (client/src/pages/StudentPage.tsx): الفاتحة، ثم جزء عمّ بترتيب المصحف
SURAH_IDS = [1] + list(range(78, 115))
# عدد آيات كل سورة في المصحف كله، لحساب رقم الآية في المصحف (عنوان تلاوة القارئ في صفحة الطالب)
COUNTS_PATH = ROOT / "shared" / "ayahCounts.json"
ALL_SURAH_IDS = list(range(1, 115))


def sha256_of(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def build() -> dict:
    surahs = []
    for surah_id in SURAH_IDS:
        first = Aya(surah_id, 1).get()
        count = first.num_ayat_in_sura
        ayahs = []
        for ayah in range(1, count + 1):
            aya = Aya(surah_id, ayah).get()
            # صفحة الشيخ تقسّم النص بالمسافة؛ يجب أن يطابق ذلك الكلمات التي يستعملها المحاذي
            if aya.uthmani.split(" ") != list(aya.uthmani_words):
                raise SystemExit(f"FAIL {surah_id}:{ayah}: splitting uthmani by space does not match uthmani_words")
            ayahs.append(aya.uthmani)
        surahs.append({"id": surah_id, "name": first.sura_name, "ayah_count_from_source": count, "ayahs": ayahs})
    return {
        "source": {
            "package": "quran_transcript",
            "version": metadata.version("quran_transcript"),
            "api": "Aya(surah, ayah).get().uthmani",
            "data_file": DATA_REL,
            "data_sha256": sha256_of(Path(quran_transcript.__file__).parent / DATA_REL),
        },
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "surahs": surahs,
    }


def without_timestamp(doc: dict) -> dict:
    return {key: value for key, value in doc.items() if key != "generated_at"}


def write() -> int:
    doc = build()
    OUT_PATH.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    total = sum(len(surah["ayahs"]) for surah in doc["surahs"])
    print(f"wrote {OUT_PATH}: {len(doc['surahs'])} surahs, {total} ayahs, quran_transcript {doc['source']['version']}")
    return 0


def check() -> int:
    if not OUT_PATH.exists():
        print(f"FAIL: {OUT_PATH} does not exist")
        return 1
    saved = json.loads(OUT_PATH.read_text(encoding="utf-8"))
    fresh = build()
    if without_timestamp(saved) != without_timestamp(fresh):
        print(f"FAIL: {OUT_PATH} differs from quran_transcript {fresh['source']['version']}")
        return 1
    print(f"OK: {OUT_PATH} matches quran_transcript {fresh['source']['version']}")
    return 0


def build_counts() -> dict:
    # أرقام فقط، ولا نص: عدد آيات كل سورة من Aya() بترتيب المصحف، والعنصر الأول للسورة الأولى
    counts = [Aya(surah_id, 1).get().num_ayat_in_sura for surah_id in ALL_SURAH_IDS]
    return {
        "source": {
            "package": "quran_transcript",
            "version": metadata.version("quran_transcript"),
            "api": "Aya(surah, 1).get().num_ayat_in_sura",
            "data_file": DATA_REL,
            "data_sha256": sha256_of(Path(quran_transcript.__file__).parent / DATA_REL),
        },
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "ayah_counts": counts,
    }


def write_counts() -> int:
    doc = build_counts()
    COUNTS_PATH.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    counts = doc["ayah_counts"]
    print(f"wrote {COUNTS_PATH}: {len(counts)} surahs, {sum(counts)} ayahs, quran_transcript {doc['source']['version']}")
    return 0


def check_counts() -> int:
    if not COUNTS_PATH.exists():
        print(f"FAIL: {COUNTS_PATH} does not exist")
        return 1
    saved = json.loads(COUNTS_PATH.read_text(encoding="utf-8"))
    fresh = build_counts()
    if without_timestamp(saved) != without_timestamp(fresh):
        print(f"FAIL: {COUNTS_PATH} differs from quran_transcript {fresh['source']['version']}")
        return 1
    print(f"OK: {COUNTS_PATH} matches quran_transcript {fresh['source']['version']}")
    return 0


def compare_khdry(khdry_path: Path) -> int:
    khdry = json.loads(khdry_path.read_text(encoding="utf-8"))
    compared = 0
    differing = 0
    for surah_id in SURAH_IDS:
        count = Aya(surah_id, 1).get().num_ayat_in_sura
        if str(surah_id) not in khdry["AYAHS"]:
            raise SystemExit(f"FAIL surah {surah_id}: missing from khdry AYAHS")
        khdry_count = khdry["AYAHS"][str(surah_id)]
        if khdry_count != count:
            print(f"surah {surah_id}: ayah count aya={count} khdry={khdry_count}")
        for ayah in range(1, count + 1):
            key = f"{surah_id}_{ayah}"
            # الغياب يوقف بخطأ صريح، ولا يُعدّ اختلافًا في عدد الكلمات
            if key not in khdry["WTEXT"]:
                raise SystemExit(f"FAIL {surah_id}:{ayah}: missing from khdry WTEXT")
            aya_words = len(Aya(surah_id, ayah).get().uthmani_words)
            khdry_words = len(khdry["WTEXT"][key])
            compared += 1
            if aya_words != khdry_words:
                differing += 1
                print(f"{surah_id}:{ayah} aya={aya_words} khdry={khdry_words}")
    print(f"compared ayahs: {compared}")
    print(f"differing ayahs: {differing}")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="compare shared/ayahTexts.json with the source; exit 1 on any difference")
    mode.add_argument("--compare-khdry", action="store_true", help="print ayahs whose word count differs from khdry WTEXT (numbers only)")
    mode.add_argument("--write-counts", action="store_true", help="write shared/ayahCounts.json: ayah count of every surah (numbers only)")
    mode.add_argument("--check-counts", action="store_true", help="compare shared/ayahCounts.json with the source; exit 1 on any difference")
    parser.add_argument("--khdry-path", type=Path, help="khdry_final.json; required with --compare-khdry")
    args = parser.parse_args()
    if args.compare_khdry and args.khdry_path is None:
        parser.error("--compare-khdry needs --khdry-path PATH (khdry_final.json)")
    if args.write_counts:
        return write_counts()
    if args.check_counts:
        return check_counts()
    if args.check:
        return check()
    if args.compare_khdry:
        return compare_khdry(args.khdry_path)
    return write()


if __name__ == "__main__":
    sys.exit(main())
