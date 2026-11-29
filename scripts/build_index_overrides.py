"""
يولّد shared/indexOverrides.json: مداخل تجاوز الفهرس للآيات التي يخالف فيها مرجعُ حزمة النطق الحالية فهرسَ المحاذي المجمَّد.
الفهرس والنموذج على صيغة نطق قديمة في هذه المواضع، فيوضع في المرجع وقت المحاذاة ما يطابق الفهرس، ولا تحكم الآلة على الكلمة.
لا نص قرآني ولا حروف في الملف المولَّد: السورة والآية ورقم الكلمة (من صفر) ومدى مجموعات المرجع (من صفر) ونقاط ترميزها، ومعها بصمة الفهرس.

النوع الأول بقاعدة: آخر كلمة في الرسم فيها تاء مربوطة بعدها تنوين فتح، وآخر مجموعة في المرجع هاء وحدها،
وفي الفهرس مكانها صفان طولاهما طولا الصيغة القديمة، وما قبلها مطابق.
والأنواع الأخرى مداخل صريحة هنا، مصدرها نواتج فحص 2026-10-29.
وأي آية تخالف الفهرس ولا مدخل لها لا تدخل الملف، فتبقى ممنوعة، وتُذكر في unresolved.

التشغيل ببيئة معلّم، ومعه جذر المحاذي المجمَّد:
  SIRAJ_REPRO_ROOT=<مجلد siraj_repro> <python بيئة المعلّم> scripts/build_index_overrides.py          # يكتب الملف
  ... scripts/build_index_overrides.py --check  # يفشل إن خالف الملف الفهرس
  ... scripts/build_index_overrides.py --print  # يطبع الملف ولا يكتبه
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
from datetime import datetime, timezone
from importlib import metadata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT_PATH = ROOT / "shared" / "indexOverrides.json"
AYAH_TEXTS = ROOT / "shared" / "ayahTexts.json"
sys.path.insert(0, str(ROOT / "server"))

import v42_alignment_adapter as adapter  # noqa: E402
from quran_transcript import Aya, chunck_phonemes, quran_phonetizer  # noqa: E402
from quran_transcript import alphabet as alph  # noqa: E402

P = alph.phonetics
TAA_MARBUTA = 0x0629
TANWEEN_FATH = 0x064B
KIND_TAA_MARBUTA = "TAA_MARBUTA_TANWEEN_FATH_WAQF"
# صيغة الوقف القديمة كما كتبها النموذج في الغاشية ٤ و١١: تاء بفتحة، ثم ألف بطول 2
OLD_TAA_MARBUTA_FORM = [P.taa + P.fatha, P.alif * 2]

# من نواتج فحص 2026-10-29، ونسخها في مجلد النسخ المؤرّخ لذلك اليوم: ما كتبه النموذج في موضع الخلاف، وهو يطابق الفهرس
EXPLICIT = [
    {
        "surah": 82, "ayah": 19, "kind": "MADD_BEFORE_FINAL_WAQF_DROPPED",
        "ref_start": 32, "ref_end": 33, "ref_groups": [P.alif * 4], "replacement": [],
        "source": {"type": "EXPLICIT", "result_file": "sub_OAmx_rBbA8_ai.json", "execution_timestamp": "2026-10-29T14:05:41Z"},
    },
    {
        "surah": 83, "ayah": 3, "kind": "HAMZA_VOWEL_DROPPED",
        "ref_start": 10, "ref_end": 11, "ref_groups": [P.hamza + P.fatha], "replacement": [P.hamza],
        "source": {"type": "EXPLICIT", "result_file": "sub_3gnTY2sr_E_ai.json", "execution_timestamp": "2026-10-29T14:07:23Z"},
    },
    {
        "surah": 83, "ayah": 31, "kind": "EXTRA_MADD_GROUP",
        "ref_start": 3, "ref_end": 3, "ref_groups": [], "replacement": [P.alif * 2],
        "source": {"type": "EXPLICIT", "result_file": "sub_eXF1Ph1XJ__ai.json", "execution_timestamp": "2026-10-29T14:08:47Z"},
    },
]


def sha256_of(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def cps(group: str) -> str:
    return "+".join(f"{ord(c):04X}" for c in group)


def _positions() -> list:
    surahs = json.loads(AYAH_TEXTS.read_text(encoding="utf-8"))["surahs"]
    return [(s["id"], n) for s in surahs for n in range(1, len(s["ayahs"]) + 1)]


def _lengths(rows) -> list:
    return [int(n) for n in (rows["ph_end"] - rows["ph_start"]).tolist()]


def _taa_marbuta_rule(last_word: str, chunks: list, index_lengths: list) -> dict | None:
    points = [ord(c) for c in last_word]
    if TAA_MARBUTA not in points or TANWEEN_FATH not in points[points.index(TAA_MARBUTA):]:
        return None
    if chunks[-1] != P.haa:
        return None
    if index_lengths != [len(g) for g in chunks[:-1]] + [len(g) for g in OLD_TAA_MARBUTA_FORM]:
        return None
    n = len(chunks)
    return {
        "kind": KIND_TAA_MARBUTA, "ref_start": n - 1, "ref_end": n,
        "ref_groups": [P.haa], "replacement": list(OLD_TAA_MARBUTA_FORM),
        "source": {"type": "RULE"},
    }


def _word_of(surah: int, ayah: int, entry: dict, rows) -> int:
    # كلمة المجموعات المستبدلة في صفوف الفهرس، وفي الحذف كلمة الصف الذي يلي الموضع
    words = [int(w) for w in rows["word"].tolist()]
    start = entry["ref_start"]
    covered = words[start:start + len(entry["replacement"])] or [words[min(start, len(words) - 1)]]
    if len(set(covered)) != 1:
        raise SystemExit(f"FAIL {surah}:{ayah}: the override spans more than one word")
    return covered[0]


def build(bridge) -> dict:
    explicit = {(e["surah"], e["ayah"]): e for e in EXPLICIT}
    overrides, unresolved, used = [], [], set()
    for surah, ayah in _positions():
        aya = Aya(surah, ayah).get()
        chunks = chunck_phonemes(quran_phonetizer(aya.uthmani, adapter.MOSHAF_DEFAULT, remove_spaces=True).phonemes)
        rows = bridge.get_ayah_group_table(surah, ayah)
        if adapter._reference_index_mismatch(chunks, rows) is None:
            if (surah, ayah) in explicit:
                raise SystemExit(f"FAIL {surah}:{ayah}: explicit entry for an ayah that matches the index")
            continue
        index_lengths = _lengths(rows)
        rule = _taa_marbuta_rule(aya.uthmani_words[-1], chunks, index_lengths)
        if rule is not None and (surah, ayah) in explicit:
            raise SystemExit(f"FAIL {surah}:{ayah}: both the rule and an explicit entry match")
        entry = rule or explicit.get((surah, ayah))
        if entry is None:
            unresolved.append({"surah": surah, "ayah": ayah})
            continue
        used.add((surah, ayah))
        start, end = entry["ref_start"], entry["ref_end"]
        if chunks[start:end] != entry["ref_groups"]:
            raise SystemExit(f"FAIL {surah}:{ayah}: reference groups {start}:{end} differ from the entry")
        replaced = chunks[:start] + entry["replacement"] + chunks[end:]
        if [len(g) for g in replaced] != index_lengths:
            raise SystemExit(f"FAIL {surah}:{ayah}: group lengths after the override differ from the index rows")
        word_index = _word_of(surah, ayah, entry, rows)
        if not 0 <= word_index < len(aya.uthmani_words):
            raise SystemExit(f"FAIL {surah}:{ayah}: word {word_index} outside the ayah")
        overrides.append({
            "surah": surah,
            "ayah": ayah,
            "kind": entry["kind"],
            "word_index": word_index,
            "ref_start": start,
            "ref_end": end,
            "ref_groups_cps": [cps(g) for g in entry["ref_groups"]],
            "replacement_cps": [cps(g) for g in entry["replacement"]],
            "source": entry["source"],
        })
    missing = sorted(set(explicit) - used)
    if missing:
        raise SystemExit(f"FAIL explicit entries for ayahs outside the ayah file: {missing}")
    return {
        "index": {"file": "data/ph_index.npy", "sha256": sha256_of(adapter.PH_INDEX_PATH)},
        "quran_transcript_version": metadata.version("quran-transcript"),
        "ref_group_base": 0,
        "word_index_base": 0,
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "overrides": overrides,
        "unresolved": unresolved,
    }


def without_timestamp(doc: dict) -> dict:
    return {key: value for key, value in doc.items() if key != "generated_at"}


def _bridge():
    return adapter.VerifiedQuranBridge(ph_index_path=str(adapter.PH_INDEX_PATH))


def _summary(doc: dict) -> str:
    return f"{len(doc['overrides'])} overrides, {len(doc['unresolved'])} unresolved, ph_index sha256 {doc['index']['sha256']}"


def write() -> int:
    doc = build(_bridge())
    OUT_PATH.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {OUT_PATH}: {_summary(doc)}")
    return 0


def show() -> int:
    doc = build(_bridge())
    print(json.dumps(doc, ensure_ascii=False, indent=2))
    print(_summary(doc))
    return 0


def check() -> int:
    if not OUT_PATH.exists():
        print(f"FAIL: {OUT_PATH} does not exist")
        return 1
    saved = json.loads(OUT_PATH.read_text(encoding="utf-8"))
    fresh = build(_bridge())
    if without_timestamp(saved) != without_timestamp(fresh):
        print(f"FAIL: {OUT_PATH} differs from the index and the reference")
        return 1
    print(f"OK: {OUT_PATH} matches ({_summary(fresh)})")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="compare shared/indexOverrides.json with a fresh build; exit 1 on any difference")
    mode.add_argument("--print", action="store_true", help="print the build without writing it")
    args = parser.parse_args()
    if args.check:
        return check()
    if args.print:
        return show()
    return write()


if __name__ == "__main__":
    sys.exit(main())
