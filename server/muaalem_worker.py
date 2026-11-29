#!/usr/bin/env python3
from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
import sys
import time
import traceback
import urllib.request
from importlib import metadata
from pathlib import Path

import subprocess
import soundfile as sf
import torch
from huggingface_hub import snapshot_download
from v42_alignment_adapter import align_muaalem_to_v42, alignment_note_ar
from quran_muaalem import Muaalem
from quran_transcript import Aya, MoshafAttributes, quran_phonetizer

MOSHAF_DEFAULT = MoshafAttributes(
    rewaya="hafs",
    madd_monfasel_len=4,
    madd_mottasel_len=4,
    madd_mottasel_waqf=4,
    madd_aared_len=4,
)
SR = 16000
# The model is frozen at this revision and is read from the local cache only
MODEL_ID = "obadx/muaalem-model-v3_2"
MODEL_REVISION = "01a1ef9fbe40d144ef845101e89ff924aed3fef5"


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


PROVENANCE_PACKAGES = ("quran-muaalem", "quran-transcript", "transformers", "torch", "numpy")


def build_provenance(model: Muaalem) -> dict:
    config = model.model.config
    versions = {}
    for pkg in PROVENANCE_PACKAGES:
        try:
            versions[pkg] = metadata.version(pkg)
        except metadata.PackageNotFoundError:
            versions[pkg] = None
    return {
        # the weights load from a local folder, so name_or_path is that folder
        "model_name": MODEL_ID,
        # Set by transformers only when weights resolve from the Hugging Face cache; None otherwise
        "model_revision": getattr(config, "_commit_hash", None),
        "model_revision_source": "transformers config._commit_hash",
        "package_versions": versions,
        "python_version": platform.python_version(),
    }


def process_submission_audio(
    audio_source: str,
    surah: int,
    ayah: int,
    temp_dir: Path,
) -> dict:
    temp_dir.mkdir(parents=True, exist_ok=True)
    raw_path = temp_dir / "input_audio.download"
    wav_16k_path = temp_dir / "input_16k_mono.wav"

    if audio_source.startswith("http://") or audio_source.startswith("https://"):
        urllib.request.urlretrieve(audio_source, str(raw_path))
    else:
        src = Path(audio_source)
        if not src.exists():
            raise FileNotFoundError(f"Local audio file not found: {audio_source}")
        raw_path.write_bytes(src.read_bytes())

    raw_bytes = raw_path.read_bytes()
    audio_hash = sha256_bytes(raw_bytes)

    cmd = [
        "ffmpeg", "-y", "-i", str(raw_path),
        "-ar", str(SR), "-ac", "1", "-vn", str(wav_16k_path)
    ]
    res = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if res.returncode != 0:
        raise RuntimeError(f"FFmpeg conversion failed: {res.stderr.decode('utf-8', errors='ignore')}")

    # 1. Phonitize reference verse
    aya_obj = Aya(surah, ayah).get()
    ref_phonetic = quran_phonetizer(aya_obj.uthmani, MOSHAF_DEFAULT, remove_spaces=True)
    ref_phonemes = str(ref_phonetic.phonemes)

    # 2. Load audio via soundfile
    wav, sample_rate = sf.read(str(wav_16k_path), dtype="float32")
    if wav.ndim > 1:
        wav = wav.mean(axis=1)
    wave_samples = int(len(wav))
    wave_duration_sec = round(wave_samples / SR, 3)

    if wave_duration_sec < 0.5:
        return {
            "ai_status": "BLOCKED_AMBIGUOUS",
            "reason": "AUDIO_TOO_SHORT",
            "message_ar": "التسجيل الصوتي قصير جدًا ولا يكفي لتحديد الآية.",
            "audio_sha256": audio_hash,
            "duration_seconds": wave_duration_sec,
        }

    # 3. Load Muaalem CPU model
    model_dir = snapshot_download(MODEL_ID, revision=MODEL_REVISION, local_files_only=True)
    model = Muaalem(model_name_or_path=model_dir, device="cpu", dtype=torch.float32)
    output = model([wav], [ref_phonetic], sampling_rate=SR)[0]

    predicted_phonemes = str(output.phonemes.text)
    predicted_count = len(predicted_phonemes)
    ref_count = len(ref_phonemes)

    sifat_list = []
    for s in output.sifat:
        sifat_list.append({
            "phonemes_group": getattr(s, "phonemes_group", None),
            "text": str(s),
        })

    # 4. Generate candidate JALI proposal (Reference-constrained diagnostic)
    diff_count = abs(predicted_count - ref_count)
    has_potential_discrepancy = diff_count > 0 or predicted_phonemes != ref_phonemes

    alignment_data = align_muaalem_to_v42(surah, ayah, predicted_phonemes)
    # None (not False) when alignment was blocked: no operations were computed
    if alignment_data.get("status") == "COMPLETED":
        jali_discrepancy_detected = len(alignment_data["operations"]) > 0
    else:
        jali_discrepancy_detected = None

    note_ar = alignment_note_ar(alignment_data)

    candidate_proposal = {
        "scope": "JALI",
        "recommendation_status": "PROPOSED",
        "approval_state": "PENDING_EXPERT_REVIEW",
        "protocol": "audio -> live Muaalem -> reference-constrained forward -> candidate proposal",
        "reference_verse": {
            "surah": surah,
            "ayah": ayah,
            "uthmani": str(aya_obj.uthmani),
            "reference_phonemes": ref_phonemes,
            "reference_phoneme_count": ref_count,
        },
        "student_output": {
            "predicted_phonemes": predicted_phonemes,
            "predicted_phoneme_count": predicted_count,
            "duration_seconds": wave_duration_sec,
            "audio_sha256": audio_hash,
        },
        "discrepancy_detected": has_potential_discrepancy,
        "jali_discrepancy_detected": jali_discrepancy_detected,
        "v42_alignment": alignment_data,
        "note_ar": note_ar,
    }

    return {
        "ai_status": "PROPOSED_PENDING_EXPERT_REVIEW",
        "candidate_proposal": candidate_proposal,
        "sifat_summary": {
            "count": len(sifat_list),
            "groups": [str(x["phonemes_group"]) for x in sifat_list if x["phonemes_group"]],
        },
        "provenance": build_provenance(model),
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--audio", required=True, help="Path or URL to input audio")
    parser.add_argument("--surah", type=int, required=True, help="Surah number")
    parser.add_argument("--ayah", type=int, required=True, help="Ayah number")
    parser.add_argument("--out", required=True, help="Path to write output json")
    parser.add_argument("--temp-dir", default="/tmp/siraj_stage3_worker", help="Temp working dir")
    args = parser.parse_args()

    started = time.time()
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    try:
        result = process_submission_audio(
            audio_source=args.audio,
            surah=args.surah,
            ayah=args.ayah,
            temp_dir=Path(args.temp_dir),
        )
        result["elapsed_seconds"] = round(time.time() - started, 3)
        result["execution_timestamp"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        out_path.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
        print(json.dumps({"status": "SUCCESS", "out": str(out_path)}, ensure_ascii=False))
    except Exception as exc:
        err = {
            "ai_status": "ERROR",
            "error_type": type(exc).__name__,
            "message": str(exc),
            "traceback": traceback.format_exc(),
            "elapsed_seconds": round(time.time() - started, 3),
        }
        out_path.write_text(json.dumps(err, ensure_ascii=False, indent=2), encoding="utf-8")
        print(json.dumps({"status": "FAILED", "error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
