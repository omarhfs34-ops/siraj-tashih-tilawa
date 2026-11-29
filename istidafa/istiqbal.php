<?php
// ملف الاستقبال للاستضافة: يستقبل أغلفة الطلاب المشفّرة، ويعرضها للشيخ ويسلّمها له ويمسحها.
// يتبع العقد AQD_ISTIQBAL.md حرفًا بحرف، وأرقام الفحوص في التعليقات هي أرقام القسم ٦ منه.
//
// تنبيه: هذا الملف لم يُشغَّل قط. كُتب و PHP غير موجود على حاسوب الشيخ.
// الذي يثبته الاختبار server/istiqbalPhp.test.ts هو أن ثوابته تساوي الثوابت المشتركة، لا أنه يعمل.
// أول تشغيل له يكون في المرحلة 8، ويُختبر يومها على العقد نفسه.
//
// لا يملك هذا الملف المفتاح الخاص، فلا يقدر على فك غلاف. يحفظ الغلاف كما وصل.

declare(strict_types=1);

// ---- الثوابت: كل قيمة هنا يجب أن تساوي نظيرتها في shared/istiqbalConst.ts و shared/tashfirConst.ts و shared/rabitKhassConst.ts ----

const ENVELOPE_MAGIC = 'SRJE';
const ENVELOPE_VERSION = 1;
const MIN_ENVELOPE_BYTES = 417;

const MAX_ENVELOPE_BYTES = 10485760;
const MAX_PENDING_PER_STUDENT = 20;
const MAX_TOTAL_BYTES = 524288000;

// البقايا: ملفات .part، والأغلفة التي ليس لها ملف وصف. تُمسح عند كل رفع إن مضى عليها أكثر من هذا
const LEFTOVER_MAX_AGE_SECONDS = 3600;

const SEAL_CONTEXT = 'siraj-tasmee3-seal';
const LINK_VERSION = 1;

// D في آخر النمط: علامة النهاية لا تقبل سطرًا جديدًا بعدها، كما في جافاسكربت
const ID_PATTERN = '/^[A-Za-z0-9_-]{1,64}$/D';
const SECRET_PATTERN = '/^[A-Za-z0-9_-]{43}$/D';
const SEAL_PATTERN = '/^[A-Za-z0-9_-]{43}$/D';
const STORED_NAME_PATTERN = '/^[0-9a-f]{32}$/D';
const STORED_NAME_RANDOM_BYTES = 16;

const ACTION_PARAM = 'action';
const NAME_PARAM = 'name';
const ACTION_METHODS = [
    'upload' => 'POST',
    'list' => 'GET',
    'fetch' => 'GET',
    'delete' => 'POST',
    'results_put' => 'POST',
    'results_get' => 'GET',
    'results_delete' => 'POST',
    'revoked_put' => 'POST',
];

const HEADER_STUDENT = 'X-Siraj-Student';
const HEADER_SEAL = 'X-Siraj-Seal';
const HEADER_UPLOAD = 'X-Siraj-Upload';
const HEADER_SHEIKH = 'X-Siraj-Sheikh';
const HEADER_RESULTS = 'X-Siraj-Results';
const UPLOAD_CONTENT_TYPE = 'application/octet-stream';

const ENVELOPE_FILE_SUFFIX = '.srje';
const META_FILE_SUFFIX = '.json';
const PART_FILE_SUFFIX = '.part';

// ملف النتائج (المرحلة 6): كل ملف بهذا الطول بالضبط، محشوًّا
const RESULTS_NAME_PATTERN = '/^[0-9a-f]{64}$/D';
const RESULTS_FILE_SUFFIX = '.srjn';
const RESULTS_MAGIC = 'SRJN';
const RESULTS_VERSION = 1;
const RESULTS_FILE_BYTES = 65536;
const MAX_RESULT_FILES = 1000;

// قائمة الملغَين (المرحلة 8): كائن له إصدار، فيه المعرّفات وأسماء ملفات النتائج
const REVOKED_LIST_VERSION = 1;
const MAX_REVOKED_LIST_BYTES = 262144;

const ERROR_STATUS = [
    'BAD_REQUEST' => 400,
    'BAD_UPLOAD_ID' => 400,
    'BAD_NAME' => 400,
    'TRUNCATED' => 400,
    'BAD_MAGIC' => 400,
    'BAD_VERSION' => 400,
    'BAD_REVOKED_LIST' => 400,
    'FORBIDDEN' => 403,
    'REVOKED' => 403,
    'NOT_FOUND' => 404,
    'METHOD_NOT_ALLOWED' => 405,
    'TOO_LARGE' => 413,
    'TOO_MANY_PENDING' => 429,
    'SERVER_ERROR' => 500,
    'NO_REVOKED_LIST' => 503,
    'STORAGE_FULL' => 507,
];

// ---- الإعداد: مجلد خاص خارج المجلد العام للموقع. مكانه يُحدَّد في المرحلة 8 بحسب الاستضافة ----

const PRIVATE_DIR = __DIR__ . '/../siraj_khass';
const SEAL_SECRET_FILE = PRIVATE_DIR . '/khatm_secret.txt';
const SHEIKH_SECRET_FILE = PRIVATE_DIR . '/sheikh_secret.txt';
const REVOKED_FILE = PRIVATE_DIR . '/mulghun.json';
const DATA_DIR = PRIVATE_DIR . '/wasil';
const RESULTS_DIR = PRIVATE_DIR . '/natija';
const LOCK_FILE = PRIVATE_DIR . '/qufl.lock';

// ---- الأخطاء: لا تفصيل في الرد. التفصيل في سجل الخادم وحده ----

ini_set('display_errors', '0');

set_error_handler(function (int $severity, string $message, string $file, int $line): bool {
    throw new ErrorException($message, 0, $severity, $file, $line);
});

set_exception_handler(function (Throwable $error): void {
    error_log('istiqbal: ' . $error->getMessage());
    fail('SERVER_ERROR');
});

// ---- الردود ----

function send_common_headers(): void
{
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
}

function send_json(int $status, array $body): void
{
    if (!headers_sent()) {
        http_response_code($status);
        send_common_headers();
        header('Content-Type: application/json; charset=utf-8');
    }
    echo json_encode($body);
    exit;
}

function fail(string $code): void
{
    send_json(ERROR_STATUS[$code], ['ok' => false, 'error' => $code]);
}

// ---- قراءة الطلب ----

function request_header(string $name): ?string
{
    $key = 'HTTP_' . strtoupper(str_replace('-', '_', $name));
    $value = $_SERVER[$key] ?? null;
    return is_string($value) ? $value : null;
}

function query_param(string $name): ?string
{
    $value = $_GET[$name] ?? null;
    return is_string($value) ? $value : null;
}

// ---- الأسرار والختم ----

function read_secret(string $file): string
{
    $secret = trim(file_get_contents($file));
    if (preg_match(SECRET_PATTERN, $secret) !== 1) {
        throw new RuntimeException('a secret file does not have the expected shape');
    }
    return $secret;
}

// الختم: HMAC-SHA-256 بحروف سرّ الأختام كما هي، ثم base64url بلا حشو
function seal_of(string $sealSecret, string $studentId): string
{
    $message = SEAL_CONTEXT . "\n" . LINK_VERSION . "\n" . $studentId;
    $mac = hash_hmac('sha256', $message, $sealSecret, true);
    return rtrim(strtr(base64_encode($mac), '+/', '-_'), '=');
}

// قائمة الملغَين (المرحلة 8): كائن له إصدار، فيه المعرّفات وأسماء ملفات النتائج. الفحص نفسه في shared/mulghun.ts.
// كل مدخل نص على نمطه، والقائمة قائمة لا كائن، ولا تكرار
function revoked_entries($values, string $pattern): ?array
{
    if (!is_array($values) || array_values($values) !== $values) {
        return null;
    }
    $seen = [];
    foreach ($values as $value) {
        if (!is_string($value) || preg_match($pattern, $value) !== 1 || isset($seen[$value])) {
            return null;
        }
        $seen[$value] = true;
    }
    return $values;
}

// null إن لم تكن القائمة على الصيغة
function parse_revoked_list(string $text): ?array
{
    if (strlen($text) > MAX_REVOKED_LIST_BYTES) {
        return null;
    }
    $data = json_decode($text, true);
    if (!is_array($data)) {
        return null;
    }
    $keys = array_keys($data);
    sort($keys, SORT_STRING);
    if ($keys !== ['ids', 'resultsNames', 'version'] || $data['version'] !== REVOKED_LIST_VERSION) {
        return null;
    }
    $ids = revoked_entries($data['ids'], ID_PATTERN);
    $names = revoked_entries($data['resultsNames'], RESULTS_NAME_PATTERN);
    if ($ids === null || $names === null) {
        return null;
    }
    return ['ids' => $ids, 'resultsNames' => $names];
}

// القائمة كما رُفعت. null: لا ملف. وإن عُطب الملف رُمي خطأ فرُدّ SERVER_ERROR، فلا يُقبل شيء
function read_revoked_list(): ?array
{
    if (!is_plain_file(REVOKED_FILE)) {
        return null;
    }
    $list = parse_revoked_list(file_get_contents(REVOKED_FILE));
    if ($list === null) {
        throw new RuntimeException('the revoked list file is malformed');
    }
    return $list;
}

// ---- الملفات ----

// المسار يُبنى من اسم على النمط وحده
function stored_path(string $name, string $suffix): string
{
    if (preg_match(STORED_NAME_PATTERN, $name) !== 1) {
        throw new RuntimeException('stored name is outside the pattern');
    }
    return DATA_DIR . '/' . $name . $suffix;
}

function is_plain_file(string $file): bool
{
    return is_file($file) && !is_link($file);
}

// ما ينتظر: كل ملف وصف له غلاف بجواره
function read_entries(): array
{
    $entries = [];
    foreach (scandir(DATA_DIR) as $file) {
        if (substr($file, -strlen(META_FILE_SUFFIX)) !== META_FILE_SUFFIX) {
            continue;
        }
        $name = substr($file, 0, -strlen(META_FILE_SUFFIX));
        if (preg_match(STORED_NAME_PATTERN, $name) !== 1) {
            continue;
        }
        if (!is_plain_file(stored_path($name, ENVELOPE_FILE_SUFFIX))) {
            continue;
        }
        $meta = json_decode(file_get_contents(stored_path($name, META_FILE_SUFFIX)), true);
        if (
            !is_array($meta)
            || !is_string($meta['studentId'] ?? null) || preg_match(ID_PATTERN, $meta['studentId']) !== 1
            || !is_string($meta['uploadId'] ?? null) || preg_match(ID_PATTERN, $meta['uploadId']) !== 1
            || !is_int($meta['bytes'] ?? null) || $meta['bytes'] < 0
            || !is_string($meta['receivedAt'] ?? null)
        ) {
            throw new RuntimeException('a meta file is malformed');
        }
        $entries[] = [
            'name' => $name,
            'studentId' => $meta['studentId'],
            'uploadId' => $meta['uploadId'],
            'bytes' => $meta['bytes'],
            'receivedAt' => $meta['receivedAt'],
        ];
    }
    usort($entries, function (array $a, array $b): int {
        $byTime = strcmp($a['receivedAt'], $b['receivedAt']);
        return $byTime !== 0 ? $byTime : strcmp($a['name'], $b['name']);
    });
    return $entries;
}

// مجموع أطوال الأغلفة المحفوظة، دون ملفات الوصف
function total_envelope_bytes(): int
{
    $total = 0;
    foreach (scandir(DATA_DIR) as $file) {
        if (substr($file, -strlen(ENVELOPE_FILE_SUFFIX)) !== ENVELOPE_FILE_SUFFIX) {
            continue;
        }
        $name = substr($file, 0, -strlen(ENVELOPE_FILE_SUFFIX));
        if (preg_match(STORED_NAME_PATTERN, $name) !== 1) {
            continue;
        }
        $path = DATA_DIR . '/' . $file;
        if (is_plain_file($path)) {
            $total += filesize($path);
        }
    }
    return $total;
}

// يمسح ملفًّا إن وُجد، ولا يرمي: يُستعمل بعد عطل، فلا يحجب العطلَ الأصلي
function remove_quietly(string $file): void
{
    try {
        if (file_exists($file)) {
            unlink($file);
        }
    } catch (Throwable $error) {
        error_log('istiqbal: could not remove ' . basename($file) . ': ' . $error->getMessage());
    }
}

// يكتب في ملف مؤقت ثم يسمّيه باسمه، فلا يظهر ملف نصف مكتوب. x: يفشل إن وُجد الملف.
// وإن فشل بعد إنشاء المؤقت مُسح المؤقت
function write_whole(string $file, string $data): void
{
    $part = $file . PART_FILE_SUFFIX;
    $handle = fopen($part, 'xb');
    try {
        try {
            $written = fwrite($handle, $data);
        } finally {
            fclose($handle);
        }
        if ($written !== strlen($data)) {
            throw new RuntimeException('a file was not written whole');
        }
        chmod($part, 0600);
        rename($part, $file);
    } catch (Throwable $error) {
        remove_quietly($part);
        throw $error;
    }
}

// هل الملف من البقايا: ملف .part لغلاف أو وصف، أو غلاف ليس له ملف وصف
function is_leftover(string $file): bool
{
    if (substr($file, -strlen(PART_FILE_SUFFIX)) === PART_FILE_SUFFIX) {
        $base = substr($file, 0, -strlen(PART_FILE_SUFFIX));
        foreach ([ENVELOPE_FILE_SUFFIX, META_FILE_SUFFIX] as $suffix) {
            if (
                substr($base, -strlen($suffix)) === $suffix
                && preg_match(STORED_NAME_PATTERN, substr($base, 0, -strlen($suffix))) === 1
            ) {
                return true;
            }
        }
        return false;
    }
    if (substr($file, -strlen(ENVELOPE_FILE_SUFFIX)) === ENVELOPE_FILE_SUFFIX) {
        $name = substr($file, 0, -strlen(ENVELOPE_FILE_SUFFIX));
        return preg_match(STORED_NAME_PATTERN, $name) === 1 && !file_exists(stored_path($name, META_FILE_SUFFIX));
    }
    return false;
}

// يمسح البقايا التي مضى عليها أكثر من LEFTOVER_MAX_AGE_SECONDS. فشل المسح يُسجَّل ولا يمنع الرفع
function remove_leftovers(): void
{
    clearstatcache();
    $now = time();
    foreach (scandir(DATA_DIR) as $file) {
        if (!is_leftover($file)) {
            continue;
        }
        $path = DATA_DIR . '/' . $file;
        try {
            if (is_plain_file($path) && $now - filemtime($path) > LEFTOVER_MAX_AGE_SECONDS) {
                unlink($path);
            }
        } catch (Throwable $error) {
            error_log('istiqbal: could not remove leftover ' . $file . ': ' . $error->getMessage());
        }
    }
}

// ---- الطلبات ----

function handle_upload(): void
{
    // 4: المعرّف والختم
    $studentId = request_header(HEADER_STUDENT);
    $seal = request_header(HEADER_SEAL);
    if (
        $studentId === null || preg_match(ID_PATTERN, $studentId) !== 1
        || $seal === null || preg_match(SEAL_PATTERN, $seal) !== 1
        || !hash_equals(seal_of(read_secret(SEAL_SECRET_FILE), $studentId), $seal)
    ) {
        fail('FORBIDDEN');
    }

    // 5: قائمة الملغَين، بعد صحة الختم. إن غابت عن الاستضافة فلا يُقبل رفع
    $revokedList = read_revoked_list();
    if ($revokedList === null) {
        fail('NO_REVOKED_LIST');
    }

    // 6: الإلغاء
    if (in_array($studentId, $revokedList['ids'], true)) {
        fail('REVOKED');
    }

    // 7: معرّف الرفع
    $uploadId = request_header(HEADER_UPLOAD);
    if ($uploadId === null || preg_match(ID_PATTERN, $uploadId) !== 1) {
        fail('BAD_UPLOAD_ID');
    }

    // 8: نوع المحتوى
    if (($_SERVER['CONTENT_TYPE'] ?? null) !== UPLOAD_CONTENT_TYPE) {
        fail('BAD_REQUEST');
    }

    // 9: الطول المعلن، قبل قراءة الجسم. القيمة الفارغة تُعدّ غائبة
    $declared = $_SERVER['CONTENT_LENGTH'] ?? '';
    if ($declared !== '') {
        if (!is_string($declared) || preg_match('/^[0-9]+$/D', $declared) !== 1) {
            fail('BAD_REQUEST');
        }
        if ((int) $declared > MAX_ENVELOPE_BYTES) {
            fail('TOO_LARGE');
        }
    }

    // 10: الطول المقروء. يُقرأ بايت واحد فوق الحد ليُعرف التجاوز
    $input = fopen('php://input', 'rb');
    $body = stream_get_contents($input, MAX_ENVELOPE_BYTES + 1);
    fclose($input);
    if (strlen($body) > MAX_ENVELOPE_BYTES) {
        fail('TOO_LARGE');
    }

    // 11: المقروء غير المعلن: رفع انقطع، فلا يُحفظ جسم مبتور على أنه كامل
    if ($declared !== '' && strlen($body) !== (int) $declared) {
        fail('TRUNCATED');
    }

    // 12 إلى 15: العلامة والإصدار وأصغر طول
    $magicLength = strlen(ENVELOPE_MAGIC);
    if (strlen($body) < $magicLength + 1) {
        fail('TRUNCATED');
    }
    if (substr($body, 0, $magicLength) !== ENVELOPE_MAGIC) {
        fail('BAD_MAGIC');
    }
    if (ord($body[$magicLength]) !== ENVELOPE_VERSION) {
        fail('BAD_VERSION');
    }
    if (strlen($body) < MIN_ENVELOPE_BYTES) {
        fail('TRUNCATED');
    }

    // 16 إلى 19 تحت قفل واحد. القفل يُفك عند انتهاء الطلب
    $lock = fopen(LOCK_FILE, 'c');
    if (!flock($lock, LOCK_EX)) {
        throw new RuntimeException('the lock could not be taken');
    }

    // 16: بقايا ما انقطع، قبل العدّ
    remove_leftovers();

    // 17: ما ينتظر لهذا الطالب
    $pending = 0;
    foreach (read_entries() as $entry) {
        if ($entry['studentId'] === $studentId) {
            $pending++;
        }
    }
    if ($pending >= MAX_PENDING_PER_STUDENT) {
        fail('TOO_MANY_PENDING');
    }

    // 18: المجموع
    if (total_envelope_bytes() + strlen($body) > MAX_TOTAL_BYTES) {
        fail('STORAGE_FULL');
    }

    // 19: الاسم من الخادم وحده، عشوائيًّا. ثم الغلاف كما وصل، ثم وصفه
    do {
        $name = bin2hex(random_bytes(STORED_NAME_RANDOM_BYTES));
    } while (
        file_exists(stored_path($name, ENVELOPE_FILE_SUFFIX))
        || file_exists(stored_path($name, META_FILE_SUFFIX))
    );
    $meta = [
        'studentId' => $studentId,
        'uploadId' => $uploadId,
        'bytes' => strlen($body),
        'receivedAt' => gmdate('Y-m-d\TH:i:s\Z'),
    ];
    $envelopeFile = stored_path($name, ENVELOPE_FILE_SUFFIX);
    write_whole($envelopeFile, $body);
    try {
        write_whole(stored_path($name, META_FILE_SUFFIX), json_encode($meta) . "\n");
    } catch (Throwable $error) {
        // غلاف بلا وصف لا يراه الشيخ ويُحسب من المجموع، فيُمسح
        remove_quietly($envelopeFile);
        throw $error;
    }

    send_json(200, ['ok' => true]);
}

// 4 لطلبات الشيخ: السرّ. رؤوس الطالب لا تُقرأ هنا أصلًا
function require_sheikh(): void
{
    $presented = request_header(HEADER_SHEIKH);
    if (
        $presented === null || preg_match(SECRET_PATTERN, $presented) !== 1
        || !hash_equals(read_secret(SHEIKH_SECRET_FILE), $presented)
    ) {
        fail('FORBIDDEN');
    }
}

// 5 لطلبات الشيخ: الاسم على النمط، وإلا فلا يُبنى منه مسار
function stored_name_param(): string
{
    $name = query_param(NAME_PARAM);
    if ($name === null || preg_match(STORED_NAME_PATTERN, $name) !== 1) {
        fail('BAD_NAME');
    }
    return $name;
}

function handle_list(): void
{
    send_json(200, ['ok' => true, 'items' => read_entries()]);
}

function handle_fetch(): void
{
    $file = stored_path(stored_name_param(), ENVELOPE_FILE_SUFFIX);
    if (!is_plain_file($file)) {
        fail('NOT_FOUND');
    }
    http_response_code(200);
    send_common_headers();
    header('Content-Type: ' . UPLOAD_CONTENT_TYPE);
    header('Content-Length: ' . filesize($file));
    readfile($file);
    exit;
}

function handle_delete(): void
{
    $name = stored_name_param();
    $envelope = stored_path($name, ENVELOPE_FILE_SUFFIX);
    if (!is_plain_file($envelope)) {
        fail('NOT_FOUND');
    }
    // الغلاف أولًا: إن فشل بقي وصفه فبقي ظاهرًا للشيخ، ويعيد المسح. وصف بلا غلاف لا يُعرض ولا يُحسب
    unlink($envelope);
    $meta = stored_path($name, META_FILE_SUFFIX);
    if (file_exists($meta)) {
        unlink($meta);
    }
    send_json(200, ['ok' => true]);
}

// ---- ملف النتائج ----

// مسار ملف النتائج من اسم على النمط وحده
function results_path(string $name): string
{
    if (preg_match(RESULTS_NAME_PATTERN, $name) !== 1) {
        throw new RuntimeException('results name is outside the pattern');
    }
    return RESULTS_DIR . '/' . $name . RESULTS_FILE_SUFFIX;
}

// الاسم في رأس لا في العنوان، فلا يُكتب في سجلات الخادم
function results_name_header(): string
{
    $name = request_header(HEADER_RESULTS);
    if ($name === null || preg_match(RESULTS_NAME_PATTERN, $name) !== 1) {
        fail('BAD_NAME');
    }
    return $name;
}

function result_file_count(): int
{
    $count = 0;
    foreach (scandir(RESULTS_DIR) as $file) {
        if (substr($file, -strlen(RESULTS_FILE_SUFFIX)) !== RESULTS_FILE_SUFFIX) {
            continue;
        }
        if (preg_match(RESULTS_NAME_PATTERN, substr($file, 0, -strlen(RESULTS_FILE_SUFFIX))) !== 1) {
            continue;
        }
        if (is_plain_file(RESULTS_DIR . '/' . $file)) {
            $count++;
        }
    }
    return $count;
}

// بقايا ملفات النتائج: ملف .part مضى عليه أكثر من LEFTOVER_MAX_AGE_SECONDS
function remove_result_leftovers(): void
{
    clearstatcache();
    $now = time();
    $suffix = RESULTS_FILE_SUFFIX . PART_FILE_SUFFIX;
    foreach (scandir(RESULTS_DIR) as $file) {
        if (
            substr($file, -strlen($suffix)) !== $suffix
            || preg_match(RESULTS_NAME_PATTERN, substr($file, 0, -strlen($suffix))) !== 1
        ) {
            continue;
        }
        $path = RESULTS_DIR . '/' . $file;
        try {
            if (is_plain_file($path) && $now - filemtime($path) > LEFTOVER_MAX_AGE_SECONDS) {
                unlink($path);
            }
        } catch (Throwable $error) {
            error_log('istiqbal: could not remove leftover ' . $file . ': ' . $error->getMessage());
        }
    }
}

// لأي أحد بالاسم المشتق: الاسم لا يُخمَّن، والملف لا يُفك إلا بسرّ نتائج الطالب.
// والطالب الملغى يُرفض باسم ملفه في قائمة الملغَين (المرحلة 8)
function handle_results_get(): void
{
    // 4: الاسم
    $name = results_name_header();

    // 5: قائمة الملغَين
    $revokedList = read_revoked_list();
    if ($revokedList === null) {
        fail('NO_REVOKED_LIST');
    }

    // 6: الإلغاء
    if (in_array($name, $revokedList['resultsNames'], true)) {
        fail('REVOKED');
    }

    // 7: وجود الملف
    $file = results_path($name);
    if (!is_plain_file($file)) {
        fail('NOT_FOUND');
    }
    http_response_code(200);
    send_common_headers();
    header('Content-Type: ' . UPLOAD_CONTENT_TYPE);
    header('Content-Length: ' . filesize($file));
    readfile($file);
    exit;
}

// يحلّ محل ملف الطالب نفسه. السرّ فُحص قبله
function handle_results_put(): void
{
    // 5: الاسم
    $name = results_name_header();

    // 6: نوع المحتوى
    if (($_SERVER['CONTENT_TYPE'] ?? null) !== UPLOAD_CONTENT_TYPE) {
        fail('BAD_REQUEST');
    }

    // 7: الطول المعلن
    $declared = $_SERVER['CONTENT_LENGTH'] ?? '';
    if ($declared !== '') {
        if (!is_string($declared) || preg_match('/^[0-9]+$/D', $declared) !== 1) {
            fail('BAD_REQUEST');
        }
        if ((int) $declared > RESULTS_FILE_BYTES) {
            fail('TOO_LARGE');
        }
    }

    // 8 و9: الطول المقروء، ثم موافقته المعلن
    $input = fopen('php://input', 'rb');
    $body = stream_get_contents($input, RESULTS_FILE_BYTES + 1);
    fclose($input);
    if (strlen($body) > RESULTS_FILE_BYTES) {
        fail('TOO_LARGE');
    }
    if ($declared !== '' && strlen($body) !== (int) $declared) {
        fail('TRUNCATED');
    }

    // 10 إلى 13: العلامة والإصدار والطول الثابت
    $magicLength = strlen(RESULTS_MAGIC);
    if (strlen($body) < $magicLength + 1) {
        fail('TRUNCATED');
    }
    if (substr($body, 0, $magicLength) !== RESULTS_MAGIC) {
        fail('BAD_MAGIC');
    }
    if (ord($body[$magicLength]) !== RESULTS_VERSION) {
        fail('BAD_VERSION');
    }
    if (strlen($body) !== RESULTS_FILE_BYTES) {
        fail('TRUNCATED');
    }

    // 14 إلى 16 تحت القفل نفسه: البقايا، ثم حد العدد لملف جديد، ثم الحفظ مكان السابق
    $lock = fopen(LOCK_FILE, 'c');
    if (!flock($lock, LOCK_EX)) {
        throw new RuntimeException('the lock could not be taken');
    }
    remove_result_leftovers();
    $file = results_path($name);
    if (!is_plain_file($file) && result_file_count() >= MAX_RESULT_FILES) {
        fail('STORAGE_FULL');
    }
    write_whole($file, $body);
    send_json(200, ['ok' => true]);
}

function handle_results_delete(): void
{
    $file = results_path(results_name_header());
    if (!is_plain_file($file)) {
        fail('NOT_FOUND');
    }
    unlink($file);
    send_json(200, ['ok' => true]);
}

// قائمة الملغَين كاملة، تحلّ محل السابقة. السرّ فُحص قبله. تُحفظ كما وصلت بعد فحصها
function handle_revoked_put(): void
{
    // 5: نوع المحتوى
    if (($_SERVER['CONTENT_TYPE'] ?? null) !== UPLOAD_CONTENT_TYPE) {
        fail('BAD_REQUEST');
    }

    // 6: الطول المعلن
    $declared = $_SERVER['CONTENT_LENGTH'] ?? '';
    if ($declared !== '') {
        if (!is_string($declared) || preg_match('/^[0-9]+$/D', $declared) !== 1) {
            fail('BAD_REQUEST');
        }
        if ((int) $declared > MAX_REVOKED_LIST_BYTES) {
            fail('TOO_LARGE');
        }
    }

    // 7 و8: الطول المقروء، ثم موافقته المعلن
    $input = fopen('php://input', 'rb');
    $body = stream_get_contents($input, MAX_REVOKED_LIST_BYTES + 1);
    fclose($input);
    if (strlen($body) > MAX_REVOKED_LIST_BYTES) {
        fail('TOO_LARGE');
    }
    if ($declared !== '' && strlen($body) !== (int) $declared) {
        fail('TRUNCATED');
    }

    // 9: الصيغة. فإن رُفضت بقيت القائمة السابقة كما هي
    if (parse_revoked_list($body) === null) {
        fail('BAD_REVOKED_LIST');
    }

    // 10 تحت القفل: الحفظ مكان السابقة. والقفل يمنع كاتبًا ثانيًا، فمؤقتٌ قبله بقيةُ عطل، فيُمسح
    $lock = fopen(LOCK_FILE, 'c');
    if (!flock($lock, LOCK_EX)) {
        throw new RuntimeException('the lock could not be taken');
    }
    remove_quietly(REVOKED_FILE . PART_FILE_SUFFIX);
    write_whole(REVOKED_FILE, $body);
    send_json(200, ['ok' => true]);
}

// ---- المدخل ----

if (!is_dir(DATA_DIR)) {
    mkdir(DATA_DIR, 0700, true);
}
if (!is_dir(RESULTS_DIR)) {
    mkdir(RESULTS_DIR, 0700, true);
}

// 2: الطلب
$action = query_param(ACTION_PARAM);
if ($action === null || !array_key_exists($action, ACTION_METHODS)) {
    fail('BAD_REQUEST');
}

// 3: الطريقة
if (($_SERVER['REQUEST_METHOD'] ?? '') !== ACTION_METHODS[$action]) {
    fail('METHOD_NOT_ALLOWED');
}

if ($action === 'upload') {
    handle_upload();
}
if ($action === 'results_get') {
    handle_results_get();
}

require_sheikh();
if ($action === 'list') {
    handle_list();
}
if ($action === 'fetch') {
    handle_fetch();
}
if ($action === 'delete') {
    handle_delete();
}
if ($action === 'results_put') {
    handle_results_put();
}
if ($action === 'results_delete') {
    handle_results_delete();
}
if ($action === 'revoked_put') {
    handle_revoked_put();
}
