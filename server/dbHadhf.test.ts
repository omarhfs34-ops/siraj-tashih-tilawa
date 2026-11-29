import { afterEach, describe, expect, it } from "vitest";
import { audioRetentionQuery, clearAudioUrlQuery, closeDb, getDb } from "./db";

// نص الاستعلام وحده بـtoSQL، بمجمّع حقيقي وعنوان وهمي. لا يُنفَّذ استعلام، فلا اتصال بأي قاعدة
const FAKE_URL = "mysql://nobody:nothing@127.0.0.1:9/none";
const saved = process.env.DATABASE_URL;

afterEach(async () => {
  await closeDb();
  if (saved === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = saved;
});

describe("the audio deletion queries", () => {
  it("reads only the columns it needs, of rows that still have audio or are unreviewed, from both tools", async () => {
    process.env.DATABASE_URL = FAKE_URL;
    const db = (await getDb())!;
    const query = audioRetentionQuery(db).toSQL();
    const selected = query.sql.slice(0, query.sql.indexOf(" from "));
    for (const column of ["submissionUid", "status", "audioUrl", "reviewedAt", "createdAt"]) {
      expect(selected.includes(`\`${column}\``), column).toBe(true);
    }
    for (const column of ["teacherReviewJson", "teacherComment", "aiSuggestionJson", "studentName", "ayahText"]) {
      expect(selected.includes(column), column).toBe(false);
    }
    expect(query.sql.includes("(`recitation_submissions`.`audioUrl` is not null or `recitation_submissions`.`reviewedAt` is null)")).toBe(true);
    // من الأداتين: لا قيد على بداية المعرّف
    expect(query.sql.includes("left(")).toBe(false);
    expect(query.params).toEqual([]);
  });

  it("clears the audio url alone, of that submission alone, and touches no verdict", async () => {
    process.env.DATABASE_URL = FAKE_URL;
    const db = (await getDb())!;
    const query = clearAudioUrlQuery(db, "sub_test0001").toSQL();
    expect(query.sql.startsWith("update `recitation_submissions` set `audioUrl` = ? where")).toBe(true);
    for (const column of ["teacherReviewJson", "teacherComment", "reviewedAt", "status", "aiSuggestionJson", "aiStatus"]) {
      expect(query.sql.includes(column), column).toBe(false);
    }
    expect(query.sql.includes("`recitation_submissions`.`submissionUid` = ?")).toBe(true);
    expect(query.sql.includes("`recitation_submissions`.`audioUrl` is not null")).toBe(true);
    expect(query.params).toEqual([null, "sub_test0001"]);
  });
});
