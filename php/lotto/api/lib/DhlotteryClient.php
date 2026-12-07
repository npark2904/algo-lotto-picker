<?php
if (!defined('LOTTO_API_BOOTSTRAPPED')) {
    http_response_code(403);
    exit('Forbidden');
}

function lotto_run_curl_get($url, $headers, $timeoutSec, $connectSec, $verifySsl) {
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

function lotto_http_get($url, $headers, $timeoutSec = 15, $connectSec = 6) {
    $lastErr = 'HTTP 요청 실패';

    if (function_exists('curl_init')) {
        $res = lotto_run_curl_get($url, $headers, $timeoutSec, $connectSec, true);
        if ($res['ok']) {
            return $res['body'];
        }
        if (in_array($res['errno'], [35, 51, 58, 60, 77], true)) {
            $retry = lotto_run_curl_get($url, $headers, $timeoutSec, $connectSec, false);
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

function lotto_format_date_ymd($raw) {
    $s = preg_replace('/[^0-9]/', '', (string) $raw);
    if (strlen($s) === 8) {
        return substr($s, 0, 4) . '-' . substr($s, 4, 2) . '-' . substr($s, 6, 2);
    }
    return (string) $raw;
}

function lotto_normalize_draw_item($item) {
    if (!is_array($item)) {
        return null;
    }

    $roundRaw = isset($item['ltEpsd']) ? $item['ltEpsd'] : (isset($item['drwNo']) ? $item['drwNo'] : 0);
    $round = (int) $roundRaw;
    if ($round <= 0) {
        return null;
    }

    $keysMain = [
        ['tm1WnNo', 'drwtNo1'],
        ['tm2WnNo', 'drwtNo2'],
        ['tm3WnNo', 'drwtNo3'],
        ['tm4WnNo', 'drwtNo4'],
        ['tm5WnNo', 'drwtNo5'],
        ['tm6WnNo', 'drwtNo6'],
    ];
    $nums = [];
    foreach ($keysMain as $pair) {
        $val = isset($item[$pair[0]]) ? $item[$pair[0]] : (isset($item[$pair[1]]) ? $item[$pair[1]] : 0);
        $n = (int) $val;
        if ($n < 1 || $n > 45) {
            return null;
        }
        $nums[] = $n;
    }
    if (count(array_unique($nums)) !== 6) {
        return null;
    }
    sort($nums, SORT_NUMERIC);

    $bonusRaw = isset($item['bnsWnNo']) ? $item['bnsWnNo'] : (isset($item['bnusNo']) ? $item['bnusNo'] : 0);
    $bonus = (int) $bonusRaw;
    if ($bonus < 1 || $bonus > 45) {
        return null;
    }

    $dateRaw = isset($item['ltRflYmd']) ? $item['ltRflYmd'] : (isset($item['drwNoDate']) ? $item['drwNoDate'] : '');
    $amtRaw = isset($item['rnk1WnAmt']) ? $item['rnk1WnAmt'] : (isset($item['firstWinamnt']) ? $item['firstWinamnt'] : 0);
    $winRaw = isset($item['rnk1WnNope']) ? $item['rnk1WnNope'] : (isset($item['firstPrzwnerCo']) ? $item['firstPrzwnerCo'] : 0);
    $amt2Raw = isset($item['rnk2WnAmt']) ? $item['rnk2WnAmt'] : 0;
    $amt3Raw = isset($item['rnk3WnAmt']) ? $item['rnk3WnAmt'] : 0;
    $amt4Raw = isset($item['rnk4WnAmt']) ? $item['rnk4WnAmt'] : 50000;
    $amt5Raw = isset($item['rnk5WnAmt']) ? $item['rnk5WnAmt'] : 5000;

    return [
        'round' => $round,
        'date' => lotto_format_date_ymd($dateRaw),
        'numbers' => $nums,
        'bonus' => $bonus,
        'firstPrizeAmount' => (int) $amtRaw,
        'firstPrizeWinners' => (int) $winRaw,
        'secondPrizeAmount' => (int) $amt2Raw,
        'thirdPrizeAmount' => (int) $amt3Raw,
        'fourthPrizeAmount' => (int) $amt4Raw > 0 ? (int) $amt4Raw : 50000,
        'fifthPrizeAmount' => (int) $amt5Raw > 0 ? (int) $amt5Raw : 5000,
    ];
}

function lotto_dhlottery_headers() {
    return [
        'User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'Referer: https://www.dhlottery.co.kr/lt645/result',
        'Accept: application/json, text/plain, */*',
        'Accept-Language: ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7',
    ];
}

function lotto_fetch_all_dhlottery() {
    $url = 'https://www.dhlottery.co.kr/lt645/selectPstLt645Info.do?srchLtEpsd=all&_=' . time();
    $body = lotto_http_get($url, lotto_dhlottery_headers(), 25, 8);
    $decoded = json_decode($body, true);

    if (
        !is_array($decoded) ||
        !isset($decoded['data']) ||
        !is_array($decoded['data']) ||
        !isset($decoded['data']['list']) ||
        !is_array($decoded['data']['list']) ||
        count($decoded['data']['list']) === 0
    ) {
        throw new RuntimeException('동행복권 API 응답에 당첨 리스트(data.list)가 비어 있습니다.');
    }

    $byRound = [];
    foreach ($decoded['data']['list'] as $item) {
        $norm = lotto_normalize_draw_item($item);
        if ($norm !== null) {
            $byRound[$norm['round']] = $norm;
        }
    }

    if (count($byRound) === 0) {
        throw new RuntimeException('동행복권 API 응답 파싱 결과가 유효하지 않습니다.');
    }

    ksort($byRound, SORT_NUMERIC);
    return array_values($byRound);
}

function lotto_fetch_single_dhlottery($round) {
    $r = (int) $round;
    $url = 'https://www.dhlottery.co.kr/lt645/selectPstLt645Info.do?srchLtEpsd=' . $r . '&_=' . time();
    $body = lotto_http_get($url, lotto_dhlottery_headers(), 8, 4);
    $decoded = json_decode($body, true);

    if (!is_array($decoded) || !isset($decoded['data']) || !is_array($decoded['data'])) {
        throw new RuntimeException('동행복권 단건 회차 응답 형식이 올바르지 않습니다.');
    }

    $list = isset($decoded['data']['list']) && is_array($decoded['data']['list']) ? $decoded['data']['list'] : [];
    if (count($list) === 0) {
        return null;
    }

    return lotto_normalize_draw_item($list[0]);
}
