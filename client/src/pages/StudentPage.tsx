import { useState, useRef, useEffect } from "react";
import { trpc } from "@/lib/trpc";
import { SHEIKH_CONFIDENCE_LABELS_AR, type SheikhConfidence } from "@shared/reviewValidation";
import { canRecord, parseReciteLink } from "@shared/reciteLink";
import { getAyahText, SURAH_LIST } from "@shared/ayahTexts";
import { formatAyahCount } from "@shared/ayahCount";
import { referenceAudioUrl } from "@shared/referenceAudio";
import { STUDENT_LIST_LIMIT } from "@shared/qaimaConst";
import { Mic, Square, RotateCcw, Volume2, AlertCircle, BookOpen, CloudUpload, CheckCircle2, Clock3, MessageCircle, ShieldCheck } from "lucide-react";

async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result !== "string") {
        reject(new Error("تعذر قراءة ملف الصوت"));
        return;
      }
      const [, base64 = ""] = reader.result.split(",");
      resolve(base64);
    };
    reader.onerror = () => reject(reader.error || new Error("تعذر تجهيز ملف الصوت"));
    reader.readAsDataURL(blob);
  });
}

function parseReview(raw: unknown): any | null {
  if (!raw) return null;
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }
  return raw;
}

export default function StudentPage() {
  const [studentName, setStudentName] = useState("عمر (طالب تجريبي)");
  const [reciteLink] = useState(() => parseReciteLink(window.location.search, SURAH_LIST));
  const [selectedSurahId, setSelectedSurahId] = useState(reciteLink.kind === "valid" ? reciteLink.surah : 1);
  const [selectedAyahNumber, setSelectedAyahNumber] = useState(reciteLink.kind === "valid" ? reciteLink.ayah : 5);
  const [studentChangedSelection, setStudentChangedSelection] = useState(false);
  const [recordingState, setRecordingState] = useState<"idle" | "recording" | "recorded">("idle");
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [audioDuration, setAudioDuration] = useState(0);
  const [permissionState, setPermissionState] = useState<PermissionState | "unknown">("unknown");
  const [recordingError, setRecordingError] = useState<string | null>(null);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);

  const uploadMutation = trpc.submissions.create.useMutation({
    onSuccess: (data) => {
      setUploadSuccess(data.submissionUid);
      setUploadError(null);
    },
    onError: (error) => {
      setUploadError(error.message || "تعذر رفع ملف الصوت إلى التخزين الدائم");
    },
  });

  const studentSubmissionsQuery = trpc.submissions.listForStudent.useQuery(
    { studentName: studentName.trim() },
    { enabled: studentName.trim().length >= 2 }
  );

  useEffect(() => {
    let permissionStatus: PermissionStatus | undefined;

    const readPermission = async () => {
      try {
        permissionStatus = await navigator.permissions.query({ name: "microphone" as PermissionName });
        setPermissionState(permissionStatus.state);
        permissionStatus.onchange = () => setPermissionState(permissionStatus?.state || "unknown");
      } catch {
        setPermissionState("unknown");
      }
    };

    if (typeof navigator !== "undefined" && navigator.permissions) readPermission();
    return () => {
      if (permissionStatus) permissionStatus.onchange = null;
    };
  }, []);

  const currentSurah = SURAH_LIST.find((s) => s.id === selectedSurahId) || SURAH_LIST[0];
  // من shared/ayahTexts.json وحده؛ null إن لم تكن الآية في الملف
  const ayahText = getAyahText(currentSurah.id, selectedAyahNumber);
  const recordingAllowed = canRecord(reciteLink, studentChangedSelection, ayahText);

  const startRecording = async () => {
    setRecordingError(null);
    if (!ayahText) {
      setRecordingError("نص هذه الآية غير متاح في ملف النصوص المعتمد، فلا يمكن التسجيل لها.");
      return;
    }
    if (!recordingAllowed) return;
    setUploadError(null);
    setUploadSuccess(null);

    if (!window.isSecureContext) {
      setRecordingError("لا يسمح المتصفح بالميكروفون إلا عبر HTTPS أو localhost. افتح نسخة المعاينة من رابطها الآمن، لا من ملف محلي.");
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setRecordingError("هذا المتصفح لا يدعم تسجيل الميكروفون. جرّب Chrome أو Edge أو Safari بإصدار حديث.");
      return;
    }

    if (permissionState === "denied") {
      setRecordingError("إذن الميكروفون مرفوض لهذا الموقع. من Chrome افتح إعدادات الموقع بجانب العنوان، واجعل Microphone = Allow، ثم أعد تحميل الصفحة واضغط الزر مرة أخرى.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferredMimeType = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"]
        .find((type) => typeof MediaRecorder.isTypeSupported === "function" && MediaRecorder.isTypeSupported(type));
      const mediaRecorder = preferredMimeType
        ? new MediaRecorder(stream, { mimeType: preferredMimeType })
        : new MediaRecorder(stream);
      mediaRecorderRef.current = mediaRecorder;
      audioChunksRef.current = [];
      setAudioBlob(null);
      setPermissionState("granted");

      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };

      mediaRecorder.onstop = () => {
        const blob = new Blob(audioChunksRef.current, { type: mediaRecorder.mimeType || "audio/webm" });
        const url = URL.createObjectURL(blob);
        setAudioUrl(url);
        setAudioBlob(blob);
        setRecordingState("recorded");
        stream.getTracks().forEach((track) => track.stop());
      };

      mediaRecorder.start();
      setRecordingState("recording");
      setAudioDuration(0);

      timerRef.current = setInterval(() => {
        setAudioDuration((prev) => prev + 1);
      }, 1000);
    } catch (err) {
      const errorName = err instanceof DOMException ? err.name : "UnknownError";
      const messages: Record<string, string> = {
        NotAllowedError: "رفض Chrome إذن الميكروفون أو أن الإذن غير محفوظ لهذا النطاق. افتح إعدادات الموقع بجانب العنوان، واجعل Microphone = Allow، ثم أعد تحميل الصفحة.",
        SecurityError: "منع المتصفح الوصول الأمني إلى الميكروفون. تأكد من فتح رابط HTTPS المباشر للنسخة التطويرية.",
        NotFoundError: "لم يجد المتصفح ميكروفونًا متاحًا. افحص توصيل الميكروفون واختيار جهاز الإدخال في إعدادات النظام.",
        NotReadableError: "وجد المتصفح الميكروفون لكنه مشغول بتطبيق آخر أو منع النظام الوصول إليه. أغلق التطبيقات الأخرى وحاول مجددًا.",
        OverconstrainedError: "تعذر اختيار إعداد صوت مناسب لهذا الجهاز. جرّب ميكروفونًا آخر أو متصفحًا حديثًا.",
      };
      setRecordingError(messages[errorName] || `تعذر بدء التسجيل (${errorName}). أعد تحميل الصفحة ثم حاول مرة أخرى.`);
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && recordingState === "recording") {
      mediaRecorderRef.current.stop();
      if (timerRef.current) clearInterval(timerRef.current);
    }
  };

  const resetRecording = () => {
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    setRecordingState("idle");
    setAudioUrl(null);
    setAudioBlob(null);
    setAudioDuration(0);
    setRecordingError(null);
    setUploadError(null);
    setUploadSuccess(null);
    if (timerRef.current) clearInterval(timerRef.current);
  };

  const handleUploadToTeacher = async () => {
    if (!audioBlob || !recordingAllowed || uploadMutation.isPending || uploadSuccess) return;
    setUploadError(null);
    try {
      const audioBase64 = await blobToBase64(audioBlob);
      // نص الآية واسم السورة لا يُرسلان: الخادم يملؤهما من shared/ayahTexts.json برقمي السورة والآية
      uploadMutation.mutate({
        studentName,
        surahNumber: currentSurah.id,
        ayahNumber: selectedAyahNumber,
        audioDurationSeconds: audioDuration,
        audioBase64,
        audioContentType: audioBlob.type === "audio/webm;codecs=opus"
          ? "audio/webm;codecs=opus"
          : audioBlob.type.startsWith("audio/mp4")
            ? "audio/mp4"
            : audioBlob.type.startsWith("audio/ogg")
              ? "audio/ogg"
              : "audio/webm",
      });
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : "تعذر تجهيز ملف الصوت للرفع");
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-8 py-4">
      {/* بطاقة المصحف والآية المرجعية */}
      <div className="bg-[#122B24] border border-[#234D41] rounded-2xl p-6 shadow-xl relative overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#234D41] pb-4 mb-6">
          <div className="flex items-center gap-3">
            <span className="text-[#C8A84B] text-2xl font-ruqaa">۞ سراج المدينة</span>
            <span className="text-xs bg-[#1B6B5A] text-[#F4EFE6] px-3 py-1 rounded-full">
              بوابة الطالب التجريبية
            </span>
          </div>

          <div className="flex items-center gap-3">
            <label className="text-sm text-[#DFC378]">اسم الطالب:</label>
            <input
              type="text"
              value={studentName}
              onChange={(e) => setStudentName(e.target.value)}
              className="bg-[#0B1F1A] border border-[#234D41] rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:border-[#C8A84B]"
            />
          </div>
        </div>

        {reciteLink.kind === "unavailable" && (
          <div className="mb-4 p-3 bg-[#5B211F]/40 border border-[#C0392B] rounded-xl text-right flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-[#FF8A80] shrink-0 mt-0.5" />
            <div className="text-xs text-[#FFD7D2] leading-relaxed">
              هذه الآية غير متاحة للتسميع بعد
              <div>اختر السورة والآية من القائمتين لتبدأ التسجيل</div>
            </div>
          </div>
        )}

        {/* اختيار السورة والآية */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
          <div>
            <label className="block text-xs text-[#DFC378] mb-1">اختر السورة:</label>
            <select
              value={selectedSurahId}
              onChange={(e) => {
                const sid = Number(e.target.value);
                setSelectedSurahId(sid);
                setSelectedAyahNumber(1);
                setStudentChangedSelection(true);
              }}
              className="w-full bg-[#0B1F1A] border border-[#234D41] rounded-xl px-4 py-2.5 text-sm text-[#F4EFE6] focus:outline-none focus:border-[#C8A84B]"
            >
              {SURAH_LIST.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.id} — سورة {s.name} ({formatAyahCount(s.ayahs)})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs text-[#DFC378] mb-1">اختر الآية:</label>
            <select
              value={selectedAyahNumber}
              onChange={(e) => {
                setSelectedAyahNumber(Number(e.target.value));
                setStudentChangedSelection(true);
              }}
              className="w-full bg-[#0B1F1A] border border-[#234D41] rounded-xl px-4 py-2.5 text-sm text-[#F4EFE6] focus:outline-none focus:border-[#C8A84B]"
            >
              {Array.from({ length: currentSurah.ayahs }, (_, i) => i + 1).map((a) => (
                <option key={a} value={a}>
                  الآية {a}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* مساحة عرض نص الآية المرجعي بخط مصحف بارز */}
        <div className="bg-[#FDFBF7] text-[#1E293B] rounded-2xl p-8 text-center my-6 shadow-inner border border-[#E2D9C8]">
          <div className="text-xs text-[#64748B] mb-2 font-sans">
            سورة {currentSurah.name} — الآية {selectedAyahNumber}
          </div>
          <div className="text-3xl md:text-4xl font-quran leading-loose text-[#0F172A] tracking-wide select-none">
            {ayahText ?? (
              <span className="text-base font-sans text-[#C0392B]">نص هذه الآية غير متاح في ملف النصوص المعتمد</span>
            )}
          </div>
          <div className="mt-4 flex items-center justify-center gap-2 text-xs text-[#1B6B5A]">
            <BookOpen className="w-4 h-4" />
            <span>نص المصحف المعتمد كمرجع للمحاذاة المرجعية</span>
          </div>
        </div>

        {/* أزرار التهيئة والاستماع المرجعي المسبق */}
        <div className="flex flex-wrap items-center justify-center gap-3 py-2 border-t border-[#234D41]">
          <button
            onClick={() => {
              const url = referenceAudioUrl(currentSurah.id, selectedAyahNumber);
              if (!url) return;
              const audio = new Audio(url);
              audio.play().catch(() => alert("تعذّر تشغيل تلاوة القارئ، تحقق من الاتصال"));
            }}
            className="flex items-center gap-2 bg-[#0B1F1A] hover:bg-[#1B6B5A] text-[#DFC378] hover:text-[#F4EFE6] border border-[#234D41] px-4 py-2 rounded-xl text-sm transition-all"
          >
            <Volume2 className="w-4 h-4" />
            <span>استمع للآية من القارئ (تهيئة)</span>
          </button>
        </div>
      </div>

      {/* مساحة التسجيل الصوتي المباشر للطالب */}
      <div className="bg-[#122B24] border border-[#234D41] rounded-2xl p-6 shadow-xl text-center">
        <h3 className="text-lg font-bold text-[#C8A84B] mb-2 font-ruqaa">
          تسجيل تلاوة الطالب
        </h3>
        <p className="text-xs text-[#A0AEC0] mb-6 max-w-lg mx-auto">
          اضغط زر الميكروفون وسجل قراءتك للآية بهدوء. يُحفظ التسجيل محليًا أولًا، ولا يُرفع إلى الخادم إلا بعد ضغط زر الرفع.
          <br />
          يُحذف صوتك بعد ثلاثين يومًا من حكم الشيخ، ويبقى الحكم.
        </p>

        <div className="flex items-center justify-center gap-2 mb-2 text-[11px]">
          <span className={`w-2 h-2 rounded-full ${permissionState === "granted" ? "bg-[#81C784]" : permissionState === "denied" ? "bg-[#EF5350]" : "bg-[#C8A84B]"}`} />
          <span className="text-[#CBD5E1]">
            حالة إذن الميكروفون: {permissionState === "granted" ? "مسموح" : permissionState === "denied" ? "مرفوض لهذا الموقع" : permissionState === "prompt" ? "بانتظار اختيارك" : "غير معروفة حتى تجربة الزر"}
          </span>
        </div>

        {recordingError && (
          <div className="max-w-xl mx-auto mb-4 p-3 bg-[#5B211F]/40 border border-[#C0392B] rounded-xl text-right flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-[#FF8A80] shrink-0 mt-0.5" />
            <div className="text-xs text-[#FFD7D2] leading-relaxed">{recordingError}</div>
          </div>
        )}

        {/* مؤشر الحالة والزر المركزي */}
        <div className="flex flex-col items-center justify-center gap-4 py-4">
          {recordingState === "idle" && (
            <button
              onClick={startRecording}
              disabled={!recordingAllowed}
              className="w-20 h-20 rounded-full bg-[#1B6B5A] hover:bg-[#238b75] text-[#F4EFE6] flex items-center justify-center shadow-lg transform active:scale-95 transition-all border-4 border-[#C8A84B]/40 hover:border-[#C8A84B] disabled:opacity-50 disabled:cursor-not-allowed"
              title="ابدأ التسجيل"
              aria-label="ابدأ تسجيل تلاوة الطالب"
            >
              <Mic className="w-8 h-8" />
            </button>
          )}

          {recordingState === "recording" && (
            <div className="flex flex-col items-center gap-3">
              <button
                onClick={stopRecording}
                className="w-20 h-20 rounded-full bg-[#C0392B] hover:bg-[#a82e22] text-[#F4EFE6] flex items-center justify-center shadow-lg animate-pulse border-4 border-[#F4EFE6]/40"
                title="إيقاف التسجيل"
              >
                <Square className="w-8 h-8 fill-current" />
              </button>
              <div className="text-sm text-[#DFC378] font-mono">
                جارٍ التسجيل: {audioDuration} ثانية...
              </div>
            </div>
          )}

          {recordingState === "recorded" && (
            <div className="space-y-4 w-full max-w-md">
              <div className="bg-[#0B1F1A] border border-[#234D41] rounded-xl p-4 flex items-center justify-between gap-4">
                <audio ref={audioPlayerRef} src={audioUrl || ""} controls className="w-full h-9" />
              </div>

              <div className="flex items-center justify-center gap-3">
                <button
                  onClick={resetRecording}
                  className="flex items-center gap-2 bg-[#234D41] hover:bg-[#2e6253] text-[#F4EFE6] px-4 py-2.5 rounded-xl text-sm transition-all"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>إعادة التسجيل</span>
                </button>

                <button
                  onClick={handleUploadToTeacher}
                  disabled={uploadMutation.isPending || !!uploadSuccess}
                  className="flex items-center gap-2 bg-[#C8A84B] hover:bg-[#b5953d] text-[#0B1F1A] font-bold px-4 py-2.5 rounded-xl text-xs transition-all shadow-md disabled:opacity-60"
                >
                  {uploadSuccess ? <CheckCircle2 className="w-4 h-4" /> : <CloudUpload className="w-4 h-4" />}
                  <span>{uploadSuccess ? "تم الرفع الدائم" : uploadMutation.isPending ? "جارٍ رفع الملف..." : "رفع إلى صندوق الشيخ"}</span>
                </button>
              </div>

              {uploadError && (
                <div className="mt-3 p-3 bg-[#5B211F]/40 border border-[#C0392B] rounded-xl text-right flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-[#FF8A80] shrink-0 mt-0.5" />
                  <div className="text-xs text-[#FFD7D2] leading-relaxed">{uploadError}</div>
                </div>
              )}

              {uploadSuccess && (
                <div className="mt-3 p-3 bg-[#1B6B5A]/30 border border-[#1B6B5A] rounded-xl text-right flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[#81C784] shrink-0 mt-0.5" />
                  <div className="text-xs text-[#D5F5D6] leading-relaxed">
                    تم رفع ملف صوتي دائم إلى التخزين، وأصبح مرئيًا لصندوق الشيخ. لم تُشغّل عليه Muaalem أو أدوات التصحيح الآلي.
                    <div className="font-mono text-[10px] mt-1 text-[#A0AEC0]">معرّف الجلسة: {uploadSuccess}</div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

      </div>

      {/* سجل مراجعات الشيخ — لا يظهر حكمًا قبل المراجعة البشرية */}
      <div className="bg-[#122B24] border border-[#234D41] rounded-2xl p-6 shadow-xl">
        <div className="flex items-center justify-between gap-3 border-b border-[#234D41] pb-4 mb-4">
          <div className="flex items-center gap-3">
            <MessageCircle className="w-5 h-5 text-[#C8A84B]" />
            <div>
              <h3 className="text-lg font-bold text-[#DFC378] font-ruqaa">مراجعات الشيخ لتلاواتك</h3>
              <p className="text-[11px] text-[#A0AEC0] mt-1">تظهر هنا الملاحظات البشرية المعتمدة فقط، لا مجرد اقتراحات الذكاء الاصطناعي.</p>
            </div>
          </div>
          <span className="text-[10px] text-[#CBD5E1] bg-[#0B1F1A] border border-[#234D41] rounded-lg px-2.5 py-1">
            {studentSubmissionsQuery.data?.length || 0} جلسة
          </span>
        </div>

        {studentSubmissionsQuery.isLoading && (
          <div className="text-center text-xs text-[#A0AEC0] py-6">جارٍ تحميل سجل المراجعات...</div>
        )}

        {!studentSubmissionsQuery.isLoading && studentSubmissionsQuery.data?.length === 0 && (
          <div className="text-center text-xs text-[#A0AEC0] py-6">
            لا توجد جلسات مرتبطة بهذا الاسم بعد. بعد رفع تلاوة ومراجعتها من الشيخ ستظهر النتيجة هنا.
          </div>
        )}

        {(studentSubmissionsQuery.data?.length ?? 0) >= STUDENT_LIST_LIMIT && (
          <div className="text-center text-[11px] text-[#A0AEC0] pb-3">تُعرض أحدث {STUDENT_LIST_LIMIT} جلسة لهذا الاسم.</div>
        )}

        <div className="space-y-3">
          {studentSubmissionsQuery.data?.map((item) => {
            const review = parseReview(item.teacherReviewJson);
            const annotations = Array.isArray(review?.annotations) ? review.annotations : [];
            const jali = annotations.filter((annotation: any) => annotation.scope === "JALI");
            const khafi = annotations.filter((annotation: any) => annotation.scope === "KHAFI");
            const reviewed = item.status === "REVIEWED" && review;

            return (
              <div key={item.submissionUid} className="bg-[#0B1F1A] border border-[#234D41] rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold text-[#F4EFE6]">سورة {item.surahName} — الآية {item.ayahNumber}</div>
                    <div className="text-[10px] text-[#A0AEC0] mt-1">معرّف الجلسة: <span className="font-mono">{item.submissionUid}</span></div>
                  </div>
                  {reviewed ? (
                    <span className="flex items-center gap-1.5 text-[10px] bg-[#2E7D32]/25 text-[#81C784] border border-[#2E7D32] rounded-full px-2.5 py-1">
                      <ShieldCheck className="w-3.5 h-3.5" /> تمت مراجعة الشيخ
                    </span>
                  ) : (
                    <span className="flex items-center gap-1.5 text-[10px] bg-[#AD6800]/25 text-[#FFD54F] border border-[#AD6800] rounded-full px-2.5 py-1">
                      <Clock3 className="w-3.5 h-3.5" /> بانتظار مراجعة الشيخ
                    </span>
                  )}
                </div>

                {!reviewed && (
                  <div className="text-xs text-[#CBD5E1] bg-[#122B24] rounded-lg p-3">
                    تم استلام تسجيلك. يحكم عليه الشيخ أولًا، وله بعد ذلك أن يستأنس بما يقترحه الذكاء الاصطناعي. وتظهر لك هنا ملاحظات الشيخ بعد مراجعته.
                  </div>
                )}

                {reviewed && (
                  <div className="space-y-3">
                    <div className="text-xs text-[#CBD5E1]">
                      ثقة الشيخ: <span className="text-[#DFC378] font-bold">{SHEIKH_CONFIDENCE_LABELS_AR[review.sheikh_confidence as SheikhConfidence] ?? "—"}</span>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div className="bg-[#122B24] rounded-lg p-3 border border-[#234D41]">
                        <div className="text-[11px] font-bold text-[#FF8A80] mb-2">اللحن الجلي — النتيجة المعتمدة</div>
                        {jali.length === 0 ? (
                          <div className="text-xs text-[#81C784]">لا خطأ جلي مسجل في هذه الجلسة.</div>
                        ) : (
                          <div className="space-y-1.5">
                            {jali.map((annotation: any, index: number) => (
                              <div key={index} className="text-xs text-[#F4EFE6] bg-[#0B1F1A] rounded px-2.5 py-1.5">
                                <span className="font-bold text-[#C8A84B]">{annotation.word_text}</span>
                                <span className="mx-1.5 text-[#A0AEC0]">—</span>
                                {annotation.error_label_ar}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="bg-[#122B24] rounded-lg p-3 border border-[#234D41]">
                        <div className="text-[11px] font-bold text-[#90CAF9] mb-2">اللحن الخفي — سجل بشري مستقل</div>
                        {khafi.length === 0 ? (
                          <div className="text-xs text-[#A0AEC0]">لا توجد وُسوم خفية في هذه الجلسة.</div>
                        ) : (
                          <div className="space-y-1.5">
                            {khafi.map((annotation: any, index: number) => (
                              <div key={index} className="text-xs text-[#F4EFE6] bg-[#0B1F1A] rounded px-2.5 py-1.5">
                                <span className="font-bold text-[#90CAF9]">{annotation.word_text}</span>
                                <span className="mx-1.5 text-[#A0AEC0]">—</span>
                                {annotation.error_label_ar}
                              </div>
                            ))}
                          </div>
                        )}
                        <div className="text-[10px] text-[#A0AEC0] mt-2">هذه البيانات بشرية منفصلة، ولا تدخل في مصحح الجلي الآلي.</div>
                      </div>
                    </div>

                    {item.teacherComment && (
                      <div className="bg-[#1B6B5A]/25 border-r-4 border-r-[#C8A84B] rounded-lg p-3 text-xs text-[#F4EFE6] leading-relaxed">
                        <div className="text-[10px] text-[#DFC378] font-bold mb-1">توجيه الشيخ:</div>
                        {item.teacherComment}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
