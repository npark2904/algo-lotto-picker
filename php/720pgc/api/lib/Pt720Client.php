<?php
if (!defined('P720_API_BOOTSTRAPPED')) {
    http_response_code(403);
    exit('Forbidden');
}

function p720_run_curl_get($url, $headers, $timeoutSec, $connectSec, $verifySsl) {
    $ch = curl_init($url);
    $options = [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_FOLLOWLOCATION => true,
        CURLOPT_MAXREDIRS => 5,
        CURLOPT_TIMEOUT => (int) $timeoutSec,
        CURLOPT_CONNECTTIMEOUT => (int) $connectSec,
        CURLOPT_HTTPHEADER => $headers,
        CURLOPT_SSL_VERIFYPEER => (bool) $verifySsl,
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

    return [
        'ok' => ($errno === 0 && $httpCode >= 200 && $httpCode < 300 && is_string($body) && strlen($body) > 0),
        'httpCode' => $httpCode,
        'errno' => $errno,
        'error' => $error !== '' ? $error : null,
        'body' => is_string($body) ? $body : null,
    ];
}

function p720_http_get($url, $headers, $timeoutSec = 15, $connectSec = 6) {
    $lastErr = 'HTTP 요청 실패';

    if (function_exists('curl_init')) {
        $res = p720_run_curl_get($url, $headers, $timeoutSec, $connectSec, true);
        if ($res['ok']) {
            return $res['body'];
        }
        if (in_array($res['errno'], [35, 51, 58, 60, 77], true)) {
            $retry = p720_run_curl_get($url, $headers, $timeoutSec, $connectSec, false);
            if ($retry['ok']) {
                return $retry['body'];
            }
            $lastErr = $retry['error'] ? $retry['error'] : ('HTTP ' . $retry['httpCode']);
        } else {
            $lastErr = $res['error'] ? $res['error'] : ('HTTP ' . $res['httpCode']);
        }
    }

    if ((bool) ini_get('allow_url_fopen')) {
        $headerLines = implode("\r\n", $headers);
        $ctx = stream_context_create([
            'http' => [
                'method' => 'GET',
                'header' => $headerLines,
                'timeout' => (int) $timeoutSec,
                'ignore_errors' => true,
            ],
            'ssl' => [
                'verify_peer' => true,
                'verify_peer_name' => true,
            ],
        ]);
        $body = @file_get_contents($url, false, $ctx);
        if (is_string($body) && strlen($body) > 0) {
            return $body;
        }
    }

    throw new RuntimeException($lastErr);
}

function p720_format_date_ymd($raw) {
    $s = preg_replace('/[^0-9]/', '', (string) $raw);
    if (strlen($s) === 8) {
        return substr($s, 0, 4) . '-' . substr($s, 4, 2) . '-' . substr($s, 6, 2);
    }
    return (string) $raw;
}

function p720_parse_six_digits($raw) {
    if (is_array($raw) && count($raw) === 6) {
        $out = [];
        foreach ($raw as $v) {
            if (!is_numeric($v)) return null;
            $d = (int) $v;
            if ($d < 0 || $d > 9) return null;
            $out[] = $d;
        }
        return $out;
    }
    $str = trim((string) $raw);
    if (!preg_match('/^\d{1,6}$/', $str)) {
        return null;
    }
    $padded = str_pad($str, 6, '0', STR_PAD_LEFT);
    $out = [];
    for ($i = 0; $i < 6; $i++) {
        $out[] = (int) $padded[$i];
    }
    return $out;
}

function p720_normalize_draw_item($item) {
    if (!is_array($item)) {
        return null;
    }

    $roundRaw = isset($item['psltEpsd']) ? $item['psltEpsd'] : (isset($item['round']) ? $item['round'] : 0);
    $round = (int) $roundRaw;
    if ($round <= 0) {
        return null;
    }

    $groupRaw = isset($item['wnBndNo']) ? $item['wnBndNo'] : (isset($item['group']) ? $item['group'] : 0);
    $group = (int) $groupRaw;
    if ($group < 1 || $group > 5) {
        return null;
    }

    $digits = p720_parse_six_digits(isset($item['wnRnkVl']) ? $item['wnRnkVl'] : (isset($item['digits']) ? $item['digits'] : ''));
    $bonusDigits = p720_parse_six_digits(isset($item['bnsRnkVl']) ? $item['bnsRnkVl'] : (isset($item['bonusDigits']) ? $item['bonusDigits'] : ''));
    if ($digits === null || $bonusDigits === null) {
        return null;
    }

    $dateRaw = isset($item['psltRflYmd']) ? $item['psltRflYmd'] : (isset($item['date']) ? $item['date'] : '');

    return [
        'round' => $round,
        'date' => p720_format_date_ymd($dateRaw),
        'group' => $group,
        'digits' => $digits,
        'bonusDigits' => $bonusDigits,
    ];
}

function p720_dhlottery_headers() {
    return [
        'User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'Referer: https://www.dhlottery.co.kr/pt720/result',
        'Accept: application/json, text/plain, */*',
        'Accept-Language: ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7',
    ];
}

function p720_fetch_all_dhlottery() {
    $url = 'https://www.dhlottery.co.kr/pt720/selectPstPt720WnList.do?_=' . time();
    $body = p720_http_get($url, p720_dhlottery_headers(), 25, 8);
    $decoded = json_decode($body, true);

    if (
        !is_array($decoded) ||
        !isset($decoded['data']) ||
        !is_array($decoded['data']) ||
        !isset($decoded['data']['result']) ||
        !is_array($decoded['data']['result']) ||
        count($decoded['data']['result']) === 0
    ) {
        throw new RuntimeException('동행복권 연금복권 API 응답(data.result)이 비어 있습니다.');
    }

    $byRound = [];
    foreach ($decoded['data']['result'] as $item) {
        $norm = p720_normalize_draw_item($item);
        if ($norm !== null) {
            $byRound[$norm['round']] = $norm;
        }
    }

    if (count($byRound) === 0) {
        throw new RuntimeException('동행복권 연금복권 API 응답 파싱 결과가 유효하지 않습니다.');
    }

    ksort($byRound, SORT_NUMERIC);
    return array_values($byRound);
}

function p720_fetch_single_dhlottery($round) {
    $r = (int) $round;
    $url = 'https://www.dhlottery.co.kr/pt720/selectPstPt720Info.do?srchPsltEpsd=' . $r . '&_=' . time();
    $body = p720_http_get($url, p720_dhlottery_headers(), 8, 4);
    $decoded = json_decode($body, true);

    if (!is_array($decoded) || !isset($decoded['data']) || !is_array($decoded['data'])) {
        throw new RuntimeException('동행복권 연금복권 단건 회차 응답 형식이 올바르지 않습니다.');
    }

    $list = isset($decoded['data']['result']) && is_array($decoded['data']['result']) ? $decoded['data']['result'] : [];
    $first = null;
    $bonus = null;
    foreach ($list as $row) {
        if (!is_array($row) || !isset($row['psltEpsd']) || (int) $row['psltEpsd'] !== $r) {
            continue;
        }
        $sq = isset($row['wnSqNo']) ? (int) $row['wnSqNo'] : 0;
        if ($sq === 1) {
            $first = $row;
        } elseif ($sq === 21) {
            $bonus = $row;
        }
    }

    if ($first === null || $bonus === null) {
        return null;
    }

    return p720_normalize_draw_item([
        'psltEpsd' => $r,
        'psltRflYmd' => isset($first['psltRflYmd']) ? $first['psltRflYmd'] : '',
        'wnBndNo' => isset($first['wnBndNo']) ? $first['wnBndNo'] : 0,
        'wnRnkVl' => isset($first['wnRnkVl']) ? $first['wnRnkVl'] : '',
        'bnsRnkVl' => isset($bonus['wnRnkVl']) ? $bonus['wnRnkVl'] : '',
    ]);
}
