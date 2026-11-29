import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildPrivateLink, checkStudent, computeSeal, generateSecret, parsePrivateLink } from "../shared/rabitKhass";
import { STUDENT_ID_PATTERN } from "../shared/rabitKhassConst";
import {
  assertOutsideRepo,
  ensureOwnerOnlyDir,
  privatePaths,
  readOwnerOnly,
  RefusedError,
  replaceOwnerOnly,
  REPO_ROOT,
  writeOnce,
} from "./hifzKhass";
import {
  addStudent,
  emptyRoster,
  KUNYA_MAX_CHARS,
  newStudentId,
  normalizeKunya,
  parseRoster,
  revokedIds,
  revokeStudent,
  type Roster,
  RosterError,
  type RosterErrorCode,
  rosterSummaryLines,
  serializeRoster,
} from "./talaba";

// ما يطبعه أمر العرض server/talibArd.ts، بقائمة وهمية في الذاكرة. والرابط الخاص يحمل الختم وسرّ النتائج،
// فإن لم يظهر أيّهما ولا علامة # لم يظهر الرابط
describe("the roster summary for server/talibArd.ts", () => {
  it("prints each student's id, state and kunya, then the counts, and no secret, seal or link", async () => {
    const sealSecret = generateSecret();
    let roster = addStudent(emptyRoster(), { id: "t_ardA", kunya: "أبو القائم", resultsSecret: generateSecret() });
    roster = addStudent(roster, { id: "t_ardB", kunya: "أبو الملغى", resultsSecret: generateSecret() });
    roster = addStudent(roster, { id: "t_ardC", kunya: "أم التجربة", resultsSecret: generateSecret() });
    roster = revokeStudent(roster, "t_ardB");
    roster = revokeStudent(roster, "t_ardC");
    const lines = rosterSummaryLines(roster);
    expect(lines).toEqual([
      "STUDENT t_ardA ACTIVE أبو القائم",
      "STUDENT t_ardB REVOKED أبو الملغى",
      "STUDENT t_ardC REVOKED أم التجربة",
      "TOTAL: 3",
      "REVOKED: 2",
      "ACTIVE: 1",
    ]);
    const text = lines.join("\n");
    for (const student of roster.students) {
      expect(text.includes(student.resultsSecret)).toBe(false);
      expect(text.includes(await computeSeal(sealSecret, student.id))).toBe(false);
    }
    expect(text.includes("#")).toBe(false);
  });

  it("an empty roster prints zero counts only", () => {
    expect(rosterSummaryLines(emptyRoster())).toEqual(["TOTAL: 0", "REVOKED: 0", "ACTIVE: 0"]);
  });
});

// الأسرار هنا في الذاكرة وحدها. وما يُكتب على القرص في هذا الملف نصوص وهمية في مجلد مؤقت
const sealSecret = generateSecret();
const fingerprint = "0123456789abcdef".repeat(4);

function expectRosterError(fn: () => unknown, code: RosterErrorCode) {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(RosterError);
    expect((error as RosterError).code).toBe(code);
    return;
  }
  throw new Error(`expected a RosterError ${code}, but nothing was thrown`);
}

function rosterOfTwo(): Roster {
  const first = addStudent(emptyRoster(), { id: "t_first", kunya: "Abu Zayd", resultsSecret: generateSecret() });
  return addStudent(first, { id: "t_second", kunya: "Abu Amr", resultsSecret: generateSecret() });
}

describe("roster", () => {
  it("a generated id matches the student id pattern, and two differ", () => {
    const id = newStudentId();
    expect(id).toMatch(STUDENT_ID_PATTERN);
    expect(id.startsWith("t_")).toBe(true);
    expect(newStudentId()).not.toBe(id);
  });

  it("adding keeps id, kunya, results secret, and starts not revoked", () => {
    const secret = generateSecret();
    const roster = addStudent(emptyRoster(), { id: "t_first", kunya: "  Abu Zayd  ", resultsSecret: secret });
    expect(roster.students).toEqual([{ id: "t_first", kunya: "Abu Zayd", revoked: false, resultsSecret: secret }]);
  });

  it("adding does not change the roster it was given", () => {
    const before = emptyRoster();
    addStudent(before, { id: "t_first", kunya: "Abu Zayd", resultsSecret: generateSecret() });
    expect(before.students).toHaveLength(0);
  });

  it("a duplicate id, a bad id, a bad kunya or a bad results secret is refused", () => {
    const roster = rosterOfTwo();
    const secret = generateSecret();
    expectRosterError(() => addStudent(roster, { id: "t_first", kunya: "Abu Bakr", resultsSecret: secret }), "DUPLICATE_ID");
    expectRosterError(() => addStudent(roster, { id: "t_third", kunya: "Abu Zayd", resultsSecret: secret }), "DUPLICATE_KUNYA");
    expectRosterError(() => addStudent(roster, { id: "../x", kunya: "Abu Bakr", resultsSecret: secret }), "BAD_ID");
    expectRosterError(() => addStudent(roster, { id: "a.b", kunya: "Abu Bakr", resultsSecret: secret }), "BAD_ID");
    expectRosterError(() => addStudent(roster, { id: "t_third", kunya: "   ", resultsSecret: secret }), "BAD_KUNYA");
    expectRosterError(() => addStudent(roster, { id: "t_third", kunya: "a\nb", resultsSecret: secret }), "BAD_KUNYA");
    expectRosterError(() => addStudent(roster, { id: "t_third", kunya: "x".repeat(KUNYA_MAX_CHARS + 1), resultsSecret: secret }), "BAD_KUNYA");
    expectRosterError(() => addStudent(roster, { id: "t_third", kunya: "Abu Bakr", resultsSecret: "short" }), "BAD_RESULTS_SECRET");
    expect(normalizeKunya("x".repeat(KUNYA_MAX_CHARS))).toHaveLength(KUNYA_MAX_CHARS);
  });

  it("revoking marks the student and keeps the entry", () => {
    const roster = revokeStudent(rosterOfTwo(), "t_first");
    expect(roster.students.map((s) => [s.id, s.revoked])).toEqual([["t_first", true], ["t_second", false]]);
    expect(Array.from(revokedIds(roster))).toEqual(["t_first"]);
  });

  it("revoking an unknown, malformed or already revoked id is refused", () => {
    const roster = rosterOfTwo();
    expectRosterError(() => revokeStudent(roster, "t_absent"), "UNKNOWN_ID");
    expectRosterError(() => revokeStudent(roster, "../x"), "BAD_ID");
    expectRosterError(() => revokeStudent(revokeStudent(roster, "t_first"), "t_first"), "ALREADY_REVOKED");
  });

  it("a kunya is free again after its student is revoked, under a new id only", () => {
    const revoked = revokeStudent(rosterOfTwo(), "t_first");
    const secret = generateSecret();
    expectRosterError(() => addStudent(revoked, { id: "t_first", kunya: "Abu Zayd", resultsSecret: secret }), "DUPLICATE_ID");
    const again = addStudent(revoked, { id: "t_third", kunya: "Abu Zayd", resultsSecret: secret });
    expect(again.students).toHaveLength(3);
    expect(Array.from(revokedIds(again))).toEqual(["t_first"]);
  });

  it("serialize then parse returns the same roster", () => {
    const roster = revokeStudent(rosterOfTwo(), "t_second");
    const text = serializeRoster(roster);
    expect(text.endsWith("\n")).toBe(true);
    expect(parseRoster(text)).toEqual(roster);
    expect(parseRoster(serializeRoster(emptyRoster()))).toEqual(emptyRoster());
  });

  it("a roster of the wrong shape is refused", () => {
    const good = JSON.parse(serializeRoster(rosterOfTwo()));
    const withStudent = (change: (student: Record<string, unknown>) => void) => {
      const copy = JSON.parse(JSON.stringify(good));
      change(copy.students[0]);
      return JSON.stringify(copy);
    };
    expectRosterError(() => parseRoster("not json"), "BAD_ROSTER");
    expectRosterError(() => parseRoster("[]"), "BAD_ROSTER");
    expectRosterError(() => parseRoster("null"), "BAD_ROSTER");
    expectRosterError(() => parseRoster(JSON.stringify({ ...good, version: 2 })), "BAD_ROSTER");
    expectRosterError(() => parseRoster(JSON.stringify({ ...good, extra: 1 })), "BAD_ROSTER");
    expectRosterError(() => parseRoster(JSON.stringify({ version: 1, students: {} })), "BAD_ROSTER");
    expectRosterError(() => parseRoster(JSON.stringify({ version: 1, students: [null] })), "BAD_ROSTER");
    expectRosterError(() => parseRoster(withStudent((s) => { delete s.revoked; })), "BAD_ROSTER");
    expectRosterError(() => parseRoster(withStudent((s) => { s.fullName = "x"; })), "BAD_ROSTER");
    expectRosterError(() => parseRoster(withStudent((s) => { s.revoked = "no"; })), "BAD_ROSTER");
    expectRosterError(() => parseRoster(withStudent((s) => { s.id = "a/b"; })), "BAD_ID");
    expectRosterError(() => parseRoster(withStudent((s) => { s.kunya = " padded "; })), "BAD_KUNYA");
    expectRosterError(() => parseRoster(withStudent((s) => { s.resultsSecret = "short"; })), "BAD_RESULTS_SECRET");
    expectRosterError(() => parseRoster(withStudent((s) => { s.id = "t_second"; })), "DUPLICATE_ID");
  });
});

describe("roster with the private link", () => {
  it("an added student gets a link whose seal is accepted, until revoked", async () => {
    const id = newStudentId();
    const resultsSecret = generateSecret();
    const roster = addStudent(rosterOfTwo(), { id, kunya: "Abu Bakr", resultsSecret });
    const seal = await computeSeal(sealSecret, id);
    const link = buildPrivateLink("https://example.org/t/", { studentId: id, seal, resultsSecret, keyFingerprint: fingerprint });
    const parts = parsePrivateLink(link);
    expect(parts).toEqual({ studentId: id, seal, resultsSecret, keyFingerprint: fingerprint });

    const check = (r: Roster) => checkStudent({ sealSecret, studentId: parts.studentId, seal: parts.seal, revokedIds: revokedIds(r) });
    expect(await check(roster)).toBe("OK");
    expect(await check(revokeStudent(roster, "t_first"))).toBe("OK");
    expect(await check(revokeStudent(roster, id))).toBe("REVOKED");
  });
});

describe("private files helper", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "siraj-hifz-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function expectRefused(fn: () => unknown, pattern: RegExp) {
    try {
      fn();
    } catch (error) {
      expect(error).toBeInstanceOf(RefusedError);
      expect((error as Error).message).toMatch(pattern);
      return;
    }
    throw new Error("expected a RefusedError, but nothing was thrown");
  }

  it("the default private paths are outside the repository, beside the sheikh key", () => {
    const keyRoot = path.join(os.homedir(), "siraj_sheikh_keys");
    const paths = privatePaths(keyRoot);
    expect(paths.sealSecretFile).toBe(path.join(keyRoot, "private", "khatm_secret.txt"));
    expect(paths.sheikhSecretFile).toBe(path.join(keyRoot, "private", "sheikh_secret.txt"));
    expect(paths.rosterFile).toBe(path.join(keyRoot, "private", "talaba.json"));
    expect(paths.fingerprintFile).toBe(path.join(keyRoot, "public", "sheikh_public.sha256.txt"));
    expect(() => assertOutsideRepo(paths.root)).not.toThrow();
  });

  it("a folder inside the repository is refused, directly or through a symbolic link", () => {
    expectRefused(() => assertOutsideRepo(path.join(REPO_ROOT, "siraj_sheikh_keys")), /inside the repository/);
    expectRefused(() => assertOutsideRepo(REPO_ROOT), /inside the repository/);

    const fakeRepo = path.join(tmpDir, "repo");
    fs.mkdirSync(fakeRepo);
    const link = path.join(tmpDir, "link");
    fs.symlinkSync(fakeRepo, link);
    expectRefused(() => assertOutsideRepo(path.join(link, "keys"), fakeRepo), /inside the repository/);
    expect(() => assertOutsideRepo(path.join(tmpDir, "outside"), fakeRepo)).not.toThrow();
  });

  it("a new folder is created for its owner only, and a folder open to others is refused", () => {
    const dir = path.join(tmpDir, "private");
    ensureOwnerOnlyDir(dir);
    expect(fs.statSync(dir).mode & 0o777).toBe(0o700);
    ensureOwnerOnlyDir(dir);

    const open = path.join(tmpDir, "open");
    fs.mkdirSync(open);
    fs.chmodSync(open, 0o755);
    expectRefused(() => ensureOwnerOnlyDir(open), /open to others/);

    const file = path.join(tmpDir, "file");
    fs.writeFileSync(file, "dummy");
    expectRefused(() => ensureOwnerOnlyDir(file), /not a plain directory/);
  });

  it("writeOnce writes for the owner only and never overwrites", () => {
    const file = path.join(tmpDir, "once.txt");
    writeOnce(file, "first dummy\n");
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expectRefused(() => writeOnce(file, "second dummy\n"), /already exists/);
    expect(fs.readFileSync(file, "utf8")).toBe("first dummy\n");

    const dangling = path.join(tmpDir, "dangling");
    fs.symlinkSync(path.join(tmpDir, "absent"), dangling);
    expectRefused(() => writeOnce(dangling, "dummy\n"), /already exists/);
    expect(fs.existsSync(path.join(tmpDir, "absent"))).toBe(false);
  });

  it("readOwnerOnly refuses a missing file, a file open to others, and a symbolic link", () => {
    const file = path.join(tmpDir, "private.txt");
    expectRefused(() => readOwnerOnly(file), /does not exist/);
    writeOnce(file, "dummy\n");
    expect(readOwnerOnly(file)).toBe("dummy\n");

    fs.chmodSync(file, 0o644);
    expectRefused(() => readOwnerOnly(file), /open to others/);
    fs.chmodSync(file, 0o600);

    const link = path.join(tmpDir, "link.txt");
    fs.symlinkSync(file, link);
    expectRefused(() => readOwnerOnly(link), /not a plain file/);
  });

  it("replaceOwnerOnly swaps the content whole, keeps the mode, and refuses a stale temporary file", () => {
    const file = path.join(tmpDir, "roster.json");
    replaceOwnerOnly(file, "one\n");
    replaceOwnerOnly(file, "two\n");
    expect(fs.readFileSync(file, "utf8")).toBe("two\n");
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(fs.readdirSync(tmpDir)).toEqual(["roster.json"]);

    fs.writeFileSync(`${file}.tmp`, "stale dummy\n");
    expectRefused(() => replaceOwnerOnly(file, "three\n"), /already exists/);
    expect(fs.readFileSync(file, "utf8")).toBe("two\n");
  });
});
