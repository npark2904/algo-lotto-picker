<?php
/**
 * LottoPGC PHP + SQLite Backend API (PHP 7.0+ / 8.x compatible)
 *
 * Deployed at: /html/lotto/api/index.php
 * Shared Auth SDK: /html/auth/sdk.php
 * SQLite DB: <_app_private>/data/lotto.sqlite
 *
 * Canonical routes (GET/POST only, no PUT/DELETE or mod_rewrite required):
 *   GET  /lotto/api/index.php?action=health      (public)
 *   GET  /lotto/api/index.php?action=draws       (public)
 *   POST /lotto/api/index.php?action=sync        (public, cooldown enforced)
 *   GET  /lotto/api/index.php?action=entropy     (auth required)
 *   GET  /lotto/api/index.php?action=user-state  (auth required)
 *   POST /lotto/api/index.php?action=user-state  (auth required + CSRF)
 */

@error_reporting(E_ALL);
@ini_set('display_errors', '0');

define('LOTTO_API_BOOTSTRAPPED', true);

require_once __DIR__ . '/../../auth/sdk.php';
require_once __DIR__ . '/lib/LottoDb.php';
require_once __DIR__ . '/lib/DhlotteryClient.php';
require_once __DIR__ . '/lib/EntropyService.php';
require_once __DIR__ . '/lib/LottoService.php';

function lotto_send_json($statusCode, $data) {
    if (!headers_sent()) {
        http_response_code((int) $statusCode);
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
        header('Pragma: no-cache');
        header('X-Content-Type-Options: nosniff');
        header('X-Frame-Options: SAMEORIGIN');
    }
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function lotto_check_same_origin() {
    if (!isset($_SERVER['HTTP_ORIGIN']) || $_SERVER['HTTP_ORIGIN'] === '') {
        return true;
    }
    $originParts = @parse_url((string) $_SERVER['HTTP_ORIGIN']);
    $host = isset($_SERVER['HTTP_HOST']) ? strtolower((string) $_SERVER['HTTP_HOST']) : '';
    if (!is_array($originParts) || empty($originParts['host']) || $host === '') {
        return false;
    }
    $originHost = strtolower((string) $originParts['host']);
    if (!empty($originParts['port'])) {
        $originHost .= ':' . (int) $originParts['port'];
    }
    $hostWithoutPort = preg_replace('/:\d+$/', '', $host);
    $originWithoutPort = strtolower((string) $originParts['host']);
    return ($originHost === $host || $originWithoutPort === $hostWithoutPort);
}

function lotto_read_json_body() {
    $raw = @file_get_contents('php://input');
    if (!is_string($raw) || trim($raw) === '') {
        return !empty($_POST) ? $_POST : [];
    }
    if (strlen($raw) > 2097152) {
        lotto_send_json(413, ['error' => '요청 데이터 크기가 허용 한도를 초과했습니다.']);
    }
    $decoded = json_decode($raw, true);
    if (!is_array($decoded)) {
        lotto_send_json(400, ['error' => '올바른 JSON 요청 형식이 아닙니다.']);
    }
    return $decoded;
}

$method = isset($_SERVER['REQUEST_METHOD']) ? strtoupper((string) $_SERVER['REQUEST_METHOD']) : 'GET';
if ($method !== 'GET' && $method !== 'POST') {
    lotto_send_json(405, ['error' => 'GET/POST 메서드만 허용됩니다.']);
}

$action = isset($_GET['action']) ? trim((string) $_GET['action']) : '';
if ($action === '' && !empty($_SERVER['PATH_INFO'])) {
    $action = trim((string) $_SERVER['PATH_INFO'], '/');
}

try {
    $privateDir = dothome_auth_sdk_get_private_dir();
    $dbPath = $privateDir . DIRECTORY_SEPARATOR . 'data' . DIRECTORY_SEPARATOR . 'lotto.sqlite';
    $schemaPath = __DIR__ . DIRECTORY_SEPARATOR . 'schema.sql';
    $seedPath = __DIR__ . DIRECTORY_SEPARATOR . 'seed' . DIRECTORY_SEPARATOR . 'lotto_draws.json';

    $pdo = lotto_open_sqlite($dbPath);
    lotto_ensure_schema($pdo, $schemaPath);

    if ($method === 'GET' && ($action === 'health' || $action === '')) {
        lotto_send_json(200, ['ok' => true, 'app' => 'LottoPGC']);
    }

    if ($method === 'GET' && $action === 'draws') {
        $payload = lotto_read_draws_payload($pdo, $seedPath);
        lotto_send_json(200, $payload);
    }

    if ($method === 'POST' && $action === 'sync') {
        if (!lotto_check_same_origin()) {
            lotto_send_json(403, ['error' => '허용되지 않은 출처(Origin)의 요청입니다.']);
        }
        $res = lotto_sync_draws($pdo, $seedPath, 30);
        lotto_send_json($res['status'], $res['body']);
    }

    if ($method === 'GET' && $action === 'entropy') {
        dothome_auth_sdk_require_user();
        $entropy = lotto_fetch_nist_entropy($pdo);
        lotto_send_json(200, $entropy);
    }

    if ($method === 'GET' && $action === 'user-state') {
        $user = dothome_auth_sdk_require_user();
        $state = lotto_read_user_state($pdo, $user['id']);
        lotto_send_json(200, $state);
    }

    if ($method === 'POST' && $action === 'user-state') {
        if (!lotto_check_same_origin()) {
            lotto_send_json(403, ['error' => '허용되지 않은 출처(Origin)의 요청입니다.']);
        }
        $user = dothome_auth_sdk_require_user();
        if (!dothome_auth_sdk_verify_csrf()) {
            lotto_send_json(403, ['error' => '보안 토큰(CSRF)이 만료되었거나 올바르지 않습니다. 페이지를 새로고침해 주세요.']);
        }
        $body = lotto_read_json_body();
        $saved = lotto_write_user_state($pdo, $user['id'], $body);
        lotto_send_json(200, $saved);
    }

    lotto_send_json(404, ['error' => '알 수 없는 API 요청입니다: ' . $action]);
} catch (Exception $e) {
    lotto_send_json(500, ['error' => $e->getMessage()]);
} catch (Throwable $t) {
    lotto_send_json(500, ['error' => $t->getMessage()]);
}
