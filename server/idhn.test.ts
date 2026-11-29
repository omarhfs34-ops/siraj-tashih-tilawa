import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseIdhnRecord } from "../shared/idhn";
import { REPO_ROOT } from "./hifzKhass";
import { idhnDirFromEnv, idhnRecordPath, recordIdhn, recordIdhnOnce, withdrawIdhn, withdrawStudentIdhn } from "./idhn";
import { parseIdhnCommand, runSajjil } from "./idhnAmr";
import { studentUidPrefix } from "./sahb";

// كل ما يُكتب على القرص في مجلد مؤقت يصنعه الاختبار ويمسحه. ولا قاعدة: sajjil يأخذ دالة مزيّفة
const NOW = new Date(Date.UTC(2026, 10, 22, 12, 0, 0));
const UID = "sub_test0001";
const randomBytes = (n: number) => new Uint8Array(crypto.randomBytes(n));
const modeOf = (file: string) => fs.statSync(file).mode & 0o777;

let tmp: string;
let dir: string;
let storageDir: string;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "siraj-idhn-"));
  dir = path.join(tmp, "idhn");
  fs.mkdirSync(dir, { mode: 0o700 });
  storageDir = path.join(tmp, "storage");
  fs.mkdirSync(path.join(storageDir, "recitations"), { recursive: true });
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

const input = (over: Partial<Parameters<typeof recordIdhn>[1]> = {}) => ({
  submissionUid: UID,
  audioBytes: randomBytes(64),
  audioExtension: "webm" as const,
  grantedAt: "2026-11-20T00:00:00Z",
  minor: false,
  source: "SHEIKH_RECORDED" as const,
  ...over,
});

describe("the consent folder", () => {
  it("must be set, and is refused inside the repository before anything is created", () => {
    expect(() => idhnDirFromEnv({})).toThrow(/SIRAJ_IDHN_DIR/);
    const inside = path.join(REPO_ROOT, "idhn_test_must_not_exist");
    expect(() => idhnDirFromEnv({ SIRAJ_IDHN_DIR: inside })).toThrow(/inside the repository/);
    expect(fs.existsSync(inside)).toBe(false);
  });

  it("is created for its owner alone, and refused if open to others", () => {
    const fresh = path.join(tmp, "fresh");
    expect(idhnDirFromEnv({ SIRAJ_IDHN_DIR: fresh })).toBe(fresh);
    expect(modeOf(fresh)).toBe(0o700);
    const open = path.join(tmp, "open");
    fs.mkdirSync(open);
    fs.chmodSync(open, 0o755);
    expect(() => idhnDirFromEnv({ SIRAJ_IDHN_DIR: open })).toThrow(/open to others/);
  });
});

describe("recording a consent", () => {
  it("writes the audio copy, then the record, both for the owner alone", () => {
    const given = input();
    const record = recordIdhn(dir, given);
    const audio = path.join(dir, `${UID}.webm`);
    expect(Buffer.from(fs.readFileSync(audio)).equals(Buffer.from(given.audioBytes))).toBe(true);
    expect(modeOf(audio)).toBe(0o600);
    expect(modeOf(idhnRecordPath(dir, UID))).toBe(0o600);
    expect(record.audioSha256).toBe(crypto.createHash("sha256").update(given.audioBytes).digest("hex"));
    expect(parseIdhnRecord(fs.readFileSync(idhnRecordPath(dir, UID), "utf8"))).toEqual(record);
    expect(record).toMatchObject({ granted: true, scope: "SIRAJ_ONLY", textVersion: 1, minor: false, grantedBy: "SELF", withdrawnAt: null });
  });

  it("a minor's consent is the guardian's", () => {
    expect(recordIdhn(dir, input({ minor: true }))).toMatchObject({ minor: true, grantedBy: "GUARDIAN" });
  });

  it("refuses a second record for the same submission, and leaves the first as it was", () => {
    recordIdhn(dir, input());
    const before = fs.readFileSync(idhnRecordPath(dir, UID), "utf8");
    expect(() => recordIdhn(dir, input())).toThrow(/already exists/);
    expect(fs.readFileSync(idhnRecordPath(dir, UID), "utf8")).toBe(before);
  });

  it("once: the same audio again is not written again; a different audio, or a withdrawn record, is refused", () => {
    const given = input();
    expect(recordIdhnOnce(dir, given)).toBe("WRITTEN");
    const before = fs.readFileSync(idhnRecordPath(dir, UID), "utf8");
    expect(recordIdhnOnce(dir, given)).toBe("ALREADY_SAME");
    expect(fs.readFileSync(idhnRecordPath(dir, UID), "utf8")).toBe(before);
    expect(() => recordIdhnOnce(dir, input())).toThrow(/different or withdrawn/);
    withdrawIdhn(dir, UID, NOW);
    expect(() => recordIdhnOnce(dir, given)).toThrow(/different or withdrawn/);
  });

  it("refuses empty audio or a bad id, and writes nothing", () => {
    expect(() => recordIdhn(dir, input({ audioBytes: new Uint8Array(0) }))).toThrow();
    expect(() => recordIdhn(dir, input({ submissionUid: "../x" }))).toThrow();
    expect(fs.readdirSync(dir)).toEqual([]);
  });
});

describe("withdrawing a consent", () => {
  it("writes withdrawnAt and deletes the audio copy at once, keeping the rest of the record", () => {
    const record = recordIdhn(dir, input());
    expect(withdrawIdhn(dir, UID, NOW)).toBe("WITHDRAWN");
    expect(fs.existsSync(path.join(dir, `${UID}.webm`))).toBe(false);
    expect(parseIdhnRecord(fs.readFileSync(idhnRecordPath(dir, UID), "utf8"))).toEqual({ ...record, withdrawnAt: "2026-11-22T12:00:00Z" });
  });

  it("again: already withdrawn, the date stays, and a copy left by an interrupted withdrawal is deleted", () => {
    recordIdhn(dir, input());
    withdrawIdhn(dir, UID, NOW);
    fs.writeFileSync(path.join(dir, `${UID}.webm`), "left over (test)");
    expect(withdrawIdhn(dir, UID, new Date(Date.UTC(2026, 10, 30)))).toBe("ALREADY_WITHDRAWN");
    expect(fs.existsSync(path.join(dir, `${UID}.webm`))).toBe(false);
    expect(parseIdhnRecord(fs.readFileSync(idhnRecordPath(dir, UID), "utf8")).withdrawnAt).toBe("2026-11-22T12:00:00Z");
  });

  it("refuses a submission with no record", () => {
    expect(() => withdrawIdhn(dir, UID, NOW)).toThrow(/no consent record/);
  });

  it("by student: every record under the student's prefix, and no other", () => {
    const prefix = studentUidPrefix("t_idhnA");
    const mine = [`${prefix}aaaaaaaaaaaaaaaaaaaa`, `${prefix}bbbbbbbbbbbbbbbbbbbb`];
    const other = `${studentUidPrefix("t_idhnB")}cccccccccccccccccccc`;
    for (const uid of [...mine, other]) recordIdhn(dir, input({ submissionUid: uid }));
    withdrawIdhn(dir, mine[1], NOW);
    expect(withdrawStudentIdhn(dir, prefix, NOW)).toEqual({ WITHDRAWN: 1, ALREADY_WITHDRAWN: 1 });
    expect(parseIdhnRecord(fs.readFileSync(idhnRecordPath(dir, other), "utf8")).withdrawnAt).toBeNull();
    expect(fs.existsSync(path.join(dir, `${other}.webm`))).toBe(true);
  });
});

describe("the command line", () => {
  it("sajjil takes the id, the day, and the owner answer", () => {
    expect(parseIdhnCommand(["sajjil", UID, "2026-11-20", "baligh"], NOW)).toEqual({ kind: "sajjil", submissionUid: UID, grantedAt: "2026-11-20T00:00:00Z", minor: false });
    expect(parseIdhnCommand(["sajjil", UID, "2026-11-20", "saghir"], NOW)).toMatchObject({ minor: true });
  });

  it("refuses a missing or wrong owner answer, a day that is not real, or one after today", () => {
    expect(() => parseIdhnCommand(["sajjil", UID, "2026-11-20"], NOW)).toThrow();
    expect(() => parseIdhnCommand(["sajjil", UID, "2026-11-20", "adult"], NOW)).toThrow(/baligh or saghir/);
    expect(() => parseIdhnCommand(["sajjil", UID, "2026-02-30", "baligh"], NOW)).toThrow(/real day/);
    expect(() => parseIdhnCommand(["sajjil", UID, "2026-11-23", "baligh"], NOW)).toThrow(/after today/);
  });

  it("ishab takes an id, or --talib and a student id", () => {
    expect(parseIdhnCommand(["ishab", UID], NOW)).toEqual({ kind: "ishab", submissionUid: UID });
    expect(parseIdhnCommand(["ishab", "--talib", "t_idhnA"], NOW)).toEqual({ kind: "ishabTalib", studentId: "t_idhnA" });
    for (const bad of [["ishab"], ["ishab", "--talib"], ["ishab", "../x"], ["other"], []]) expect(() => parseIdhnCommand(bad, NOW), bad.join(" ")).toThrow();
  });
});

describe("sajjil", () => {
  const AUDIO_URL = `/local-storage/recitations/${UID}_abcd1234.webm`;
  const stored = () => path.join(storageDir, "recitations", `${UID}_abcd1234.webm`);
  const command = { kind: "sajjil" as const, submissionUid: UID, grantedAt: "2026-11-20T00:00:00Z", minor: true };

  it("copies the stored audio into the consent folder, and leaves the original", async () => {
    const audio = randomBytes(128);
    fs.writeFileSync(stored(), audio);
    const record = await runSajjil(command, { idhnDir: dir, storageDir, getSubmission: async () => ({ audioUrl: AUDIO_URL }) });
    expect(record).toMatchObject({ source: "SHEIKH_RECORDED", minor: true, grantedBy: "GUARDIAN", audioFile: `${UID}.webm` });
    expect(Buffer.from(fs.readFileSync(path.join(dir, `${UID}.webm`))).equals(Buffer.from(audio))).toBe(true);
    expect(fs.existsSync(stored())).toBe(true);
  });

  it("refuses when the audio was already deleted, the file is missing, or there is no such submission, and writes nothing", async () => {
    const deps = (row: { audioUrl: string | null } | undefined) => ({ idhnDir: dir, storageDir, getSubmission: async () => row });
    await expect(runSajjil(command, deps({ audioUrl: null }))).rejects.toThrow(/already deleted/);
    await expect(runSajjil(command, deps({ audioUrl: AUDIO_URL }))).rejects.toThrow(/missing/);
    await expect(runSajjil(command, deps(undefined))).rejects.toThrow(/no submission/);
    expect(fs.readdirSync(dir)).toEqual([]);
  });
});
