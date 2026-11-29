import { useState } from "react";
import StudentPage from "./StudentPage";
import TeacherPage from "./TeacherPage";
import { Mic, UserCheck, BookOpen, ShieldCheck, HelpCircle } from "lucide-react";

export default function Home() {
  const [activeTab, setActiveTab] = useState<"student" | "teacher" | "about">("student");

  return (
    <div className="min-h-screen bg-[#0B1F1A] text-[#F4EFE6] flex flex-col justify-between font-sans selection:bg-[#C8A84B] selection:text-[#0B1F1A]">
      {/* الشريط العلوي العام */}
      <header className="border-b border-[#234D41] bg-[#0E241E]/90 backdrop-blur sticky top-0 z-50 px-4 py-3">
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="text-2xl text-[#C8A84B] font-ruqaa">۞ مصحف السراج</span>
            <span className="text-[11px] text-[#A0AEC0] border-r border-[#234D41] pr-3 hidden sm:inline">
              مسار الطالب والشيخ (نسخة تطويرية معزولة)
            </span>
          </div>

          {/* أزرار التبديل بين وضع الطالب ووضع الشيخ */}
          <div className="flex items-center bg-[#0B1F1A] p-1 rounded-xl border border-[#234D41]">
            <button
              onClick={() => setActiveTab("student")}
              className={`flex items-center gap-2 px-4 py-1.5 rounded-lg text-xs font-bold transition-all ${
                activeTab === "student"
                  ? "bg-[#1B6B5A] text-[#F4EFE6] shadow"
                  : "text-[#A0AEC0] hover:text-[#F4EFE6]"
              }`}
            >
              <Mic className="w-3.5 h-3.5" />
              <span>واجهة الطالب</span>
            </button>

            <button
              onClick={() => setActiveTab("teacher")}
              className={`flex items-center gap-2 px-4 py-1.5 rounded-lg text-xs font-bold transition-all ${
                activeTab === "teacher"
                  ? "bg-[#C8A84B] text-[#0B1F1A] shadow"
                  : "text-[#A0AEC0] hover:text-[#F4EFE6]"
              }`}
            >
              <UserCheck className="w-3.5 h-3.5" />
              <span>صندوق الشيخ</span>
            </button>

            <button
              onClick={() => setActiveTab("about")}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs transition-all ${
                activeTab === "about"
                  ? "bg-[#234D41] text-[#F4EFE6]"
                  : "text-[#A0AEC0] hover:text-[#F4EFE6]"
              }`}
            >
              <HelpCircle className="w-3.5 h-3.5" />
              <span>عن المسار</span>
            </button>
          </div>
        </div>
      </header>

      {/* محتوى الصفحة حسب التبويب المختار */}
      <main className="flex-1 max-w-6xl w-full mx-auto p-4 sm:p-6">
        {activeTab === "student" && <StudentPage />}
        {activeTab === "teacher" && <TeacherPage />}
        {activeTab === "about" && (
          <div className="max-w-3xl mx-auto bg-[#122B24] border border-[#234D41] rounded-2xl p-8 space-y-6 shadow-xl my-8">
            <div className="flex items-center gap-3 border-b border-[#234D41] pb-4">
              <ShieldCheck className="w-7 h-7 text-[#C8A84B]" />
              <h2 className="text-xl font-bold text-[#DFC378] font-ruqaa">
                مبادئ وضوابط مسار مصحف السراج
              </h2>
            </div>

            <div className="space-y-4 text-xs sm:text-sm text-[#CBD5E1] leading-relaxed">
              <p>
                <strong>1. لا نبني مصحفًا جديدًا:</strong> منصة السراج قائمة وتضم المصحف وغريب القرآن والتلاوة المرجعية. هذه النسخة التطويرية تبني فقط قناة الصوت والربط بين الطالب والشيخ.
              </p>
              <p>
                <strong>2. الشيخ هو المرجع والحكم:</strong> كل ما يقدمه الذكاء الاصطناعي (Muaalem + V4.2 + CTC) هو اقتراح تقني مبدئي يحمل حالة <code className="text-[#C8A84B]">PROPOSED_PENDING_EXPERT_REVIEW</code> ولا يملك سلطة اعتماد ذاتية.
              </p>
              <p>
                <strong>3. عزل اللحن الخفي:</strong> مسار اللحن الخفي (KHAFI) قناة بشرية مستقلة للشيخ تُحفظ مع حكم الشيخ، ولا تُصدَّر، ولا تدخل في benchmark اللحن الجلي ولا يُدعى فيها مصحح آلي حاليًا.
              </p>
              <p>
                <strong>4. استقلال النواة:</strong> ملفات النواة المركزية (<code className="text-[#81C784]">V4.2</code> و<code className="text-[#81C784]">ph_index.npy</code> و<code className="text-[#81C784]">WordLocalAligner</code>) مجمدة ومحفوظة، ولا تُعدل عبر الواجهة البرمجية.
              </p>
            </div>
          </div>
        )}
      </main>

      {/* التذييل العام للمنصة */}
      <footer className="border-t border-[#234D41] py-4 text-center text-xs text-[#A0AEC0] bg-[#0E241E]">
        اللَّهُمَّ اجعله سِراجاً يُهتدى به، وصدقةً تجري لمن أعدّه ولوالديه — مصحف السراج
      </footer>
    </div>
  );
}
