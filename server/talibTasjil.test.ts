import fs from "fs";
import path from "path";
import { beforeAll, describe, expect, it } from "vitest";
import { BUNDLE_FILE, TALIB_DIR } from "../scripts/binaTalib";
import { parsePayload } from "../shared/hamula";
import { SURAH_LIST } from "../shared/ayahTexts";
import { IDHN_OWNER_ADULT_AR, IDHN_OWNER_MINOR_AR, IDHN_OWNER_QUESTION_AR, IDHN_TEXT_AR } from "../shared/idhnConst";
import { HEADER_RESULTS, HEADER_STUDENT, HEADER_UPLOAD } from "../shared/istiqbalConst";
import { RESULTS_CAPACITY_BYTES, resultsName, sealResults } from "../shared/natija";
import { buildResultsContent } from "../shared/natijaMuhtawa";
import { buildPrivateLink, computeSeal, generateSecret } from "../shared/rabitKhass";
import { MESSAGES, PUBLIC_KEY_URL, RESULTS_PATH, SAVED_LINK_KEY, UPLOAD_PATH } from "../shared/safhatTalib";
import { exportPublicKeyPem, generateSheikhKeyPair, openEnvelope, publicKeyFingerprint } from "../shared/tashfir";

// يشغّل الملف المبني talib.js نفسه، بعناصر صفحة مزيّفة وميكروفون مزيّف، ثم يفك ما رُفع بمفتاح الشيخ.
// المفاتيح والأسرار في الذاكرة. ولا يُقرأ صوت محفوظ: الصوت بايتات عشوائية يصنعها الاختبار.

const MIME = "audio/webm;codecs=opus";
const html = fs.readFileSync(path.join(TALIB_DIR, "index.html"), "utf8");
const bundle = fs.readFileSync(BUNDLE_FILE, "utf8");

let keys: CryptoKeyPair;
let pem: string;
let hash: string;
let studentId: string;
let resultsSecret: string;
let resultsFileName: string;

beforeAll(async () => {
  keys = await generateSheikhKeyPair();
  pem = await exportPublicKeyPem(keys.publicKey);
  studentId = "t_tasjil";
  resultsSecret = generateSecret();
  resultsFileName = await resultsName(resultsSecret);
  const link = buildPrivateLink("https://example.invalid/talib/", {
    studentId,
    seal: await computeSeal(generateSecret(), studentId),
    resultsSecret,
    keyFingerprint: await publicKeyFingerprint(keys.publicKey),
  });
  hash = link.slice(link.indexOf("#"));
}, 120_000);

class FakeElement {
  hidden: boolean;
  disabled = false;
  checked = false;
  textContent = "";
  value: string;
  max = "";
  src = "";
  readonly classList = { toggle: () => undefined };
  readonly children: FakeElement[] = [];
  private readonly listeners = new Map<string, Array<() => void>>();
  constructor(hidden: boolean, value: string) {
    this.hidden = hidden;
    this.value = value;
  }
  addEventListener(type: string, listener: () => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  // يضغط كما يضغط الطالب: لا ضغط على زر مخفي أو معطّل
  click(): void {
    if (this.hidden || this.disabled) return;
    for (const listener of this.listeners.get("click") ?? []) listener();
  }
  // يختار أو يزيل كما يفعل الطالب، ثم يُعلم الصفحة. ولا يُختار عنصر مخفي أو معطّل
  choose(value: boolean): void {
    if (this.hidden || this.disabled) return;
    this.checked = value;
    for (const listener of this.listeners.get("change") ?? []) listener();
  }
  append(child: FakeElement): void {
    this.children.push(child);
    if (this.value === "") this.value = child.value;
  }
  removeAttribute(name: string): void {
    if (name === "src") this.src = "";
  }
  load(): void {}
}

// عناصر الصفحة من index.html نفسه، بحال الإخفاء والقيمة التي فيه
function pageElements(): Map<string, FakeElement> {
  const elements = new Map<string, FakeElement>();
  for (const match of html.matchAll(/<\w+\b[^>]*\bid="([^"]+)"[^>]*>/g)) {
    const tag = match[0];
    const value = tag.match(/\bvalue="([^"]*)"/);
    elements.set(match[1], new FakeElement(/\shidden[\s>]/.test(tag), value ? value[1] : ""));
  }
  return elements;
}

type Track = { stopped: boolean; stop(): void };

// الميكروفون: كل تسجيل جارٍ يسمع ما يُقال. وطلب الإذن يُعلَّق إن طُلب، كما يفعل المتصفح وهو يسأل الطالب
class Mic {
  readonly recorders: FakeRecorder[] = [];
  readonly tracks: Track[] = [];
  private readonly waiting: Array<() => void> = [];
  holdPermission = false;

  getUserMedia = (): Promise<{ getTracks(): Track[] }> =>
    new Promise((resolve) => {
      const grant = () => {
        const track: Track = {
          stopped: false,
          stop() {
            this.stopped = true;
          },
        };
        this.tracks.push(track);
        resolve({ getTracks: () => [track] });
      };
      if (this.holdPermission) this.waiting.push(grant);
      else grant();
    });

  grantAll(): void {
    this.holdPermission = false;
    for (const grant of this.waiting.splice(0)) grant();
  }

  speak(bytes: Uint8Array): void {
    for (const recorder of this.recorders) {
      if (recorder.state === "recording") recorder.ondataavailable?.({ data: new Blob([bytes], { type: MIME }) });
    }
  }
}

let mic: Mic;

class FakeRecorder {
  // غائبة افتراضيًّا، كما كان المزيّف من قبل. ويضبطها اختبار النوع
  static isTypeSupported: ((type: string) => boolean) | undefined = undefined;
  state: "inactive" | "recording" = "inactive";
  readonly mimeType: string;
  readonly options: { mimeType?: string } | undefined;
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  constructor(_stream: unknown, options?: { mimeType?: string }) {
    this.options = options;
    this.mimeType = options?.mimeType ?? MIME;
    mic.recorders.push(this);
  }
  start(): void {
    this.state = "recording";
  }
  stop(): void {
    if (this.state !== "recording") throw new Error("not recording");
    this.state = "inactive";
    setTimeout(() => this.onstop?.(), 0);
  }
}

type Upload = { headers: Record<string, string>; body: Uint8Array };
// ملف النتائج كما يردّه الموقع: بايتات الملف، أو «لا ملف»
type ResultsReply = Uint8Array | "NOT_FOUND";

// ما يُفتح به الطالب: الجزء الذي بعد #، والمعاملان من زر المصحف، ومخزن المتصفح إن وُجد
type Opening = { hash?: string; search?: string; store?: Map<string, string> };

function openPage(results: ResultsReply = "NOT_FOUND", opening: Opening = {}) {
  mic = new Mic();
  const elements = pageElements();
  const uploads: Upload[] = [];
  const requests: { url: string; headers: Record<string, string> }[] = [];
  const fakeFetch = async (url: string, init: RequestInit) => {
    requests.push({ url, headers: { ...((init.headers as Record<string, string>) ?? {}) } });
    if (url === RESULTS_PATH && init.method === "GET") {
      const asked = (init.headers as Record<string, string>)[HEADER_RESULTS];
      if (results === "NOT_FOUND" || asked !== resultsFileName) {
        return { ok: false, status: 404, json: async () => ({ ok: false, error: "NOT_FOUND" }), arrayBuffer: async () => new ArrayBuffer(0) };
      }
      const bytes = results;
      return { ok: true, status: 200, arrayBuffer: async () => bytes.slice().buffer };
    }
    if (url === PUBLIC_KEY_URL && init.method === "GET") return { ok: true, status: 200, text: async () => pem };
    if (url === UPLOAD_PATH && init.method === "POST") {
      uploads.push({ headers: init.headers as Record<string, string>, body: new Uint8Array(init.body as Uint8Array) });
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    return { ok: false, status: 404, text: async () => "", json: async () => ({}) };
  };
  const values = opening.store;
  const localStorage = values && {
    getItem: (key: string) => (values.has(key) ? values.get(key)! : null),
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
  const page = {
    isSecureContext: true,
    location: { hash: opening.hash ?? hash, search: opening.search ?? "" },
    fetch: fakeFetch,
    localStorage,
  };
  const document = {
    getElementById: (id: string) => elements.get(id) ?? null,
    createElement: () => new FakeElement(false, ""),
  };
  const navigator = { mediaDevices: { getUserMedia: () => mic.getUserMedia() } };
  const url = { createObjectURL: () => "blob:fake", revokeObjectURL: () => undefined };
  new Function("window", "document", "navigator", "MediaRecorder", "URL", bundle)(page, document, navigator, FakeRecorder, url);
  const ui = (id: string) => {
    const element = elements.get(id);
    if (!element) throw new Error(`no #${id} in index.html`);
    return element;
  };
  return { ui, uploads, requests };
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function until(condition: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 500; i++) {
    if (condition()) return;
    await tick();
  }
  throw new Error(`timed out waiting for ${what}`);
}

const take = (size: number) => globalThis.crypto.getRandomValues(new Uint8Array(size));

async function openUpload(upload: Upload): Promise<Uint8Array> {
  expect(upload.headers[HEADER_STUDENT]).toBe(studentId);
  const opened = parsePayload(await openEnvelope(upload.body, keys.privateKey, { studentId, uploadId: upload.headers[HEADER_UPLOAD] }));
  return opened.audio;
}

const textsOf = (list: FakeElement) => list.children.map((item) => item.children.map((line) => line.textContent));

async function sealedVerdict(): Promise<Uint8Array> {
  const content = buildResultsContent(
    [
      {
        surahNumber: 112,
        ayahNumber: 2,
        teacherReviewJson: {
          session_kind: "real",
          annotations: [{ word_index: 0, word_text: "w0", annotation_unit: "WORD", error_code: "jali_chg_haraka", error_label_ar: "تغيير — حركة", scope: "JALI", jali_degree: "radd" }],
        },
        teacherComment: "أحسنت",
        reviewedAt: new Date(Date.UTC(2026, 10, 18)),
      },
    ],
    new Date(Date.UTC(2026, 10, 19, 6, 0, 0)),
    RESULTS_CAPACITY_BYTES,
  );
  return (await sealResults(content, resultsSecret)).file;
}

describe("the sheikh's verdicts on the student page (the built talib.js)", () => {
  it("no file yet: says there are no verdicts, and recording still works", async () => {
    const { ui } = openPage("NOT_FOUND");
    await until(() => ui("ahkamHala").textContent === MESSAGES.RESULTS_NONE, "the no-verdicts message");
    await until(() => !ui("tasjil").hidden, "the page to be ready");
    expect(ui("ahkam").hidden).toBe(false);
    expect(ui("ahkamQaima").children).toHaveLength(0);
  });

  it("shows each verdict from the file fetched by the derived name, and the secret itself is never sent", async () => {
    const { ui, requests } = openPage(await sealedVerdict());
    await until(() => ui("ahkamQaima").children.length === 1, "the verdict to be shown");
    const surahName = SURAH_LIST.find((surah) => surah.id === 112)!.name;
    expect(textsOf(ui("ahkamQaima"))).toEqual([
      [`${surahName}، الآية 2، حُكم في ⁦2026-11-18⁩`,"جليّ: تغيير — حركة (رد)، الكلمة 1: w0", "ملاحظة الشيخ: أحسنت"],
    ]);
    expect(ui("ahkamHala").textContent).toBe("آخر تحديث: ⁦2026-11-19T06:00:00Z⁩.");
    const asked = requests.filter((request) => request.url === RESULTS_PATH);
    expect(asked).toHaveLength(1);
    expect(asked[0].headers[HEADER_RESULTS]).toBe(resultsFileName);
    for (const request of requests) {
      expect(request.url.includes(resultsSecret)).toBe(false);
      expect(Object.values(request.headers).some((value) => value.includes(resultsSecret))).toBe(false);
    }
  });

  it("a changed file is refused with its message, shows nothing, and recording still works", async () => {
    const file = await sealedVerdict();
    file[file.length - 1] ^= 1;
    const { ui } = openPage(file);
    await until(() => ui("ahkamHala").textContent === MESSAGES.RESULTS_BAD, "the bad-file message");
    await until(() => !ui("tasjil").hidden, "the page to be ready");
    expect(ui("ahkamQaima").children).toHaveLength(0);
  });
});

describe("re-recording on the student page (the built talib.js)", () => {
  it("record, re-record, record, send: the last take alone is sent", async () => {
    const { ui, uploads } = openPage();
    await until(() => !ui("tasjil").hidden, "the page to be ready");

    ui("ibda").click();
    await until(() => !ui("awqif").hidden, "the first recording to start");
    mic.speak(take(1500));
    ui("awqif").click();
    await until(() => !ui("aid").hidden, "the first recording to stop");

    ui("aid").click();
    await until(() => !ui("awqif").hidden, "the second recording to start");
    const second = take(1700);
    mic.speak(second);
    ui("awqif").click();
    await until(() => !ui("arsil").hidden, "the second recording to stop");

    ui("arsil").click();
    await until(() => uploads.length === 1, "the upload");
    expect(Buffer.from(await openUpload(uploads[0])).equals(Buffer.from(second))).toBe(true);
    expect(mic.recorders.every((recorder) => recorder.state === "inactive")).toBe(true);
    expect(mic.tracks.every((track) => track.stopped)).toBe(true);
  });

  it("start pressed twice while the browser asks for the microphone: one recording only, and after re-recording the last take alone is sent", async () => {
    const { ui, uploads } = openPage();
    await until(() => !ui("tasjil").hidden, "the page to be ready");

    mic.holdPermission = true;
    ui("ibda").click();
    ui("ibda").click();
    mic.grantAll();
    await until(() => !ui("awqif").hidden, "the first recording to start");
    mic.speak(take(1500));
    ui("awqif").click();
    await until(() => !ui("aid").hidden, "the first recording to stop");

    ui("aid").click();
    await until(() => !ui("awqif").hidden, "the second recording to start");
    const second = take(1700);
    mic.speak(second);
    ui("awqif").click();
    await until(() => !ui("arsil").hidden, "the second recording to stop");

    ui("arsil").click();
    await until(() => uploads.length === 1, "the upload");
    const sent = await openUpload(uploads[0]);
    expect(sent.length, "bytes sent").toBe(second.length);
    expect(Buffer.from(sent).equals(Buffer.from(second))).toBe(true);
    expect(mic.recorders).toHaveLength(2);
    expect(mic.recorders.every((recorder) => recorder.state === "inactive")).toBe(true);
    expect(mic.tracks.every((track) => track.stopped)).toBe(true);
  });
});

describe("the recording type on the student page (the built talib.js)", () => {
  async function recordAndSend() {
    const { ui, uploads } = openPage();
    await until(() => !ui("tasjil").hidden, "the page to be ready");
    ui("ibda").click();
    await until(() => !ui("awqif").hidden, "the recording to start");
    mic.speak(take(1500));
    ui("awqif").click();
    await until(() => !ui("arsil").hidden, "the recording to stop");
    ui("arsil").click();
    await until(() => uploads.length === 1, "the upload");
    const opened = parsePayload(await openEnvelope(uploads[0].body, keys.privateKey, { studentId, uploadId: uploads[0].headers[HEADER_UPLOAD] }));
    return opened.info.mimeType;
  }

  it("only mp4 supported, as on iPhone: the recorder is asked for mp4, and the payload says mp4", async () => {
    FakeRecorder.isTypeSupported = (type) => type === "audio/mp4";
    try {
      expect(await recordAndSend()).toBe("audio/mp4");
      expect(mic.recorders[0].options).toEqual({ mimeType: "audio/mp4" });
    } finally {
      FakeRecorder.isTypeSupported = undefined;
    }
  });

  it("everything supported: webm/opus is asked for", async () => {
    FakeRecorder.isTypeSupported = () => true;
    try {
      expect(await recordAndSend()).toBe("audio/webm;codecs=opus");
      expect(mic.recorders[0].options).toEqual({ mimeType: "audio/webm;codecs=opus" });
    } finally {
      FakeRecorder.isTypeSupported = undefined;
    }
  });

  it("isTypeSupported missing: the recorder is made without a type, and the browser's type is sent", async () => {
    expect(await recordAndSend()).toBe(MIME);
    expect(mic.recorders[0].options).toBeUndefined();
  });
});

describe("the consent box on the student page (the built talib.js)", () => {
  async function recorded() {
    const page = openPage();
    const { ui } = page;
    await until(() => !ui("tasjil").hidden, "the page to be ready");
    ui("ibda").click();
    await until(() => !ui("awqif").hidden, "the recording to start");
    mic.speak(take(1500));
    ui("awqif").click();
    await until(() => !ui("arsil").hidden, "the recording to stop");
    return page;
  }

  async function sentConsent(page: Awaited<ReturnType<typeof recorded>>) {
    page.ui("arsil").click();
    await until(() => page.uploads.length === 1, "the upload");
    const upload = page.uploads[0];
    return parsePayload(await openEnvelope(upload.body, keys.privateKey, { studentId, uploadId: upload.headers[HEADER_UPLOAD] })).info.consent;
  }

  it("the texts are Omar's, from shared/idhnConst.ts, and index.html holds none of its own", async () => {
    const { ui } = await recorded();
    expect(ui("idhnNass").textContent).toBe(IDHN_TEXT_AR);
    expect(ui("sahibSual").textContent).toBe(IDHN_OWNER_QUESTION_AR);
    expect(ui("balighNass").textContent).toBe(IDHN_OWNER_ADULT_AR);
    expect(ui("saghirNass").textContent).toBe(IDHN_OWNER_MINOR_AR);
    for (const id of ["idhnNass", "sahibSual", "balighNass", "saghirNass"]) {
      expect(html.includes(`id="${id}"></`), id).toBe(true);
    }
  });

  it("shown with the recording, unchecked, the question hidden; sent so, it is no consent", async () => {
    const page = await recorded();
    expect(page.ui("idhnQism").hidden).toBe(false);
    expect(page.ui("idhn").checked).toBe(false);
    expect(page.ui("sahib").hidden).toBe(true);
    expect(await sentConsent(page)).toEqual({ textVersion: 1, granted: false, minor: false });
  });

  it("checked without an answer: nothing is sent, the student is told, and the recording stays; answered adult, it is sent", async () => {
    const page = await recorded();
    page.ui("idhn").choose(true);
    expect(page.ui("sahib").hidden).toBe(false);
    page.ui("arsil").click();
    await until(() => page.ui("hala").textContent === MESSAGES.OWNER_REQUIRED, "the owner-required message");
    expect(page.uploads).toHaveLength(0);
    expect(page.ui("arsil").hidden).toBe(false);
    page.ui("baligh").choose(true);
    expect(await sentConsent(page)).toEqual({ textVersion: 1, granted: true, minor: false });
  });

  it("answered minor: the guardian's consent", async () => {
    const page = await recorded();
    page.ui("idhn").choose(true);
    page.ui("saghir").choose(true);
    expect(await sentConsent(page)).toEqual({ textVersion: 1, granted: true, minor: true });
  });

  it("unchecking clears the answer and hides the question", async () => {
    const page = await recorded();
    page.ui("idhn").choose(true);
    page.ui("saghir").choose(true);
    page.ui("idhn").choose(false);
    expect(page.ui("sahib").hidden).toBe(true);
    expect(page.ui("saghir").checked).toBe(false);
    expect(await sentConsent(page)).toEqual({ textVersion: 1, granted: false, minor: false });
  });

  it("after a send, and after a re-recording, the box and the question are back as they began", async () => {
    const page = await recorded();
    page.ui("idhn").choose(true);
    page.ui("baligh").choose(true);
    await sentConsent(page);
    await until(() => !page.ui("ibda").hidden, "the page to be ready again");
    expect(page.ui("idhnQism").hidden).toBe(true);
    expect(page.ui("idhn").checked).toBe(false);
    expect(page.ui("baligh").checked).toBe(false);
    expect(page.ui("sahib").hidden).toBe(true);

    page.ui("ibda").click();
    await until(() => !page.ui("awqif").hidden, "a second recording to start");
    mic.speak(take(1500));
    page.ui("awqif").click();
    await until(() => !page.ui("aid").hidden, "the second recording to stop");
    page.ui("idhn").choose(true);
    page.ui("saghir").choose(true);
    page.ui("aid").click();
    await until(() => !page.ui("awqif").hidden, "the re-recording to start");
    expect(page.ui("idhn").checked).toBe(false);
    expect(page.ui("saghir").checked).toBe(false);
    expect(page.ui("sahib").hidden).toBe(true);
  });
});

describe("opened from the mushaf's «اقرأ على الشيخ» button (the built talib.js)", () => {
  const surah = SURAH_LIST[SURAH_LIST.length - 1];
  const missing = Array.from({ length: 114 }, (_, i) => i + 1).find((id) => !SURAH_LIST.some((item) => item.id === id))!;

  async function recordAndSendInfo(page: ReturnType<typeof openPage>) {
    page.ui("ibda").click();
    await until(() => !page.ui("awqif").hidden, "the recording to start");
    mic.speak(take(1500));
    page.ui("awqif").click();
    await until(() => !page.ui("arsil").hidden, "the recording to stop");
    page.ui("arsil").click();
    await until(() => page.uploads.length === 1, "the upload");
    const upload = page.uploads[0];
    return parsePayload(await openEnvelope(upload.body, keys.privateKey, { studentId, uploadId: upload.headers[HEADER_UPLOAD] })).info;
  }

  it("the ayah from the button is selected, and it is the one sent", async () => {
    const page = openPage("NOT_FOUND", { search: `?surah=${surah.id}&ayah=${surah.ayahs}` });
    await until(() => !page.ui("tasjil").hidden, "the page to be ready");
    expect(page.ui("sura").value).toBe(String(surah.id));
    expect(page.ui("aya").value).toBe(String(surah.ayahs));
    expect(page.ui("hala").textContent).toBe("اختر الآية التي ستقرؤها، ثم ابدأ التسجيل.");
    const info = await recordAndSendInfo(page);
    expect([info.surah, info.fromAyah, info.toAyah]).toEqual([surah.id, surah.ayahs, surah.ayahs]);
  });

  it("a surah outside the list: the student is told, and the list stays on its first surah", async () => {
    const page = openPage("NOT_FOUND", { search: `?surah=${missing}&ayah=1` });
    await until(() => !page.ui("tasjil").hidden, "the page to be ready");
    expect(page.ui("hala").textContent).toBe(MESSAGES.SURAH_UNAVAILABLE);
    expect(page.ui("sura").value).toBe(String(SURAH_LIST[0].id));
  });

  it("no link in the address and none saved: the student is told what to do, and nothing is asked of the site", async () => {
    for (const store of [new Map<string, string>(), undefined]) {
      const page = openPage("NOT_FOUND", { hash: "", search: `?surah=${surah.id}&ayah=1`, store });
      await until(() => page.ui("hala").textContent === MESSAGES.NO_LINK, "the no-link message");
      expect(page.ui("tasjil").hidden).toBe(true);
      expect(page.ui("ahkam").hidden).toBe(true);
      expect(page.ui("hifz").hidden).toBe(true);
      expect(page.requests).toHaveLength(0);
    }
  });

  it("saving by consent: unchecked at first; once chosen, the page says so beside «انسَ رابطي»; then the mushaf's button works with no link in the address", async () => {
    const store = new Map<string, string>();
    const first = openPage("NOT_FOUND", { store });
    await until(() => !first.ui("tasjil").hidden, "the page to be ready");
    expect(first.ui("hifz").hidden).toBe(false);
    expect(first.ui("hifzKhana").hidden).toBe(false);
    expect(first.ui("ihfaz").checked).toBe(false);
    expect(first.ui("mahfuz").hidden).toBe(true);
    expect(store.size).toBe(0);

    first.ui("ihfaz").choose(true);
    expect(Array.from(store.entries())).toEqual([[SAVED_LINK_KEY, hash.slice(1)]]);
    expect(first.ui("mahfuz").hidden).toBe(false);
    expect(first.ui("hifzKhana").hidden).toBe(true);

    const fromMushaf = openPage("NOT_FOUND", { hash: "", search: `?surah=${surah.id}&ayah=1`, store });
    await until(() => !fromMushaf.ui("tasjil").hidden, "the page to be ready from the saved link");
    expect(fromMushaf.ui("mahfuz").hidden).toBe(false);
    expect(fromMushaf.ui("aya").value).toBe("1");
    const info = await recordAndSendInfo(fromMushaf);
    expect(fromMushaf.uploads[0].headers[HEADER_STUDENT]).toBe(studentId);
    expect([info.surah, info.fromAyah]).toEqual([surah.id, 1]);

    fromMushaf.ui("insa").click();
    expect(store.size).toBe(0);
    expect(fromMushaf.ui("mahfuz").hidden).toBe(true);
    expect(fromMushaf.ui("hifzKhana").hidden).toBe(false);
    expect(fromMushaf.ui("ihfaz").checked).toBe(false);

    const afterForget = openPage("NOT_FOUND", { hash: "", store });
    await until(() => afterForget.ui("hala").textContent === MESSAGES.NO_LINK, "the no-link message after forgetting");
  });

  it("no save box before the key's fingerprint matches the link, nor where the browser gives no storage", async () => {
    const other = await generateSheikhKeyPair();
    const otherLink = buildPrivateLink("https://example.invalid/talib/", {
      studentId,
      seal: await computeSeal(generateSecret(), studentId),
      resultsSecret,
      keyFingerprint: await publicKeyFingerprint(other.publicKey),
    });
    const store = new Map<string, string>();
    const mismatched = openPage("NOT_FOUND", { hash: otherLink.slice(otherLink.indexOf("#")), store });
    await until(() => mismatched.ui("hala").textContent === MESSAGES.KEY_MISMATCH, "the key mismatch message");
    expect(mismatched.ui("hifz").hidden).toBe(true);
    expect(store.size).toBe(0);

    const noStorage = openPage("NOT_FOUND", {});
    await until(() => !noStorage.ui("tasjil").hidden, "the page to be ready");
    expect(noStorage.ui("hifz").hidden).toBe(true);
  });
});
