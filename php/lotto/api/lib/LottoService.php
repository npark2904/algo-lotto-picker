<?php
if (!defined('LOTTO_API_BOOTSTRAPPED')) {
    http_response_code(403);
    exit('Forbidden');
}

function lotto_insert_draws_batch($pdo, $draws) {
    $pdo->beginTransaction();
    try {
        $stmt = $pdo->prepare(
            'INSERT OR REPLACE INTO draws
             (round, draw_date, n1, n2, n3, n4, n5, n6, bonus, first_prize_amount, first_prize_winners,
              second_prize_amount, third_prize_amount, fourth_prize_amount, fifth_prize_amount)
             VALUES (:round, :draw_date, :n1, :n2, :n3, :n4, :n5, :n6, :bonus, :amt, :winners, :amt2, :amt3, :amt4, :amt5)'
        );
        foreach ($draws as $d) {
            $nums = $d['numbers'];
            $stmt->execute([
                ':round' => (int) $d['round'],
                ':draw_date' => (string) $d['date'],
                ':n1' => (int) $nums[0],
                ':n2' => (int) $nums[1],
                ':n3' => (int) $nums[2],
                ':n4' => (int) $nums[3],
                ':n5' => (int) $nums[4],
                ':n6' => (int) $nums[5],
                ':bonus' => (int) $d['bonus'],
                ':amt' => isset($d['firstPrizeAmount']) ? (int) $d['firstPrizeAmount'] : 0,
                ':winners' => isset($d['firstPrizeWinners']) ? (int) $d['firstPrizeWinners'] : 0,
                ':amt2' => isset($d['secondPrizeAmount']) ? (int) $d['secondPrizeAmount'] : 0,
                ':amt3' => isset($d['thirdPrizeAmount']) ? (int) $d['thirdPrizeAmount'] : 0,
                ':amt4' => isset($d['fourthPrizeAmount']) && (int) $d['fourthPrizeAmount'] > 0 ? (int) $d['fourthPrizeAmount'] : 50000,
                ':amt5' => isset($d['fifthPrizeAmount']) && (int) $d['fifthPrizeAmount'] > 0 ? (int) $d['fifthPrizeAmount'] : 5000,
            ]);
        }
        $pdo->commit();
    } catch (Exception $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    } catch (Throwable $t) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $t;
    }
}

function lotto_generate_fallback_seed_draws($count = 160) {
    $seed = 20261205;
    $draws = [];
    $baseTs = strtotime('2023-11-11T00:00:00Z');

    for ($i = 0; $i < $count; $i++) {
        $pool = range(1, 45);
        for ($j = count($pool) - 1; $j > 0; $j--) {
            $seed = ($seed * 1664525 + 1013904223) & 0xFFFFFFFF;
            $r = $seed / 4294967296.0;
            $k = (int) floor($r * ($j + 1));
            $tmp = $pool[$j];
            $pool[$j] = $pool[$k];
            $pool[$k] = $tmp;
        }
        $nums = array_slice($pool, 0, 6);
        sort($nums, SORT_NUMERIC);
        $bonus = $pool[6];

        $seed = ($seed * 1664525 + 1013904223) & 0xFFFFFFFF;
        $amt = 1800000000 + (int) floor(($seed / 4294967296.0) * 1400000000);
        $seed = ($seed * 1664525 + 1013904223) & 0xFFFFFFFF;
        $winners = 8 + (int) floor(($seed / 4294967296.0) * 14);

        $draws[] = [
            'round' => 1093 + $i,
            'date' => gmdate('Y-m-d', $baseTs + $i * 7 * 86400),
            'numbers' => $nums,
            'bonus' => $bonus,
            'firstPrizeAmount' => $amt,
            'firstPrizeWinners' => $winners,
            'secondPrizeAmount' => 55000000,
            'thirdPrizeAmount' => 1450000,
            'fourthPrizeAmount' => 50000,
            'fifthPrizeAmount' => 5000,
        ];
    }
    return $draws;
}

function lotto_seed_draws_if_empty($pdo, $seedFilePath) {
    $count = (int) $pdo->query('SELECT COUNT(*) FROM draws')->fetchColumn();
    if ($count > 0) {
        return;
    }

    if (is_string($seedFilePath) && is_file($seedFilePath)) {
        $raw = @file_get_contents($seedFilePath);
        if (is_string($raw) && $raw !== '') {
            $decoded = json_decode($raw, true);
            if (is_array($decoded) && isset($decoded['draws']) && is_array($decoded['draws'])) {
                $valid = [];
                foreach ($decoded['draws'] as $item) {
                    if (
                        is_array($item) &&
                        isset($item['round'], $item['numbers'], $item['bonus']) &&
                        is_array($item['numbers']) &&
                        count($item['numbers']) === 6
                    ) {
                        $nums = array_map('intval', $item['numbers']);
                        sort($nums, SORT_NUMERIC);
                        $valid[] = [
                            'round' => (int) $item['round'],
                            'date' => isset($item['date']) ? (string) $item['date'] : '',
                            'numbers' => $nums,
                            'bonus' => (int) $item['bonus'],
                            'firstPrizeAmount' => isset($item['firstPrizeAmount']) ? (int) $item['firstPrizeAmount'] : 0,
                            'firstPrizeWinners' => isset($item['firstPrizeWinners']) ? (int) $item['firstPrizeWinners'] : 0,
                            'secondPrizeAmount' => isset($item['secondPrizeAmount']) ? (int) $item['secondPrizeAmount'] : 0,
                            'thirdPrizeAmount' => isset($item['thirdPrizeAmount']) ? (int) $item['thirdPrizeAmount'] : 0,
                            'fourthPrizeAmount' => isset($item['fourthPrizeAmount']) && (int) $item['fourthPrizeAmount'] > 0 ? (int) $item['fourthPrizeAmount'] : 50000,
                            'fifthPrizeAmount' => isset($item['fifthPrizeAmount']) && (int) $item['fifthPrizeAmount'] > 0 ? (int) $item['fifthPrizeAmount'] : 5000,
                        ];
                    }
                }
                if (count($valid) > 0) {
                    lotto_insert_draws_batch($pdo, $valid);
                    $src = isset($decoded['source']) && is_string($decoded['source']) ? $decoded['source'] : 'dhlottery';
                    $syncedAt = isset($decoded['lastSyncedAt']) && is_string($decoded['lastSyncedAt'])
                        ? $decoded['lastSyncedAt']
                        : lotto_now_utc();
                    lotto_set_meta($pdo, 'draws_source', $src);
                    lotto_set_meta($pdo, 'draws_last_synced_at', $syncedAt);
                    return;
                }
            }
        }
    }

    try {
        $all = lotto_fetch_all_dhlottery();
        lotto_insert_draws_batch($pdo, $all);
        lotto_set_meta($pdo, 'draws_source', 'dhlottery');
        lotto_set_meta($pdo, 'draws_last_synced_at', lotto_now_utc());
    } catch (Exception $e) {
        $seedDraws = lotto_generate_fallback_seed_draws(160);
        lotto_insert_draws_batch($pdo, $seedDraws);
        lotto_set_meta($pdo, 'draws_source', 'fallback-seed');
        lotto_set_meta($pdo, 'draws_last_synced_at', lotto_now_utc());
    }
}

function lotto_query_draws_payload($pdo, $warning = null) {
    $rows = $pdo->query(
        'SELECT round, draw_date, n1, n2, n3, n4, n5, n6, bonus, first_prize_amount, first_prize_winners,
                second_prize_amount, third_prize_amount, fourth_prize_amount, fifth_prize_amount
         FROM draws ORDER BY round ASC'
    )->fetchAll();

    $draws = [];
    $latestRound = 0;
    foreach ($rows as $row) {
        $round = (int) $row['round'];
        if ($round > $latestRound) {
            $latestRound = $round;
        }
        $draws[] = [
            'round' => $round,
            'date' => (string) $row['draw_date'],
            'numbers' => [
                (int) $row['n1'],
                (int) $row['n2'],
                (int) $row['n3'],
                (int) $row['n4'],
                (int) $row['n5'],
                (int) $row['n6'],
            ],
            'bonus' => (int) $row['bonus'],
            'firstPrizeAmount' => (int) $row['first_prize_amount'],
            'firstPrizeWinners' => (int) $row['first_prize_winners'],
            'secondPrizeAmount' => (int) $row['second_prize_amount'],
            'thirdPrizeAmount' => (int) $row['third_prize_amount'],
            'fourthPrizeAmount' => (int) $row['fourth_prize_amount'],
            'fifthPrizeAmount' => (int) $row['fifth_prize_amount'],
        ];
    }

    $payload = [
        'draws' => $draws,
        'source' => lotto_get_meta($pdo, 'draws_source', 'dhlottery'),
        'lastSyncedAt' => lotto_get_meta($pdo, 'draws_last_synced_at', null),
        'latestRound' => $latestRound,
    ];
    if ($warning !== null && $warning !== '') {
        $payload['warning'] = $warning;
    }
    return $payload;
}

function lotto_backfill_prize_amounts_if_needed($pdo, $seedFilePath) {
    $missing = (int) $pdo->query(
        'SELECT COUNT(*) FROM draws WHERE second_prize_amount = 0 AND third_prize_amount = 0'
    )->fetchColumn();
    if ($missing <= 0 || !is_string($seedFilePath) || !is_file($seedFilePath)) {
        return;
    }
    $raw = @file_get_contents($seedFilePath);
    if (!is_string($raw) || $raw === '') {
        return;
    }
    $decoded = json_decode($raw, true);
    if (!is_array($decoded) || !isset($decoded['draws']) || !is_array($decoded['draws'])) {
        return;
    }
    $pdo->beginTransaction();
    try {
        $stmt = $pdo->prepare(
            'UPDATE draws SET second_prize_amount = :amt2, third_prize_amount = :amt3,
                    fourth_prize_amount = :amt4, fifth_prize_amount = :amt5
             WHERE round = :round AND second_prize_amount = 0 AND third_prize_amount = 0'
        );
        foreach ($decoded['draws'] as $item) {
            if (!is_array($item) || !isset($item['round'])) {
                continue;
            }
            $stmt->execute([
                ':round' => (int) $item['round'],
                ':amt2' => isset($item['secondPrizeAmount']) ? (int) $item['secondPrizeAmount'] : 0,
                ':amt3' => isset($item['thirdPrizeAmount']) ? (int) $item['thirdPrizeAmount'] : 0,
                ':amt4' => isset($item['fourthPrizeAmount']) && (int) $item['fourthPrizeAmount'] > 0 ? (int) $item['fourthPrizeAmount'] : 50000,
                ':amt5' => isset($item['fifthPrizeAmount']) && (int) $item['fifthPrizeAmount'] > 0 ? (int) $item['fifthPrizeAmount'] : 5000,
            ]);
        }
        $pdo->commit();
    } catch (Exception $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
    } catch (Throwable $t) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
    }
}

function lotto_read_draws_payload($pdo, $seedFilePath) {
    lotto_seed_draws_if_empty($pdo, $seedFilePath);
    lotto_backfill_prize_amounts_if_needed($pdo, $seedFilePath);
    return lotto_query_draws_payload($pdo);
}

function lotto_sync_draws($pdo, $seedFilePath, $cooldownSec = 30) {
    lotto_seed_draws_if_empty($pdo, $seedFilePath);

    $now = time();
    $lastAttemptTs = (int) lotto_get_meta($pdo, 'draws_last_sync_attempt_ts', '0');
    if ($lastAttemptTs > 0 && ($now - $lastAttemptTs) < $cooldownSec) {
        $remain = $cooldownSec - ($now - $lastAttemptTs);
        return [
            'status' => 429,
            'body' => [
                'error' => '동기화는 잠시 후(' . $remain . '초 뒤) 다시 시도해 주세요.',
                'retryAfterSec' => $remain,
            ],
        ];
    }

    lotto_set_meta($pdo, 'draws_last_sync_attempt_ts', (string) $now);

    $maxRound = (int) $pdo->query('SELECT COALESCE(MAX(round), 0) FROM draws')->fetchColumn();
    $source = lotto_get_meta($pdo, 'draws_source', 'fallback-seed');
    $warning = null;

    if ($maxRound > 0 && $source === 'dhlottery') {
        $incrementalAdded = [];
        $incrementalError = null;
        $nextRound = $maxRound + 1;

        for ($step = 0; $step < 30; $step++) {
            try {
                $item = lotto_fetch_single_dhlottery($nextRound);
                if ($item === null) {
                    break;
                }
                $incrementalAdded[] = $item;
                $nextRound++;
            } catch (Exception $e) {
                $incrementalError = $e->getMessage();
                break;
            }
        }

        if (count($incrementalAdded) > 0) {
            lotto_insert_draws_batch($pdo, $incrementalAdded);
            lotto_set_meta($pdo, 'draws_last_synced_at', lotto_now_utc());
            return ['status' => 200, 'body' => lotto_query_draws_payload($pdo)];
        }

        if ($incrementalError === null) {
            lotto_set_meta($pdo, 'draws_last_synced_at', lotto_now_utc());
            return ['status' => 200, 'body' => lotto_query_draws_payload($pdo)];
        }

        // Fall back to full fetch if incremental check failed
        try {
            $all = lotto_fetch_all_dhlottery();
            lotto_insert_draws_batch($pdo, $all);
            lotto_set_meta($pdo, 'draws_source', 'dhlottery');
            lotto_set_meta($pdo, 'draws_last_synced_at', lotto_now_utc());
            return ['status' => 200, 'body' => lotto_query_draws_payload($pdo)];
        } catch (Exception $allErr) {
            $warning = '최신 회차 조회 실패 (' . $allErr->getMessage() . ') — 로컬 캐시 사용 중';
            return ['status' => 200, 'body' => lotto_query_draws_payload($pdo, $warning)];
        }
    }

    // Full sync path (e.g. from fallback-seed or empty DB)
    try {
        $all = lotto_fetch_all_dhlottery();
        if ($source !== 'dhlottery') {
            $pdo->exec('DELETE FROM draws');
        }
        lotto_insert_draws_batch($pdo, $all);
        lotto_set_meta($pdo, 'draws_source', 'dhlottery');
        lotto_set_meta($pdo, 'draws_last_synced_at', lotto_now_utc());
        return ['status' => 200, 'body' => lotto_query_draws_payload($pdo)];
    } catch (Exception $e) {
        $warning = '동행복권 서버 접속 실패 (' . $e->getMessage() . ') — 기존 캐시 사용 중';
        return ['status' => 200, 'body' => lotto_query_draws_payload($pdo, $warning)];
    }
}

function lotto_clamp_int($val, $min, $max, $fallback) {
    if (!is_numeric($val)) {
        return $fallback;
    }
    $n = (int) floor((float) $val);
    if ($n < $min) return $min;
    if ($n > $max) return $max;
    return $n;
}

function lotto_normalize_number_list($raw, $maxLen = null) {
    if (!is_array($raw)) {
        return [];
    }
    $seen = [];
    $out = [];
    foreach ($raw as $item) {
        if (!is_numeric($item)) {
            continue;
        }
        $n = (int) $item;
        if ($n >= 1 && $n <= 45 && !isset($seen[$n])) {
            $seen[$n] = true;
            $out[] = $n;
            if ($maxLen !== null && count($out) >= $maxLen) {
                break;
            }
        }
    }
    sort($out, SORT_NUMERIC);
    return $out;
}

function lotto_normalize_personal_games($rawGames, $prefix) {
    if (!is_array($rawGames)) {
        return [];
    }
    $validFill = ['manual' => true, 'semi' => true, 'auto' => true];
    $games = [];
    $idx = 0;
    foreach ($rawGames as $g) {
        if (count($games) >= 5) {
            break;
        }
        $idx++;
        if (!is_array($g)) {
            continue;
        }
        $numbers = lotto_normalize_number_list(isset($g['numbers']) ? $g['numbers'] : [], 6);
        if (count($numbers) !== 6) {
            continue;
        }
        $fill = (isset($g['fillType']) && is_string($g['fillType']) && isset($validFill[$g['fillType']]))
            ? $g['fillType']
            : 'manual';
        $numMap = array_flip($numbers);
        $autoNums = [];
        if (isset($g['autoNumbers']) && is_array($g['autoNumbers'])) {
            foreach (lotto_normalize_number_list($g['autoNumbers'], 6) as $an) {
                if (isset($numMap[$an])) {
                    $autoNums[] = $an;
                }
            }
        }
        $row = [
            'id' => (isset($g['id']) && is_string($g['id']) && trim($g['id']) !== '') ? $g['id'] : ($prefix . '-' . $idx),
            'numbers' => $numbers,
            'fillType' => $fill,
        ];
        if (count($autoNums) > 0) {
            $row['autoNumbers'] = $autoNums;
        }
        $games[] = $row;
    }
    return $games;
}

function lotto_extract_unique_from_games($games) {
    $seen = [];
    foreach ($games as $g) {
        if (!isset($g['numbers']) || !is_array($g['numbers'])) {
            continue;
        }
        foreach ($g['numbers'] as $n) {
            $num = (int) $n;
            if ($num >= 1 && $num <= 45) {
                $seen[$num] = true;
            }
        }
    }
    $out = array_keys($seen);
    sort($out, SORT_NUMERIC);
    return $out;
}

function lotto_normalize_personal_input($raw) {
    $defaults = [
        'enabled' => true,
        'groupA' => [],
        'groupB' => [],
        'gamesA' => [],
        'gamesB' => [],
        'favoriteSets' => [],
        'excluded' => [],
        'pickMinA' => 1,
        'pickMaxA' => 2,
        'pickMinB' => 1,
        'pickMaxB' => 2,
        'condensedLines' => 3,
        'hedgeLines' => 2,
    ];
    if (!is_array($raw)) {
        return $defaults;
    }

    $excluded = lotto_normalize_number_list(isset($raw['excluded']) ? $raw['excluded'] : [], 20);
    $rawGroupA = lotto_normalize_number_list(isset($raw['groupA']) ? $raw['groupA'] : []);
    $rawGroupB = lotto_normalize_number_list(isset($raw['groupB']) ? $raw['groupB'] : []);

    $gamesA = [];
    $hasGamesA = isset($raw['gamesA']) && is_array($raw['gamesA']);
    if ($hasGamesA) {
        $gamesA = lotto_normalize_personal_games($raw['gamesA'], 'pick-a');
    } elseif (count($rawGroupA) === 6) {
        $gamesA = [['id' => 'pick-a-1', 'numbers' => $rawGroupA, 'fillType' => 'manual']];
    }

    $gamesB = [];
    $hasGamesB = isset($raw['gamesB']) && is_array($raw['gamesB']);
    if ($hasGamesB) {
        $gamesB = lotto_normalize_personal_games($raw['gamesB'], 'pick-b');
    } elseif (count($rawGroupB) === 6) {
        $gamesB = [['id' => 'pick-b-1', 'numbers' => $rawGroupB, 'fillType' => 'manual']];
    }

    $groupA = count($gamesA) > 0 ? lotto_extract_unique_from_games($gamesA) : ($hasGamesA ? [] : $rawGroupA);
    $groupB = count($gamesB) > 0 ? lotto_extract_unique_from_games($gamesB) : ($hasGamesB ? [] : $rawGroupB);

    $pickMinA = lotto_clamp_int(isset($raw['pickMinA']) ? $raw['pickMinA'] : null, 1, 4, 1);
    $pickMaxA = lotto_clamp_int(isset($raw['pickMaxA']) ? $raw['pickMaxA'] : null, $pickMinA, 4, max($pickMinA, 2));
    $pickMinB = lotto_clamp_int(isset($raw['pickMinB']) ? $raw['pickMinB'] : null, 0, 4, 1);
    $pickMaxB = lotto_clamp_int(isset($raw['pickMaxB']) ? $raw['pickMaxB'] : null, $pickMinB, 4, max($pickMinB, 2));

    $favoriteSets = [];
    if (isset($raw['favoriteSets']) && is_array($raw['favoriteSets'])) {
        foreach ($raw['favoriteSets'] as $idx => $item) {
            if (count($favoriteSets) >= 20) {
                break;
            }
            if (!is_array($item)) {
                continue;
            }
            $favA = isset($item['gamesA']) && is_array($item['gamesA'])
                ? lotto_normalize_personal_games($item['gamesA'], 'fav-a')
                : [];
            $favB = isset($item['gamesB']) && is_array($item['gamesB'])
                ? lotto_normalize_personal_games($item['gamesB'], 'fav-b')
                : [];
            if (count($favA) === 0 && count($favB) === 0) {
                continue;
            }
            $name = isset($item['name']) && is_string($item['name']) && trim($item['name']) !== ''
                ? mb_substr(trim($item['name']), 0, 40)
                : ('자주 구매 #' . (count($favoriteSets) + 1));
            $favoriteSets[] = [
                'id' => isset($item['id']) && is_string($item['id']) && trim($item['id']) !== ''
                    ? $item['id']
                    : ('fav-' . ($idx + 1)),
                'name' => $name,
                'gamesA' => $favA,
                'gamesB' => $favB,
                'createdAt' => isset($item['createdAt']) && is_string($item['createdAt']) && trim($item['createdAt']) !== ''
                    ? $item['createdAt']
                    : gmdate('c'),
            ];
        }
    }

    return [
        'enabled' => array_key_exists('enabled', $raw) ? (bool) $raw['enabled'] : true,
        'groupA' => $groupA,
        'groupB' => $groupB,
        'gamesA' => $gamesA,
        'gamesB' => $gamesB,
        'favoriteSets' => $favoriteSets,
        'excluded' => $excluded,
        'pickMinA' => $pickMinA,
        'pickMaxA' => $pickMaxA,
        'pickMinB' => $pickMinB,
        'pickMaxB' => $pickMaxB,
        'condensedLines' => lotto_clamp_int(isset($raw['condensedLines']) ? $raw['condensedLines'] : null, 0, 10, 3),
        'hedgeLines' => lotto_clamp_int(isset($raw['hedgeLines']) ? $raw['hedgeLines'] : null, 0, 10, 2),
    ];
}

function lotto_canonicalize_slip_rows($rawRows) {
    $keys = ['A', 'B', 'C', 'D', 'E'];
    $validSet = array_flip($keys);
    $valid = [];
    if (is_array($rawRows)) {
        foreach ($rawRows as $item) {
            if (is_string($item) && isset($validSet[$item])) {
                $valid[] = $item;
                if (count($valid) >= 5) {
                    break;
                }
            }
        }
    }
    if (count($valid) === 0) {
        return ['A'];
    }
    $remap = [];
    $out = [];
    foreach ($valid as $key) {
        if (!isset($remap[$key])) {
            $remap[$key] = $keys[count($remap)];
        }
        $out[] = $remap[$key];
    }
    return $out;
}

function lotto_default_purchase_plan() {
    return [
        'slips' => [
            [
                'id' => 'slip-1',
                'rows' => ['A', 'A', 'B', 'C', 'D'],
                'presetId' => 'current',
            ],
        ],
    ];
}

// Mirrors sanitizeNumberList in src/utils/purchasePlan.ts: 1~45 integers, unique, ascending, at most $maxCount.
function lotto_sanitize_slip_number_list($raw, $maxCount, $forbidden) {
    if (!is_array($raw)) {
        return null;
    }
    $seen = [];
    foreach ($raw as $item) {
        if (!is_numeric($item)) {
            continue;
        }
        $n = (int) floor((float) $item);
        if ($n < 1 || $n > 45) {
            continue;
        }
        if (in_array($n, $forbidden, true)) {
            continue;
        }
        $seen[$n] = true;
        if (count($seen) >= $maxCount) {
            break;
        }
    }
    if (count($seen) === 0) {
        return null;
    }
    $out = array_keys($seen);
    sort($out);
    return $out;
}

// Mirrors recommendedPoolSize in src/utils/purchasePlan.ts
function lotto_recommended_pool_size($distinctGames) {
    if ($distinctGames <= 3) return 15;
    if ($distinctGames <= 4) return 21;
    if ($distinctGames <= 5) return 24;
    if ($distinctGames <= 6) return 28;
    if ($distinctGames <= 7) return 32;
    if ($distinctGames <= 12) return 36;
    if ($distinctGames <= 14) return 40;
    return 45;
}

function lotto_normalize_arrangement($raw, $slips) {
    if (!is_array($raw) || !isset($raw['mode'])) {
        return null;
    }
    if ($raw['mode'] !== 'spread' && $raw['mode'] !== 'concentrated') {
        return null;
    }
    $distinctGames = 0;
    foreach ($slips as $slip) {
        $distinctGames += count(array_unique($slip['rows']));
    }
    $out = [
        'mode' => $raw['mode'],
        'poolSize' => lotto_clamp_int(
            isset($raw['poolSize']) ? $raw['poolSize'] : null,
            15,
            45,
            lotto_recommended_pool_size($distinctGames)
        ),
    ];
    if (isset($raw['auto']) && is_bool($raw['auto'])) {
        $out['auto'] = $raw['auto'];
    }
    // Phase 9B: only 1 or 2 are stored (0 / anything else = off)
    // (client / Node: Number(x) is exactly 1 or 2; fractions such as 1.5 are dropped, not floored)
    if (isset($raw['crowdAvoid']) && !is_bool($raw['crowdAvoid']) && is_numeric($raw['crowdAvoid'])) {
        $crowdRaw = (float) $raw['crowdAvoid'];
        if ($crowdRaw === 1.0 || $crowdRaw === 2.0) {
            $out['crowdAvoid'] = (int) $crowdRaw;
        }
    }
    return $out;
}

function lotto_normalize_purchase_plan($raw) {
    if (!is_array($raw) || !isset($raw['slips']) || !is_array($raw['slips']) || count($raw['slips']) === 0) {
        return lotto_default_purchase_plan();
    }

    $slips = [];
    $idx = 0;
    foreach ($raw['slips'] as $item) {
        if (count($slips) >= 20) {
            break;
        }
        $idx++;
        $s = is_array($item) ? $item : [];
        $rows = isset($s['rows']) && is_array($s['rows']) && count($s['rows']) > 0
            ? lotto_canonicalize_slip_rows($s['rows'])
            : ['A', 'B', 'C', 'D', 'E'];

        $slip = [
            'id' => (isset($s['id']) && is_string($s['id']) && trim($s['id']) !== '') ? $s['id'] : ('slip-' . $idx),
            'rows' => $rows,
            'allowSameNumbersWithOtherSets' => isset($s['allowSameNumbersWithOtherSets'])
                ? (bool) $s['allowSameNumbersWithOtherSets']
                : false,
            'presetId' => (isset($s['presetId']) && is_string($s['presetId']) && trim($s['presetId']) !== '')
                ? $s['presetId']
                : 'current',
        ];
        if (isset($s['customWeights']) && is_array($s['customWeights'])) {
            $slip['customWeights'] = $s['customWeights'];
        }
        if (isset($s['customEnabled']) && is_array($s['customEnabled'])) {
            $slip['customEnabled'] = $s['customEnabled'];
        }
        if (isset($s['customParams']) && is_array($s['customParams'])) {
            $slip['customParams'] = $s['customParams'];
        }
        if (isset($s['customFilterConfig']) && is_array($s['customFilterConfig'])) {
            $slip['customFilterConfig'] = $s['customFilterConfig'];
        }
        $fixedNumbers = lotto_sanitize_slip_number_list(
            isset($s['fixedNumbers']) ? $s['fixedNumbers'] : null,
            5,
            []
        );
        if ($fixedNumbers !== null) {
            $slip['fixedNumbers'] = $fixedNumbers;
        }
        $excludedNumbers = lotto_sanitize_slip_number_list(
            isset($s['excludedNumbers']) ? $s['excludedNumbers'] : null,
            20,
            $fixedNumbers !== null ? $fixedNumbers : []
        );
        if ($excludedNumbers !== null) {
            $slip['excludedNumbers'] = $excludedNumbers;
        }
        $slips[] = $slip;
    }

    $plan = ['slips' => $slips];
    $arrangement = lotto_normalize_arrangement(isset($raw['arrangement']) ? $raw['arrangement'] : null, $slips);
    if ($arrangement !== null) {
        $plan['arrangement'] = $arrangement;
    }
    return $plan;
}

function lotto_default_user_state() {
    return [
        'savedTickets' => [],
        'manualPickHistory' => [],
        'customPresets' => [],
        'activePreset' => 'balanced',
        'weights' => [
            'meanReversion' => 35,
            'gapHazard' => 25,
            'emaMomentum' => 15,
            'markovSynergy' => 15,
            'hurstSpectral' => 0,
            'windowRule' => 0,
            'analogSegment' => 0,
            'separatedChain' => 0,
            'personalCondenser' => 10,
        ],
        'personalInput' => lotto_normalize_personal_input(null),
        'purchasePlan' => lotto_default_purchase_plan(),
    ];
}

function lotto_normalize_weights($raw) {
    $def = lotto_default_user_state()['weights'];
    if (!is_array($raw)) {
        return $def;
    }
    $out = [];
    foreach ($def as $k => $v) {
        $out[$k] = isset($raw[$k]) && is_numeric($raw[$k]) ? (float) $raw[$k] : $v;
    }
    return $out;
}

function lotto_read_user_state($pdo, $userId) {
    $uid = (int) $userId;
    $defaults = lotto_default_user_state();

    $cfgStmt = $pdo->prepare(
        'SELECT active_preset, weights_json, enabled_json, params_json, filter_config_json,
                custom_presets_json, personal_input_json, purchase_plan_json
         FROM user_configs WHERE user_id = :uid'
    );
    $cfgStmt->execute([':uid' => $uid]);
    $cfg = $cfgStmt->fetch();

    $state = $defaults;
    if ($cfg) {
        $state['activePreset'] = is_string($cfg['active_preset']) && $cfg['active_preset'] !== ''
            ? $cfg['active_preset']
            : $defaults['activePreset'];
        $w = json_decode((string) $cfg['weights_json'], true);
        $state['weights'] = lotto_normalize_weights($w);
        $cp = json_decode((string) $cfg['custom_presets_json'], true);
        $state['customPresets'] = is_array($cp) ? $cp : [];
        $pi = json_decode((string) $cfg['personal_input_json'], true);
        $state['personalInput'] = lotto_normalize_personal_input($pi);
        $pp = json_decode((string) $cfg['purchase_plan_json'], true);
        $state['purchasePlan'] = lotto_normalize_purchase_plan($pp);

        if (!empty($cfg['enabled_json'])) {
            $en = json_decode((string) $cfg['enabled_json'], true);
            if (is_array($en)) {
                $state['enabledMap'] = $en;
            }
        }
        if (!empty($cfg['params_json'])) {
            $pm = json_decode((string) $cfg['params_json'], true);
            if (is_array($pm)) {
                $state['params'] = $pm;
            }
        }
        if (!empty($cfg['filter_config_json'])) {
            $fc = json_decode((string) $cfg['filter_config_json'], true);
            if (is_array($fc)) {
                $state['filterConfig'] = $fc;
            }
        }
    }

    $tStmt = $pdo->prepare(
        'SELECT id, created_at, target_round, preset_name, purchase_plan_json, tickets_json
         FROM saved_tickets WHERE user_id = :uid ORDER BY sort_order ASC, created_at DESC'
    );
    $tStmt->execute([':uid' => $uid]);
    $savedTickets = [];
    foreach ($tStmt->fetchAll() as $row) {
        $tickets = json_decode((string) $row['tickets_json'], true);
        $item = [
            'id' => (string) $row['id'],
            'createdAt' => (string) $row['created_at'],
            'targetRound' => (int) $row['target_round'],
            'presetName' => (string) $row['preset_name'],
            'tickets' => is_array($tickets) ? $tickets : [],
        ];
        if (!empty($row['purchase_plan_json'])) {
            $plan = json_decode((string) $row['purchase_plan_json'], true);
            if (is_array($plan)) {
                $item['purchasePlan'] = $plan;
            }
        }
        $savedTickets[] = $item;
    }
    $state['savedTickets'] = $savedTickets;

    $mStmt = $pdo->prepare(
        'SELECT id, created_at, target_round, group_a_json, group_b_json, games_a_json, games_b_json, note
         FROM manual_pick_history WHERE user_id = :uid ORDER BY sort_order ASC, created_at DESC'
    );
    $mStmt->execute([':uid' => $uid]);
    $manualHistory = [];
    foreach ($mStmt->fetchAll() as $row) {
        $gA = json_decode((string) $row['group_a_json'], true);
        $gB = json_decode((string) $row['group_b_json'], true);
        $rec = [
            'id' => (string) $row['id'],
            'createdAt' => (string) $row['created_at'],
            'targetRound' => (int) $row['target_round'],
            'groupA' => is_array($gA) ? $gA : [],
            'groupB' => is_array($gB) ? $gB : [],
        ];
        if (!empty($row['games_a_json'])) {
            $ga = json_decode((string) $row['games_a_json'], true);
            if (is_array($ga)) {
                $rec['gamesA'] = $ga;
            }
        }
        if (!empty($row['games_b_json'])) {
            $gb = json_decode((string) $row['games_b_json'], true);
            if (is_array($gb)) {
                $rec['gamesB'] = $gb;
            }
        }
        if ($row['note'] !== null && $row['note'] !== '') {
            $rec['note'] = (string) $row['note'];
        }
        $manualHistory[] = $rec;
    }
    $state['manualPickHistory'] = $manualHistory;

    return $state;
}

function lotto_write_user_state($pdo, $userId, $input) {
    $uid = (int) $userId;
    if (!is_array($input)) {
        $input = [];
    }
    $defaults = lotto_default_user_state();

    $activePreset = (isset($input['activePreset']) && is_string($input['activePreset']) && trim($input['activePreset']) !== '')
        ? trim($input['activePreset'])
        : $defaults['activePreset'];
    $weights = lotto_normalize_weights(isset($input['weights']) ? $input['weights'] : null);
    $customPresets = (isset($input['customPresets']) && is_array($input['customPresets'])) ? array_slice($input['customPresets'], 0, 50) : [];
    $personalInput = lotto_normalize_personal_input(isset($input['personalInput']) ? $input['personalInput'] : null);
    $purchasePlan = lotto_normalize_purchase_plan(isset($input['purchasePlan']) ? $input['purchasePlan'] : null);

    $enabledMap = (isset($input['enabledMap']) && is_array($input['enabledMap'])) ? $input['enabledMap'] : null;
    $params = (isset($input['params']) && is_array($input['params'])) ? $input['params'] : null;
    $filterConfig = (isset($input['filterConfig']) && is_array($input['filterConfig'])) ? $input['filterConfig'] : null;

    $rawSaved = (isset($input['savedTickets']) && is_array($input['savedTickets'])) ? array_slice($input['savedTickets'], 0, 200) : [];
    $savedTickets = [];
    foreach ($rawSaved as $idx => $s) {
        if (!is_array($s)) continue;
        $id = (isset($s['id']) && is_string($s['id']) && trim($s['id']) !== '') ? trim($s['id']) : ('set-' . ($idx + 1));
        $item = [
            'id' => $id,
            'createdAt' => (isset($s['createdAt']) && is_string($s['createdAt'])) ? $s['createdAt'] : lotto_now_utc(),
            'targetRound' => isset($s['targetRound']) ? (int) $s['targetRound'] : 0,
            'presetName' => (isset($s['presetName']) && is_string($s['presetName'])) ? $s['presetName'] : '사용자 맞춤 복합',
            'tickets' => (isset($s['tickets']) && is_array($s['tickets'])) ? $s['tickets'] : [],
        ];
        if (isset($s['purchasePlan']) && is_array($s['purchasePlan'])) {
            $item['purchasePlan'] = $s['purchasePlan'];
        }
        $savedTickets[] = $item;
    }

    $rawManual = (isset($input['manualPickHistory']) && is_array($input['manualPickHistory'])) ? array_slice($input['manualPickHistory'], 0, 300) : [];
    $manualHistory = [];
    foreach ($rawManual as $idx => $m) {
        if (!is_array($m)) continue;
        $id = (isset($m['id']) && is_string($m['id']) && trim($m['id']) !== '') ? trim($m['id']) : ('pick-' . ($idx + 1));
        $rec = [
            'id' => $id,
            'createdAt' => (isset($m['createdAt']) && is_string($m['createdAt'])) ? $m['createdAt'] : lotto_now_utc(),
            'targetRound' => isset($m['targetRound']) ? (int) $m['targetRound'] : 0,
            'groupA' => lotto_normalize_number_list(isset($m['groupA']) ? $m['groupA'] : []),
            'groupB' => lotto_normalize_number_list(isset($m['groupB']) ? $m['groupB'] : []),
        ];
        if (isset($m['gamesA']) && is_array($m['gamesA'])) {
            $rec['gamesA'] = $m['gamesA'];
        }
        if (isset($m['gamesB']) && is_array($m['gamesB'])) {
            $rec['gamesB'] = $m['gamesB'];
        }
        if (isset($m['note']) && is_string($m['note']) && $m['note'] !== '') {
            $rec['note'] = $m['note'];
        }
        $manualHistory[] = $rec;
    }

    $now = lotto_now_utc();
    $jsonFlags = JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES;

    $pdo->beginTransaction();
    try {
        $cfgStmt = $pdo->prepare(
            'INSERT OR REPLACE INTO user_configs
             (user_id, active_preset, weights_json, enabled_json, params_json, filter_config_json,
              custom_presets_json, personal_input_json, purchase_plan_json, updated_at)
             VALUES (:uid, :ap, :wj, :ej, :pj, :fj, :cpj, :pij, :ppj, :ua)'
        );
        $cfgStmt->execute([
            ':uid' => $uid,
            ':ap' => $activePreset,
            ':wj' => json_encode($weights, $jsonFlags),
            ':ej' => $enabledMap !== null ? json_encode($enabledMap, $jsonFlags) : null,
            ':pj' => $params !== null ? json_encode($params, $jsonFlags) : null,
            ':fj' => $filterConfig !== null ? json_encode($filterConfig, $jsonFlags) : null,
            ':cpj' => json_encode($customPresets, $jsonFlags),
            ':pij' => json_encode($personalInput, $jsonFlags),
            ':ppj' => json_encode($purchasePlan, $jsonFlags),
            ':ua' => $now,
        ]);

        $delSaved = $pdo->prepare('DELETE FROM saved_tickets WHERE user_id = :uid');
        $delSaved->execute([':uid' => $uid]);

        $insSaved = $pdo->prepare(
            'INSERT OR REPLACE INTO saved_tickets
             (user_id, id, sort_order, created_at, target_round, preset_name, purchase_plan_json, tickets_json)
             VALUES (:uid, :id, :ord, :ca, :tr, :pn, :ppj, :tj)'
        );
        foreach ($savedTickets as $idx => $s) {
            $insSaved->execute([
                ':uid' => $uid,
                ':id' => $s['id'],
                ':ord' => $idx,
                ':ca' => $s['createdAt'],
                ':tr' => $s['targetRound'],
                ':pn' => $s['presetName'],
                ':ppj' => isset($s['purchasePlan']) ? json_encode($s['purchasePlan'], $jsonFlags) : null,
                ':tj' => json_encode($s['tickets'], $jsonFlags),
            ]);
        }

        $delManual = $pdo->prepare('DELETE FROM manual_pick_history WHERE user_id = :uid');
        $delManual->execute([':uid' => $uid]);

        $insManual = $pdo->prepare(
            'INSERT OR REPLACE INTO manual_pick_history
             (user_id, id, sort_order, created_at, target_round, group_a_json, group_b_json, games_a_json, games_b_json, note)
             VALUES (:uid, :id, :ord, :ca, :tr, :ga, :gb, :gsa, :gsb, :note)'
        );
        foreach ($manualHistory as $idx => $m) {
            $insManual->execute([
                ':uid' => $uid,
                ':id' => $m['id'],
                ':ord' => $idx,
                ':ca' => $m['createdAt'],
                ':tr' => $m['targetRound'],
                ':ga' => json_encode($m['groupA'], $jsonFlags),
                ':gb' => json_encode($m['groupB'], $jsonFlags),
                ':gsa' => isset($m['gamesA']) ? json_encode($m['gamesA'], $jsonFlags) : null,
                ':gsb' => isset($m['gamesB']) ? json_encode($m['gamesB'], $jsonFlags) : null,
                ':note' => isset($m['note']) ? $m['note'] : null,
            ]);
        }

        $pdo->commit();
    } catch (Exception $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    } catch (Throwable $t) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $t;
    }

    return lotto_read_user_state($pdo, $uid);
}
