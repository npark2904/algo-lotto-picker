<?php
/**
 * LottoPGC - Dothome Hosting Diagnostic Script (PHP 7.0+ / 8.x compatible)
 *
 * Upload this single file to your Dothome hosting directory, visit it in a browser,
 * copy the diagnostic JSON result, and DELETE this file from FTP immediately after testing.
 */

@error_reporting(E_ALL);
@ini_set('display_errors', '0');

function lpgc_send_json($data, $statusCode = 200) {
    if (!headers_sent()) {
        http_response_code($statusCode);
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
        header('Pragma: no-cache');
    }
    echo json_encode($data, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function lpgc_test_filesystem() {
    $dir = __DIR__;
    $dirWritable = is_writable($dir);

    // 1) Direct file write/read/delete test
    $fileWriteOk = false;
    $fileWriteError = null;
    $tmpFile = $dir . DIRECTORY_SEPARATOR . '.lotto_check_' . str_replace('.', '', uniqid('', true)) . '.tmp';

    try {
        $written = @file_put_contents($tmpFile, 'ok');
        if ($written === false) {
            $err = error_get_last();
            $fileWriteError = isset($err['message']) ? $err['message'] : 'file_put_contents failed';
        } else {
            $readBack = @file_get_contents($tmpFile);
            if ($readBack === 'ok') {
                $fileWriteOk = true;
            } else {
                $fileWriteError = 'Readback verification mismatch';
            }
        }
    } finally {
        if (file_exists($tmpFile)) {
            @unlink($tmpFile);
        }
    }

    // 2) Subdirectory mkdir + file write/read/delete + rmdir test
    $subdirWriteOk = false;
    $subdirWriteError = null;
    $tmpDir = $dir . DIRECTORY_SEPARATOR . '.lotto_dir_' . str_replace('.', '', uniqid('', true));
    $innerFile = $tmpDir . DIRECTORY_SEPARATOR . 'probe.txt';

    try {
        if (!@mkdir($tmpDir, 0755)) {
            $err = error_get_last();
            $subdirWriteError = isset($err['message']) ? $err['message'] : 'mkdir failed';
        } else {
            $written = @file_put_contents($innerFile, 'subok');
            if ($written === false) {
                $err = error_get_last();
                $subdirWriteError = isset($err['message']) ? $err['message'] : 'subdir file_put_contents failed';
            } else {
                $readBack = @file_get_contents($innerFile);
                if ($readBack === 'subok') {
                    $subdirWriteOk = true;
                } else {
                    $subdirWriteError = 'Subdir readback verification mismatch';
                }
            }
        }
    } finally {
        if (file_exists($innerFile)) {
            @unlink($innerFile);
        }
        if (is_dir($tmpDir)) {
            @rmdir($tmpDir);
        }
    }

    // 3) Parent directory (outside web root if script is at html/) write test
    $parentDir = dirname($dir);
    $parentDirWritable = false;
    $parentWriteOk = false;
    $parentWriteError = null;
    $openBasedir = ini_get('open_basedir');

    if ($parentDir !== '' && $parentDir !== $dir) {
        $parentDirWritable = @is_writable($parentDir);
        $parentTmp = $parentDir . DIRECTORY_SEPARATOR . '.lotto_parent_' . str_replace('.', '', uniqid('', true)) . '.tmp';
        try {
            $written = @file_put_contents($parentTmp, 'parent-ok');
            if ($written === false) {
                $err = error_get_last();
                $parentWriteError = isset($err['message']) ? $err['message'] : 'parent file_put_contents failed';
            } else {
                $readBack = @file_get_contents($parentTmp);
                if ($readBack === 'parent-ok') {
                    $parentWriteOk = true;
                } else {
                    $parentWriteError = 'Parent readback verification mismatch';
                }
            }
        } finally {
            if (file_exists($parentTmp)) {
                @unlink($parentTmp);
            }
        }
    } else {
        $parentWriteError = 'No parent directory';
    }

    return [
        'dirWritable' => $dirWritable,
        'fileWriteOk' => $fileWriteOk,
        'fileWriteError' => $fileWriteError,
        'subdirWriteOk' => $subdirWriteOk,
        'subdirWriteError' => $subdirWriteError,
        'parentDirWritable' => $parentDirWritable,
        'parentWriteOk' => $parentWriteOk,
        'parentWriteError' => $parentWriteError,
        'openBasedir' => $openBasedir !== false && $openBasedir !== '' ? $openBasedir : null,
    ];
}

function lpgc_test_sqlite() {
    $hasPdo = class_exists('PDO');
    $drivers = $hasPdo ? PDO::getAvailableDrivers() : [];
    $pdoSqliteLoaded = extension_loaded('pdo_sqlite') || in_array('sqlite', $drivers, true);
    $sqlite3ExtLoaded = extension_loaded('sqlite3');

    $res = [
        'pdoLoaded' => $hasPdo,
        'pdoSqliteLoaded' => $pdoSqliteLoaded,
        'sqlite3ExtLoaded' => $sqlite3ExtLoaded,
        'sqliteVersion' => null,
        'dbWriteOk' => false,
        'walModeSupported' => false,
        'journalModeActual' => null,
        'foreignKeysOk' => false,
        'error' => null,
    ];

    if (!$hasPdo || !$pdoSqliteLoaded) {
        $res['error'] = 'PDO 또는 pdo_sqlite 드라이버가 활성화되지 않았습니다.';
        return $res;
    }

    $tmpDb = __DIR__ . DIRECTORY_SEPARATOR . '.lotto_sq_' . str_replace('.', '', uniqid('', true)) . '.sqlite';
    $pdo = null;

    try {
        $pdo = new PDO('sqlite:' . $tmpDb, null, null, [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_TIMEOUT => 5,
        ]);
        $res['sqliteVersion'] = $pdo->getAttribute(PDO::ATTR_SERVER_VERSION);

        $jm = $pdo->query('PRAGMA journal_mode = WAL')->fetchColumn();
        $res['journalModeActual'] = $jm !== false ? (string) $jm : null;
        $res['walModeSupported'] = ($res['journalModeActual'] !== null && strtolower($res['journalModeActual']) === 'wal');

        $pdo->exec('PRAGMA foreign_keys = ON');
        $fk = $pdo->query('PRAGMA foreign_keys')->fetchColumn();
        $res['foreignKeysOk'] = ((int) $fk === 1);

        $pdo->exec('CREATE TABLE t_probe (id INTEGER PRIMARY KEY, val TEXT NOT NULL)');
        $stmt = $pdo->prepare('INSERT INTO t_probe (val) VALUES (:val)');
        $stmt->execute([':val' => 'dothome-ok']);
        $got = $pdo->query("SELECT val FROM t_probe WHERE id = 1")->fetchColumn();
        $res['dbWriteOk'] = ($got === 'dothome-ok');
    } catch (Exception $e) {
        $res['error'] = $e->getMessage();
    } catch (Throwable $t) {
        $res['error'] = $t->getMessage();
    } finally {
        $pdo = null;
        foreach ([$tmpDb, $tmpDb . '-wal', $tmpDb . '-shm', $tmpDb . '-journal'] as $f) {
            if (file_exists($f)) {
                @unlink($f);
            }
        }
    }

    return $res;
}

function lpgc_test_auth_crypto() {
    $argonConst = defined('PASSWORD_ARGON2ID');
    $argonOk = false;
    $argonErr = null;
    if ($argonConst) {
        try {
            $h = @password_hash('LottoTest#2026', PASSWORD_ARGON2ID);
            if (is_string($h) && $h !== '' && @password_verify('LottoTest#2026', $h)) {
                $argonOk = true;
            } else {
                $argonErr = 'PASSWORD_ARGON2ID hashing returned false';
            }
        } catch (Throwable $e) {
            $argonErr = $e->getMessage();
        } catch (Exception $e) {
            $argonErr = $e->getMessage();
        }
    }

    $bcryptOk = false;
    $bcryptErr = null;
    if (defined('PASSWORD_BCRYPT')) {
        try {
            $hb = @password_hash('LottoTest#2026', PASSWORD_BCRYPT, ['cost' => 10]);
            if (is_string($hb) && $hb !== '' && @password_verify('LottoTest#2026', $hb)) {
                $bcryptOk = true;
            } else {
                $bcryptErr = 'PASSWORD_BCRYPT hashing returned false';
            }
        } catch (Throwable $e) {
            $bcryptErr = $e->getMessage();
        } catch (Exception $e) {
            $bcryptErr = $e->getMessage();
        }
    }

    $randomBytesOk = false;
    if (function_exists('random_bytes')) {
        try {
            $rb = random_bytes(16);
            $randomBytesOk = (strlen($rb) === 16);
        } catch (Exception $e) {
            $randomBytesOk = false;
        }
    }

    return [
        'argon2idDefined' => $argonConst,
        'argon2idOk' => $argonOk,
        'argon2idError' => $argonErr,
        'bcryptOk' => $bcryptOk,
        'bcryptError' => $bcryptErr,
        'randomBytesOk' => $randomBytesOk,
        'hashHmacOk' => function_exists('hash_hmac') && in_array('sha256', hash_algos(), true),
        'sessionSavePath' => session_save_path() ?: null,
        'sessionSavePathWritable' => session_save_path() ? @is_writable(session_save_path()) : null,
    ];
}

function lpgc_test_tcp_connect($target, $timeoutSec) {
    $start = microtime(true);
    $errno = 0;
    $errstr = '';
    $canSocket = function_exists('stream_socket_client');
    $fn = $canSocket ? 'stream_socket_client' : (function_exists('fsockopen') ? 'fsockopen' : null);

    if ($fn === null) {
        return [
            'target' => $target,
            'ok' => false,
            'elapsedMs' => 0,
            'error' => 'stream_socket_client / fsockopen disabled',
        ];
    }

    $fp = null;
    if ($canSocket) {
        $fp = @stream_socket_client($target, $errno, $errstr, $timeoutSec);
    } else {
        $hostPort = preg_replace('#^tcp://#', '', $target);
        $parts = explode(':', $hostPort);
        if (count($parts) === 2) {
            $fp = @fsockopen($parts[0], (int) $parts[1], $errno, $errstr, $timeoutSec);
        }
    }
    $elapsedMs = (int) round((microtime(true) - $start) * 1000);

    if ($fp !== false && $fp !== null) {
        @fclose($fp);
        return [
            'target' => $target,
            'ok' => true,
            'elapsedMs' => $elapsedMs,
            'error' => null,
        ];
    }

    return [
        'target' => $target,
        'ok' => false,
        'elapsedMs' => $elapsedMs,
        'error' => ($errstr !== '' ? $errstr : 'connect failed') . ' (errno ' . $errno . ')',
    ];
}

function lpgc_test_mail_capabilities() {
    $disabledRaw = (string) ini_get('disable_functions');
    $disabledList = array_filter(array_map('trim', explode(',', $disabledRaw)));
    $relevant = ['mail', 'fsockopen', 'stream_socket_client', 'curl_exec'];
    $disabledHit = [];
    foreach ($relevant as $fn) {
        if (in_array($fn, $disabledList, true)) {
            $disabledHit[] = $fn;
        }
    }

    return [
        'mailFunctionAvailable' => function_exists('mail') && !in_array('mail', $disabledList, true),
        'sendmailPath' => ini_get('sendmail_path') ?: null,
        'smtpIni' => ini_get('SMTP') ?: null,
        'smtpPortIni' => ini_get('smtp_port') ?: null,
        'disabledFunctionsHit' => $disabledHit,
        'outboundPorts' => [
            'gmailSmtp587' => lpgc_test_tcp_connect('tcp://smtp.gmail.com:587', 3),
            'gmailSmtp465' => lpgc_test_tcp_connect('ssl://smtp.gmail.com:465', 3),
            'naverSmtp587' => lpgc_test_tcp_connect('tcp://smtp.naver.com:587', 3),
            'resendApi443' => lpgc_test_tcp_connect('ssl://api.resend.com:443', 3),
        ],
    ];
}

function lpgc_run_curl($url, $headers, $timeoutSec, $connectSec, $verifySsl) {
    $start = microtime(true);
    $ch = curl_init($url);
    $options = [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_FOLLOWLOCATION => true,
        CURLOPT_MAXREDIRS => 5,
        CURLOPT_TIMEOUT => $timeoutSec,
        CURLOPT_CONNECTTIMEOUT => $connectSec,
        CURLOPT_HTTPHEADER => $headers,
        CURLOPT_SSL_VERIFYPEER => $verifySsl,
        CURLOPT_SSL_VERIFYHOST => $verifySsl ? 2 : 0,
    ];
    if (defined('CURL_IPRESOLVE_V4')) {
        $options[CURLOPT_IPRESOLVE] = CURL_IPRESOLVE_V4;
    }
    curl_setopt_array($ch, $options);

    $body = curl_exec($ch);
    $errno = curl_errno($ch);
    $error = curl_error($ch);
    $httpCode = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);

    $elapsedMs = (int) round((microtime(true) - $start) * 1000);
    $ok = ($errno === 0 && $httpCode >= 200 && $httpCode < 300 && is_string($body) && strlen($body) > 0);

    return [
        'ok' => $ok,
        'httpCode' => $httpCode,
        'bytes' => is_string($body) ? strlen($body) : 0,
        'elapsedMs' => $elapsedMs,
        'curlErrno' => $errno,
        'curlError' => $error !== '' ? $error : null,
        'body' => is_string($body) ? $body : null,
    ];
}

function lpgc_test_outbound($url, $headers, $timeoutSec, $connectSec) {
    $result = [
        'ok' => false,
        'httpCode' => 0,
        'bytes' => 0,
        'elapsedMs' => 0,
        'curlErrno' => null,
        'curlError' => null,
        'sslVerifyIssue' => false,
        'fopenFallback' => null,
        '_body' => null,
    ];

    $curlWorked = false;

    if (function_exists('curl_init')) {
        $attempt = lpgc_run_curl($url, $headers, $timeoutSec, $connectSec, true);
        $result['httpCode'] = $attempt['httpCode'];
        $result['bytes'] = $attempt['bytes'];
        $result['elapsedMs'] = $attempt['elapsedMs'];
        $result['curlErrno'] = $attempt['curlErrno'];
        $result['curlError'] = $attempt['curlError'];

        if ($attempt['ok']) {
            $result['ok'] = true;
            $result['_body'] = $attempt['body'];
            $curlWorked = true;
        } elseif (in_array($attempt['curlErrno'], [35, 51, 58, 60, 77], true)) {
            // SSL certificate / handshake issue detected; retry once with peer verification disabled
            $retry = lpgc_run_curl($url, $headers, $timeoutSec, $connectSec, false);
            $result['elapsedMs'] += $retry['elapsedMs'];
            if ($retry['ok']) {
                $result['ok'] = true;
                $result['sslVerifyIssue'] = true;
                $result['httpCode'] = $retry['httpCode'];
                $result['bytes'] = $retry['bytes'];
                $result['_body'] = $retry['body'];
                $curlWorked = true;
            } else {
                $result['sslVerifyIssue'] = true;
                $result['curlErrno'] = $retry['curlErrno'];
                $result['curlError'] = $attempt['curlError'] . ' | retry(no-verify): ' . ($retry['curlError'] ?: ('HTTP ' . $retry['httpCode']));
            }
        }
    } else {
        $result['curlError'] = 'curl extension disabled';
    }

    // Fallback test via file_get_contents only if cURL failed or is disabled
    if (!$curlWorked && (bool) ini_get('allow_url_fopen')) {
        $start = microtime(true);
        $headerLines = implode("\r\n", $headers);
        $ctx = stream_context_create([
            'http' => [
                'method' => 'GET',
                'header' => $headerLines,
                'timeout' => $timeoutSec,
                'ignore_errors' => true,
            ],
            'ssl' => [
                'verify_peer' => true,
                'verify_peer_name' => true,
            ],
        ]);

        $body = @file_get_contents($url, false, $ctx);
        $fopenErr = null;
        if ($body === false) {
            $err = error_get_last();
            $fopenErr = isset($err['message']) ? $err['message'] : 'file_get_contents failed';
        }
        $fopenOk = is_string($body) && strlen($body) > 0;
        $result['fopenFallback'] = [
            'ok' => $fopenOk,
            'bytes' => is_string($body) ? strlen($body) : 0,
            'elapsedMs' => (int) round((microtime(true) - $start) * 1000),
            'error' => $fopenErr,
        ];

        if ($fopenOk && $result['_body'] === null) {
            $result['ok'] = true;
            $result['_body'] = $body;
            $result['bytes'] = strlen($body);
        }
    }

    return $result;
}

function lpgc_test_dhlottery() {
    $url = 'https://www.dhlottery.co.kr/lt645/selectPstLt645Info.do?srchLtEpsd=all&_=' . time();
    $headers = [
        'User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'Referer: https://www.dhlottery.co.kr/lt645/result',
        'Accept: application/json, text/plain, */*',
    ];

    $probe = lpgc_test_outbound($url, $headers, 15, 6);
    $body = $probe['_body'];
    unset($probe['_body']);

    $probe['jsonValid'] = false;
    $probe['totalRounds'] = 0;
    $probe['latestRound'] = null;
    $probe['sample'] = null;

    if (is_string($body) && $body !== '') {
        $decoded = json_decode($body, true);
        if (
            is_array($decoded) &&
            isset($decoded['data']) &&
            is_array($decoded['data']) &&
            isset($decoded['data']['list']) &&
            is_array($decoded['data']['list'])
        ) {
            $list = $decoded['data']['list'];
            $probe['jsonValid'] = true;
            $probe['totalRounds'] = count($list);
            $maxRound = 0;
            foreach ($list as $item) {
                if (is_array($item) && isset($item['ltEpsd'])) {
                    $r = (int) $item['ltEpsd'];
                    if ($r > $maxRound) {
                        $maxRound = $r;
                    }
                }
            }
            $probe['latestRound'] = $maxRound > 0 ? $maxRound : null;
        } else {
            $probe['sample'] = substr($body, 0, 120);
        }
    }

    return $probe;
}

function lpgc_test_nist_beacon() {
    $url = 'https://beacon.nist.gov/beacon/2.0/pulse/last';
    $headers = [
        'Accept: application/json',
    ];

    $probe = lpgc_test_outbound($url, $headers, 6, 4);
    $body = $probe['_body'];
    unset($probe['_body']);

    $probe['validHex'] = false;
    $probe['hexLength'] = 0;
    $probe['pulseIndex'] = null;
    $probe['timeStamp'] = null;
    $probe['sample'] = null;

    if (is_string($body) && $body !== '') {
        $decoded = json_decode($body, true);
        if (is_array($decoded) && isset($decoded['pulse']) && is_array($decoded['pulse'])) {
            $pulse = $decoded['pulse'];
            $outputValue = isset($pulse['outputValue']) && is_string($pulse['outputValue']) ? $pulse['outputValue'] : '';
            $probe['hexLength'] = strlen($outputValue);
            $probe['validHex'] = (bool) preg_match('/^[0-9a-fA-F]{64,}$/', $outputValue);
            $probe['pulseIndex'] = isset($pulse['pulseIndex']) ? $pulse['pulseIndex'] : null;
            $probe['timeStamp'] = isset($pulse['timeStamp']) ? $pulse['timeStamp'] : null;
        } else {
            $probe['sample'] = substr($body, 0, 120);
        }
    }

    return $probe;
}

// -----------------------------------------------------------------------------
// Route Dispatch
// -----------------------------------------------------------------------------
$action = isset($_GET['action']) ? $_GET['action'] : '';

if ($action === 'method_test') {
    $raw = @file_get_contents('php://input');
    if (!is_string($raw)) {
        $raw = '';
    }
    $decoded = json_decode($raw, true);
    $echoedPing = null;
    if (is_array($decoded) && array_key_exists('ping', $decoded)) {
        $echoedPing = $decoded['ping'];
    }

    lpgc_send_json([
        'ok' => true,
        'method' => isset($_SERVER['REQUEST_METHOD']) ? $_SERVER['REQUEST_METHOD'] : '',
        'contentType' => isset($_SERVER['CONTENT_TYPE']) ? $_SERVER['CONTENT_TYPE'] : '',
        'bodyLength' => strlen($raw),
        'echoedPing' => $echoedPing,
    ]);
}

if ($action === 'session_init') {
    $token = bin2hex(function_exists('random_bytes') ? random_bytes(8) : openssl_random_pseudo_bytes(8));
    $started = @session_start();
    if ($started) {
        $_SESSION['lpgc_diag_token'] = $token;
    }
    lpgc_send_json([
        'started' => (bool) $started,
        'sessionId' => $started ? session_id() : null,
        'token' => $token,
    ]);
}

if ($action === 'session_verify') {
    $started = @session_start();
    $saved = ($started && isset($_SESSION['lpgc_diag_token'])) ? $_SESSION['lpgc_diag_token'] : null;
    if ($started && isset($_SESSION['lpgc_diag_token'])) {
        unset($_SESSION['lpgc_diag_token']);
    }
    lpgc_send_json([
        'started' => (bool) $started,
        'token' => $saved,
    ]);
}

if ($action === 'htaccess_setup') {
    $subName = '.lotto_sec_' . preg_replace('/[^a-zA-Z0-9]/', '', str_replace('.', '', uniqid('', true)));
    $subPath = __DIR__ . DIRECTORY_SEPARATOR . $subName;
    $htaccessPath = $subPath . DIRECTORY_SEPARATOR . '.htaccess';
    $probePath = $subPath . DIRECTORY_SEPARATOR . 'probe.txt';
    $created = false;
    $errMsg = null;

    if (@mkdir($subPath, 0755)) {
        $htaccessBody = "<IfModule mod_authz_core.c>\n  Require all denied\n</IfModule>\n<IfModule !mod_authz_core.c>\n  Order allow,deny\n  Deny from all\n</IfModule>\n";
        $w1 = @file_put_contents($htaccessPath, $htaccessBody);
        $w2 = @file_put_contents($probePath, 'SENSITIVE_DB_PROBE');
        if ($w1 !== false && $w2 !== false) {
            $created = true;
        } else {
            $err = error_get_last();
            $errMsg = isset($err['message']) ? $err['message'] : 'Failed to write htaccess probe files';
        }
    } else {
        $err = error_get_last();
        $errMsg = isset($err['message']) ? $err['message'] : 'Failed to create htaccess test dir';
    }

    if (!$created) {
        if (file_exists($probePath)) @unlink($probePath);
        if (file_exists($htaccessPath)) @unlink($htaccessPath);
        if (is_dir($subPath)) @rmdir($subPath);
    }

    lpgc_send_json([
        'created' => $created,
        'dirName' => $created ? $subName : null,
        'probeUrl' => $created ? ($subName . '/probe.txt') : null,
        'error' => $errMsg,
    ]);
}

if ($action === 'htaccess_cleanup') {
    $dirName = isset($_GET['dir']) ? (string) $_GET['dir'] : '';
    $cleaned = false;
    if (preg_match('/^\.lotto_sec_[a-zA-Z0-9]+$/', $dirName)) {
        $subPath = __DIR__ . DIRECTORY_SEPARATOR . $dirName;
        if (is_dir($subPath)) {
            @unlink($subPath . DIRECTORY_SEPARATOR . 'probe.txt');
            @unlink($subPath . DIRECTORY_SEPARATOR . '.htaccess');
            $cleaned = @rmdir($subPath);
        }
    }
    lpgc_send_json(['cleaned' => (bool) $cleaned]);
}

if ($action === 'server_check') {
    $isHttps = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') ||
        (isset($_SERVER['SERVER_PORT']) && (int) $_SERVER['SERVER_PORT'] === 443);

    $modRewrite = null;
    if (function_exists('apache_get_modules')) {
        $mods = @apache_get_modules();
        if (is_array($mods)) {
            $modRewrite = in_array('mod_rewrite', $mods, true);
        }
    }

    $env = [
        'phpVersion' => PHP_VERSION,
        'serverSoftware' => isset($_SERVER['SERVER_SOFTWARE']) ? $_SERVER['SERVER_SOFTWARE'] : '',
        'isHttps' => $isHttps,
        'curlEnabled' => function_exists('curl_init'),
        'allowUrlFopen' => (bool) ini_get('allow_url_fopen'),
        'opensslEnabled' => extension_loaded('openssl'),
        'jsonEnabled' => function_exists('json_encode'),
        'memoryLimit' => ini_get('memory_limit'),
        'maxExecutionTime' => ini_get('max_execution_time'),
        'modRewrite' => $modRewrite,
    ];

    $filesystem = lpgc_test_filesystem();
    $sqlite = lpgc_test_sqlite();
    $authCrypto = lpgc_test_auth_crypto();
    $mailCaps = lpgc_test_mail_capabilities();
    $dhlottery = lpgc_test_dhlottery();
    $nistBeacon = lpgc_test_nist_beacon();

    lpgc_send_json([
        'checkedAt' => gmdate('c'),
        'env' => $env,
        'filesystem' => $filesystem,
        'sqlite' => $sqlite,
        'authCrypto' => $authCrypto,
        'mail' => $mailCaps,
        'dhlottery' => $dhlottery,
        'nistBeacon' => $nistBeacon,
    ]);
}
?>
<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>LottoPGC 닷홈 호스팅 환경 진단</title>
  <style>
    :root {
      --bg: #f4f6fa;
      --card: #ffffff;
      --text: #1c2434;
      --muted: #64748b;
      --border: #e2e8f0;
      --ok-bg: #ecfdf5;
      --ok-fg: #047857;
      --ok-bd: #a7f3d0;
      --warn-bg: #fffbeb;
      --warn-fg: #b45309;
      --warn-bd: #fde68a;
      --fail-bg: #fef2f2;
      --fail-fg: #b91c1c;
      --fail-bd: #fecaca;
      --accent: #2563eb;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 20px 14px 40px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Malgun Gothic", sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
    }
    .wrap {
      max-width: 920px;
      margin: 0 auto;
    }
    header {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 14px;
    }
    h1 {
      margin: 0;
      font-size: 1.35rem;
      letter-spacing: -0.02em;
    }
    .subtitle {
      margin: 4px 0 0;
      font-size: 0.9rem;
      color: var(--muted);
    }
    .btn {
      appearance: none;
      border: 1px solid var(--accent);
      background: var(--accent);
      color: #fff;
      font-weight: 600;
      font-size: 0.9rem;
      padding: 9px 15px;
      border-radius: 8px;
      cursor: pointer;
    }
    .btn:disabled {
      opacity: 0.6;
      cursor: wait;
    }
    .btn-outline {
      background: #fff;
      color: var(--accent);
    }
    .notice {
      background: var(--warn-bg);
      border: 1px solid var(--warn-bd);
      color: var(--warn-fg);
      border-radius: 10px;
      padding: 12px 14px;
      font-size: 0.9rem;
      margin-bottom: 16px;
    }
    .status-line {
      font-size: 0.92rem;
      color: var(--muted);
      margin-bottom: 14px;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
      gap: 12px;
      margin-bottom: 18px;
    }
    .card {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 14px 15px;
      box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
    }
    .card-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 8px;
    }
    .card-title {
      font-weight: 700;
      font-size: 0.96rem;
    }
    .badge {
      font-size: 0.76rem;
      font-weight: 700;
      padding: 2px 8px;
      border-radius: 999px;
      border: 1px solid transparent;
      white-space: nowrap;
    }
    .badge-ok { background: var(--ok-bg); color: var(--ok-fg); border-color: var(--ok-bd); }
    .badge-warn { background: var(--warn-bg); color: var(--warn-fg); border-color: var(--warn-bd); }
    .badge-fail { background: var(--fail-bg); color: var(--fail-fg); border-color: var(--fail-bd); }
    .badge-wait { background: #eef2ff; color: #4338ca; border-color: #c7d2fe; }
    .card-body {
      font-size: 0.86rem;
      color: #334155;
    }
    .card-body ul {
      margin: 0;
      padding-left: 16px;
    }
    .card-body li {
      margin-bottom: 3px;
    }
    .raw-box {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 14px 15px;
    }
    .raw-head {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 10px;
    }
    .raw-head h2 {
      margin: 0;
      font-size: 1rem;
    }
    .copy-feedback {
      font-size: 0.85rem;
      color: var(--ok-fg);
      font-weight: 600;
      margin-left: 8px;
    }
    pre {
      margin: 0;
      padding: 12px;
      background: #0f172a;
      color: #e2e8f0;
      border-radius: 8px;
      font-size: 0.8rem;
      overflow-x: auto;
      max-height: 440px;
    }
  </style>
</head>
<body>
  <div class="wrap">
    <header>
      <div>
        <h1>LottoPGC 닷홈 호스팅 환경 진단</h1>
        <p class="subtitle">PHP, SQLite, 보안 경로(.htaccess), 세션/암호해시, 메일/SMTP 포트, 동행복권 API, HTTP 메서드를 한 번에 점검합니다.</p>
      </div>
      <button id="retestBtn" class="btn" type="button">다시 테스트</button>
    </header>

    <div class="notice">
      <strong>보안 안내:</strong> 서버 환경을 외부에 노출하는 진단 파일이므로, 테스트 완료 후 결과 JSON을 복사하신 뒤
      <strong>반드시 FTP에서 <code>check_dothome.php</code> 파일을 삭제해 주세요.</strong>
    </div>

    <div id="statusLine" class="status-line">진단을 준비하는 중...</div>

    <div id="cards" class="grid"></div>

    <section class="raw-box">
      <div class="raw-head">
        <div>
          <h2>전체 진단 결과 (JSON)</h2>
        </div>
        <div>
          <span id="copyFeedback" class="copy-feedback"></span>
          <button id="copyBtn" class="btn btn-outline" type="button" disabled>결과 JSON 복사</button>
        </div>
      </div>
      <pre id="rawJson">테스트 실행 중...</pre>
    </section>
  </div>

  <script>
    (function () {
      var cardsEl = document.getElementById('cards');
      var rawEl = document.getElementById('rawJson');
      var statusEl = document.getElementById('statusLine');
      var retestBtn = document.getElementById('retestBtn');
      var copyBtn = document.getElementById('copyBtn');
      var copyFeedback = document.getElementById('copyFeedback');
      var latestJsonText = '';

      function esc(str) {
        return String(str)
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;');
      }

      function badgeHtml(level, text) {
        var cls = 'badge-wait';
        if (level === 'ok') cls = 'badge-ok';
        else if (level === 'warn') cls = 'badge-warn';
        else if (level === 'fail') cls = 'badge-fail';
        return '<span class="badge ' + cls + '">' + esc(text) + '</span>';
      }

      function makeCard(title, level, badgeText, lines) {
        var html = '<div class="card">';
        html += '<div class="card-head"><span class="card-title">' + esc(title) + '</span>' + badgeHtml(level, badgeText) + '</div>';
        html += '<div class="card-body"><ul>';
        for (var i = 0; i < lines.length; i++) {
          html += '<li>' + esc(lines[i]) + '</li>';
        }
        html += '</ul></div></div>';
        return html;
      }

      async function testHttpMethod(method, payload) {
        var opts = { method: method, cache: 'no-store' };
        if (payload !== null) {
          opts.headers = { 'Content-Type': 'application/json' };
          opts.body = JSON.stringify(payload);
        }
        try {
          var res = await fetch('?action=method_test&_=' + Date.now(), opts);
          var text = await res.text();
          var parsed = null;
          try { parsed = JSON.parse(text); } catch (e) { parsed = null; }
          var expectedPing = payload ? payload.ping : null;
          var ok = res.ok && parsed && parsed.ok === true && parsed.method === method &&
            (expectedPing === null || parsed.echoedPing === expectedPing);
          return {
            ok: Boolean(ok),
            httpStatus: res.status,
            parsed: parsed,
            rawSample: parsed ? null : text.slice(0, 120)
          };
        } catch (err) {
          return {
            ok: false,
            httpStatus: 0,
            error: err && err.message ? err.message : String(err)
          };
        }
      }

      function testBrowserFeatures() {
        var csprngOk = false;
        var csprngErr = null;
        try {
          if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
            var arr = new Uint32Array(2);
            window.crypto.getRandomValues(arr);
            csprngOk = arr.length === 2;
          } else {
            csprngErr = 'crypto.getRandomValues 미지원';
          }
        } catch (e) {
          csprngErr = e && e.message ? e.message : String(e);
        }

        var lsOk = false;
        var lsErr = null;
        var probeKey = '__lottopgc_diag_' + Date.now();
        try {
          window.localStorage.setItem(probeKey, 'ok');
          var val = window.localStorage.getItem(probeKey);
          window.localStorage.removeItem(probeKey);
          lsOk = (val === 'ok');
          if (!lsOk) lsErr = '저장값 불일치';
        } catch (e) {
          lsErr = e && e.message ? e.message : String(e);
        }

        return {
          userAgent: navigator.userAgent,
          locationProtocol: window.location.protocol,
          isSecureContext: Boolean(window.isSecureContext),
          cryptoRandomValuesOk: csprngOk,
          cryptoError: csprngErr,
          localStorageOk: lsOk,
          localStorageError: lsErr
        };
      }

      async function testSessionRoundTrip() {
        try {
          var r1 = await fetch('?action=session_init&_=' + Date.now(), { cache: 'no-store', credentials: 'same-origin' });
          var j1 = await r1.json();
          if (!j1 || !j1.started || !j1.token) {
            return { ok: false, error: 'session_init failed', step1: j1 };
          }
          var r2 = await fetch('?action=session_verify&_=' + Date.now(), { cache: 'no-store', credentials: 'same-origin' });
          var j2 = await r2.json();
          var matched = Boolean(j2 && j2.started && j2.token === j1.token);
          return {
            ok: matched,
            sessionId: j1.sessionId,
            tokenMatched: matched,
            error: matched ? null : '세션 쿠키가 다음 요청까지 유지되지 않았습니다.'
          };
        } catch (err) {
          return { ok: false, error: err && err.message ? err.message : String(err) };
        }
      }

      async function testHtaccessBlock() {
        var setup = null;
        try {
          var sRes = await fetch('?action=htaccess_setup&_=' + Date.now(), { cache: 'no-store' });
          setup = await sRes.json();
          if (!setup || !setup.created || !setup.probeUrl) {
            return { ok: false, blocked: false, error: (setup && setup.error) || '테스트 폴더 생성 실패' };
          }
          var pRes = await fetch(setup.probeUrl + '?_=' + Date.now(), { cache: 'no-store' });
          var pBody = await pRes.text();
          var leaked = pRes.status === 200 && pBody.indexOf('SENSITIVE_DB_PROBE') !== -1;
          var blocked = (pRes.status === 403 || pRes.status === 404) && !leaked;
          return {
            ok: blocked,
            blocked: blocked,
            leaked: leaked,
            httpStatus: pRes.status
          };
        } catch (err) {
          return { ok: false, blocked: false, error: err && err.message ? err.message : String(err) };
        } finally {
          if (setup && setup.dirName) {
            try {
              await fetch('?action=htaccess_cleanup&dir=' + encodeURIComponent(setup.dirName) + '&_=' + Date.now(), { cache: 'no-store' });
            } catch (e) {}
          }
        }
      }

      function renderCards(report) {
        var html = '';
        var s = report.server;
        var m = report.methods;
        var b = report.browser;
        var sess = report.session;
        var ht = report.htaccessBlock;

        if (!s || s.fetchError) {
          html += makeCard('서버 진단 호출', 'fail', '실패', [
            'server_check 호출 오류: ' + (s ? s.fetchError : '응답 없음')
          ]);
        } else {
          var env = s.env || {};
          var envLevel = (env.jsonEnabled && env.curlEnabled) ? (env.isHttps ? 'ok' : 'warn') : 'warn';
          var envBadge = env.isHttps ? '정상 (HTTPS)' : 'HTTP 접속';
          html += makeCard('PHP / 서버 환경', envLevel, envBadge, [
            'PHP 버전: ' + (env.phpVersion || '-'),
            '웹서버: ' + (env.serverSoftware || '-'),
            'cURL: ' + (env.curlEnabled ? '지원' : '비활성') + ' / allow_url_fopen: ' + (env.allowUrlFopen ? 'ON' : 'OFF'),
            'OpenSSL: ' + (env.opensslEnabled ? '지원' : '미지원') + ' / mod_rewrite: ' + (env.modRewrite === null ? '확인 불가' : (env.modRewrite ? '지원' : '미지원')),
            '메모리 제한: ' + (env.memoryLimit || '-') + ' / 실행 제한: ' + (env.maxExecutionTime || '-') + '초'
          ]);

          var fs = s.filesystem || {};
          var dbSafeOutside = Boolean(fs.parentWriteOk);
          var htBlocked = Boolean(ht && ht.blocked);
          var fsAllOk = fs.dirWritable && fs.fileWriteOk && fs.subdirWriteOk && (dbSafeOutside || htBlocked);
          var fsLevel = fsAllOk ? 'ok' : (fs.fileWriteOk ? 'warn' : 'fail');
          var fsBadge = dbSafeOutside ? '상위폴더 보관 가능' : (htBlocked ? '.htaccess 차단 가능' : '보안경로 점검필요');
          html += makeCard('파일 쓰기 & DB 보안 경로', fsLevel, fsBadge, [
            '현재 폴더 / 하위 폴더 쓰기: ' + (fs.fileWriteOk && fs.subdirWriteOk ? '성공' : '실패'),
            '상위(웹루트 밖) 쓰기: ' + (fs.parentWriteOk ? '가능 (최적 — 외부 다운로드 원천 차단)' : ('불가 - ' + (fs.parentWriteError || '권한 제한'))),
            '.htaccess 직접접근 차단 테스트: ' + (htBlocked ? ('성공 (HTTP ' + ht.httpStatus + ')') : ('실패/미확인 (HTTP ' + (ht ? ht.httpStatus : '-') + ')')),
            'open_basedir: ' + (fs.openBasedir || '제한 없음')
          ]);

          var sq = s.sqlite || {};
          var sqLevel = (sq.pdoSqliteLoaded && sq.dbWriteOk) ? (sq.walModeSupported ? 'ok' : 'warn') : 'fail';
          var sqBadge = (sq.pdoSqliteLoaded && sq.dbWriteOk) ? ('사용 가능 (' + (sq.sqliteVersion || 'SQLite') + ')') : '지원 안됨';
          var sqLines = [
            'PDO / pdo_sqlite: ' + (sq.pdoSqliteLoaded ? '지원' : '미지원') + ' / sqlite3 확장: ' + (sq.sqlite3ExtLoaded ? '지원' : '미지원'),
            'DB 파일 생성 · CRUD 테스트: ' + (sq.dbWriteOk ? '성공' : ('실패 - ' + (sq.error || ''))),
            'WAL 모드 / 외래키(CASCADE): ' + (sq.walModeSupported ? 'WAL 지원' : ('WAL 미지원(' + (sq.journalModeActual || '-') + ')')) + ' / ' + (sq.foreignKeysOk ? 'FK ON' : 'FK OFF')
          ];
          html += makeCard('SQLite 데이터베이스', sqLevel, sqBadge, sqLines);

          var ac = s.authCrypto || {};
          var hashOk = ac.argon2idOk || ac.bcryptOk;
          var sessOk = Boolean(sess && sess.ok);
          var acLevel = (hashOk && sessOk) ? (ac.argon2idOk ? 'ok' : 'warn') : 'fail';
          var acBadge = (hashOk && sessOk) ? (ac.argon2idOk ? 'Argon2id + 세션 정상' : 'Bcrypt + 세션 정상') : '일부 실패';
          html += makeCard('암호 해싱 & PHP 세션', acLevel, acBadge, [
            'Argon2id: ' + (ac.argon2idOk ? '지원 (최고 등급)' : '미지원') + ' / Bcrypt: ' + (ac.bcryptOk ? '지원' : '미지원'),
            '난수(random_bytes) & HMAC-SHA256: ' + (ac.randomBytesOk && ac.hashHmacOk ? '정상' : '실패'),
            '실제 브라우저 세션 쿠키 유지: ' + (sessOk ? '성공' : ('실패 - ' + (sess ? sess.error : ''))),
            '세션 저장 경로: ' + (ac.sessionSavePath || '기본값')
          ]);

          var ml = s.mail || {};
          var ports = ml.outboundPorts || {};
          var anySmtp = (ports.gmailSmtp587 && ports.gmailSmtp587.ok) || (ports.gmailSmtp465 && ports.gmailSmtp465.ok) || (ports.naverSmtp587 && ports.naverSmtp587.ok);
          var apiOk = Boolean(ports.resendApi443 && ports.resendApi443.ok);
          var mailLevel = (anySmtp || apiOk) ? 'ok' : (ml.mailFunctionAvailable ? 'warn' : 'fail');
          var mailBadge = anySmtp ? '외부 SMTP 가능' : (apiOk ? 'HTTPS 메일 API 가능' : (ml.mailFunctionAvailable ? '기본 mail()만 가능' : '발송 제한'));
          html += makeCard('이메일 발송 (암호 초기화용)', mailLevel, mailBadge, [
            'PHP mail() 함수: ' + (ml.mailFunctionAvailable ? '활성화됨' : '비활성화됨'),
            'Gmail SMTP (587 / 465): ' + ((ports.gmailSmtp587 && ports.gmailSmtp587.ok) ? '587 열림' : '587 차단') + ' / ' + ((ports.gmailSmtp465 && ports.gmailSmtp465.ok) ? '465 열림' : '465 차단'),
            'Naver SMTP (587): ' + ((ports.naverSmtp587 && ports.naverSmtp587.ok) ? '열림' : '차단'),
            'HTTPS 메일 API (Resend 443): ' + (apiOk ? '연결 가능' : '차단/실패')
          ]);

          var dh = s.dhlottery || {};
          var dhLevel = (dh.ok && dh.jsonValid) ? (dh.sslVerifyIssue ? 'warn' : 'ok') : 'fail';
          var dhBadge = (dh.ok && dh.jsonValid) ? (dh.sslVerifyIssue ? 'SSL 검증 우회 성공' : '정상 연동') : '차단/실패';
          var dhLines = [
            'HTTP 코드: ' + dh.httpCode + ' / 소요 시간: ' + dh.elapsedMs + 'ms / 수신: ' + dh.bytes + 'B',
            '수집 회차 수: ' + (dh.totalRounds || 0) + '회 (최신 ' + (dh.latestRound || '-') + '회)'
          ];
          if (dh.sslVerifyIssue) dhLines.push('참고: 서버 CA 인증서 검증 이슈로 SSL 검증 우회 시 성공');
          if (dh.curlError) dhLines.push('cURL 오류: ' + dh.curlError);
          if (dh.fopenFallback) dhLines.push('fopen 폴백: ' + (dh.fopenFallback.ok ? '성공' : ('실패 - ' + (dh.fopenFallback.error || ''))));
          html += makeCard('동행복권 API 아웃바운드', dhLevel, dhBadge, dhLines);

          var nb = s.nistBeacon || {};
          var nbLevel = (nb.ok && nb.validHex) ? (nb.sslVerifyIssue ? 'warn' : 'ok') : 'warn';
          var nbBadge = (nb.ok && nb.validHex) ? (nb.sslVerifyIssue ? 'SSL 우회 성공' : '정상 연동') : '미연동 (로컬 폴백 가능)';
          var nbLines = [
            'HTTP 코드: ' + nb.httpCode + ' / 소요 시간: ' + nb.elapsedMs + 'ms',
            '물리 난수(Hex): ' + (nb.validHex ? ('정상 (' + nb.hexLength + '자)') : '수신 불가 — 브라우저 OS 난수로 자동 대체됨')
          ];
          if (nb.curlError) nbLines.push('cURL 오류: ' + nb.curlError);
          html += makeCard('NIST 물리 난수 아웃바운드', nbLevel, nbBadge, nbLines);
        }

        var getOk = m.GET && m.GET.ok;
        var postOk = m.POST && m.POST.ok;
        var putOk = m.PUT && m.PUT.ok;
        var delOk = m.DELETE && m.DELETE.ok;
        var mLevel = (getOk && postOk && putOk && delOk) ? 'ok' : ((getOk && postOk) ? 'warn' : 'fail');
        var mBadge = (getOk && postOk && putOk && delOk) ? '모두 허용' : ((getOk && postOk) ? 'PUT/DELETE 일부 제한' : '제한 있음');
        html += makeCard('HTTP 메서드 지원 여부', mLevel, mBadge, [
          'GET: ' + (getOk ? '허용' : '실패 (HTTP ' + (m.GET ? m.GET.httpStatus : 0) + ')'),
          'POST: ' + (postOk ? '허용' : '실패 (HTTP ' + (m.POST ? m.POST.httpStatus : 0) + ')'),
          'PUT: ' + (putOk ? '허용' : '차단/실패 (HTTP ' + (m.PUT ? m.PUT.httpStatus : 0) + ' — 저장 API를 POST로 구성 필요)'),
          'DELETE: ' + (delOk ? '허용' : '차단/실패 (HTTP ' + (m.DELETE ? m.DELETE.httpStatus : 0) + ' — 삭제 API를 POST로 구성 필요)')
        ]);

        var bLevel = (b.cryptoRandomValuesOk && b.localStorageOk) ? 'ok' : (b.cryptoRandomValuesOk || b.localStorageOk ? 'warn' : 'fail');
        var bBadge = (b.cryptoRandomValuesOk && b.localStorageOk) ? '정상' : '일부 제한';
        html += makeCard('브라우저 보안 난수 & localStorage', bLevel, bBadge, [
          '접속 프로토콜: ' + b.locationProtocol + (b.isSecureContext ? ' (Secure Context)' : ' (비보안 HTTP)'),
          '보안 난수(crypto.getRandomValues): ' + (b.cryptoRandomValuesOk ? '사용 가능' : ('실패 - ' + (b.cryptoError || ''))),
          '브라우저 저장소(localStorage): ' + (b.localStorageOk ? '읽기/쓰기 정상' : ('실패 - ' + (b.localStorageError || '')))
        ]);

        cardsEl.innerHTML = html;
      }

      async function runDiagnostics() {
        retestBtn.disabled = true;
        copyBtn.disabled = true;
        copyFeedback.textContent = '';
        statusEl.textContent = '서버 및 브라우저 환경을 점검하고 있습니다... (최대 20초 소요)';
        rawEl.textContent = '진단 중...';
        cardsEl.innerHTML = '';

        var serverResult = null;
        try {
          var res = await fetch('?action=server_check&_=' + Date.now(), { cache: 'no-store' });
          var txt = await res.text();
          try {
            serverResult = JSON.parse(txt);
          } catch (e) {
            serverResult = { fetchError: 'JSON 파싱 실패 (HTTP ' + res.status + '): ' + txt.slice(0, 200) };
          }
        } catch (err) {
          serverResult = { fetchError: err && err.message ? err.message : String(err) };
        }

        var methodGet = await testHttpMethod('GET', null);
        var methodPost = await testHttpMethod('POST', { ping: 'post-ok' });
        var methodPut = await testHttpMethod('PUT', { ping: 'put-ok' });
        var methodDelete = await testHttpMethod('DELETE', null);
        var sessionResult = await testSessionRoundTrip();
        var htaccessResult = await testHtaccessBlock();
        var browserResult = testBrowserFeatures();

        var fullReport = {
          server: serverResult,
          methods: {
            GET: methodGet,
            POST: methodPost,
            PUT: methodPut,
            DELETE: methodDelete
          },
          session: sessionResult,
          htaccessBlock: htaccessResult,
          browser: browserResult
        };

        renderCards(fullReport);
        latestJsonText = JSON.stringify(fullReport, null, 2);
        rawEl.textContent = latestJsonText;
        statusEl.textContent = '진단이 완료되었습니다. 아래 "결과 JSON 복사" 버튼을 눌러 전달해 주세요.';
        retestBtn.disabled = false;
        copyBtn.disabled = false;
      }

      function copyFallback(text) {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.top = '-9999px';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        var ok = false;
        try {
          ok = document.execCommand('copy');
        } catch (e) {
          ok = false;
        }
        document.body.removeChild(ta);
        return ok;
      }

      copyBtn.addEventListener('click', async function () {
        if (!latestJsonText) return;
        var copied = false;
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function' && window.isSecureContext) {
          try {
            await navigator.clipboard.writeText(latestJsonText);
            copied = true;
          } catch (e) {
            copied = copyFallback(latestJsonText);
          }
        } else {
          copied = copyFallback(latestJsonText);
        }
        copyFeedback.textContent = copied ? '복사되었습니다!' : '자동 복사 실패 — 아래 JSON을 직접 드래그해 복사해 주세요.';
      });

      retestBtn.addEventListener('click', runDiagnostics);
      runDiagnostics();
    })();
  </script>
</body>
</html>
