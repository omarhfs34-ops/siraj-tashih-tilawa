import { beforeAll, describe, expect, it } from "vitest";
import { AYAH_TEXTS_SURAHS, SURAH_LIST } from "./ayahTexts";
import { parsePayload, type PayloadInfo } from "./hamula";
import {
  ERROR_STATUS,
  HEADER_SEAL,
  HEADER_STUDENT,
  HEADER_UPLOAD,
  MAX_ENVELOPE_BYTES,
  MEBIBYTE,
  UPLOAD_CONTENT_TYPE,
} from "./istiqbalConst";
import { buildPrivateLink, computeSeal, generateSecret } from "./rabitKhass";
import { AYAH_COUNTS } from "./referenceAudio";
import {
  checkOneAyah,
  checkSelection,
  chooseLink,
  consentFromChoice,
  forgetLink,
  type LinkStore,
  loadSheikhKey,
  lockRecording,
  maxAudioBytes,
  MESSAGES,
  messageFor,
  newUploadId,
  PUBLIC_KEY_URL,
  pickAudioType,
  RECORDING_STOP_BYTES,
  requestedAyah,
  resultViews,
  ltr,
  SAVED_LINK_KEY,
  savedLink,
  saveLink,
  type SheikhKey,
  type Student,
  studentFromLocation,
  UPLOAD_PATH,
  uploadEnvelope,
} from "./safhatTalib";
import { exportPublicKeyPem, generateSheikhKeyPair, openEnvelope, publicKeyFingerprint } from "./tashfir";
import { BINDING_ID_PATTERN } from "./tashfirConst";

// المفاتيح والأسرار في الذاكرة وحدها. والشبكة دالة جلب مزيّفة تسجّل كل طلب
const STUDENT_ID = "t_page";
let keys: CryptoKeyPair;
let otherKeys: CryptoKeyPair;
let pem: string;
let otherPem: string;
let fingerprint: string;
let resultsSecret: string;
let fragment: string;
let student: Student;
let sheikhKey: SheikhKey;

beforeAll(async () => {
  keys = await generateSheikhKeyPair();
  otherKeys = await generateSheikhKeyPair();
  pem = await exportPublicKeyPem(keys.publicKey);
  otherPem = await exportPublicKeyPem(otherKeys.publicKey);
  fingerprint = await publicKeyFingerprint(keys.publicKey);
  resultsSecret = generateSecret();
  const seal = await computeSeal(generateSecret(), STUDENT_ID);
  const link = buildPrivateLink("http://127.0.0.1:3900/talib/", { studentId: STUDENT_ID, seal, resultsSecret, keyFingerprint: fingerprint });
  fragment = link.slice(link.indexOf("#") + 1);
  student = { studentId: STUDENT_ID, seal, keyFingerprint: fingerprint };
  sheikhKey = { key: keys.publicKey, fingerprint };
}, 120_000);

type Call = { url: string; init: RequestInit };

function fakeFetch(respond: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fn = async (url: string, init: RequestInit): Promise<Response> => {
    calls.push({ url, init });
    return respond(url, init);
  };
  return { fn, calls };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8" } });

async function codeOf(fn: () => unknown): Promise<string | undefined> {
  try {
    await fn();
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return undefined;
}

const info = (over: Partial<PayloadInfo> = {}): PayloadInfo => ({
  surah: 112,
  fromAyah: 1,
  toAyah: 1,
  mimeType: "audio/webm;codecs=opus",
  recordedAt: "2026-11-17T10:11:12Z",
  consent: { textVersion: 1, granted: false, minor: false },
  ...over,
});

describe("the student comes from the part after # only", () => {
  it("the fields come from the fragment, and nothing else of the address is read", () => {
    // كل جزء غير الجزء الذي بعد # يرمي إن قُرئ
    const location = {
      hash: `#${fragment}`,
      get search(): string {
        throw new Error("search was read");
      },
      get pathname(): string {
        throw new Error("pathname was read");
      },
      get href(): string {
        throw new Error("href was read");
      },
    };
    const read = studentFromLocation(location);
    expect(read).toEqual(student);
  });

  it("the results secret is not carried, and there is no name", () => {
    const read = studentFromLocation({ hash: `#${fragment}` });
    expect(Object.keys(read).sort()).toEqual(["keyFingerprint", "seal", "studentId"]);
    expect(JSON.stringify(read).includes(resultsSecret)).toBe(false);
  });

  it("a missing, malformed or doubled fragment is refused", async () => {
    const fields = fragment.split(".");
    const bad = [
      "",
      "#",
      fragment,
      `#${fragment}#x`,
      `#http://127.0.0.1:3900/talib/#${fragment}`,
      `#${["s2", ...fields.slice(1)].join(".")}`,
      `#${fields.slice(0, 4).join(".")}`,
      `#${[...fields, "extra"].join(".")}`,
      `#${[fields[0], fields[1], "short", fields[3], fields[4]].join(".")}`,
      `#${[...fields.slice(0, 4), "0".repeat(63)].join(".")}`,
    ];
    for (const hash of bad) {
      expect(await codeOf(() => studentFromLocation({ hash })), hash).toBe("BAD_LINK");
    }
  });
});

// مخزن وهمي بواجهة تخزين المتصفح، يسجّل المفاتيح التي مُسّت
function fakeStore(failing: "none" | "all" | "set" = "none") {
  const values = new Map<string, string>();
  const keysTouched = new Set<string>();
  const store: LinkStore = {
    getItem(key) {
      keysTouched.add(key);
      if (failing === "all") throw new Error("storage refused");
      return values.has(key) ? values.get(key)! : null;
    },
    setItem(key, value) {
      keysTouched.add(key);
      if (failing !== "none") throw new Error("storage refused");
      values.set(key, value);
    },
    removeItem(key) {
      keysTouched.add(key);
      if (failing === "all") throw new Error("storage refused");
      values.delete(key);
    },
  };
  return { store, values, keysTouched };
}

describe("the private link saved on the student's device, by consent", () => {
  it("saved as the part after # alone, under the one fixed key, read back, and forgotten", () => {
    const { store, values, keysTouched } = fakeStore();
    expect(savedLink(store)).toBeNull();
    expect(saveLink(store, `#${fragment}`)).toBe(true);
    expect(Array.from(values.entries())).toEqual([[SAVED_LINK_KEY, fragment]]);
    expect(savedLink(store)).toBe(`#${fragment}`);
    expect(forgetLink(store)).toBe(true);
    expect(values.size).toBe(0);
    expect(savedLink(store)).toBeNull();
    expect(Array.from(keysTouched)).toEqual([SAVED_LINK_KEY]);
  });

  it("a bad link is not saved, and a damaged saved value is cleared and not used", async () => {
    const { store, values } = fakeStore();
    expect(await codeOf(() => saveLink(store, "#not-a-link"))).toBe("BAD_LINK");
    expect(values.size).toBe(0);
    values.set(SAVED_LINK_KEY, "not-a-link");
    expect(savedLink(store)).toBeNull();
    expect(values.size).toBe(0);
  });

  it("storage refused or missing: nothing is saved, and the page is told", () => {
    expect(saveLink(null, `#${fragment}`)).toBe(false);
    expect(savedLink(null)).toBeNull();
    expect(forgetLink(null)).toBe(false);
    expect(saveLink(fakeStore("set").store, `#${fragment}`)).toBe(false);
    expect(savedLink(fakeStore("all").store)).toBeNull();
    expect(forgetLink(fakeStore("all").store)).toBe(false);
  });

  it("the link in the address wins; without one the saved link is used; with neither the student is told what to do", async () => {
    const { store } = fakeStore();
    expect(await codeOf(() => chooseLink({ hash: "" }, store))).toBe("NO_LINK");
    expect(await codeOf(() => chooseLink({ hash: "#" }, null))).toBe("NO_LINK");
    saveLink(store, `#${fragment}`);
    expect(chooseLink({ hash: "" }, store)).toEqual({ hash: `#${fragment}` });
    expect(chooseLink({ hash: "#other" }, store)).toEqual({ hash: "#other" });
    expect(studentFromLocation(chooseLink({ hash: "" }, store))).toEqual(student);
  });
});

describe("the ayah the mushaf's button asks for", () => {
  const surah = SURAH_LIST[SURAH_LIST.length - 1];
  const missing = Array.from({ length: 114 }, (_, i) => i + 1).find((id) => !SURAH_LIST.some((item) => item.id === id))!;

  it("a surah in the list and an ayah inside it are selected", () => {
    expect(requestedAyah(`?surah=${surah.id}&ayah=${surah.ayahs}`, SURAH_LIST)).toEqual({ kind: "ok", surah: surah.id, ayah: surah.ayahs });
    expect(requestedAyah(`?ayah=1&surah=${surah.id}`, SURAH_LIST)).toEqual({ kind: "ok", surah: surah.id, ayah: 1 });
  });

  it("a real surah outside the list is reported as unavailable", () => {
    expect(requestedAyah(`?surah=${missing}&ayah=1`, SURAH_LIST)).toEqual({ kind: "unavailable", surah: missing });
  });

  it("anything else selects nothing", () => {
    for (const search of [
      "",
      "?",
      `?surah=${surah.id}`,
      "?ayah=1",
      `?surah=${surah.id}&ayah=${surah.ayahs + 1}`,
      `?surah=${surah.id}&ayah=0`,
      `?surah=${surah.id}&ayah=01`,
      `?surah=${surah.id}&ayah=1.0`,
      `?surah=${surah.id}&ayah=-1`,
      `?surah=${surah.id}&ayah=x`,
      `?surah=${surah.id}&ayah=1&ayah=2`,
      `?surah=${surah.id}&surah=${surah.id}&ayah=1`,
      "?surah=115&ayah=1",
      "?surah=0&ayah=1",
    ]) {
      expect(requestedAyah(search, SURAH_LIST), search).toEqual({ kind: "none" });
    }
  });
});

describe("the accepted surahs", () => {
  it("are the 38: al-Fatiha and 78 to 114, with names and counts from the generated files", () => {
    expect(SURAH_LIST).toHaveLength(38);
    const expectedIds = [1, ...Array.from({ length: 114 - 78 + 1 }, (_, i) => 78 + i)];
    expect(SURAH_LIST.map((surah) => surah.id)).toEqual(expectedIds);
    for (const surah of SURAH_LIST) {
      expect(surah.ayahs, `surah ${surah.id}`).toBe(AYAH_COUNTS[surah.id - 1]);
      expect(surah.name).toBe(AYAH_TEXTS_SURAHS.find((item) => item.id === surah.id)?.name);
      expect(surah.name.length).toBeGreaterThan(0);
    }
  });

  it("the page records one ayah only: every single ayah is accepted, and a range is refused before locking", async () => {
    for (const surah of SURAH_LIST) {
      for (let ayah = 1; ayah <= surah.ayahs; ayah++) {
        expect(checkOneAyah({ surah: surah.id, fromAyah: ayah, toAyah: ayah }, SURAH_LIST).id).toBe(surah.id);
      }
      if (surah.ayahs > 1) {
        expect(await codeOf(() => checkOneAyah({ surah: surah.id, fromAyah: 1, toAyah: surah.ayahs }, SURAH_LIST)), `surah ${surah.id}`).toBe("ONE_AYAH");
      }
    }
    expect(await codeOf(() => lockRecording(new Uint8Array(10), info({ toAyah: 2 }), sheikhKey, student, SURAH_LIST))).toBe("ONE_AYAH");
    // خارج السورة يبقى BAD_AYAH، ولو كان مدى
    expect(await codeOf(() => checkOneAyah({ surah: 112, fromAyah: 1, toAyah: 5 }, SURAH_LIST))).toBe("BAD_AYAH");
  });

  // checkSelection يقبل المدى: يستعمله السحب ثم يرفض المدى برمزه RANGE_NOT_SUPPORTED
  it("a whole surah or a range inside it passes checkSelection", () => {
    for (const surah of SURAH_LIST) {
      expect(checkSelection({ surah: surah.id, fromAyah: 1, toAyah: surah.ayahs }, SURAH_LIST).id).toBe(surah.id);
      expect(checkSelection({ surah: surah.id, fromAyah: surah.ayahs, toAyah: surah.ayahs }, SURAH_LIST).id).toBe(surah.id);
    }
  });

  it("a surah outside the list, or ayahs outside the surah, are refused", async () => {
    const fatiha = SURAH_LIST.find((surah) => surah.id === 1)!;
    for (const surah of [0, 2, 77, 115, Number.NaN, 1.5]) {
      expect(await codeOf(() => checkSelection({ surah, fromAyah: 1, toAyah: 1 }, SURAH_LIST)), String(surah)).toBe("BAD_SURAH");
    }
    for (const [fromAyah, toAyah] of [
      [0, 1],
      [1, fatiha.ayahs + 1],
      [3, 2],
      [1.5, 2],
      [Number.NaN, 2],
    ]) {
      expect(await codeOf(() => checkSelection({ surah: 1, fromAyah, toAyah }, SURAH_LIST)), `${fromAyah}-${toAyah}`).toBe("BAD_AYAH");
    }
  });
});

describe("the sheikh key and its fingerprint", () => {
  it("a key whose fingerprint matches the link is accepted, fetched fresh and without credentials", async () => {
    const net = fakeFetch(() => new Response(pem, { status: 200 }));
    const loaded = await loadSheikhKey(net.fn, PUBLIC_KEY_URL, fingerprint);
    expect(loaded.fingerprint).toBe(fingerprint);
    expect(net.calls).toHaveLength(1);
    expect(net.calls[0].url).toBe(PUBLIC_KEY_URL);
    expect(net.calls[0].init).toMatchObject({ method: "GET", cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" });
  });

  it("another key on the site, or a fingerprint altered in one character, is refused", async () => {
    const other = fakeFetch(() => new Response(otherPem, { status: 200 }));
    expect(await codeOf(() => loadSheikhKey(other.fn, PUBLIC_KEY_URL, fingerprint))).toBe("KEY_MISMATCH");
    const altered = (fingerprint[0] === "a" ? "b" : "a") + fingerprint.slice(1);
    const same = fakeFetch(() => new Response(pem, { status: 200 }));
    expect(await codeOf(() => loadSheikhKey(same.fn, PUBLIC_KEY_URL, altered))).toBe("KEY_MISMATCH");
  });

  it("a missing, unreachable or malformed key is refused", async () => {
    expect(await codeOf(() => loadSheikhKey(fakeFetch(() => new Response("", { status: 404 })).fn, PUBLIC_KEY_URL, fingerprint))).toBe(
      "KEY_UNAVAILABLE",
    );
    const offline = fakeFetch(() => {
      throw new TypeError("network down (test)");
    });
    expect(await codeOf(() => loadSheikhKey(offline.fn, PUBLIC_KEY_URL, fingerprint))).toBe("KEY_UNAVAILABLE");
    for (const body of ["not a key", pem.replace(/[A-Za-z]{8}/, "AAAAAAAA"), ""]) {
      expect(await codeOf(() => loadSheikhKey(fakeFetch(() => new Response(body, { status: 200 })).fn, PUBLIC_KEY_URL, fingerprint))).toBe(
        "KEY_BAD",
      );
    }
  });

  it("a key that did not match the link cannot lock a recording, even when passed in directly", async () => {
    const forged: SheikhKey = { key: otherKeys.publicKey, fingerprint };
    expect(await codeOf(() => lockRecording(new Uint8Array(100), info(), forged, student, SURAH_LIST))).toBe("KEY_MISMATCH");
  });
});

describe("locking a recording", () => {
  it("what is locked opens with the sheikh key only, back to the same audio and description", async () => {
    const audio = globalThis.crypto.getRandomValues(new Uint8Array(4096));
    const locked = await lockRecording(audio, info(), sheikhKey, student, SURAH_LIST);
    expect(locked.uploadId).toMatch(BINDING_ID_PATTERN);
    expect(Buffer.from(locked.envelope).indexOf(Buffer.from(audio.subarray(0, 64)))).toBe(-1);
    const opened = await openEnvelope(locked.envelope, keys.privateKey, { studentId: STUDENT_ID, uploadId: locked.uploadId });
    const back = parsePayload(opened);
    expect(back.info).toEqual(info());
    expect(Buffer.from(back.audio).equals(Buffer.from(audio))).toBe(true);
    expect(await codeOf(() => openEnvelope(locked.envelope, otherKeys.privateKey, { studentId: STUDENT_ID, uploadId: locked.uploadId }))).toBe(
      "DECRYPT_FAILED",
    );
  });

  it("each recording gets its own upload id", async () => {
    const first = await lockRecording(new Uint8Array(10), info(), sheikhKey, student, SURAH_LIST);
    const second = await lockRecording(new Uint8Array(10), info(), sheikhKey, student, SURAH_LIST);
    expect(first.uploadId).not.toBe(second.uploadId);
    expect(newUploadId()).toMatch(BINDING_ID_PATTERN);
  });

  it("audio one byte over the limit is refused before encryption, and audio at the limit fills the envelope limit exactly", async () => {
    const one = info();
    const max = maxAudioBytes(one);
    expect(await codeOf(() => lockRecording(new Uint8Array(max + 1), one, sheikhKey, student, SURAH_LIST))).toBe("TOO_LARGE");
    const locked = await lockRecording(new Uint8Array(max), one, sheikhKey, student, SURAH_LIST);
    expect(locked.envelope.length).toBe(MAX_ENVELOPE_BYTES);
  }, 60_000);

  it("the automatic stop leaves room for the longest description", () => {
    const longest = info({ surah: 114, fromAyah: 999999, toAyah: 999999, mimeType: `audio/${"x".repeat(40)};${"y".repeat(80)}` });
    expect(RECORDING_STOP_BYTES).toBeLessThanOrEqual(maxAudioBytes(longest));
  });

  it("empty audio, a missing audio type, or a selection outside the list is refused", async () => {
    expect(await codeOf(() => lockRecording(new Uint8Array(0), info(), sheikhKey, student, SURAH_LIST))).toBe("EMPTY");
    expect(await codeOf(() => lockRecording(new Uint8Array(10), info({ mimeType: "" }), sheikhKey, student, SURAH_LIST))).toBe("NO_AUDIO_TYPE");
    expect(await codeOf(() => lockRecording(new Uint8Array(10), info({ surah: 2 }), sheikhKey, student, SURAH_LIST))).toBe("BAD_SURAH");
    expect(await codeOf(() => lockRecording(new Uint8Array(10), info({ toAyah: 5 }), sheikhKey, student, SURAH_LIST))).toBe("BAD_AYAH");
  });
});

describe("uploading", () => {
  it("the request carries the four contract headers only, and the envelope as its body", async () => {
    const locked = await lockRecording(new Uint8Array(500), info(), sheikhKey, student, SURAH_LIST);
    const net = fakeFetch(() => json(200, { ok: true }));
    expect(await uploadEnvelope(net.fn, UPLOAD_PATH, student, locked)).toEqual({ ok: true });
    expect(net.calls).toHaveLength(1);
    const { url, init } = net.calls[0];
    expect(url).toBe("../istiqbal.php?action=upload");
    expect(init).toMatchObject({ method: "POST", cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" });
    expect(init.headers).toEqual({
      [HEADER_STUDENT]: STUDENT_ID,
      [HEADER_SEAL]: student.seal,
      [HEADER_UPLOAD]: locked.uploadId,
      "Content-Type": UPLOAD_CONTENT_TYPE,
    });
    expect(init.body).toBe(locked.envelope);
    expect(JSON.stringify({ url, headers: init.headers }).includes(resultsSecret)).toBe(false);
  });

  it("an envelope over the limit is refused before any request", async () => {
    const net = fakeFetch(() => json(200, { ok: true }));
    const result = await uploadEnvelope(net.fn, UPLOAD_PATH, student, { envelope: new Uint8Array(MAX_ENVELOPE_BYTES + 1), uploadId: "u_x" });
    expect(result).toEqual({ ok: false, code: "TOO_LARGE", retry: false });
    expect(net.calls).toHaveLength(0);
  });

  it("every contract code is reported as itself, and only passing failures offer a retry", async () => {
    const locked = await lockRecording(new Uint8Array(10), info(), sheikhKey, student, SURAH_LIST);
    const retryable = new Set(["SERVER_ERROR", "STORAGE_FULL", "TRUNCATED"]);
    for (const [code, status] of Object.entries(ERROR_STATUS)) {
      const net = fakeFetch(() => json(status, { ok: false, error: code }));
      expect(await uploadEnvelope(net.fn, UPLOAD_PATH, student, locked)).toEqual({ ok: false, code, retry: retryable.has(code) });
    }
  });

  it("no network, an unreadable reply, or an unknown code is reported, and offers a retry", async () => {
    const locked = await lockRecording(new Uint8Array(10), info(), sheikhKey, student, SURAH_LIST);
    const offline = fakeFetch(() => {
      throw new TypeError("network down (test)");
    });
    expect(await uploadEnvelope(offline.fn, UPLOAD_PATH, student, locked)).toEqual({ ok: false, code: "NETWORK", retry: true });
    const html = fakeFetch(() => new Response("<html>bad gateway</html>", { status: 502 }));
    expect(await uploadEnvelope(html.fn, UPLOAD_PATH, student, locked)).toEqual({ ok: false, code: "UNKNOWN", retry: true });
    const odd = fakeFetch(() => json(400, { ok: false, error: "toString" }));
    expect(await uploadEnvelope(odd.fn, UPLOAD_PATH, student, locked)).toEqual({ ok: false, code: "UNKNOWN", retry: true });
    const half = fakeFetch(() => json(200, { ok: false }));
    expect(await uploadEnvelope(half.fn, UPLOAD_PATH, student, locked)).toEqual({ ok: false, code: "UNKNOWN", retry: true });
  });
});

describe("dates inside the Arabic line, and the preferred recording type", () => {
  const LRI = "⁦";
  const PDI = "⁩";

  it("isolates the review date left-to-right without changing it", () => {
    const content = {
      v: 1,
      builtAt: "2026-11-18T13:35:33Z",
      dropped: 0,
      items: [{ surah: 1, ayah: 1, reviewedAt: "2026-11-18", note: null, noteCut: false, marks: [] }],
    };
    const [view] = resultViews(content, []);
    expect(view.title.endsWith(`${LRI}2026-11-18${PDI}`)).toBe(true);
  });

  it("ltr wraps the text and keeps it as it was", () => {
    expect(ltr("2026-11-18T13:35:33Z")).toBe(`${LRI}2026-11-18T13:35:33Z${PDI}`);
  });

  it("prefers webm/opus when the browser supports everything", () => {
    expect(pickAudioType(() => true)).toBe("audio/webm;codecs=opus");
  });

  it("falls back to mp4 when it is the only supported type, as on iPhone", () => {
    expect(pickAudioType((type) => type === "audio/mp4")).toBe("audio/mp4");
  });

  it("leaves the choice to the browser when nothing is supported", () => {
    expect(pickAudioType(() => false)).toBeUndefined();
  });

  it("leaves the choice to the browser when isTypeSupported is missing", () => {
    expect(pickAudioType(undefined)).toBeUndefined();
  });
});

describe("the consent box and the owner question", () => {
  it("no consent: neither granted nor minor, whatever the answer", () => {
    expect(consentFromChoice(false, null)).toEqual({ textVersion: 1, granted: false, minor: false });
    expect(consentFromChoice(false, "saghir")).toEqual({ textVersion: 1, granted: false, minor: false });
  });

  it("consent with the owner's answer: adult is the owner, minor is the guardian's", () => {
    expect(consentFromChoice(true, "baligh")).toEqual({ textVersion: 1, granted: true, minor: false });
    expect(consentFromChoice(true, "saghir")).toEqual({ textVersion: 1, granted: true, minor: true });
  });

  it("consent without an answer is not sent", () => {
    expect(() => consentFromChoice(true, null)).toThrow(expect.objectContaining({ code: "OWNER_REQUIRED" }));
    expect(messageFor("OWNER_REQUIRED")).not.toBe(MESSAGES.UNKNOWN);
  });
});

describe("messages", () => {
  it("every contract code and every page code has its own Arabic message", () => {
    const pageCodes = ["BAD_LINK", "NO_LINK", "SURAH_UNAVAILABLE", "SAVE_FAILED", "FORGET_FAILED", "KEY_UNAVAILABLE", "KEY_BAD", "KEY_MISMATCH", "BAD_SURAH", "BAD_AYAH", "ONE_AYAH", "EMPTY", "NO_AUDIO_TYPE", "TOO_LARGE"];
    const others = ["SENT", "INSECURE", "NO_MIC", "STOPPED_AT_LIMIT", "NETWORK", "UNKNOWN"];
    for (const code of [...Object.keys(ERROR_STATUS), ...pageCodes, ...others]) {
      expect(Object.prototype.hasOwnProperty.call(MESSAGES, code), code).toBe(true);
      expect(MESSAGES[code], code).toMatch(/[؀-ۿ]/);
    }
    expect(messageFor("not a code")).toBe(MESSAGES.UNKNOWN);
    expect(messageFor("toString")).toBe(MESSAGES.UNKNOWN);
  });

  it("the size limit in the message is the shared one", () => {
    expect(MESSAGES.TOO_LARGE.includes(String(MAX_ENVELOPE_BYTES / MEBIBYTE))).toBe(true);
  });
});
