// واجهة صفحة الطالب الثابتة (المرحلة 4). تُبنى إلى talib.js بالسكربت scripts/binaTalib.ts.
// المنطق كله في shared/safhatTalib.ts. وهنا الربط بالعناصر وبالميكروفون وحده.
// الصوت في الذاكرة وحدها حتى يُقفل، ولا يُحفظ منه شيء في المتصفح. ولا اتصال بغير الموقع نفسه.
// ولا يُحفظ في المتصفح إلا الرابط الخاص، برضا الطالب، بالمفتاح الواحد في shared/safhatTalib.ts.

import { IDHN_OWNER_ADULT_AR, IDHN_OWNER_MINOR_AR, IDHN_OWNER_QUESTION_AR, IDHN_TEXT_AR } from "../../shared/idhnConst";
import { MEBIBYTE } from "../../shared/istiqbalConst";
import {
  checkOneAyah,
  chooseLink,
  consentFromChoice,
  forgetLink,
  type LinkStore,
  loadResults,
  loadSheikhKey,
  lockRecording,
  type Locked,
  ltr,
  messageFor,
  PageError,
  pickAudioType,
  PUBLIC_KEY_URL,
  RECORDING_STOP_BYTES,
  requestedAyah,
  RESULTS_PATH,
  resultsSecretFromLocation,
  resultViews,
  savedLink,
  saveLink,
  type Selection,
  type SheikhKey,
  type Student,
  studentFromLocation,
  type SurahChoice,
  UPLOAD_PATH,
  uploadEnvelope,
} from "../../shared/safhatTalib";

// قائمة السور المقبولة وأعداد آياتها، يضعها سكربت البناء من الملفات المولّدة
declare const __SURAHS__: readonly SurahChoice[];
const SURAHS: readonly SurahChoice[] = __SURAHS__;

function el<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`missing element #${id}`);
  return found as T;
}

const ui = {
  hala: el<HTMLParagraphElement>("hala"),
  hifz: el<HTMLElement>("hifz"),
  hifzKhana: el<HTMLElement>("hifzKhana"),
  ihfaz: el<HTMLInputElement>("ihfaz"),
  mahfuz: el<HTMLParagraphElement>("mahfuz"),
  insa: el<HTMLButtonElement>("insa"),
  ikhtiyar: el<HTMLElement>("ikhtiyar"),
  sura: el<HTMLSelectElement>("sura"),
  aya: el<HTMLInputElement>("aya"),
  tasjil: el<HTMLElement>("tasjil"),
  ibda: el<HTMLButtonElement>("ibda"),
  awqif: el<HTMLButtonElement>("awqif"),
  miqdar: el<HTMLParagraphElement>("miqdar"),
  sama: el<HTMLAudioElement>("sama"),
  idhnQism: el<HTMLElement>("idhnQism"),
  idhn: el<HTMLInputElement>("idhn"),
  idhnNass: el<HTMLElement>("idhnNass"),
  sahib: el<HTMLElement>("sahib"),
  sahibSual: el<HTMLElement>("sahibSual"),
  baligh: el<HTMLInputElement>("baligh"),
  saghir: el<HTMLInputElement>("saghir"),
  balighNass: el<HTMLElement>("balighNass"),
  saghirNass: el<HTMLElement>("saghirNass"),
  arsil: el<HTMLButtonElement>("arsil"),
  aid: el<HTMLButtonElement>("aid"),
  hawil: el<HTMLButtonElement>("hawil"),
  ahkam: el<HTMLElement>("ahkam"),
  ahkamHala: el<HTMLParagraphElement>("ahkamHala"),
  ahkamQaima: el<HTMLOListElement>("ahkamQaima"),
};

let student: Student | null = null;
let sheikhKey: SheikhKey | null = null;
let stream: MediaStream | null = null;
let recorder: MediaRecorder | null = null;
let chunks: Blob[] = [];
let recordedBytes = 0;
let stoppedAtLimit = false;
// التسجيل غير المقفل: في الذاكرة وحدها
let recording: Blob | null = null;
let listenUrl: string | null = null;
// الغلاف المقفل، لإعادة الرفع ما دامت الصفحة مفتوحة
let locked: Locked | null = null;
let busy = false;
// طلب الميكروفون معلّق: لا يبدأ تسجيل ثانٍ حتى يُجاب
let starting = false;

function say(text: string, isError: boolean): void {
  ui.hala.textContent = text;
  ui.hala.classList.toggle("khata", isError);
}

function sayCode(code: string): void {
  say(messageFor(code), code !== "SENT");
}

function show(element: HTMLElement, visible: boolean): void {
  element.hidden = !visible;
}

// نصوص الإذن من shared/idhnConst.ts وحده، بـtextContent
function fillConsentTexts(): void {
  ui.idhnNass.textContent = IDHN_TEXT_AR;
  ui.sahibSual.textContent = IDHN_OWNER_QUESTION_AR;
  ui.balighNass.textContent = IDHN_OWNER_ADULT_AR;
  ui.saghirNass.textContent = IDHN_OWNER_MINOR_AR;
}

// الإذن لكل تسجيل وحده: الخانة غير مختارة، والسؤال مخفي بلا جواب
function resetConsent(): void {
  ui.idhn.checked = false;
  ui.baligh.checked = false;
  ui.saghir.checked = false;
  show(ui.sahib, false);
}

// السؤال يظهر مع الإذن وحده، وجوابه يُمحى إن أُزيل الإذن
function syncConsent(): void {
  if (!ui.idhn.checked) {
    ui.baligh.checked = false;
    ui.saghir.checked = false;
  }
  show(ui.sahib, ui.idhn.checked);
}

function setBusy(value: boolean): void {
  busy = value;
  for (const button of [ui.ibda, ui.awqif, ui.arsil, ui.aid, ui.hawil]) button.disabled = value;
}

function megabytes(bytes: number): string {
  return (bytes / MEBIBYTE).toFixed(1);
}

function selectedSurah(): SurahChoice | undefined {
  return SURAHS.find((surah) => surah.id === Number(ui.sura.value));
}

// آية واحدة لكل تسجيل: حدها الأعلى عدد آيات السورة المختارة
function syncAyah(): void {
  const surah = selectedSurah();
  if (!surah) return;
  ui.aya.max = String(surah.ayahs);
  if (Number(ui.aya.value) > surah.ayahs) ui.aya.value = "1";
}

function fillSurahs(): void {
  for (const surah of SURAHS) {
    const option = document.createElement("option");
    option.value = String(surah.id);
    option.textContent = `${surah.id}. ${surah.name}`;
    ui.sura.append(option);
  }
  syncAyah();
}

function readSelection(): Selection {
  const surah = selectedSurah();
  if (!surah) return { surah: Number.NaN, fromAyah: Number.NaN, toAyah: Number.NaN };
  const ayah = Number(ui.aya.value);
  return { surah: surah.id, fromAyah: ayah, toAyah: ayah };
}

function releaseMic(): void {
  if (stream) for (const track of stream.getTracks()) track.stop();
  stream = null;
}

// كان الضغط على «ابدأ التسجيل» مرتين قبل جواب الميكروفون يبدأ تسجيلين. فيبقى الأول يعمل بلا مرجع،
// ويُلصق ما يسمعه بالتسجيل الذي بعده، فيُرسل التسجيلان معًا. فصار البدء واحدًا، ولكل تسجيل أجزاؤه وحده
function canStart(): boolean {
  return !busy && !starting && recorder === null;
}

// يترك التسجيل غير المقفل: يُلغى عنوان السماع، ولا يبقى له مرجع
function discardRecording(): void {
  if (listenUrl) URL.revokeObjectURL(listenUrl);
  listenUrl = null;
  ui.sama.removeAttribute("src");
  ui.sama.load();
  recording = null;
  chunks = [];
  recordedBytes = 0;
  ui.miqdar.textContent = "";
  show(ui.sama, false);
  show(ui.arsil, false);
  show(ui.aid, false);
  resetConsent();
  show(ui.idhnQism, false);
}

function finishRecording(): void {
  const type = recorder?.mimeType || chunks[0]?.type || "";
  recorder = null;
  releaseMic();
  show(ui.awqif, false);
  recording = new Blob(chunks, { type });
  chunks = [];
  if (recording.size === 0) {
    discardRecording();
    show(ui.ibda, true);
    sayCode("EMPTY");
    return;
  }
  listenUrl = URL.createObjectURL(recording);
  ui.sama.src = listenUrl;
  show(ui.sama, true);
  show(ui.idhnQism, true);
  show(ui.arsil, true);
  show(ui.aid, true);
  if (stoppedAtLimit) sayCode("STOPPED_AT_LIMIT");
  else say("استمع إلى تسجيلك، ثم أرسله أو أعد التسجيل.", false);
}

async function startRecording(): Promise<void> {
  if (!canStart()) return;
  starting = true;
  // يُخفى زر البدء قبل طلب الميكروفون، لا بعده
  show(ui.ibda, false);
  discardRecording();
  locked = null;
  show(ui.hawil, false);
  try {
    await openRecorder();
  } finally {
    starting = false;
  }
}

async function openRecorder(): Promise<void> {
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function" || typeof MediaRecorder === "undefined") {
    sayCode("NO_MIC");
    show(ui.ibda, true);
    return;
  }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    sayCode("NO_MIC");
    show(ui.ibda, true);
    return;
  }
  stoppedAtLimit = false;
  const preferred = pickAudioType(MediaRecorder.isTypeSupported?.bind(MediaRecorder));
  const active = preferred ? new MediaRecorder(stream, { mimeType: preferred }) : new MediaRecorder(stream);
  recorder = active;
  active.ondataavailable = (event: BlobEvent) => {
    // جزء من تسجيل غير الجاري لا يدخل
    if (recorder !== active || event.data.size === 0) return;
    chunks.push(event.data);
    recordedBytes += event.data.size;
    ui.miqdar.textContent = `الحجم: ${megabytes(recordedBytes)} من ${megabytes(RECORDING_STOP_BYTES)} ميغابايت`;
    if (recordedBytes >= RECORDING_STOP_BYTES && active.state === "recording") {
      stoppedAtLimit = true;
      active.stop();
    }
  };
  active.onstop = () => {
    if (recorder === active) finishRecording();
  };
  active.start(1000);
  show(ui.awqif, true);
  say("جارٍ التسجيل…", false);
}

function stopRecording(): void {
  if (recorder && recorder.state === "recording") recorder.stop();
}

async function uploadLocked(): Promise<void> {
  if (!locked || !student) return;
  show(ui.hawil, false);
  say("جارٍ الرفع…", false);
  const result = await uploadEnvelope(window.fetch.bind(window), UPLOAD_PATH, student, locked);
  if (result.ok) {
    locked = null;
    sayCode("SENT");
    ui.ibda.textContent = "سجّل تسجيلًا آخر";
    show(ui.ibda, true);
    return;
  }
  sayCode(result.code);
  if (result.retry) {
    show(ui.hawil, true);
  } else {
    locked = null;
    show(ui.ibda, true);
  }
}

async function send(): Promise<void> {
  if (busy || !recording || !student || !sheikhKey) return;
  setBusy(true);
  try {
    // الإذن أولًا: إن اختير بلا جواب لم يُقفل شيء، وبقي التسجيل ليُجاب السؤال
    const owner = ui.baligh.checked ? "baligh" : ui.saghir.checked ? "saghir" : null;
    const consent = consentFromChoice(ui.idhn.checked, owner);
    const selection = readSelection();
    checkOneAyah(selection, SURAHS);
    const audio = new Uint8Array(await recording.arrayBuffer());
    const info = { ...selection, mimeType: recording.type, recordedAt: `${new Date().toISOString().slice(0, 19)}Z`, consent };
    say("جارٍ قفل التسجيل…", false);
    locked = await lockRecording(audio, info, sheikhKey, student, SURAHS);
    audio.fill(0);
    // بعد القفل لا يبقى غير المقفل
    discardRecording();
    await uploadLocked();
  } catch (error) {
    sayCode(error instanceof PageError ? error.code : "UNKNOWN");
  } finally {
    setBusy(false);
  }
}

async function retry(): Promise<void> {
  if (busy) return;
  setBusy(true);
  try {
    await uploadLocked();
  } finally {
    setBusy(false);
  }
}

function sayResults(code: string, isError: boolean): void {
  ui.ahkamHala.textContent = messageFor(code);
  ui.ahkamHala.classList.toggle("khata", isError);
}

// أحكام الشيخ من ملف النتائج (المرحلة 6). بـtextContent وحده، ولا يُحفظ منها شيء
async function showResults(secret: string): Promise<void> {
  show(ui.ahkam, true);
  try {
    const content = await loadResults(window.fetch.bind(window), RESULTS_PATH, secret);
    if (content === null || content.items.length === 0) {
      sayResults("RESULTS_NONE", false);
      return;
    }
    const dropped = content.dropped > 0 ? `، و${content.dropped} أحكام أقدم لم يسعها الملف` : "";
    ui.ahkamHala.textContent = `آخر تحديث: ${ltr(content.builtAt)}${dropped}.`;
    ui.ahkamHala.classList.toggle("khata", false);
    for (const view of resultViews(content, SURAHS)) {
      const item = document.createElement("li");
      for (const text of [view.title, ...view.lines]) {
        const line = document.createElement("p");
        line.textContent = text;
        item.append(line);
      }
      ui.ahkamQaima.append(item);
    }
  } catch (error) {
    sayResults(error instanceof PageError ? error.code : "RESULTS_UNAVAILABLE", true);
  }
}

// تخزين المتصفح للرابط وحده. وإن منعه المتصفح فلا حفظ، والصفحة تعمل بالرابط
function browserStore(): LinkStore | null {
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

// إن كان المحفوظ رابطَ هذه الصفحة: الخبر وزر النسيان. وإلا الخانة غير مختارة
function showSaved(store: LinkStore | null, hash: string): void {
  if (!store) return;
  const saved = savedLink(store) === hash;
  ui.ihfaz.checked = false;
  show(ui.hifzKhana, !saved);
  show(ui.mahfuz, saved);
  show(ui.hifz, true);
}

// الآية التي جاء بها زر المصحف، بعد ملء القائمة. والسورة خارج القائمة يُخبَر بها الطالب ولا تُختار
function selectRequested(): string | null {
  const requested = requestedAyah(window.location.search ?? "", SURAHS);
  if (requested.kind === "unavailable") return "SURAH_UNAVAILABLE";
  if (requested.kind === "ok") {
    ui.sura.value = String(requested.surah);
    syncAyah();
    ui.aya.value = String(requested.ayah);
  }
  return null;
}

async function main(): Promise<void> {
  if (!window.isSecureContext || !globalThis.crypto || !globalThis.crypto.subtle) {
    sayCode("INSECURE");
    return;
  }
  const store = browserStore();
  let link: { hash: string };
  let resultsSecret: string;
  try {
    link = chooseLink(window.location, store);
    student = studentFromLocation(link);
    resultsSecret = resultsSecretFromLocation(link);
  } catch (error) {
    sayCode(error instanceof PageError && error.code === "NO_LINK" ? "NO_LINK" : "BAD_LINK");
    return;
  }
  // الأحكام لا تنتظر مفتاح الشيخ، ولا يمنع فشلُها التسجيل
  void showResults(resultsSecret);
  // لا تسجيل قبل أن تطابق بصمة المفتاح بصمة الرابط
  try {
    sheikhKey = await loadSheikhKey(window.fetch.bind(window), PUBLIC_KEY_URL, student.keyFingerprint);
  } catch (error) {
    sayCode(error instanceof PageError ? error.code : "UNKNOWN");
    return;
  }
  fillSurahs();
  const unavailable = selectRequested();
  fillConsentTexts();
  // الحفظ بعد مطابقة البصمة وحدها، والخانة غير مختارة
  ui.ihfaz.addEventListener("change", () => {
    if (ui.ihfaz.checked && !saveLink(store, link.hash)) sayCode("SAVE_FAILED");
    showSaved(store, link.hash);
  });
  ui.insa.addEventListener("click", () => {
    if (!forgetLink(store)) sayCode("FORGET_FAILED");
    showSaved(store, link.hash);
  });
  showSaved(store, link.hash);
  ui.idhn.addEventListener("change", syncConsent);
  ui.sura.addEventListener("change", syncAyah);
  ui.ibda.addEventListener("click", () => void startRecording());
  ui.awqif.addEventListener("click", stopRecording);
  ui.arsil.addEventListener("click", () => void send());
  ui.aid.addEventListener("click", () => void startRecording());
  ui.hawil.addEventListener("click", () => void retry());
  show(ui.ikhtiyar, true);
  show(ui.tasjil, true);
  if (unavailable) sayCode(unavailable);
  else say("اختر الآية التي ستقرؤها، ثم ابدأ التسجيل.", false);
}

main().catch(() => sayCode("UNKNOWN"));
