import { afterEach, describe, expect, it } from "vitest";
import { closeDb, getDb } from "./db";

// مجمّع اتصالات حقيقي من mysql2 بعنوان وهمي. لا يُرسل استعلام، فلا اتصال بأي قاعدة
const FAKE_URL = "mysql://nobody:nothing@127.0.0.1:9/none";
const saved = process.env.DATABASE_URL;

afterEach(async () => {
  await closeDb();
  if (saved === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = saved;
});

const closed = (db: NonNullable<Awaited<ReturnType<typeof getDb>>>) => (db.$client as unknown as { _closed: boolean })._closed;

describe("closeDb", () => {
  it("ends the pool that getDb opened, and the next getDb opens a new one", async () => {
    process.env.DATABASE_URL = FAKE_URL;
    const first = await getDb();
    expect(first).not.toBeNull();
    expect(closed(first!)).toBe(false);
    await closeDb();
    expect(closed(first!)).toBe(true);
    const second = await getDb();
    expect(second).not.toBe(first);
    expect(closed(second!)).toBe(false);
  });

  it("does nothing when no pool was opened", async () => {
    delete process.env.DATABASE_URL;
    await expect(closeDb()).resolves.toBeUndefined();
  });
});
