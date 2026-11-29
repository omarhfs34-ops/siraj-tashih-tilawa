import { afterEach, describe, expect, it } from "vitest";
import { allSubmissionsQuery, closeDb, getDb, reviewedCountQuery, reviewedPageQuery, unreviewedCountQuery, unreviewedQuery } from "./db";

// نص استعلامات صندوق الشيخ وحده بـtoSQL، بمجمّع حقيقي وعنوان وهمي. لا يُنفَّذ استعلام، فلا اتصال بأي قاعدة
const FAKE_URL = "mysql://nobody:nothing@127.0.0.1:9/none";
const saved = process.env.DATABASE_URL;
const T = "`recitation_submissions`";

afterEach(async () => {
  await closeDb();
  if (saved === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = saved;
});

async function fakeDb() {
  process.env.DATABASE_URL = FAKE_URL;
  return (await getDb())!;
}

describe("the sheikh inbox queries", () => {
  it("reads every unreviewed submission, oldest first, with no limit", async () => {
    const query = unreviewedQuery(await fakeDb()).toSQL();
    expect(query.sql.includes(`where ${T}.\`status\` <> ?`)).toBe(true);
    expect(query.sql.endsWith(`order by ${T}.\`id\` asc`)).toBe(true);
    expect(query.sql.includes(" limit ")).toBe(false);
    expect(query.params).toEqual(["REVIEWED"]);
  });

  it("reads the first reviewed page newest first, with a limit and no id condition", async () => {
    const query = reviewedPageQuery(await fakeDb(), null, 51).toSQL();
    expect(query.sql.includes(`where ${T}.\`status\` = ?`)).toBe(true);
    expect(query.sql.includes("`id` < ?")).toBe(false);
    expect(query.sql.endsWith(`order by ${T}.\`id\` desc limit ?`)).toBe(true);
    expect(query.params).toEqual(["REVIEWED", 51]);
  });

  it("reads a later reviewed page from below the cursor only", async () => {
    const query = reviewedPageQuery(await fakeDb(), 812, 51).toSQL();
    expect(query.sql.includes(`where (${T}.\`status\` = ? and ${T}.\`id\` < ?)`)).toBe(true);
    expect(query.sql.endsWith(`order by ${T}.\`id\` desc limit ?`)).toBe(true);
    expect(query.params).toEqual(["REVIEWED", 812, 51]);
  });

  it("counts the unreviewed and the reviewed over the whole table", async () => {
    const db = await fakeDb();
    const unreviewed = unreviewedCountQuery(db).toSQL();
    const reviewed = reviewedCountQuery(db).toSQL();
    expect(unreviewed.sql.startsWith("select count(*)")).toBe(true);
    expect(unreviewed.sql.includes(`where ${T}.\`status\` <> ?`)).toBe(true);
    expect(reviewed.sql.startsWith("select count(*)")).toBe(true);
    expect(reviewed.sql.includes(`where ${T}.\`status\` = ?`)).toBe(true);
    for (const query of [unreviewed, reviewed]) {
      expect(query.sql.includes(" limit ")).toBe(false);
      expect(query.params).toEqual(["REVIEWED"]);
    }
  });

  it("reads every submission for the archive stats, the benchmark gate and the export: no condition, no limit", async () => {
    const query = allSubmissionsQuery(await fakeDb()).toSQL();
    expect(query.sql.includes(" where ")).toBe(false);
    expect(query.sql.includes(" limit ")).toBe(false);
    expect(query.params).toEqual([]);
  });
});
