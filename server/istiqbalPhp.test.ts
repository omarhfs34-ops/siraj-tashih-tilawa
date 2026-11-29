import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import {
  ACTION_METHODS,
  ACTION_PARAM,
  ENDPOINT_FILE,
  ENVELOPE_FILE_SUFFIX,
  ENVELOPE_OVERHEAD_BYTES,
  ERROR_STATUS,
  HEADER_SEAL,
  HEADER_SHEIKH,
  HEADER_STUDENT,
  HEADER_RESULTS,
  HEADER_UPLOAD,
  LEFTOVER_MAX_AGE_SECONDS,
  MAX_ENVELOPE_BYTES,
  MAX_PENDING_PER_STUDENT,
  MAX_RECORDING_BYTES,
  MAX_RESULT_FILES,
  MAX_REVOKED_LIST_BYTES,
  MAX_TOTAL_BYTES,
  META_FILE_SUFFIX,
  MIN_ENVELOPE_BYTES,
  NAME_PARAM,
  PART_FILE_SUFFIX,
  RESULTS_FILE_BYTES,
  RESULTS_FILE_SUFFIX,
  RESULTS_MAGIC,
  RESULTS_NAME_PATTERN,
  RESULTS_VERSION,
  REVOKED_LIST_VERSION,
  STORED_NAME_PATTERN,
  STORED_NAME_RANDOM_BYTES,
  UPLOAD_CONTENT_TYPE,
} from "../shared/istiqbalConst";
import { LINK_VERSION, SEAL_CONTEXT, SEAL_PATTERN, SECRET_PATTERN, STUDENT_ID_PATTERN } from "../shared/rabitKhassConst";
import {
  AES_GCM_IV_BYTES,
  AES_GCM_TAG_BITS,
  BINDING_ID_PATTERN,
  ENVELOPE_MAGIC,
  ENVELOPE_VERSION,
  RSA_MODULUS_BITS,
} from "../shared/tashfirConst";
import { REPO_ROOT } from "./hifzKhass";

// هذا الاختبار يقرأ نص ملف PHP ولا يشغّله: PHP غير موجود هنا.
// يثبت أن ما كُتب فيه من ثوابت يساوي الثوابت المشتركة، حتى لا يفترق الملفان
const phpFile = path.join(REPO_ROOT, "istidafa", ENDPOINT_FILE);
const php = fs.readFileSync(phpFile, "utf8");
const contract = fs.readFileSync(path.join(REPO_ROOT, "AQD_ISTIQBAL.md"), "utf8");

function phpConst(name: string): string {
  const matches = php.match(new RegExp(`^const ${name} = .+;$`, "gm")) ?? [];
  expect(matches, `const ${name} must be defined exactly once, on one line`).toHaveLength(1);
  return matches[0].slice(`const ${name} = `.length, -1);
}

function phpString(name: string): string {
  const value = phpConst(name);
  expect(value, `${name} must be a plain single-quoted string`).toMatch(/^'[^'\\]*'$/);
  return value.slice(1, -1);
}

function phpInt(name: string): number {
  const value = phpConst(name);
  expect(value, `${name} must be a plain integer, not an expression`).toMatch(/^[0-9]+$/);
  return Number(value);
}

// النمط في PHP: /…/D. والراية D تجعل علامة النهاية كما هي في جافاسكربت
function phpPattern(name: string): string {
  const value = phpString(name);
  expect(value.startsWith("/") && value.endsWith("/D"), `${name} must be delimited by / and end with the D flag`).toBe(true);
  return value.slice(1, -2);
}

function phpMap(name: string): Record<string, string> {
  const match = php.match(new RegExp(`^const ${name} = \\[\\n([\\s\\S]*?)\\n\\];$`, "m"));
  expect(match, `const ${name} must be a map written one entry per line`).not.toBeNull();
  const map: Record<string, string> = {};
  for (const line of match![1].split("\n")) {
    const entry = line.match(/^\s+'([A-Za-z_]+)' => (.+),$/);
    expect(entry, `unreadable entry in ${name}: ${line}`).not.toBeNull();
    expect(Object.prototype.hasOwnProperty.call(map, entry![1]), `duplicate key in ${name}: ${entry![1]}`).toBe(false);
    map[entry![1]] = entry![2];
  }
  return map;
}

describe("the PHP file against the shared constants", () => {
  it("the file is named as the endpoint", () => {
    expect(path.basename(phpFile)).toBe(ENDPOINT_FILE);
    expect(php.startsWith("<?php\n")).toBe(true);
  });

  it("the envelope magic and version are the shared ones", () => {
    expect(phpString("ENVELOPE_MAGIC")).toBe(ENVELOPE_MAGIC);
    expect(phpInt("ENVELOPE_VERSION")).toBe(ENVELOPE_VERSION);
  });

  it("the three limits are the shared ones", () => {
    expect(phpInt("MAX_ENVELOPE_BYTES")).toBe(MAX_ENVELOPE_BYTES);
    expect(phpInt("MAX_PENDING_PER_STUDENT")).toBe(MAX_PENDING_PER_STUDENT);
    expect(phpInt("MAX_TOTAL_BYTES")).toBe(MAX_TOTAL_BYTES);
  });

  it("the smallest envelope is the shared one, and follows from the envelope layout", () => {
    expect(phpInt("MIN_ENVELOPE_BYTES")).toBe(MIN_ENVELOPE_BYTES);
    const layout = new TextEncoder().encode(ENVELOPE_MAGIC).length + 1 + RSA_MODULUS_BITS / 8 + AES_GCM_IV_BYTES + AES_GCM_TAG_BITS / 8;
    expect(MIN_ENVELOPE_BYTES).toBe(layout);
    expect(ENVELOPE_OVERHEAD_BYTES).toBe(layout);
    expect(MAX_RECORDING_BYTES).toBe(MAX_ENVELOPE_BYTES - layout);
  });

  it("the results file constants are the shared ones", () => {
    expect(phpString("RESULTS_MAGIC")).toBe(RESULTS_MAGIC);
    expect(phpInt("RESULTS_VERSION")).toBe(RESULTS_VERSION);
    expect(phpInt("RESULTS_FILE_BYTES")).toBe(RESULTS_FILE_BYTES);
    expect(phpInt("MAX_RESULT_FILES")).toBe(MAX_RESULT_FILES);
    expect(phpPattern("RESULTS_NAME_PATTERN")).toBe(RESULTS_NAME_PATTERN.source);
    expect(RESULTS_NAME_PATTERN.flags).toBe("");
    expect(phpString("RESULTS_FILE_SUFFIX")).toBe(RESULTS_FILE_SUFFIX);
    expect(phpString("HEADER_RESULTS")).toBe(HEADER_RESULTS);
  });

  // فحوص نصية: القراءة قبل فحص سرّ الشيخ، والرفع والمسح بعده، والرفع تحت القفل
  it("results_get comes before the sheikh check, and results_put runs under the lock", () => {
    const entry = php.slice(php.indexOf("// ---- المدخل ----"));
    expect(entry.indexOf("handle_results_get();")).toBeGreaterThan(-1);
    expect(entry.indexOf("handle_results_get();")).toBeLessThan(entry.indexOf("require_sheikh();"));
    expect(entry.indexOf("handle_results_put();")).toBeGreaterThan(entry.indexOf("require_sheikh();"));
    expect(entry.indexOf("handle_results_delete();")).toBeGreaterThan(entry.indexOf("require_sheikh();"));
    const start = php.indexOf("function handle_results_put(");
    const put = php.slice(start, php.indexOf("\n}\n", start));
    expect(put.indexOf("flock($lock, LOCK_EX)")).toBeGreaterThan(-1);
    expect(put.indexOf("flock($lock, LOCK_EX)")).toBeLessThan(put.indexOf("result_file_count()"));
    expect(put.includes("strlen($body) !== RESULTS_FILE_BYTES")).toBe(true);
  });

  it("the revoked list constants are the shared ones", () => {
    expect(phpInt("REVOKED_LIST_VERSION")).toBe(REVOKED_LIST_VERSION);
    expect(phpInt("MAX_REVOKED_LIST_BYTES")).toBe(MAX_REVOKED_LIST_BYTES);
  });

  // فحوص نصية للمرحلة 8: تثبت أن الترتيب مكتوب في الملف، لا أنه يعمل. التشغيل في المرحلة 8
  it("the revoked list is checked in results_get and put under the lock after the sheikh check", () => {
    const between = (from: string, to: string) => {
      const start = php.indexOf(from);
      const end = php.indexOf(to, start);
      expect(start, from).toBeGreaterThan(-1);
      expect(end, to).toBeGreaterThan(start);
      return php.slice(start, end);
    };

    const get = between("function handle_results_get(", "\n}\n");
    const order = ["results_name_header()", "fail('NO_REVOKED_LIST')", "$revokedList['resultsNames']", "fail('REVOKED')", "fail('NOT_FOUND')"];
    for (let i = 1; i < order.length; i++) {
      expect(get.indexOf(order[i - 1]), order[i - 1]).toBeGreaterThan(-1);
      expect(get.indexOf(order[i - 1]), `${order[i - 1]} before ${order[i]}`).toBeLessThan(get.indexOf(order[i]));
    }

    const entry = php.slice(php.indexOf("// ---- المدخل ----"));
    expect(entry.indexOf("handle_revoked_put();")).toBeGreaterThan(entry.indexOf("require_sheikh();"));

    const put = between("function handle_revoked_put(", "\n}\n");
    expect(put.indexOf("fail('BAD_REVOKED_LIST')")).toBeLessThan(put.indexOf("flock($lock, LOCK_EX)"));
    expect(put.indexOf("flock($lock, LOCK_EX)")).toBeLessThan(put.indexOf("remove_quietly(REVOKED_FILE . PART_FILE_SUFFIX);"));
    expect(put.indexOf("remove_quietly(REVOKED_FILE . PART_FILE_SUFFIX);")).toBeLessThan(put.indexOf("write_whole(REVOKED_FILE, $body);"));
    expect(put.includes("stream_get_contents($input, MAX_REVOKED_LIST_BYTES + 1)")).toBe(true);

    const parse = between("function parse_revoked_list(", "\n}\n");
    expect(parse.includes("$keys !== ['ids', 'resultsNames', 'version']")).toBe(true);
    expect(parse.includes("$data['version'] !== REVOKED_LIST_VERSION")).toBe(true);
    expect(parse.includes("revoked_entries($data['ids'], ID_PATTERN)")).toBe(true);
    expect(parse.includes("revoked_entries($data['resultsNames'], RESULTS_NAME_PATTERN)")).toBe(true);
    const entries = between("function revoked_entries(", "\n}\n");
    expect(entries.includes("array_values($values) !== $values")).toBe(true);
    expect(entries.includes("isset($seen[$value])")).toBe(true);
    const read = between("function read_revoked_list(", "\n}\n");
    expect(read.includes("throw new RuntimeException(")).toBe(true);
  });

  it("each limit is written once, so no second copy can drift", () => {
    for (const value of [MAX_ENVELOPE_BYTES, MAX_TOTAL_BYTES, MIN_ENVELOPE_BYTES, RESULTS_FILE_BYTES, MAX_REVOKED_LIST_BYTES]) {
      expect(php.split(String(value)).length - 1, `the literal ${value}`).toBe(1);
    }
  });

  it("the seal text is the documented one", () => {
    expect(phpString("SEAL_CONTEXT")).toBe(SEAL_CONTEXT);
    expect(phpInt("LINK_VERSION")).toBe(LINK_VERSION);
    expect(php.includes(`$message = SEAL_CONTEXT . "\\n" . LINK_VERSION . "\\n" . $studentId;`)).toBe(true);
    expect(php.includes("hash_hmac('sha256', $message, $sealSecret, true)")).toBe(true);
    expect(php.includes("rtrim(strtr(base64_encode($mac), '+/', '-_'), '=')")).toBe(true);
    expect(php.includes("hash_equals(seal_of(read_secret(SEAL_SECRET_FILE), $studentId), $seal)")).toBe(true);
    expect(php.includes("hash_equals(read_secret(SHEIKH_SECRET_FILE), $presented)")).toBe(true);
  });

  it("the patterns are the shared ones", () => {
    expect(phpPattern("ID_PATTERN")).toBe(BINDING_ID_PATTERN.source);
    expect(phpPattern("ID_PATTERN")).toBe(STUDENT_ID_PATTERN.source);
    expect(phpPattern("SECRET_PATTERN")).toBe(SECRET_PATTERN.source);
    expect(phpPattern("SEAL_PATTERN")).toBe(SEAL_PATTERN.source);
    expect(phpPattern("STORED_NAME_PATTERN")).toBe(STORED_NAME_PATTERN.source);
    expect(phpInt("STORED_NAME_RANDOM_BYTES")).toBe(STORED_NAME_RANDOM_BYTES);
    for (const pattern of [BINDING_ID_PATTERN, SECRET_PATTERN, SEAL_PATTERN, STORED_NAME_PATTERN]) {
      expect(pattern.flags).toBe("");
    }
  });

  it("the requests, their methods and their parameters are the shared ones", () => {
    expect(phpString("ACTION_PARAM")).toBe(ACTION_PARAM);
    expect(phpString("NAME_PARAM")).toBe(NAME_PARAM);
    const methods = phpMap("ACTION_METHODS");
    const expected: Record<string, string> = {};
    for (const [action, method] of Object.entries(ACTION_METHODS)) expected[action] = `'${method}'`;
    expect(methods).toEqual(expected);
    for (const action of Object.keys(ACTION_METHODS)) {
      expect(php.includes(`if ($action === '${action}') {`), `dispatch of ${action}`).toBe(true);
    }
  });

  it("the headers, content type and file suffixes are the shared ones", () => {
    expect(phpString("HEADER_STUDENT")).toBe(HEADER_STUDENT);
    expect(phpString("HEADER_SEAL")).toBe(HEADER_SEAL);
    expect(phpString("HEADER_UPLOAD")).toBe(HEADER_UPLOAD);
    expect(phpString("HEADER_SHEIKH")).toBe(HEADER_SHEIKH);
    expect(phpString("UPLOAD_CONTENT_TYPE")).toBe(UPLOAD_CONTENT_TYPE);
    expect(phpString("ENVELOPE_FILE_SUFFIX")).toBe(ENVELOPE_FILE_SUFFIX);
    expect(phpString("META_FILE_SUFFIX")).toBe(META_FILE_SUFFIX);
    expect(phpString("PART_FILE_SUFFIX")).toBe(PART_FILE_SUFFIX);
  });

  it("the error codes and their statuses are the shared ones, and each is used", () => {
    const statuses = phpMap("ERROR_STATUS");
    const expected: Record<string, string> = {};
    for (const [code, status] of Object.entries(ERROR_STATUS)) expected[code] = String(status);
    expect(statuses).toEqual(expected);

    const used = new Set(Array.from(php.matchAll(/fail\('([A-Z_]+)'\)/g), (match) => match[1]));
    expect(Array.from(used).sort()).toEqual(Object.keys(ERROR_STATUS).sort());
  });

  it("the leftover age is the shared one", () => {
    expect(phpInt("LEFTOVER_MAX_AGE_SECONDS")).toBe(LEFTOVER_MAX_AGE_SECONDS);
    expect(LEFTOVER_MAX_AGE_SECONDS).toBe(60 * 60);
  });

  // فحوص نصية: تثبت أن الإصلاحات مكتوبة في الملف، لا أنها تعمل. التشغيل في المرحلة 8
  it("the failure fixes are written in the file", () => {
    const between = (from: string, to: string) => {
      const start = php.indexOf(from);
      const end = php.indexOf(to, start);
      expect(start, from).toBeGreaterThan(-1);
      expect(end, to).toBeGreaterThan(start);
      return php.slice(start, end);
    };

    // الكتابة: المؤقت يُمسح عند الفشل
    const writeWhole = between("function write_whole(", "\n}\n");
    expect(writeWhole.includes("remove_quietly($part);")).toBe(true);

    // الحفظ: الغلاف يُمسح إن فشل ملف الوصف
    const upload = between("function handle_upload(", "\n}\n");
    expect(upload.includes("remove_quietly($envelopeFile);")).toBe(true);

    // المقروء يقارن بالمعلن، بعد قراءة الجسم وقبل فحص العلامة
    const lengthCheck = upload.indexOf("strlen($body) !== (int) $declared");
    expect(lengthCheck).toBeGreaterThan(upload.indexOf("stream_get_contents("));
    expect(lengthCheck).toBeLessThan(upload.indexOf("fail('BAD_MAGIC')"));

    // قائمة الملغَين: بعد الختم وقبل الإلغاء
    const noList = upload.indexOf("fail('NO_REVOKED_LIST')");
    expect(noList).toBeGreaterThan(upload.indexOf("fail('FORBIDDEN')"));
    expect(noList).toBeLessThan(upload.indexOf("fail('REVOKED')"));
    expect(upload.includes("$revokedList = read_revoked_list();")).toBe(true);

    // البقايا: تحت القفل، وقبل العدّ
    const leftovers = upload.indexOf("remove_leftovers();");
    expect(leftovers).toBeGreaterThan(upload.indexOf("flock($lock, LOCK_EX)"));
    expect(leftovers).toBeLessThan(upload.indexOf("read_entries()"));
    expect(php.includes("$now - filemtime($path) > LEFTOVER_MAX_AGE_SECONDS")).toBe(true);

    // المسح: الغلاف قبل وصفه
    const del = between("function handle_delete(", "\n}\n");
    expect(del.indexOf("unlink($envelope);")).toBeGreaterThan(-1);
    expect(del.indexOf("unlink($envelope);")).toBeLessThan(del.indexOf("unlink($meta);"));
  });

  it("the file says of itself that it was never run", () => {
    expect(php.includes("لم يُشغَّل قط")).toBe(true);
  });
});

describe("the contract document against the shared constants", () => {
  it("its error table lists every code with its status, and no other", () => {
    const rows = Array.from(contract.matchAll(/^\| `([A-Z_]+)` \| ([0-9]{3}) \|/gm), (match) => [match[1], Number(match[2])]);
    expect(Object.fromEntries(rows)).toEqual(ERROR_STATUS);
    expect(rows).toHaveLength(Object.keys(ERROR_STATUS).length);
  });

  it("its request table lists every request with its method", () => {
    const rows = Array.from(contract.matchAll(/^\| `([a-z_]+)` \| `(GET|POST)` \|/gm), (match) => [match[1], match[2]]);
    expect(Object.fromEntries(rows)).toEqual(ACTION_METHODS);
    expect(rows).toHaveLength(Object.keys(ACTION_METHODS).length);
  });

  it("it names the endpoint, the headers and the limits by their shared names", () => {
    expect(contract.includes(`/${ENDPOINT_FILE}?${ACTION_PARAM}=`)).toBe(true);
    for (const text of [HEADER_STUDENT, HEADER_SEAL, HEADER_UPLOAD, HEADER_SHEIKH, HEADER_RESULTS, UPLOAD_CONTENT_TYPE, String(RESULTS_FILE_BYTES)]) {
      expect(contract.includes(text), text).toBe(true);
    }
    for (const name of [
      "MAX_ENVELOPE_BYTES",
      "MAX_PENDING_PER_STUDENT",
      "MAX_TOTAL_BYTES",
      "MIN_ENVELOPE_BYTES",
      "MAX_RECORDING_BYTES",
      "RESULTS_FILE_BYTES",
      "MAX_RESULT_FILES",
      "RESULTS_NAME_PATTERN",
      "RESULTS_MAGIC",
      "MAX_REVOKED_LIST_BYTES",
      "REVOKED_LIST_VERSION",
    ]) {
      expect(contract.includes(name), name).toBe(true);
    }
  });
});
