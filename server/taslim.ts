// إنشاء تسليم جديد ينتظر حكم الشيخ. الطريق الواحد لكل تسجيل يدخل الأداة:
// التسجيل داخل الأداة (submissions.create في server/routers.ts)، والسحب من البيت (server/sahb.ts).
// نص الآية واسم السورة من shared/ayahTexts.json وحده، والصوت في مكان تخزين الأداة وحده (server/storage.ts).

import fs from "fs";
import { nanoid } from "nanoid";
import path from "path";
import { getAyahText, getSurahName } from "../shared/ayahTexts";
import { createRecitationSubmission } from "./db";
import { storagePut } from "./storage";

// أنواع الصوت التي يقبلها الإنشاء
export const AUDIO_CONTENT_TYPES = ["audio/webm", "audio/webm;codecs=opus", "audio/mp4", "audio/ogg"] as const;
export type AudioContentType = (typeof AUDIO_CONTENT_TYPES)[number];

export type NewSubmission = {
  studentName: string;
  surahNumber: number;
  ayahNumber: number;
  audioBytes: Uint8Array;
  audioContentType: AudioContentType;
  audioDurationSeconds?: number;
  // إن لم يُعطَ وُلّد عشوائيًّا. السحب يعطيه مشتقًّا من معرّف الرفع، فلا يتكرر التسليم
  submissionUid?: string;
  // يمسح الصوت الذي كُتب للتو إن فشل إنشاء السجل، فلا يبقى صوت بلا تسليم. يستعمله السحب وحده
  removeAudioIfRecordFails?: boolean;
};

// فشل إنشاء السجل، ثم تعذّر مسح الصوت الذي كُتب له
export class AudioLeftError extends Error {
  readonly key: string;
  constructor(key: string) {
    super(`the record was not created and the stored audio ${key} could not be removed`);
    this.name = "AudioLeftError";
    this.key = key;
  }
}

export function audioExtension(type: AudioContentType): "m4a" | "ogg" | "webm" {
  return type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm";
}

// يمسح ملف صوت كتبه storagePut للتو. المفتاح منه، ويُتحقق أن المسار داخل مجلد التخزين
async function removeStoredAudio(key: string): Promise<void> {
  const dir = process.env.SIRAJ_LOCAL_STORAGE_DIR;
  if (!dir) throw new Error("SIRAJ_LOCAL_STORAGE_DIR is not set");
  const base = path.resolve(dir);
  const file = path.resolve(base, key);
  if (!file.startsWith(base + path.sep)) throw new Error("the stored key escapes the storage dir");
  await fs.promises.unlink(file);
}

export async function createSubmissionFromAudio(input: NewSubmission) {
  const ayahText = getAyahText(input.surahNumber, input.ayahNumber);
  if (ayahText === null) throw new Error(`No source text for ${input.surahNumber}:${input.ayahNumber} in shared/ayahTexts.json`);
  const surahName = getSurahName(input.surahNumber);
  if (surahName === null) throw new Error(`No surah name for ${input.surahNumber} in shared/ayahTexts.json`);
  const submissionUid = input.submissionUid ?? `sub_${nanoid(10)}`;
  if (input.audioBytes.length === 0) throw new Error("Audio upload is empty");

  const storedAudio = await storagePut(
    `recitations/${submissionUid}.${audioExtension(input.audioContentType)}`,
    input.audioBytes,
    input.audioContentType,
  );

  try {
    return await createRecitationSubmission({
      submissionUid,
      studentName: input.studentName,
      surahNumber: input.surahNumber,
      surahName,
      ayahNumber: input.ayahNumber,
      ayahText,
      audioDurationSeconds: input.audioDurationSeconds ?? 0,
      audioUrl: storedAudio.url,
      status: "READY_FOR_TEACHER",
      aiStatus: "NOT_RUN",
      aiSuggestionJson: null,
    });
  } catch (error) {
    if (input.removeAudioIfRecordFails) {
      try {
        await removeStoredAudio(storedAudio.key);
      } catch {
        throw new AudioLeftError(storedAudio.key);
      }
    }
    throw error;
  }
}
