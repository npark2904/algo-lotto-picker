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

    return [
        'dirWritable' => $dirWritable,
        'fileWriteOk' => $fileWriteOk,
        'fileWriteError' => $fileWriteError,
        'subdirWriteOk' => $subdirWriteOk,
        'subdirWriteError' => $subdirWriteError,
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
    $dhlottery = lpgc_test_dhlottery();
    $nistBeacon = lpgc_test_nist_beacon();

    lpgc_send_json([
        'checkedAt' => gmdate('c'),
        'env' => $env,
        'filesystem' => $filesystem,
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
        <p class="subtitle">PHP, 파일 쓰기, 동행복권·NIST 아웃바운드 통신, HTTP 메서드, 브라우저 저장 기능을 한 번에 점검합니다.</p>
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

      function renderCards(report) {
        var html = '';
        var s = report.server;
        var m = report.methods;
        var b = report.browser;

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
          var fsAllOk = fs.dirWritable && fs.fileWriteOk && fs.subdirWriteOk;
          var fsPartial = fs.fileWriteOk || fs.subdirWriteOk;
          var fsLevel = fsAllOk ? 'ok' : (fsPartial ? 'warn' : 'fail');
          var fsBadge = fsAllOk ? '쓰기 가능' : (fsPartial ? '일부 제한' : '쓰기 불가');
          html += makeCard('파일 및 하위 폴더 쓰기 권한', fsLevel, fsBadge, [
            '폴더 쓰기(is_writable): ' + (fs.dirWritable ? '가능' : '불가'),
            '파일 생성/읽기/삭제: ' + (fs.fileWriteOk ? '성공' : ('실패 - ' + (fs.fileWriteError || ''))),
            '하위 폴더(data/) 생성/쓰기: ' + (fs.subdirWriteOk ? '성공' : ('실패 - ' + (fs.subdirWriteError || '')))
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
        var mLevel = (getOk && postOk && putOk) ? 'ok' : ((getOk && postOk) ? 'warn' : 'fail');
        var mBadge = (getOk && postOk && putOk) ? '모두 허용' : ((getOk && postOk) ? 'PUT 제한됨 (POST 사용)' : '제한 있음');
        html += makeCard('HTTP 메서드 지원 여부', mLevel, mBadge, [
          'GET: ' + (getOk ? '허용' : '실패 (HTTP ' + (m.GET ? m.GET.httpStatus : 0) + ')'),
          'POST: ' + (postOk ? '허용' : '실패 (HTTP ' + (m.POST ? m.POST.httpStatus : 0) + ')'),
          'PUT: ' + (putOk ? '허용' : '차단/실패 (HTTP ' + (m.PUT ? m.PUT.httpStatus : 0) + ' — 저장 API를 POST로 구성 필요)')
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
        statusEl.textContent = '서버 및 브라우저 환경을 점검하고 있습니다... (최대 15초 소요)';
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
        var browserResult = testBrowserFeatures();

        var fullReport = {
          server: serverResult,
          methods: {
            GET: methodGet,
            POST: methodPost,
            PUT: methodPut
          },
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
