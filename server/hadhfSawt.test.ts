import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AUDIO_DELETE_ENABLED,
  AUDIO_RETENTION_DAYS,
  type AudioRow,
  deleteSubmissionAudioFiles,
  noConsentYet,
  planAudioDeletion,
  removeWorkerFiles,
  storedAudioPath,
  UNREVIEWED_OLD_DAYS,
  workerFilesFor,
} from "./hadhfSawt";

// كل ما يُكتب على القرص في مجلد مؤقت يصنعه الاختبار ويمسحه. ولا قاعدة
const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date(Date.UTC(2026, 11, 31, 12, 0, 0));
const ago = (ms: number) => new Date(NOW.getTime() - ms);

const row = (over: Partial<AudioRow> = {}): AudioRow => ({
  submissionUid: "sub_test0001",
  status: "REVIEWED",
  audioUrl: "/local-storage/recitations/sub_test0001_abcd1234.webm",
  reviewedAt: ago(AUDIO_RETENTION_DAYS * DAY_MS),
  createdAt: ago((AUDIO_RETENTION_DAYS + 1) * DAY_MS),
  ...over,
});

describe("the decision constants", () => {
  it("actual deletion is enabled, Omar's decision 2026-11-24 (change this test with the constant)", () => {
    expect(AUDIO_DELETE_ENABLED).toBe(true);
  });

  it("thirty days after the review, ninety days for an unreviewed notice", () => {
    expect(AUDIO_RETENTION_DAYS).toBe(30);
    expect(UNREVIEWED_OLD_DAYS).toBe(90);
  });

  it("there is no consent yet for any recording", () => {
    expect(noConsentYet("sub_test0001")).toBe(false);
  });
});

describe("which audio is due", () => {
  it("due exactly thirty days after the review, not a moment before", () => {
    expect(planAudioDeletion([row()], NOW, noConsentYet).due).toHaveLength(1);
    expect(planAudioDeletion([row({ reviewedAt: ago(AUDIO_RETENTION_DAYS * DAY_MS - 1) })], NOW, noConsentYet).due).toHaveLength(0);
  });

  it("a valid consent keeps the audio", () => {
    expect(planAudioDeletion([row()], NOW, (uid) => uid === "sub_test0001").due).toHaveLength(0);
  });

  it("audio already cleared, or a status other than REVIEWED, is not due", () => {
    expect(planAudioDeletion([row({ audioUrl: null })], NOW, noConsentYet).due).toHaveLength(0);
    expect(planAudioDeletion([row({ status: "READY_FOR_TEACHER" })], NOW, noConsentYet).due).toHaveLength(0);
  });

  it("an unreviewed submission is never due, and is noticed only after more than ninety days", () => {
    const at90 = row({ reviewedAt: null, status: "READY_FOR_TEACHER", createdAt: ago(UNREVIEWED_OLD_DAYS * DAY_MS) });
    const past90 = row({ reviewedAt: null, status: "READY_FOR_TEACHER", createdAt: ago(UNREVIEWED_OLD_DAYS * DAY_MS + 1) });
    const plan = planAudioDeletion([at90, past90], NOW, noConsentYet);
    expect(plan.due).toHaveLength(0);
    expect(plan.unreviewedOld).toEqual([past90]);
  });
});

describe("deleting the files", () => {
  let tmp: string;
  let storageDir: string;
  let aiRunsDir: string;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "siraj-hadhf-"));
    storageDir = path.join(tmp, "storage");
    aiRunsDir = path.join(tmp, "ai_runs");
    fs.mkdirSync(path.join(storageDir, "recitations"), { recursive: true });
    fs.mkdirSync(aiRunsDir, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  function makeWorkerFiles(uid: string): { workDir: string; aiFile: string } {
    const files = workerFilesFor(aiRunsDir, uid);
    fs.mkdirSync(files.workDir);
    fs.writeFileSync(path.join(files.workDir, "input_audio.download"), "audio copy (test)");
    fs.writeFileSync(path.join(files.workDir, "input_16k_mono.wav"), "wav (test)");
    fs.writeFileSync(files.aiFile, "{}");
    return files;
  }

  it("deletes the stored audio, the worker's temp folder and its result file", async () => {
    const audio = storedAudioPath(storageDir, row().audioUrl!);
    fs.writeFileSync(audio, "audio (test)");
    const worker = makeWorkerFiles("sub_test0001");
    expect(await deleteSubmissionAudioFiles(storageDir, aiRunsDir, row())).toBe("DELETED");
    expect(fs.existsSync(audio)).toBe(false);
    expect(fs.existsSync(worker.workDir)).toBe(false);
    expect(fs.existsSync(worker.aiFile)).toBe(false);
  });

  it("an audio file already gone is reported, and the worker files are still removed", async () => {
    const worker = makeWorkerFiles("sub_test0001");
    expect(await deleteSubmissionAudioFiles(storageDir, aiRunsDir, row())).toBe("ALREADY_GONE");
    expect(fs.existsSync(worker.workDir)).toBe(false);
  });

  it("other submissions' files stay", async () => {
    const other = storedAudioPath(storageDir, "/local-storage/recitations/sub_other0002_abcd1234.webm");
    fs.writeFileSync(other, "other audio (test)");
    const otherWorker = makeWorkerFiles("sub_other0002");
    await deleteSubmissionAudioFiles(storageDir, aiRunsDir, row());
    expect(fs.existsSync(other)).toBe(true);
    expect(fs.existsSync(otherWorker.workDir)).toBe(true);
    expect(fs.existsSync(otherWorker.aiFile)).toBe(true);
  });

  it("refuses a url outside the local storage, or one that escapes it", () => {
    expect(() => storedAudioPath(storageDir, "/manus-storage/recitations/x.webm")).toThrow();
    expect(() => storedAudioPath(storageDir, "/local-storage/../outside.webm")).toThrow();
    expect(() => storedAudioPath(storageDir, "/local-storage//etc/passwd")).toThrow();
  });

  it("refuses a submission id that could name a path", () => {
    for (const bad of ["", "../x", "a/b", "sub x"]) expect(() => removeWorkerFiles(aiRunsDir, bad), bad).toThrow();
  });

  it("removing worker files that do not exist is not an error", () => {
    expect(() => removeWorkerFiles(aiRunsDir, "sub_none0003")).not.toThrow();
  });
});
