import { int, mysqlEnum, mysqlTable, text, timestamp, varchar, json } from "drizzle-orm/mysql-core";

export const users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: mysqlEnum("role", ["user", "admin"]).default("user").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
});

export const recitationSubmissions = mysqlTable("recitation_submissions", {
  id: int("id").autoincrement().primaryKey(),
  submissionUid: varchar("submissionUid", { length: 64 }).notNull().unique(),
  studentName: varchar("studentName", { length: 128 }).notNull(),
  surahNumber: int("surahNumber").notNull(),
  surahName: varchar("surahName", { length: 64 }).notNull(),
  ayahNumber: int("ayahNumber").notNull(),
  ayahText: text("ayahText").notNull(),
  audioUrl: text("audioUrl"),
  audioDurationSeconds: int("audioDurationSeconds"),
  status: mysqlEnum("status", [
    "LOCAL_ONLY",
    "SUBMITTED",
    "QUEUED_FOR_AI",
    "READY_FOR_TEACHER",
    "REVIEWED"
  ]).default("SUBMITTED").notNull(),
  aiStatus: mysqlEnum("aiStatus", [
    "NOT_RUN",
    "PROPOSED_PENDING_EXPERT_REVIEW",
    "BLOCKED_AMBIGUOUS",
    "ERROR"
  ]).default("NOT_RUN").notNull(),
  aiSuggestionJson: json("aiSuggestionJson"),
  teacherReviewJson: json("teacherReviewJson"),
  teacherComment: text("teacherComment"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  reviewedAt: timestamp("reviewedAt"),
});

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;
export type RecitationSubmission = typeof recitationSubmissions.$inferSelect;
export type InsertRecitationSubmission = typeof recitationSubmissions.$inferInsert;
