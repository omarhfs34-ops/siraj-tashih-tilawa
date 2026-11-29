import { afterEach, describe, expect, it } from "vitest";
import { closeDb, getDb, reviewedForResultsQuery } from "./db";

// نص الاستعلام وحده بـtoSQL، بمجمّع حقيقي وعنوان وهمي. لا يُنفَّذ استعلام، فلا اتصال بأي قاعدة
const FAKE_URL = "mysql://nobody:nothing@127.0.0.1:9/none";
const saved = process.env.DATABASE_URL;

afterEach(async () => {
  await closeDb();
  if (saved === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = saved;
});

describe("the results query", () => {
  it("reads the allowed columns of reviewed submissions whose id starts with the student's prefix", async () => {
    process.env.DATABASE_URL = FAKE_URL;
    const db = (await getDb())!;
    const prefix = "sub_0123456789ab";
    const query = reviewedForResultsQuery(db, prefix).toSQL();
    const selected = query.sql.slice(0, query.sql.indexOf(" from "));
    for (const column of ["surahNumber", "ayahNumber", "teacherReviewJson", "teacherComment", "reviewedAt"]) {
      expect(selected.includes(`\`${column}\``), column).toBe(true);
    }
    for (const column of ["aiSuggestionJson", "aiStatus", "studentName", "audioUrl", "ayahText", "submissionUid"]) {
      expect(selected.includes(column), column).toBe(false);
    }
    expect(query.sql.includes("`recitation_submissions`.`status` = ?")).toBe(true);
    expect(query.sql.includes("`recitation_submissions`.`reviewedAt` is not null")).toBe(true);
    expect(query.sql.includes("left(`recitation_submissions`.`submissionUid`, ?) = ?")).toBe(true);
    expect(query.params).toEqual(["REVIEWED", prefix.length, prefix]);
  });

  it("refuses a prefix that is not the pull's shape", async () => {
    process.env.DATABASE_URL = FAKE_URL;
    const db = (await getDb())!;
    for (const bad of ["sub_", "sub_0123456789a", "sub_0123456789abc", "sub_0123456789AB", "x_0123456789ab%"]) {
      expect(() => reviewedForResultsQuery(db, bad), bad).toThrow();
    }
  });
});
