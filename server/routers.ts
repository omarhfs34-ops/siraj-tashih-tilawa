import { COOKIE_NAME } from "@shared/const";
import { hasJaliJudgment, SESSION_KIND_VALUES, SHEIKH_CONFIDENCE_VALUES } from "@shared/reviewValidation";
import { ACCEPTED_JALI_CODES, JALI_CODEBOOK_VERSION, JALI_DEGREE_VALUES } from "@shared/jaliCodebook";
import { KHAFI_CODE_VALUES } from "@shared/khafiSignals";
import { RESEARCH_EXPORT_DISABLED_MESSAGE_AR, RESEARCH_EXPORT_ENABLED } from "@shared/tasdirBahth";
import { TRPCError } from "@trpc/server";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { publicProcedure, router } from "./_core/trpc";
import { z } from "zod";
import { listStudentSubmissions, getRecitationSubmission, getReviewAudit, updateTeacherReview, runAiProcessingOnSubmission, exportReviewedHumanArchive } from "./db";
import { getBenchmarkReadiness, getReviewArchiveStats, listInbox, listReviewedPage } from "./qaima";
import { AUDIO_CONTENT_TYPES, createSubmissionFromAudio } from "./taslim";

const reviewAnnotationSchema = z.object({
  word_index: z.number().int(),
  word_text: z.string().optional(), // يُتجاهل في وسوم الكلمات: يُملأ من نص الآية المحفوظ في التسليم
  annotation_unit: z.enum(["WORD", "SESSION"]).default("WORD"),
  error_code: z.string(),
  error_label_ar: z.string(),
  scope: z.enum(["JALI", "KHAFI"]),
  jali_degree: z.enum(JALI_DEGREE_VALUES).optional(),
});

export const reviewDataSchema = z.object({
  sheikh_confidence: z.enum(SHEIKH_CONFIDENCE_VALUES),
  session_kind: z.enum(SESSION_KIND_VALUES),
  codebook_version: z.string().default(JALI_CODEBOOK_VERSION).refine(
    (version) => version === JALI_CODEBOOK_VERSION,
    { message: `codebook_version must be ${JALI_CODEBOOK_VERSION} for new reviews` },
  ),
  teacher_alias: z.string().min(2),
  device_id: z.string().min(2),
  annotations: z.array(reviewAnnotationSchema),
}).superRefine((reviewData, ctx) => {
  if (!hasJaliJudgment(reviewData.annotations)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["annotations"],
      message: "a review needs a JALI judgment: jali_00 or at least one JALI error annotation",
    });
    return;
  }

  const jaliAnnotations = reviewData.annotations.filter((annotation) => annotation.scope === "JALI");
  if (jaliAnnotations.some((annotation) => !ACCEPTED_JALI_CODES.includes(annotation.error_code))) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["annotations"],
      message: `JALI error_code must be jali_00 or one of the nine ${JALI_CODEBOOK_VERSION} codes; legacy jali_01..jali_07 are not accepted in new reviews`,
    });
  }
  // رموز الخفي من shared/khafiCodes.json؛ والمراجعات المحفوظة لا تمر بهذا الفحص
  const khafiAnnotations = reviewData.annotations.filter((annotation) => annotation.scope === "KHAFI");
  if (khafiAnnotations.some((annotation) => !KHAFI_CODE_VALUES.includes(annotation.error_code))) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["annotations"],
      message: `KHAFI error_code must be one of ${KHAFI_CODE_VALUES.join(", ")}`,
    });
  }
  if (jaliAnnotations.some((annotation) => annotation.error_code !== "jali_00" && !annotation.jali_degree)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["annotations"],
      message: "every JALI error annotation needs jali_degree: radd or tanbih",
    });
  }

  const cleanAnnotations = jaliAnnotations.filter((annotation) => annotation.error_code === "jali_00");
  if (cleanAnnotations.length === 0) return;

  const isSessionLevel = cleanAnnotations.length === 1
    && cleanAnnotations[0]?.annotation_unit === "SESSION"
    && cleanAnnotations[0]?.word_index === -1;
  const hasOtherJaliError = jaliAnnotations.some((annotation) => annotation.error_code !== "jali_00");
  if (!isSessionLevel || hasOtherJaliError) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["annotations"],
      message: "jali_00 must be the single session-level JALI annotation with word_index=-1",
    });
  }
});

export const appRouter = router({
  system: systemRouter,
  auth: router({
    me: publicProcedure.query(opts => opts.ctx.user),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return { success: true } as const;
    }),
  }),
  submissions: router({
    create: publicProcedure
      .input(z.object({
        studentName: z.string().min(2),
        surahNumber: z.number().int().min(1).max(114),
        surahName: z.string().optional(), // يُتجاهل: الاسم يُؤخذ من shared/ayahTexts.json
        ayahNumber: z.number().int().min(1),
        ayahText: z.string().optional(), // يُتجاهل: النص يُملأ من shared/ayahTexts.json
        audioDurationSeconds: z.number().int().optional(),
        audioBase64: z.string().min(1).max(8_000_000),
        audioContentType: z.enum(AUDIO_CONTENT_TYPES).default("audio/webm"),
      }))
      .mutation(async ({ input }) => {
        // الطريق نفسه الذي يُدخل به السحبُ تسجيلات البيت: server/taslim.ts
        return createSubmissionFromAudio({
          studentName: input.studentName,
          surahNumber: input.surahNumber,
          ayahNumber: input.ayahNumber,
          audioDurationSeconds: input.audioDurationSeconds,
          audioBytes: Buffer.from(input.audioBase64, "base64"),
          audioContentType: input.audioContentType,
        });
      }),
    // صندوق الشيخ: ما لم يُحكم عليه كله من الأقدم، والعددان (server/qaima.ts)
    list: publicProcedure.query(async () => {
      return listInbox();
    }),
    // المحكوم عليه صفحة بعد صفحة من الأحدث. cursor معرّف آخر تسليم في الصفحة السابقة
    listReviewed: publicProcedure
      .input(z.object({ cursor: z.number().int().positive().nullish() }))
      .query(async ({ input }) => {
        return listReviewedPage(input.cursor ?? null);
      }),
    listForStudent: publicProcedure
      .input(z.object({ studentName: z.string().min(2) }))
      .query(async ({ input }) => {
        return listStudentSubmissions(input.studentName);
      }),
    reviewArchiveStats: publicProcedure.query(async () => {
      return getReviewArchiveStats();
    }),
    benchmarkReadiness: publicProcedure.query(async () => {
      return getBenchmarkReadiness();
    }),
    exportReviewedArchive: publicProcedure.mutation(async () => {
      // معطّل حتى يقرر عمر غير ذلك (shared/tasdirBahth.ts): لا تُستدعى الدالة، ولا يُكتب ملف
      if (!RESEARCH_EXPORT_ENABLED) throw new TRPCError({ code: "FORBIDDEN", message: RESEARCH_EXPORT_DISABLED_MESSAGE_AR });
      return exportReviewedHumanArchive();
    }),
    get: publicProcedure
      .input(z.object({ submissionUid: z.string() }))
      .query(async ({ input }) => {
        return getRecitationSubmission(input.submissionUid);
      }),
    reviewAudit: publicProcedure
      .input(z.object({ submissionUid: z.string() }))
      .query(async ({ input }) => {
        return getReviewAudit(input.submissionUid);
      }),
    processAi: publicProcedure
      .input(z.object({ submissionUid: z.string() }))
      .mutation(async ({ input }) => {
        return runAiProcessingOnSubmission(input.submissionUid);
      }),
    review: publicProcedure
      .input(z.object({
        submissionUid: z.string(),
        teacherComment: z.string().optional(),
        reviewData: reviewDataSchema,
      }))
      .mutation(async ({ input }) => {
        return updateTeacherReview({
          submissionUid: input.submissionUid,
          teacherReviewJson: input.reviewData,
          teacherComment: input.teacherComment,
        });
      }),
  }),
});

export type AppRouter = typeof appRouter;
