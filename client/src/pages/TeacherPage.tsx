import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { hasCleanSessionAnnotation, hasJaliJudgment, requiresCleanSessionConfirmation, SESSION_KIND_LABELS_AR, SESSION_KIND_VALUES, SHEIKH_CONFIDENCE_LABELS_AR, SHEIKH_CONFIDENCE_VALUES, type SessionKind, type SheikhConfidence } from "@shared/reviewValidation";
import { JALI_CODEBOOK_VERSION, JALI_DEGREE_LABELS_AR, JALI_DEGREE_VALUES, JALI_GRID, JALI_KIND_LABELS_AR, JALI_UNIT_LABELS_AR, type JaliDegree } from "@shared/jaliCodebook";
import { isHumanReviewComplete } from "@shared/reviewVisibility";
import { waqfNotices } from "@shared/waqfNotice";
import { INDEX_OVERRIDE_NOTICE_AR, indexOverrideNotice } from "@shared/indexOverrideNotice";
import { formatHarakatCount, formatPlacesCount } from "@shared/ayahCount";
import { KHAFI_CODES, KHAFI_SIGNALS_TITLE_AR, khafiSignals } from "@shared/khafiSignals";
import { RESEARCH_EXPORT_DISABLED_MESSAGE_AR, RESEARCH_EXPORT_ENABLED } from "@shared/tasdirBahth";
import { BOUNDARY_CORRECTED_NOTE_AR, isBoundaryCorrected, opDetailAr, opLabelAr, v42DisplayOperations } from "@shared/v42Labels";
import { CheckCircle2, AlertTriangle, UserCheck, BookOpen, Volume2, Sparkles, Loader2, RefreshCw, BarChart3, Download, Archive } from "lucide-react";

export default function TeacherPage() {
  const [selectedSubmissionUid, setSelectedSubmissionUid] = useState<string | null>(null);
  const [sheikhConfidence, setSheikhConfidence] = useState<SheikhConfidence | "">("");
  const [sessionKind, setSessionKind] = useState<SessionKind | "">("");
  const [teacherAlias, setTeacherAlias] = useState("");
  const [deviceId, setDeviceId] = useState("");
  const [teacherComment, setTeacherComment] = useState("");
  const [cleanSessionConfirmed, setCleanSessionConfirmed] = useState(false);
  const [selectedWordIndex, setSelectedWordIndex] = useState<number | null>(null);
  const [jaliDegree, setJaliDegree] = useState<JaliDegree | "">("");
  const [activeAnnotations, setActiveAnnotations] = useState<Array<{
    word_index: number;
    word_text: string;
    annotation_unit: "WORD" | "SESSION";
    error_code: string;
    error_label_ar: string;
    scope: "JALI" | "KHAFI";
    jali_degree?: JaliDegree;
  }>>([]);

  const listQuery = trpc.submissions.list.useQuery();
  const archiveStatsQuery = trpc.submissions.reviewArchiveStats.useQuery();
  const benchmarkGateQuery = trpc.submissions.benchmarkReadiness.useQuery();
  const detailQuery = trpc.submissions.get.useQuery(
    { submissionUid: selectedSubmissionUid || "" },
    { enabled: !!selectedSubmissionUid }
  );
  const auditQuery = trpc.submissions.reviewAudit.useQuery(
    { submissionUid: selectedSubmissionUid || "" },
    { enabled: !!selectedSubmissionUid }
  );
  // المحكوم عليه صفحة بعد صفحة، من الأحدث (server/qaima.ts)
  const reviewedQuery = trpc.submissions.listReviewed.useInfiniteQuery(
    {},
    { getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined }
  );
  const inboxCounts = listQuery.data?.counts;
  // قسمان بترتيبين: ما لم يُحكم عليه من الأقدم، ثم المحكوم عليه من الأحدث (قرار عمر، 2026-11-25)
  const inboxSections = [
    { title: "بانتظار الحكم", items: listQuery.data?.unreviewed ?? [] },
    { title: "محكوم عليه", items: reviewedQuery.data?.pages.flatMap((page) => page.items) ?? [] },
  ];

  const processAiMutation = trpc.submissions.processAi.useMutation({
    onSuccess: () => {
      listQuery.refetch();
      reviewedQuery.refetch();
      benchmarkGateQuery.refetch();
      if (selectedSubmissionUid) detailQuery.refetch();
      if (selectedSubmissionUid) auditQuery.refetch();
    },
    onError: (err) => {
      alert(`خطأ أثناء تشغيل المعالجة الآلية: ${err.message}`);
    },
  });

  const reviewMutation = trpc.submissions.review.useMutation({
    onSuccess: () => {
      alert("تم اعتماد مراجعة الشيخ بنجاح وتحديث حالة المهمة.");
      listQuery.refetch();
      reviewedQuery.refetch();
      archiveStatsQuery.refetch();
      benchmarkGateQuery.refetch();
      if (selectedSubmissionUid) detailQuery.refetch();
      if (selectedSubmissionUid) auditQuery.refetch();
    },
    onError: (err) => {
      alert(`تعذّر حفظ المراجعة: ${err.message}`);
    },
  });

  const exportArchiveMutation = trpc.submissions.exportReviewedArchive.useMutation({
    onSuccess: (result) => {
      if (result.export_status === "BLOCKED_NO_REVIEWED_SESSIONS") {
        alert("لم يُصدَّر أي ملف: لا توجد جلسة اعتمدها الشيخ بعد. وهذا حجب صحيح وليس فشلًا.");
        return;
      }
      alert("تم حفظ أرشيفي JALI وKHAFI للجلسات التي اعتمدها الشيخ فقط.");
    },
    onError: (error) => alert(`تعذر إنشاء الأرشيف: ${error.message}`),
  });

  const submission = detailQuery.data;
  const words = submission ? submission.ayahText.split(" ") : [];
  const humanReviewCompleted = isHumanReviewComplete(submission?.status);
  const aiResult = submission?.aiSuggestionJson as any;
  const savedReview = submission?.teacherReviewJson as any;
  const savedAnnotations: any[] = Array.isArray(savedReview?.annotations) ? savedReview.annotations : [];
  const candidateProposal = aiResult?.candidate_proposal;
  // المعروض: المصحَّح عند حدّ الكلمة إن وُجد، وإلا الخام. والقياس على الخام
  const v42Ops = v42DisplayOperations(candidateProposal?.v42_alignment);
  const v42Status: string = candidateProposal?.v42_alignment?.status ?? "MISSING";
  const v42ErrorCode: string | undefined = candidateProposal?.v42_alignment?.error_code;
  const waqfNoticeList = waqfNotices(candidateProposal?.v42_alignment);
  const overrideNotice = indexOverrideNotice(candidateProposal?.v42_alignment);
  const khafiSignalList = khafiSignals(candidateProposal?.v42_alignment);
  const cleanSessionAnnotationSelected = hasCleanSessionAnnotation(activeAnnotations);
  const jaliJudgmentSelected = hasJaliJudgment(activeAnnotations);

  const handleAddAnnotation = (code: string, label: string, scope: "JALI" | "KHAFI") => {
    if (selectedWordIndex === null) {
      alert("الرجاء اختيار كلمة أولاً من نص الآية بالضغط عليها.");
      return;
    }
    if (scope === "JALI" && !jaliDegree) {
      alert("اختر درجة الخطأ الجلي أولًا: «رد» أو «تنبيه».");
      return;
    }
    const wordText = words[selectedWordIndex] || "";
    if (scope === "JALI") setCleanSessionConfirmed(false);
    setActiveAnnotations((prev) => [
      ...prev.filter((item) => !(scope === "JALI" && item.scope === "JALI" && item.error_code === "jali_00")),
      {
        word_index: selectedWordIndex,
        word_text: wordText,
        annotation_unit: "WORD",
        error_code: code,
        error_label_ar: label,
        scope,
        ...(scope === "JALI" && jaliDegree ? { jali_degree: jaliDegree } : {}),
      },
    ]);
    if (scope === "JALI") setJaliDegree("");
  };

  const handleAddNoError = () => {
    setCleanSessionConfirmed(false);
    setActiveAnnotations((prev) => [
      ...prev.filter((item) => item.scope !== "JALI"),
      {
        word_index: -1,
        word_text: "الجلسة كاملة",
        annotation_unit: "SESSION",
        error_code: "jali_00",
        error_label_ar: "لا خطأ",
        scope: "JALI",
      },
    ]);
  };

  const handleRemoveAnnotation = (idx: number) => {
    if (activeAnnotations[idx]?.error_code === "jali_00") setCleanSessionConfirmed(false);
    setActiveAnnotations((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSaveReview = () => {
    if (!selectedSubmissionUid) return;
    if (teacherAlias.trim().length < 2 || deviceId.trim().length < 2) {
      alert("أدخل معرّف الشيخ المستعار ومعرّف الجهاز المستعار قبل اعتماد المراجعة.");
      return;
    }
    if (!sheikhConfidence) {
      alert("اختر درجة ثقة الشيخ قبل اعتماد المراجعة.");
      return;
    }
    if (!sessionKind) {
      alert("اختر نوع الجلسة قبل اعتماد المراجعة: جلسة حقيقية أو اختبار متعمَّد.");
      return;
    }
    if (!jaliJudgmentSelected) {
      alert("ضع حكمًا جليًّا قبل اعتماد المراجعة: «لا خطأ» أو وسم خطأ جلي واحد على الأقل.");
      return;
    }
    if (requiresCleanSessionConfirmation(activeAnnotations, cleanSessionConfirmed)) {
      alert("أكد أولًا أنك استمعت إلى الآية كاملة وتحققت من خلوها من اللحن الجلي قبل اعتماد jali_00.");
      return;
    }
    reviewMutation.mutate({
      submissionUid: selectedSubmissionUid,
      teacherComment,
      reviewData: {
        sheikh_confidence: sheikhConfidence,
        session_kind: sessionKind,
        codebook_version: JALI_CODEBOOK_VERSION,
        teacher_alias: teacherAlias.trim(),
        device_id: deviceId.trim(),
        annotations: activeAnnotations,
      },
    });
  };

  return (
    <div className="max-w-6xl mx-auto space-y-8 py-4">
      {/* شريط عنوان صندوق الشيخ */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-[#122B24] border border-[#234D41] rounded-2xl p-6 shadow-xl">
        <div>
          <div className="flex items-center gap-3">
            <UserCheck className="w-6 h-6 text-[#C8A84B]" />
            <h2 className="text-xl font-bold text-[#DFC378] font-ruqaa">
              صندوق مراجعة الشيخ — مصحف السراج
            </h2>
          </div>
          <p className="text-xs text-[#A0AEC0] mt-1">
            مراجعة تلاوات الطلاب الواردة، تدقيق اقتراحات AI الجلية، وتوسيم الأداء البشري للجلي والخفي.
          </p>
        </div>

        <div className="text-xs text-[#CBD5E1] bg-[#0B1F1A] px-4 py-2 rounded-xl border border-[#234D41]">
          قاعدة الحوكمة: <span className="text-[#C8A84B] font-bold">الشيخ المتقن هو المرجع</span>، واقتراح AI يظل PROPOSED.
        </div>
      </div>

      {/* إحصاءات السجل والأرشفة — لا تُبنى على جلسات غير مراجعة */}
      <div className="bg-[#122B24] border border-[#234D41] rounded-2xl p-5 shadow-lg space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-[#C8A84B]" />
            <div>
              <h3 className="text-sm font-bold text-[#DFC378]">سجل الأدلة البشرية</h3>
              <p className="text-[10px] text-[#A0AEC0] mt-1">الإحصاءات التالية تحسب الجلسات التي اعتمدها الشيخ فقط.</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!RESEARCH_EXPORT_ENABLED && (
              <span className="text-[10px] text-[#A0AEC0]">{RESEARCH_EXPORT_DISABLED_MESSAGE_AR}</span>
            )}
            <button
              onClick={() => {
                if (RESEARCH_EXPORT_ENABLED) exportArchiveMutation.mutate();
              }}
              disabled={!RESEARCH_EXPORT_ENABLED || exportArchiveMutation.isPending}
              title={RESEARCH_EXPORT_ENABLED ? undefined : RESEARCH_EXPORT_DISABLED_MESSAGE_AR}
              className="flex items-center gap-2 bg-[#234D41] hover:bg-[#2e6253] text-[#F4EFE6] px-3 py-2 rounded-lg text-xs disabled:opacity-50"
            >
              {exportArchiveMutation.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              {exportArchiveMutation.isPending ? "جارٍ الحفظ..." : "تصدير أرشيف JALI وKHAFI"}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          <div className="bg-[#0B1F1A] border border-[#234D41] rounded-lg p-3">
            <div className="text-[10px] text-[#A0AEC0]">جلسات معتمدة</div>
            <div className="text-xl font-bold text-[#F4EFE6] mt-1">{archiveStatsQuery.data?.reviewed_session_count ?? "—"}</div>
          </div>
          <div className="bg-[#0B1F1A] border border-[#234D41] rounded-lg p-3">
            <div className="text-[10px] text-[#A0AEC0]">وسوم جلي</div>
            <div className="text-xl font-bold text-[#FF8A80] mt-1">{archiveStatsQuery.data?.jali_annotation_count ?? "—"}</div>
          </div>
          <div className="bg-[#0B1F1A] border border-[#234D41] rounded-lg p-3">
            <div className="text-[10px] text-[#A0AEC0]">أخطاء جلي</div>
            <div className="text-xl font-bold text-[#FFD54F] mt-1">{archiveStatsQuery.data?.jali_error_annotation_count ?? "—"}</div>
          </div>
          <div className="bg-[#0B1F1A] border border-[#234D41] rounded-lg p-3">
            <div className="text-[10px] text-[#A0AEC0]">وسوم خفي بشرية</div>
            <div className="text-xl font-bold text-[#90CAF9] mt-1">{archiveStatsQuery.data?.khafi_annotation_count ?? "—"}</div>
          </div>
        </div>

        <div className="text-[10px] text-[#A0AEC0]">
          كل المراجعات المحفوظة (مؤهلة وغير مؤهلة): <span className="font-bold text-[#F4EFE6]">{archiveStatsQuery.data?.saved_review_count ?? "—"}</span>
        </div>
        <div className="text-[10px] text-[#A0AEC0]">
          جلسات مترددة (خارج الإحصاءات أعلاه، محفوظة في الأرشيف): <span className="font-bold text-[#F4EFE6]">{archiveStatsQuery.data?.uncertain_session_count ?? "—"}</span>
        </div>
        <div className="text-[10px] text-[#A0AEC0]">
          جلسات اختبار متعمَّد (خارج الإحصاءات أعلاه، محفوظة في الأرشيف): <span className="font-bold text-[#F4EFE6]">{archiveStatsQuery.data?.dev_test_session_count ?? "—"}</span>
        </div>
        <div className="text-[10px] text-[#A0AEC0]">
          مراجعات قديمة بلا نوع جلسة (خارج الإحصاءات أعلاه، محفوظة في الأرشيف): <span className="font-bold text-[#F4EFE6]">{archiveStatsQuery.data?.legacy_no_session_kind_count ?? "—"}</span>
        </div>
        <div className="text-[10px] text-[#A0AEC0]">
          مراجعات بنسخة دليل غير الحالية (خارج الإحصاءات أعلاه، محفوظة في الأرشيف): <span className="font-bold text-[#F4EFE6]">{archiveStatsQuery.data?.codebook_version_session_count ?? "—"}</span>
        </div>
        <div className="text-[10px] text-[#A0AEC0]">
          جلسات نص آيتها يخالف ملف الآيات المعتمد (خارج الإحصاءات أعلاه، محفوظة في الأرشيف): <span className="font-bold text-[#F4EFE6]">{archiveStatsQuery.data?.ayah_text_mismatch_session_count ?? "—"}</span>
        </div>
        <div className="text-[10px] text-[#A0AEC0]">
          جلسات لم تكتمل فيها المحاذاة الآلية (خارج الإحصاءات أعلاه، محفوظة في الأرشيف): <span className="font-bold text-[#F4EFE6]">{archiveStatsQuery.data?.alignment_not_completed_session_count ?? "—"}</span>
        </div>

        <div className="flex items-start gap-2 text-[10px] text-[#A0AEC0] bg-[#0B1F1A] border border-[#234D41] rounded-lg p-3">
          <Archive className="w-3.5 h-3.5 text-[#C8A84B] shrink-0 mt-0.5" />
          <span>التصدير يفصل JALI عن KHAFI. ولا يصبح أرشيف JALI benchmark معتمدًا بمجرد التصدير؛ بوابة الجلسات الحقيقية والشيوخ والأجهزة تبقى مستقلة.</span>
        </div>

        {benchmarkGateQuery.data && (
          <div className="border-t border-[#234D41] pt-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-[#DFC378]">
                <AlertTriangle className="w-4 h-4 text-[#C8A84B]" />
                بوابة جاهزية Benchmark الجلي
              </div>
              <span className={`text-[10px] px-2.5 py-1 rounded-full border ${
                benchmarkGateQuery.data.readiness_status === "READY_FOR_PRE_REGISTERED_METRICS_ONLY"
                  ? "bg-[#2E7D32]/25 text-[#81C784] border-[#2E7D32]"
                  : "bg-[#AD6800]/25 text-[#FFD54F] border-[#AD6800]"
              }`}>
                {benchmarkGateQuery.data.readiness_status}
              </span>
            </div>
            <div className="text-[11px] text-[#CBD5E1]">{benchmarkGateQuery.data.next_required_action_ar}</div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
              {[
                ["جلسات مراجعة", benchmarkGateQuery.data.reviewed_session_count, "≥ 3"],
                ["جلسات JALI", benchmarkGateQuery.data.jali_labeled_session_count, "≥ 1"],
                ["جلسات خطأ", benchmarkGateQuery.data.positive_jali_session_count, "≥ 1"],
                ["جلسات سليمة", benchmarkGateQuery.data.clean_jali_session_count, "≥ 1"],
              ].map(([label, actual, required]) => (
                <div key={label} className="bg-[#0B1F1A] rounded-lg border border-[#234D41] p-2 text-[10px]">
                  <div className="text-[#A0AEC0]">{label}</div>
                  <div className="flex items-end justify-between gap-2 mt-1">
                    <span className="text-[#F4EFE6] font-bold text-base">{actual}</span>
                    <span className="text-[#A0AEC0]">{required}</span>
                  </div>
                </div>
              ))}
            </div>
            <div className="text-[10px] text-[#A0AEC0]">
              جلسات مترددة: <span className="text-[#F4EFE6] font-bold">{benchmarkGateQuery.data.uncertain_session_count}</span> — محفوظة في السجل والأرشيف، ومستبعدة من كل أعداد البوابة.
            </div>
            <div className="text-[10px] text-[#A0AEC0]">
              جلسات اختبار متعمَّد: <span className="text-[#F4EFE6] font-bold">{benchmarkGateQuery.data.dev_test_session_count}</span> — محفوظة في السجل والأرشيف، ومستبعدة من كل أعداد البوابة.
            </div>
            <div className="text-[10px] text-[#A0AEC0]">
              مراجعات قديمة بلا نوع جلسة: <span className="text-[#F4EFE6] font-bold">{benchmarkGateQuery.data.legacy_no_session_kind_count}</span> — محفوظة في السجل والأرشيف، ومستبعدة من كل أعداد البوابة.
            </div>
            <div className="text-[10px] text-[#A0AEC0]">
              مراجعات بنسخة دليل غير الحالية: <span className="text-[#F4EFE6] font-bold">{benchmarkGateQuery.data.codebook_version_session_count}</span> — محفوظة في السجل والأرشيف، ومستبعدة من كل أعداد البوابة.
            </div>
            <div className="text-[10px] text-[#A0AEC0]">
              جلسات نص آيتها يخالف ملف الآيات المعتمد: <span className="text-[#F4EFE6] font-bold">{benchmarkGateQuery.data.ayah_text_mismatch_session_count}</span> — محفوظة في السجل والأرشيف، ومستبعدة من كل أعداد البوابة.
            </div>
            <div className="text-[10px] text-[#A0AEC0]">
              جلسات لم تكتمل فيها المحاذاة الآلية: <span className="text-[#F4EFE6] font-bold">{benchmarkGateQuery.data.alignment_not_completed_session_count}</span> — محفوظة في السجل والأرشيف، ومستبعدة من كل أعداد البوابة.
            </div>
            <div className="text-[10px] text-[#A0AEC0]">
              حالة القياس: <span className="text-[#FFD54F] font-bold">{benchmarkGateQuery.data.metric_status}</span> — KHAFI مستبعد من هذا الفحص.
            </div>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* قائمة المهام الواردة من الطلاب */}
        <div className="bg-[#122B24] border border-[#234D41] rounded-2xl p-4 shadow-lg lg:col-span-1 h-[680px] flex flex-col">
          <div className="flex items-center justify-between pb-3 mb-3 border-b border-[#234D41]">
            <span className="text-sm font-bold text-[#DFC378]">التسجيلات الواردة</span>
            <span className="text-xs text-[#CBD5E1]">
              بانتظار الحكم: {inboxCounts?.unreviewed ?? 0} — محكوم عليه: {inboxCounts?.reviewed ?? 0}
            </span>
          </div>

          <div className="overflow-y-auto space-y-2 flex-1 pr-1">
            {listQuery.isLoading && (
              <div className="text-center text-xs text-[#A0AEC0] py-8">جارٍ تحميل المهام...</div>
            )}

            {inboxCounts && inboxCounts.unreviewed + inboxCounts.reviewed === 0 && (
              <div className="text-center text-xs text-[#A0AEC0] py-8">
                لا توجد تسجيلات مرسلة حاليًا. جرّب إرسال تلاوة من تبويب الطالب أولاً.
              </div>
            )}

            {inboxSections.map((section) => section.items.length > 0 && (
              <div key={section.title} className="space-y-2">
                <div className="text-[11px] font-bold text-[#A0AEC0] px-1">{section.title}</div>
                {section.items.map((item) => {
              const isSelected = item.submissionUid === selectedSubmissionUid;
              return (
                <div
                  key={item.submissionUid}
                  onClick={() => {
                    setSelectedSubmissionUid(item.submissionUid);
                    setSelectedWordIndex(null);
                    setActiveAnnotations([]);
                    setCleanSessionConfirmed(false);
                    setSheikhConfidence("");
                    setSessionKind("");
                  }}
                  className={`p-3.5 rounded-xl border cursor-pointer transition-all ${
                    isSelected
                      ? "bg-[#1B6B5A]/40 border-[#C8A84B] shadow-md"
                      : "bg-[#0B1F1A] border-[#234D41] hover:border-[#DFC378]/50"
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-bold text-sm text-[#F4EFE6]">{item.studentName}</span>
                    <span
                      className={`text-[10px] px-2 py-0.5 rounded-full ${
                        item.status === "REVIEWED"
                          ? "bg-[#2E7D32]/30 text-[#81C784] border border-[#2E7D32]"
                          : "bg-[#AD6800]/30 text-[#FFD54F] border border-[#AD6800]"
                      }`}
                    >
                      {item.status}
                    </span>
                  </div>

                  <div className="text-xs text-[#DFC378] mb-1">
                    سورة {item.surahName} — آية {item.ayahNumber}
                  </div>

                  <div className="flex items-center justify-between text-[10px] text-[#A0AEC0]">
                    <span className="truncate max-w-[140px] font-quran">{item.ayahText}</span>
                    <span>{new Date(item.createdAt).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" })}</span>
                  </div>
                  {/* رقم التسليم للنسخ، لأمر الإذن في README.md، قسم «الأوامر». ولا يغيّر شيئًا من سلوك البطاقة */}
                  <div dir="ltr" className="mt-1 text-[9px] text-[#7A8A99] font-mono select-all break-all cursor-text">
                    {item.submissionUid}
                  </div>
                </div>
              );
                })}
              </div>
            ))}

            {reviewedQuery.hasNextPage && (
              <button
                type="button"
                onClick={() => reviewedQuery.fetchNextPage()}
                disabled={reviewedQuery.isFetchingNextPage}
                className="w-full text-xs text-[#DFC378] border border-[#234D41] rounded-xl py-2 hover:border-[#DFC378]/50 disabled:opacity-50"
              >
                {reviewedQuery.isFetchingNextPage ? "جارٍ التحميل..." : "عرض الأقدم"}
              </button>
            )}
          </div>
        </div>

        {/* مساحة تفاصيل التلاوة ومراجعة الشيخ */}
        <div className="bg-[#122B24] border border-[#234D41] rounded-2xl p-6 shadow-lg lg:col-span-2 space-y-6">
          {!submission && (
            <div className="h-[400px] flex flex-col items-center justify-center text-center text-[#A0AEC0] space-y-3">
              <BookOpen className="w-12 h-12 text-[#234D41]" />
              <div className="text-sm">اختر تلاوة من القائمة لبدء المراجعة والتدقيق</div>
            </div>
          )}

          {submission && (
            <>
              {/* رأس الجلسة المختارة */}
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#234D41] pb-4">
                <div>
                  <h3 className="font-bold text-lg text-[#F4EFE6]">
                    تلاوة الطالب: <span className="text-[#DFC378]">{submission.studentName}</span>
                  </h3>
                  <div className="text-xs text-[#A0AEC0] mt-0.5">
                    سورة {submission.surahName} (رقم {submission.surahNumber}) — الآية {submission.ayahNumber}
                  </div>
                </div>

                {!humanReviewCompleted && (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-[#A0AEC0]">ثقة الشيخ:</span>
                  <select
                    value={sheikhConfidence}
                    onChange={(e) => setSheikhConfidence(e.target.value as SheikhConfidence)}
                    className="bg-[#0B1F1A] border border-[#234D41] rounded-lg px-2.5 py-1 text-xs text-[#F4EFE6]"
                  >
                    <option value="" disabled>اختر درجة الثقة</option>
                    {SHEIKH_CONFIDENCE_VALUES.map((value) => (
                      <option key={value} value={value}>{SHEIKH_CONFIDENCE_LABELS_AR[value]} ({value})</option>
                    ))}
                  </select>
                  <span className="text-xs text-[#A0AEC0]">نوع الجلسة:</span>
                  <select
                    value={sessionKind}
                    onChange={(e) => setSessionKind(e.target.value as SessionKind)}
                    className="bg-[#0B1F1A] border border-[#234D41] rounded-lg px-2.5 py-1 text-xs text-[#F4EFE6]"
                  >
                    <option value="" disabled>اختر نوع الجلسة</option>
                    {SESSION_KIND_VALUES.map((value) => (
                      <option key={value} value={value}>{SESSION_KIND_LABELS_AR[value]} ({value})</option>
                    ))}
                  </select>
                </div>
                )}
              </div>

              {/* مشغل صوت الطالب الأصلي */}
              <div className="bg-[#0B1F1A] border border-[#234D41] rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <Volume2 className="w-5 h-5 text-[#C8A84B]" />
                  <span className="text-xs text-[#F4EFE6]">تسجيل الطالب المرفوع:</span>
                </div>
                {submission.audioUrl ? (
                  <audio controls src={submission.audioUrl} className="h-8 max-w-xs" />
                ) : submission.status === "REVIEWED" && submission.reviewedAt ? (
                  <span className="text-xs text-[#A0AEC0]">حُذف الصوت بعد ثلاثين يومًا من الحكم</span>
                ) : (
                  <span className="text-xs text-[#A0AEC0]">تسجيل محلي (محاكاة بدون تخزين صوت دائم)</span>
                )}
              </div>

              {humanReviewCompleted ? (
                <>
                  {/* بطاقة المعالجة الآلية الحقيقية عبر Muaalem المقيد بالمرجع */}
                  <div className="bg-[#0B1F1A]/90 border-r-4 border-r-[#C8A84B] border border-[#234D41] rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-[#DFC378] flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 text-[#C8A84B]" />
                    مسار Muaalem المقيد بالمرجع (توليد اقتراح الجلي)
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-mono ${
                      submission.aiStatus === "PROPOSED_PENDING_EXPERT_REVIEW"
                        ? "bg-[#C8A84B]/20 text-[#DFC378]"
                        : submission.aiStatus === "ERROR"
                        ? "bg-[#C0392B]/20 text-[#FF8A80]"
                        : "bg-[#64748B]/20 text-[#CBD5E1]"
                    }`}
                  >
                    {submission.aiStatus}
                  </span>
                </div>

                {submission.aiStatus === "NOT_RUN" && (
                  <div className="space-y-2">
                    <div className="text-xs text-[#CBD5E1]">
                      التسجيل الصوتي محفوظ في التخزين الدائم، ولم تُشغّل عليه Muaalem بعد.
                    </div>
                    <button
                      onClick={() => processAiMutation.mutate({ submissionUid: submission.submissionUid })}
                      disabled={processAiMutation.isPending}
                      className="flex items-center gap-2 bg-[#C8A84B] hover:bg-[#b5953d] text-[#0B1F1A] font-bold px-3 py-1.5 rounded-lg text-xs transition-all disabled:opacity-50"
                    >
                      {processAiMutation.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                      <span>{processAiMutation.isPending ? "جارٍ تشغيل Muaalem على الصوت..." : "تشغيل Muaalem الآن لاستخراج الاقتراح"}</span>
                    </button>
                  </div>
                )}

                {submission.aiStatus === "PROPOSED_PENDING_EXPERT_REVIEW" && candidateProposal && (
                  <div className="space-y-2 text-xs">
                    <div className="p-2.5 bg-[#122B24] rounded-lg border border-[#234D41] space-y-1">
                      <div className="text-[#DFC378] font-bold">فونيمات المرجع المقيد:</div>
                      <div className="font-mono text-[11px] text-[#81C784] break-all">
                        {candidateProposal.reference_verse?.reference_phonemes}
                      </div>
                      <div className="text-[#DFC378] font-bold pt-1">فونيمات الطالب المتوقعة من الصوت:</div>
                      <div className="font-mono text-[11px] text-[#FFD54F] break-all">
                        {candidateProposal.student_output?.predicted_phonemes}
                      </div>
                    </div>

                    <div className="text-[11px] text-[#CBD5E1]">
                      {candidateProposal.note_ar}
                    </div>

                    {/* يفرّق بين «لا مواضع» و«تعذّر التحديد الآلي» */}
                    {v42Status !== "COMPLETED" ? (
                      <div className="p-2.5 bg-[#5B211F]/40 border border-[#C0392B] rounded-lg space-y-1">
                        <div className="text-[11px] text-[#FFD7D2] leading-relaxed">
                          تعذّر التحديد الآلي لمواضع الخطأ في هذه الجلسة، فخلوّ قائمة المواضع لا يعني أن الآلة لم تجد خطأ. ولا تُحسب هذه الجلسة في قياس الأداة.
                        </div>
                        <div className="text-[10px] text-[#A0AEC0] font-mono">رمز السبب: {v42ErrorCode ?? v42Status}</div>
                      </div>
                    ) : v42Ops.length === 0 && (
                      <div className="text-[11px] text-[#81C784]">اكتملت المحاذاة الآلية، ولم تقترح الآلة موضع خطأ جلي.</div>
                    )}

                    {/* الوقف عند علامة: منقول خارج النطاق، ويُعرض موضعه ليسمعه الشيخ */}
                    {v42Status === "COMPLETED" && waqfNoticeList.length > 0 && (
                      <div className="p-2.5 bg-[#122B24] rounded-lg border border-[#234D41] space-y-1.5">
                        <div className="text-[11px] font-bold text-[#DFC378]">
                          وقف جائز عند علامة:
                        </div>
                        <div className="space-y-1">
                          {waqfNoticeList.map((notice) => (
                            <div key={notice.wordIndex} className="bg-[#0B1F1A] px-2.5 py-1 rounded text-[10px] border border-[#234D41] font-bold text-[#F4EFE6]">
                              {notice.words.join(" / ") || `الكلمة ${notice.wordIndex + 1}`}
                            </div>
                          ))}
                        </div>
                        <div className="text-[10px] text-[#A0AEC0] leading-relaxed">
                          لا تفرّق الآلة بين الوقف هنا والوصل مع حذف حركة آخر الكلمة، فاستمع إلى هذا الموضع.
                        </div>
                      </div>
                    )}

                    {/* كلمة فيها صيغة الفهرس في المرجع: لا تحكم عليها الآلة، ويُعرض موضعها ليسمعه الشيخ */}
                    {overrideNotice && (
                      <div className="p-2.5 bg-[#122B24] rounded-lg border border-[#234D41] space-y-1.5">
                        <div className="text-[11px] font-bold text-[#DFC378]">
                          {INDEX_OVERRIDE_NOTICE_AR}:
                        </div>
                        <div className="bg-[#0B1F1A] px-2.5 py-1 rounded text-[10px] border border-[#234D41] font-bold text-[#F4EFE6]">
                          {overrideNotice.words.join(" / ") || `الكلمة ${overrideNotice.wordIndex + 1}`}
                        </div>
                      </div>
                    )}

                    {/* عرض التوطين الدقيق عبر V4.2 المجمد إن وجد */}
                    {v42Ops.length > 0 && (
                      <div className="mt-2 pt-2 border-t border-[#234D41] space-y-1.5">
                        <div className="text-[11px] font-bold text-[#DFC378]">
                          التوطين المقترح بواسطة V4.2 المقيد بالمرجع ({formatPlacesCount(v42Ops.length)}):
                        </div>
                        <div className="space-y-1">
                          {v42Ops.map((op: any, oIdx: number) => (
                            <div key={oIdx} className="bg-[#0B1F1A] px-2.5 py-1 rounded text-[10px] border border-[#234D41]">
                              <div className="flex items-center justify-between">
                                <div className="flex items-center gap-2">
                                  <span className={`px-1.5 py-0.5 rounded ${
                                    op.display_type === "delete" ? "bg-[#C0392B]/20 text-[#FF8A80]" :
                                    op.display_type === "insert" ? "bg-[#AD6800]/20 text-[#FFD54F]" :
                                    "bg-[#1B6B5A]/30 text-[#81C784]"
                                  }`}>
                                    {opLabelAr(op)}
                                  </span>
                                  {opDetailAr(op) && (
                                    <span className="text-[9px] text-[#A0AEC0]">{opDetailAr(op)}</span>
                                  )}
                                  <span className="font-bold text-[#F4EFE6]">
                                    {op.affected_words?.join(" / ") || `كلمة ${op.word_index}`}
                                  </span>
                                </div>
                                <span className="font-mono text-[#A0AEC0]">
                                  {op.ref_groups?.join("") || "∅"} ← {op.pred_groups?.join("") || "∅"}
                                </span>
                              </div>
                              {isBoundaryCorrected(op) && (
                                <div className="mt-0.5 text-[9px] text-[#A0AEC0]/70">{BOUNDARY_CORRECTED_NOTE_AR}</div>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* إشارات اللحن الخفي: خارج الجلي وقياسه، تُعرض للاستئناس */}
                    {khafiSignalList.length > 0 && (
                      <div className="p-2.5 rounded-lg border border-[#234D41]/60 space-y-1.5">
                        <div className="text-[11px] text-[#90CAF9]">{KHAFI_SIGNALS_TITLE_AR}</div>
                        <div className="space-y-1">
                          {khafiSignalList.map((signal, sIdx) => (
                            <div key={sIdx} className="flex items-center justify-between px-2.5 py-1 rounded text-[10px] text-[#CBD5E1]">
                              <div className="flex items-center gap-2">
                                <span className="font-bold text-[#F4EFE6]">
                                  {signal.words.join(" / ") || `الكلمة ${signal.wordIndex + 1}`}
                                </span>
                                <span>{signal.label}</span>
                              </div>
                              <span className="text-[#A0AEC0]">
                                في المرجع {formatHarakatCount(signal.refValue)}، وعند الطالب {formatHarakatCount(signal.studentValue)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="flex items-center justify-between text-[10px] text-[#A0AEC0] pt-1 border-t border-[#234D41]">
                      <span>زمن المعالجة: {aiResult?.elapsed_seconds} ثانية</span>
                      <button
                        onClick={() => processAiMutation.mutate({ submissionUid: submission.submissionUid })}
                        disabled={processAiMutation.isPending}
                        className="text-[#C8A84B] hover:underline flex items-center gap-1 disabled:opacity-60"
                      >
                        {/* زر واحد لكل الجلسات: معطَّل ما دامت أي معالجة جارية */}
                        {processAiMutation.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
                        <span>{processAiMutation.isPending ? "جارٍ التشغيل…" : "إعادة التشغيل"}</span>
                      </button>
                    </div>
                  </div>
                )}

                {submission.aiStatus === "ERROR" && (
                  <div className="text-xs text-[#FF8A80]">
                    حدث خطأ أثناء معالجة الصوت: {String(aiResult?.error || "خطأ غير محدد")}
                  </div>
                )}
                  </div>
                </>
              ) : (
                <div className="bg-[#0B1F1A] border border-[#234D41] border-r-4 border-r-[#81C784] rounded-xl p-4 space-y-2">
                  <div className="text-xs font-bold text-[#81C784]">المراجعة البشرية أولًا</div>
                  <p className="text-[11px] text-[#CBD5E1] leading-relaxed">
                    لم تُعرض مخرجات Muaalem أو اقتراحات V4.2 بعد. استمع إلى التسجيل كاملًا، ثم ضع حكمك البشري ووسوم JALI أو KHAFI، واعتمد المراجعة؛ تظهر المقارنة الآلية بعد ذلك فقط.
                  </p>
                </div>
              )}

              {/* تقرير تدقيق AI مقابل حكم الشيخ — وصفي ولا يسمى دقة */}
              {humanReviewCompleted && auditQuery.data && (
                <div className="bg-[#0B1F1A] border border-[#234D41] rounded-xl p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-bold text-[#DFC378]">تدقيق الاقتراح مقابل حكم الشيخ</div>
                    <span className={`text-[10px] px-2 py-1 rounded-full border ${
                      auditQuery.data.comparison_status === "DESCRIPTIVE_WORD_OVERLAP_ONLY"
                        ? "bg-[#1B6B5A]/30 text-[#81C784] border-[#1B6B5A]"
                        : "bg-[#AD6800]/25 text-[#FFD54F] border-[#AD6800]"
                    }`}>
                      {auditQuery.data.comparison_status}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#CBD5E1] leading-relaxed">
                    {auditQuery.data.reason_ar}
                  </div>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-[10px]">
                    <div className="bg-[#122B24] rounded-lg p-2 border border-[#234D41]"><div className="text-[#A0AEC0]">عمليات AI</div><div className="text-[#F4EFE6] font-bold mt-1">{auditQuery.data.ai_operation_count ?? "غير متاح"}</div></div>
                    <div className="bg-[#122B24] rounded-lg p-2 border border-[#234D41]"><div className="text-[#A0AEC0]">أخطاء JALI بشرية</div><div className="text-[#FF8A80] font-bold mt-1">{auditQuery.data.human_jali_error_count}</div></div>
                    <div className="bg-[#122B24] rounded-lg p-2 border border-[#234D41]"><div className="text-[#A0AEC0]">مواضع متقاطعة</div><div className="text-[#81C784] font-bold mt-1">{auditQuery.data.descriptive_word_overlap.length}</div></div>
                    <div className="bg-[#122B24] rounded-lg p-2 border border-[#234D41]"><div className="text-[#A0AEC0]">حالة القياس</div><div className="text-[#FFD54F] font-bold mt-1">غير محسوبة</div></div>
                  </div>
                  <div className="text-[10px] text-[#A0AEC0] border-t border-[#234D41] pt-2">
                    لا تُعرض نسبة دقة أو استرجاع هنا: يلزم benchmark بشري جلي مُعرّف قبل أي مقياس رقمي.
                  </div>
                </div>
              )}

              {/* نص الآية مع تفاعل النقر على الكلمات */}
              <div>
                <div className="text-xs text-[#DFC378] mb-2 font-bold">
                  انقر الكلمة لاختيارها وتوسيمها:
                </div>
                <div className="bg-[#FDFBF7] text-[#1E293B] rounded-2xl p-6 text-center shadow-inner border border-[#E2D9C8]">
                  <div className="flex flex-wrap items-center justify-center gap-2.5 font-quran text-2xl md:text-3xl leading-loose">
                    {words.map((word, wIdx) => {
                      const isWordSelected = selectedWordIndex === wIdx;
                      const hasAnnotation = activeAnnotations.some((a) => a.word_index === wIdx);
                      return (
                        <button
                          key={wIdx}
                          onClick={() => setSelectedWordIndex(wIdx)}
                          className={`px-2.5 py-1 rounded-xl transition-all ${
                            isWordSelected
                              ? "bg-[#C8A84B] text-[#0B1F1A] font-bold shadow-md scale-105"
                              : hasAnnotation
                              ? "bg-[#C0392B]/20 border border-[#C0392B] text-[#900]"
                              : "hover:bg-[#E2D9C8]/60 text-[#0F172A]"
                          }`}
                        >
                          {word}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {humanReviewCompleted ? (
                <div className="bg-[#0B1F1A] border border-[#234D41] border-r-4 border-r-[#2E7D32] rounded-xl p-4 space-y-3">
                  <div className="text-xs font-bold text-[#81C784]">حكم الشيخ المعتمد — للقراءة فقط</div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px] text-[#CBD5E1]">
                    <div>ثقة الشيخ: <span className="text-[#DFC378] font-bold">{SHEIKH_CONFIDENCE_LABELS_AR[savedReview?.sheikh_confidence as SheikhConfidence] ?? "—"}</span></div>
                    <div>وقت المراجعة: <span className="text-[#F4EFE6]">{submission.reviewedAt ? new Date(submission.reviewedAt).toLocaleString("ar-EG") : "—"}</span></div>
                    <div>معرّف الشيخ: <span className="font-mono text-[#F4EFE6]">{savedReview?.teacher_alias ?? "—"}</span></div>
                    <div>معرّف الجهاز: <span className="font-mono text-[#F4EFE6]">{savedReview?.device_id ?? "—"}</span></div>
                  </div>
                  <div className="space-y-1.5">
                    {savedAnnotations.map((item, idx) => (
                      <div key={idx} className="flex items-center gap-2 text-xs bg-[#122B24] px-3 py-1.5 rounded-lg border border-[#234D41]">
                        <span className="font-bold text-[#C8A84B]">[{item?.word_text}]</span>
                        <span className="text-[#F4EFE6]">{item?.error_label_ar}</span>
                        {item?.jali_degree && JALI_DEGREE_LABELS_AR[item.jali_degree as JaliDegree] && (
                          <span className="text-[10px] text-[#DFC378]">({JALI_DEGREE_LABELS_AR[item.jali_degree as JaliDegree]})</span>
                        )}
                        <span className="text-[10px] text-[#A0AEC0] font-mono">({item?.scope})</span>
                      </div>
                    ))}
                    {savedAnnotations.length === 0 && (
                      <div className="text-[11px] text-[#A0AEC0]">لا وسوم محفوظة في هذه المراجعة.</div>
                    )}
                  </div>
                  {submission.teacherComment && (
                    <div className="text-[11px] text-[#CBD5E1]">توجيه الشيخ للطالب: {submission.teacherComment}</div>
                  )}
                  <div className="text-[10px] text-[#A0AEC0] border-t border-[#234D41] pt-2">
                    المراجعة المعتمدة نهائية: لا تُعدَّل ولا تُستبدل.
                  </div>
                </div>
              ) : (
              <>
              {/* أزرار السجل الجانبي للشيخ (JALI وKHAFI) */}
              <div className="space-y-4 pt-2">
                <div className="text-xs font-bold text-[#F4EFE6]">
                  وسوم الشيخ (الكلمة المحددة:{" "}
                  <span className="text-[#C8A84B]">
                    {selectedWordIndex !== null ? `"${words[selectedWordIndex]}" (رقم ${selectedWordIndex})` : "لم تختر كلمة بعد"}
                  </span>
                  ):
                </div>

                {/* أزرار اللحن الجلي (scope=JALI) */}
                <div>
                  <div className="text-[11px] text-[#FF8A80] mb-1.5 font-bold">
                    لحن جلي (داخل نطاق JALI):
                  </div>
                  <div className="text-[10px] text-[#A0AEC0] mb-2">
                    لا تضغط «لا خطأ» إلا بعد الاستماع إلى الآية كاملة؛ فهذا وسم للجلسة كلها، ولا يجتمع مع أي خطأ JALI.
                  </div>
                  <div className="flex flex-wrap items-center gap-2 mb-2">
                    <span className="text-[10px] text-[#A0AEC0]">درجة الخطأ (تُختار لكل خطأ):</span>
                    {JALI_DEGREE_VALUES.map((degree) => (
                      <button
                        key={degree}
                        onClick={() => setJaliDegree(degree)}
                        className={`text-xs px-3 py-1.5 rounded-lg transition-all ${
                          jaliDegree === degree
                            ? "bg-[#C8A84B] text-[#0B1F1A] font-bold"
                            : "bg-[#234D41] hover:bg-[#2e6253] text-[#F4EFE6]"
                        }`}
                      >
                        {jaliDegree === degree && "✓ "}{JALI_DEGREE_LABELS_AR[degree]}
                      </button>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-2 mb-2">
                    <button
                      onClick={handleAddNoError}
                      className="text-xs bg-[#2E7D32] hover:bg-[#388E3C] text-white px-3 py-1.5 rounded-lg transition-all"
                    >
                      {cleanSessionAnnotationSelected && "✓ "}jali_00 لا خطأ — الجلسة كاملة
                    </button>
                  </div>
                  {/* جدول الجلي 3×3: الصفوف بالنوع، والأعمدة بالموضع */}
                  <div className="space-y-2">
                    <div className="grid grid-cols-4 gap-2">
                      <span />
                      {Object.values(JALI_UNIT_LABELS_AR).map((unitLabel) => (
                        <span key={unitLabel} className="text-[10px] text-[#A0AEC0] text-center">{unitLabel}</span>
                      ))}
                    </div>
                    {JALI_GRID.map((row) => (
                      <div key={row[0].kind} className="grid grid-cols-4 gap-2 items-center">
                        <span className="text-[10px] text-[#A0AEC0]">{JALI_KIND_LABELS_AR[row[0].kind]}</span>
                        {row.map((button) => (
                          <button
                            key={button.code}
                            onClick={() => handleAddAnnotation(button.code, button.label_ar, "JALI")}
                            className="text-xs bg-[#C0392B] hover:bg-[#D32F2F] text-white px-3 py-1.5 rounded-lg transition-all"
                          >
                            {button.label_ar}
                          </button>
                        ))}
                      </div>
                    ))}
                  </div>
                </div>

                {/* أزرار اللحن الخفي (scope=KHAFI — منفصل عن benchmark الجلي) */}
                <div>
                  <div className="text-[11px] text-[#90CAF9] mb-1.5 font-bold">
                    لحن خفي (مسار بشري مستقل — خارج benchmark الجلي):
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {/* من shared/khafiCodes.json، الملف الذي تكتب به الآلة إشاراتها ويتحقق منه الخادم */}
                    {KHAFI_CODES.map((khafi) => (
                      <button
                        key={khafi.code}
                        onClick={() => handleAddAnnotation(khafi.code, khafi.label_ar, "KHAFI")}
                        className="text-xs bg-[#1565C0] hover:bg-[#1976D2] text-white px-3 py-1.5 rounded-lg transition-all"
                      >
                        {khafi.label_ar}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* قائمة الأخطاء المضافة للجلسة الحالية */}
              {activeAnnotations.length > 0 && (
                <div className="bg-[#0B1F1A] border border-[#234D41] rounded-xl p-4 space-y-2">
                  <div className="text-xs font-bold text-[#DFC378]">الوسوم المعتمدة لهذه الجلسة:</div>
                  <div className="space-y-1.5">
                    {activeAnnotations.map((item, idx) => (
                      <div
                        key={idx}
                        className="flex items-center justify-between text-xs bg-[#122B24] px-3 py-1.5 rounded-lg border border-[#234D41]"
                      >
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-[#C8A84B]">[{item.word_text}]</span>
                          <span className="text-[#F4EFE6]">{item.error_label_ar}</span>
                          {item.jali_degree && (
                            <span className="text-[10px] text-[#DFC378]">({JALI_DEGREE_LABELS_AR[item.jali_degree]})</span>
                          )}
                          <span className="text-[10px] text-[#A0AEC0] font-mono">({item.scope})</span>
                        </div>
                        <button
                          onClick={() => handleRemoveAnnotation(idx)}
                          className="text-[#C0392B] hover:text-[#E74C3C] text-xs font-bold"
                        >
                          حذف
                        </button>
                      </div>
                    ))}
                  </div>
                  {activeAnnotations.some((item) => item.scope === "JALI" && item.error_code === "jali_00" && item.annotation_unit === "SESSION") && (
                    <label className="flex items-start gap-2 bg-[#2E7D32]/15 border border-[#2E7D32]/60 rounded-lg p-3 text-[11px] text-[#D7F9D2] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={cleanSessionConfirmed}
                        onChange={(event) => setCleanSessionConfirmed(event.target.checked)}
                        className="mt-0.5 accent-[#2E7D32]"
                      />
                      <span>أقرّ بأنني استمعت إلى الآية كاملة، وتحققت بنفسي من خلوها من أي لحن جلي، وأن `jali_00` يمثل حكمًا بشريًا على الجلسة كلها.</span>
                    </label>
                  )}
                </div>
              )}

              {/* provenance المستعار — لا تُحفظ أسماء حقيقية ولا بيانات تعريفية مباشرة */}
              <div className="bg-[#0B1F1A] border border-[#234D41] rounded-xl p-4 space-y-3">
                <div className="text-xs font-bold text-[#DFC378]">بيانات provenance للمراجعة</div>
                <div className="text-[10px] text-[#A0AEC0]">استخدم معرّفًا مستعارًا ثابتًا للشيخ والجهاز، مثل teacher-01 وdevice-01. لا تكتب اسمًا حقيقيًا أو رقمًا شخصيًا.</div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <label className="text-[11px] text-[#CBD5E1] space-y-1">
                    <span className="block text-[#DFC378]">معرّف الشيخ المستعار *</span>
                    <input
                      value={teacherAlias}
                      onChange={(e) => setTeacherAlias(e.target.value)}
                      placeholder="teacher-01"
                      className="w-full bg-[#122B24] border border-[#234D41] rounded-lg p-2 text-xs text-[#F4EFE6] focus:outline-none focus:border-[#C8A84B]"
                    />
                  </label>
                  <label className="text-[11px] text-[#CBD5E1] space-y-1">
                    <span className="block text-[#DFC378]">معرّف الجهاز المستعار *</span>
                    <input
                      value={deviceId}
                      onChange={(e) => setDeviceId(e.target.value)}
                      placeholder="device-01"
                      className="w-full bg-[#122B24] border border-[#234D41] rounded-lg p-2 text-xs text-[#F4EFE6] focus:outline-none focus:border-[#C8A84B]"
                    />
                  </label>
                </div>
              </div>

              {/* تعليق الشيخ العام وزر الحفظ النهائي */}
              <div className="space-y-3 pt-2">
                <label className="block text-xs text-[#DFC378]">توجيه الشيخ للطالب (تغذية راجعة):</label>
                <textarea
                  value={teacherComment}
                  onChange={(e) => setTeacherComment(e.target.value)}
                  placeholder="اكتب ملاحظة تعليمية تظهر للطالب بعد اعتماد الجلسة..."
                  className="w-full bg-[#0B1F1A] border border-[#234D41] rounded-xl p-3 text-xs text-[#F4EFE6] focus:outline-none focus:border-[#C8A84B] h-20"
                />

                {cleanSessionAnnotationSelected && !cleanSessionConfirmed && (
                  <div className="flex items-start gap-2 bg-[#AD6800]/15 border border-[#AD6800]/70 rounded-xl p-3 text-[11px] text-[#FFE7A3]">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#FFD54F]" />
                    <span>لا يمكن اعتماد جلسة «لا خطأ» بعد: استمع إلى الآية كاملة وفعّل مربع الإقرار الأخضر أولًا.</span>
                  </div>
                )}

                <div className="flex items-center justify-end gap-3">
                  <button
                    onClick={handleSaveReview}
                    disabled={reviewMutation.isPending || !sheikhConfidence || !sessionKind || !jaliJudgmentSelected || (cleanSessionAnnotationSelected && !cleanSessionConfirmed)}
                    className="flex items-center gap-2 bg-[#1B6B5A] hover:bg-[#238b75] text-[#F4EFE6] font-bold px-6 py-2.5 rounded-xl text-sm transition-all shadow-lg disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>
                      {reviewMutation.isPending
                        ? "جارٍ الحفظ..."
                        : !sheikhConfidence
                          ? "اختر درجة الثقة أولًا"
                          : !sessionKind
                            ? "اختر نوع الجلسة أولًا"
                            : !jaliJudgmentSelected
                            ? "أضف حكمًا جليًّا أولًا"
                            : cleanSessionAnnotationSelected && !cleanSessionConfirmed
                              ? "فعّل إقرار الجلسة أولًا"
                              : "اعتماد مراجعة الشيخ"}
                    </span>
                  </button>
                </div>
              </div>
              </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
