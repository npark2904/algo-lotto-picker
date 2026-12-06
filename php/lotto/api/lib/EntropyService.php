<?php
if (!defined('LOTTO_API_BOOTSTRAPPED')) {
    http_response_code(403);
    exit('Forbidden');
}

function lotto_fetch_nist_entropy($pdo) {
    $cacheTtlSec = 55;
    $now = time();
    $cachedRaw = lotto_get_meta($pdo, 'nist_entropy_cache', null);
    $cached = null;

    if (is_string($cachedRaw) && $cachedRaw !== '') {
        $decodedCache = json_decode($cachedRaw, true);
        if (
            is_array($decodedCache) &&
            isset($decodedCache['cachedAtTs']) &&
            isset($decodedCache['nistHex']) &&
            is_string($decodedCache['nistHex'])
        ) {
            $cached = $decodedCache;
            if (($now - (int) $decodedCache['cachedAtTs']) < $cacheTtlSec) {
                return [
                    'source' => 'nist-hybrid',
                    'nistHex' => $decodedCache['nistHex'],
                    'pulseTime' => isset($decodedCache['pulseTime']) ? $decodedCache['pulseTime'] : null,
                    'pulseIndex' => isset($decodedCache['pulseIndex']) ? $decodedCache['pulseIndex'] : null,
                    'cached' => true,
                ];
            }
        }
    }

    $url = 'https://beacon.nist.gov/beacon/2.0/pulse/last';
    $headers = ['Accept: application/json'];

    try {
        $body = lotto_http_get($url, $headers, 4, 3);
        $json = json_decode($body, true);
        $pulse = (is_array($json) && isset($json['pulse']) && is_array($json['pulse'])) ? $json['pulse'] : null;
        $outputValue = ($pulse !== null && isset($pulse['outputValue']) && is_string($pulse['outputValue']))
            ? $pulse['outputValue']
            : '';

        if (!preg_match('/^[0-9a-fA-F]{64,}$/', $outputValue)) {
            throw new RuntimeException('NIST Beacon pulse outputValue invalid');
        }

        $pulseTime = isset($pulse['timeStamp']) ? (string) $pulse['timeStamp'] : lotto_now_utc();
        $pulseIndex = isset($pulse['pulseIndex']) ? $pulse['pulseIndex'] : null;

        $toStore = [
            'cachedAtTs' => $now,
            'nistHex' => $outputValue,
            'pulseTime' => $pulseTime,
            'pulseIndex' => $pulseIndex,
        ];
        lotto_set_meta($pdo, 'nist_entropy_cache', json_encode($toStore, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));

        return [
            'source' => 'nist-hybrid',
            'nistHex' => $outputValue,
            'pulseTime' => $pulseTime,
            'pulseIndex' => $pulseIndex,
            'cached' => false,
        ];
    } catch (Exception $e) {
        if ($cached !== null) {
            return [
                'source' => 'nist-hybrid',
                'nistHex' => $cached['nistHex'],
                'pulseTime' => isset($cached['pulseTime']) ? $cached['pulseTime'] : null,
                'pulseIndex' => isset($cached['pulseIndex']) ? $cached['pulseIndex'] : null,
                'cached' => true,
                'warning' => 'NIST 갱신 지연 (' . $e->getMessage() . ') — 직전 펄스 결합 사용',
            ];
        }
        return [
            'source' => 'local-hw',
            'nistHex' => null,
            'pulseTime' => null,
            'pulseIndex' => null,
            'cached' => false,
            'warning' => 'NIST 비콘 오프라인 (' . $e->getMessage() . ') — 로컬 OS 하드웨어 난수로 동작',
        ];
    } catch (Throwable $t) {
        return [
            'source' => 'local-hw',
            'nistHex' => null,
            'pulseTime' => null,
            'pulseIndex' => null,
            'cached' => false,
            'warning' => 'NIST 비콘 오프라인 — 로컬 OS 하드웨어 난수로 동작',
        ];
    }
}
