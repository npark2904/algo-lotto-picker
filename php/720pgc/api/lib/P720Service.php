<?php
if (!defined('P720_API_BOOTSTRAPPED')) {
    http_response_code(403);
    exit('Forbidden');
}

function p720_insert_draws_batch($pdo, $draws) {
    $pdo->beginTransaction();
    try {
        $stmt = $pdo->prepare(
            'INSERT OR REPLACE INTO draws
             (round, draw_date, win_group, d0, d1, d2, d3, d4, d5, b0, b1, b2, b3, b4, b5)
             VALUES (:round, :draw_date, :win_group, :d0, :d1, :d2, :d3, :d4, :d5, :b0, :b1, :b2, :b3, :b4, :b5)'
        );
        foreach ($draws as $d) {
            $digits = $d['digits'];
            $bonus = $d['bonusDigits'];
            $stmt->execute([
                ':round' => (int) $d['round'],
                ':draw_date' => (string) $d['date'],
                ':win_group' => (int) $d['group'],
                ':d0' => (int) $digits[0],
                ':d1' => (int) $digits[1],
                ':d2' => (int) $digits[2],
                ':d3' => (int) $digits[3],
                ':d4' => (int) $digits[4],
                ':d5' => (int) $digits[5],
                ':b0' => (int) $bonus[0],
                ':b1' => (int) $bonus[1],
                ':b2' => (int) $bonus[2],
                ':b3' => (int) $bonus[3],
                ':b4' => (int) $bonus[4],
                ':b5' => (int) $bonus[5],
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

function p720_generate_fallback_seed_draws($count = 120) {
    $seed = 720202612;
    $draws = [];
    $baseTs = strtotime('2024-08-22T00:00:00Z');
    $nextRand = function () use (&$seed) {
        $seed = ($seed * 1664525 + 1013904223) & 0xFFFFFFFF;
        return $seed / 4294967296.0;
    };

    for ($i = 0; $i < $count; $i++) {
        $group = 1 + (int) floor($nextRand() * 5);
        $digits = [];
        $bonus = [];
        for ($k = 0; $k < 6; $k++) {
            $digits[] = (int) floor($nextRand() * 10);
        }
        for ($k = 0; $k < 6; $k++) {
            $bonus[] = (int) floor($nextRand() * 10);
        }
        $draws[] = [
            'round' => 225 + $i,
            'date' => gmdate('Y-m-d', $baseTs + $i * 7 * 86400),
            'group' => $group,
            'digits' => $digits,
            'bonusDigits' => $bonus,
        ];
    }
    return $draws;
}

function p720_seed_draws_if_empty($pdo, $seedFilePath) {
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
                    $norm = p720_normalize_draw_item($item);
                    if ($norm !== null) {
                        $valid[] = $norm;
                    }
                }
                if (count($valid) > 0) {
                    p720_insert_draws_batch($pdo, $valid);
                    $src = isset($decoded['source']) && is_string($decoded['source']) ? $decoded['source'] : 'dhlottery';
                    $syncedAt = isset($decoded['lastSyncedAt']) && is_string($decoded['lastSyncedAt'])
                        ? $decoded['lastSyncedAt']
                        : p720_now_utc();
                    p720_set_meta($pdo, 'draws_source', $src);
                    p720_set_meta($pdo, 'draws_last_synced_at', $syncedAt);
                    return;
                }
            }
        }
    }

    try {
        $all = p720_fetch_all_dhlottery();
        p720_insert_draws_batch($pdo, $all);
        p720_set_meta($pdo, 'draws_source', 'dhlottery');
        p720_set_meta($pdo, 'draws_last_synced_at', p720_now_utc());
    } catch (Exception $e) {
        $seedDraws = p720_generate_fallback_seed_draws(120);
        p720_insert_draws_batch($pdo, $seedDraws);
        p720_set_meta($pdo, 'draws_source', 'fallback-seed');
        p720_set_meta($pdo, 'draws_last_synced_at', p720_now_utc());
    }
}

function p720_query_draws_payload($pdo, $warning = null) {
    $rows = $pdo->query(
        'SELECT round, draw_date, win_group, d0, d1, d2, d3, d4, d5, b0, b1, b2, b3, b4, b5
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
            'group' => (int) $row['win_group'],
            'digits' => [
                (int) $row['d0'],
                (int) $row['d1'],
                (int) $row['d2'],
                (int) $row['d3'],
                (int) $row['d4'],
                (int) $row['d5'],
            ],
            'bonusDigits' => [
                (int) $row['b0'],
                (int) $row['b1'],
                (int) $row['b2'],
                (int) $row['b3'],
                (int) $row['b4'],
                (int) $row['b5'],
            ],
        ];
    }

    $payload = [
        'draws' => $draws,
        'source' => p720_get_meta($pdo, 'draws_source', 'dhlottery'),
        'lastSyncedAt' => p720_get_meta($pdo, 'draws_last_synced_at', null),
        'latestRound' => $latestRound,
    ];
    if ($warning !== null && $warning !== '') {
        $payload['warning'] = $warning;
    }
    return $payload;
}

function p720_read_draws_payload($pdo, $seedFilePath) {
    p720_seed_draws_if_empty($pdo, $seedFilePath);
    return p720_query_draws_payload($pdo);
}

function p720_sync_draws($pdo, $seedFilePath, $cooldownSec = 30) {
    p720_seed_draws_if_empty($pdo, $seedFilePath);

    $now = time();
    $lastAttemptTs = (int) p720_get_meta($pdo, 'draws_last_sync_attempt_ts', '0');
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

    p720_set_meta($pdo, 'draws_last_sync_attempt_ts', (string) $now);

    $maxRound = (int) $pdo->query('SELECT COALESCE(MAX(round), 0) FROM draws')->fetchColumn();
    $source = p720_get_meta($pdo, 'draws_source', 'fallback-seed');
    $warning = null;

    if ($maxRound > 0 && $source === 'dhlottery') {
        $incrementalAdded = [];
        $incrementalError = null;
        $nextRound = $maxRound + 1;

        for ($step = 0; $step < 30; $step++) {
            try {
                $item = p720_fetch_single_dhlottery($nextRound);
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
            p720_insert_draws_batch($pdo, $incrementalAdded);
            p720_set_meta($pdo, 'draws_last_synced_at', p720_now_utc());
            return ['status' => 200, 'body' => p720_query_draws_payload($pdo)];
        }

        if ($incrementalError === null) {
            p720_set_meta($pdo, 'draws_last_synced_at', p720_now_utc());
            return ['status' => 200, 'body' => p720_query_draws_payload($pdo)];
        }
    }

    try {
        $all = p720_fetch_all_dhlottery();
        if ($source !== 'dhlottery') {
            $pdo->exec('DELETE FROM draws');
        }
        p720_insert_draws_batch($pdo, $all);
        p720_set_meta($pdo, 'draws_source', 'dhlottery');
        p720_set_meta($pdo, 'draws_last_synced_at', p720_now_utc());
        return ['status' => 200, 'body' => p720_query_draws_payload($pdo)];
    } catch (Exception $e) {
        $warning = '동행복권 서버 접속 실패 (' . $e->getMessage() . ') — 기존 캐시 사용 중';
        return ['status' => 200, 'body' => p720_query_draws_payload($pdo, $warning)];
    }
}

function p720_clamp_int($val, $min, $max, $fallback) {
    if (!is_numeric($val)) {
        return $fallback;
    }
    $n = (int) floor((float) $val);
    if ($n < $min) return $min;
    if ($n > $max) return $max;
    return $n;
}

function p720_clamp_float($val, $min, $max, $fallback) {
    if (!is_numeric($val)) {
        return $fallback;
    }
    $n = (float) $val;
    if ($n < $min) return $min;
    if ($n > $max) return $max;
    return $n;
}

function p720_normalize_excluded_by_pos($raw) {
    $out = [[], [], [], [], [], []];
    if (!is_array($raw)) {
        return $out;
    }
    for ($pos = 0; $pos < 6; $pos++) {
        if (!isset($raw[$pos]) || !is_array($raw[$pos])) {
            continue;
        }
        $seen = [];
        $vals = [];
        foreach ($raw[$pos] as $item) {
            if (!is_numeric($item)) continue;
            $d = (int) $item;
            if ($d >= 0 && $d <= 9 && !isset($seen[$d])) {
                $seen[$d] = true;
                $vals[] = $d;
                if (count($vals) >= 9) break;
            }
        }
        sort($vals, SORT_NUMERIC);
        $out[$pos] = $vals;
    }
    return $out;
}

function p720_normalize_pick_entries($raw, $prefix) {
    if (!is_array($raw)) {
        return [];
    }
    $validFill = ['manual' => true, 'semi' => true, 'auto' => true];
    $entries = [];
    $idx = 0;
    foreach ($raw as $item) {
        if (count($entries) >= 5) break;
        $idx++;
        if (!is_array($item)) continue;
        $digits = p720_parse_six_digits(isset($item['digits']) ? $item['digits'] : []);
        if ($digits === null) continue;
        $g = (isset($item['group']) && is_numeric($item['group'])) ? (int) $item['group'] : null;
        if ($g !== null && ($g < 1 || $g > 5)) $g = null;
        $fill = (isset($item['fillType']) && is_string($item['fillType']) && isset($validFill[$item['fillType']]))
            ? $item['fillType']
            : 'manual';
        $row = [
            'id' => (isset($item['id']) && is_string($item['id']) && trim($item['id']) !== '') ? trim($item['id']) : ($prefix . '-' . $idx),
            'group' => $g,
            'digits' => $digits,
            'fillType' => $fill,
        ];
        if (isset($item['autoPositions']) && is_array($item['autoPositions'])) {
            $ap = [];
            foreach ($item['autoPositions'] as $p) {
                $pi = (int) $p;
                if ($pi >= 0 && $pi <= 5 && !in_array($pi, $ap, true)) {
                    $ap[] = $pi;
                }
            }
            sort($ap, SORT_NUMERIC);
            if (count($ap) > 0) {
                $row['autoPositions'] = $ap;
            }
        }
        $entries[] = $row;
    }
    return $entries;
}

function p720_normalize_favorite_sets($raw) {
    $out = [];
    if (!is_array($raw)) {
        return $out;
    }
    $idx = 0;
    foreach ($raw as $item) {
        $idx++;
        if (count($out) >= 20) {
            break;
        }
        if (!is_array($item)) {
            continue;
        }
        $favA = p720_normalize_pick_entries(isset($item['gamesA']) ? $item['gamesA'] : [], 'fav-a');
        $favB = p720_normalize_pick_entries(isset($item['gamesB']) ? $item['gamesB'] : [], 'fav-b');
        if (count($favA) === 0 && count($favB) === 0) {
            continue;
        }
        $name = (isset($item['name']) && is_string($item['name']) && trim($item['name']) !== '')
            ? mb_substr(trim($item['name']), 0, 40)
            : ('자주 구매 #' . (count($out) + 1));
        $out[] = [
            'id' => (isset($item['id']) && is_string($item['id']) && trim($item['id']) !== '')
                ? $item['id']
                : ('fav-' . $idx),
            'name' => $name,
            'gamesA' => $favA,
            'gamesB' => $favB,
            'createdAt' => (isset($item['createdAt']) && is_string($item['createdAt']) && trim($item['createdAt']) !== '')
                ? $item['createdAt']
                : gmdate('c'),
        ];
    }
    return $out;
}

function p720_normalize_personal_input($raw) {
    $defaults = [
        'enabled' => true,
        'gamesA' => [],
        'gamesB' => [],
        'favoriteSets' => [],
        'excludedByPos' => [[], [], [], [], [], []],
        'excludedGroups' => [],
        'matchMode' => 'positional',
        'maskBias' => 'uniform',
        'keepMinDigits' => 1,
        'keepMaxDigits' => 2,
        'reversePenaltyStrength' => 0.65,
    ];
    if (!is_array($raw)) {
        return $defaults;
    }

    $keepMin = p720_clamp_int(isset($raw['keepMinDigits']) ? $raw['keepMinDigits'] : null, 1, 3, 1);
    $keepMax = p720_clamp_int(isset($raw['keepMaxDigits']) ? $raw['keepMaxDigits'] : null, $keepMin, 4, max($keepMin, 2));
    $matchMode = (isset($raw['matchMode']) && $raw['matchMode'] === 'anyPosition') ? 'anyPosition' : 'positional';
    $maskBias = (isset($raw['maskBias']) && ($raw['maskBias'] === 'suffixWeighted' || $raw['maskBias'] === 'luckAdaptive'))
        ? $raw['maskBias']
        : 'uniform';

    $exGroups = [];
    if (isset($raw['excludedGroups']) && is_array($raw['excludedGroups'])) {
        foreach ($raw['excludedGroups'] as $g) {
            $gi = (int) $g;
            if ($gi >= 1 && $gi <= 5 && !in_array($gi, $exGroups, true)) {
                $exGroups[] = $gi;
                if (count($exGroups) >= 4) break;
            }
        }
        sort($exGroups, SORT_NUMERIC);
    }

    return [
        'enabled' => array_key_exists('enabled', $raw) ? (bool) $raw['enabled'] : true,
        'gamesA' => p720_normalize_pick_entries(isset($raw['gamesA']) ? $raw['gamesA'] : [], 'p720-a'),
        'gamesB' => p720_normalize_pick_entries(isset($raw['gamesB']) ? $raw['gamesB'] : [], 'p720-b'),
        'favoriteSets' => p720_normalize_favorite_sets(isset($raw['favoriteSets']) ? $raw['favoriteSets'] : []),
        'excludedByPos' => p720_normalize_excluded_by_pos(isset($raw['excludedByPos']) ? $raw['excludedByPos'] : []),
        'excludedGroups' => $exGroups,
        'matchMode' => $matchMode,
        'maskBias' => $maskBias,
        'keepMinDigits' => $keepMin,
        'keepMaxDigits' => $keepMax,
        'reversePenaltyStrength' => p720_clamp_float(isset($raw['reversePenaltyStrength']) ? $raw['reversePenaltyStrength'] : null, 0.0, 1.0, 0.65),
    ];
}

function p720_default_purchase_plan() {
    return [
        'slots' => [
            [
                'id' => 'slot-1',
                'mode' => 'allGroupsSet',
                'count' => 1,
                'presetId' => 'current',
            ],
        ],
    ];
}

function p720_normalize_purchase_plan($raw) {
    if (!is_array($raw) || !isset($raw['slots']) || !is_array($raw['slots']) || count($raw['slots']) === 0) {
        return p720_default_purchase_plan();
    }

    $slots = [];
    $idx = 0;
    foreach ($raw['slots'] as $item) {
        if (count($slots) >= 12) break;
        $idx++;
        $s = is_array($item) ? $item : [];
        $mode = (isset($s['mode']) && $s['mode'] === 'singleTicket') ? 'singleTicket' : 'allGroupsSet';
        $count = p720_clamp_int(isset($s['count']) ? $s['count'] : null, 1, 10, 1);
        $slot = [
            'id' => (isset($s['id']) && is_string($s['id']) && trim($s['id']) !== '') ? trim($s['id']) : ('slot-' . $idx),
            'mode' => $mode,
            'count' => $count,
            'presetId' => (isset($s['presetId']) && is_string($s['presetId']) && trim($s['presetId']) !== '') ? trim($s['presetId']) : 'current',
        ];
        if (isset($s['customWeights']) && is_array($s['customWeights'])) $slot['customWeights'] = $s['customWeights'];
        if (isset($s['customEnabled']) && is_array($s['customEnabled'])) $slot['customEnabled'] = $s['customEnabled'];
        if (isset($s['customParams']) && is_array($s['customParams'])) $slot['customParams'] = $s['customParams'];
        if (isset($s['customFilterConfig']) && is_array($s['customFilterConfig'])) $slot['customFilterConfig'] = $s['customFilterConfig'];
        if (isset($s['fixedDigits']) && is_array($s['fixedDigits'])) $slot['fixedDigits'] = $s['fixedDigits'];
        if (isset($s['fixedGroup']) && is_numeric($s['fixedGroup'])) {
            $fg = (int) $s['fixedGroup'];
            if ($fg >= 1 && $fg <= 5) $slot['fixedGroup'] = $fg;
        }
        if (isset($s['excludedByPos']) && is_array($s['excludedByPos'])) $slot['excludedByPos'] = $s['excludedByPos'];
        if (isset($s['excludedGroups']) && is_array($s['excludedGroups'])) $slot['excludedGroups'] = $s['excludedGroups'];
        $slots[] = $slot;
    }
    return ['slots' => $slots];
}

function p720_default_user_state() {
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
            'metaAdaptive' => 0,
            'personalCondenser' => 10,
        ],
        'personalInput' => p720_normalize_personal_input(null),
        'purchasePlan' => p720_default_purchase_plan(),
    ];
}

function p720_normalize_weights($raw) {
    $def = p720_default_user_state()['weights'];
    if (!is_array($raw)) {
        return $def;
    }
    $out = [];
    foreach ($def as $k => $v) {
        $out[$k] = isset($raw[$k]) && is_numeric($raw[$k]) ? (float) $raw[$k] : $v;
    }
    return $out;
}

function p720_read_user_state($pdo, $userId) {
    $uid = (int) $userId;
    $defaults = p720_default_user_state();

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
        $state['weights'] = p720_normalize_weights(json_decode((string) $cfg['weights_json'], true));
        $cp = json_decode((string) $cfg['custom_presets_json'], true);
        $state['customPresets'] = is_array($cp) ? $cp : [];
        $state['personalInput'] = p720_normalize_personal_input(json_decode((string) $cfg['personal_input_json'], true));
        $state['purchasePlan'] = p720_normalize_purchase_plan(json_decode((string) $cfg['purchase_plan_json'], true));

        if (!empty($cfg['enabled_json'])) {
            $en = json_decode((string) $cfg['enabled_json'], true);
            if (is_array($en)) $state['enabledMap'] = $en;
        }
        if (!empty($cfg['params_json'])) {
            $pm = json_decode((string) $cfg['params_json'], true);
            if (is_array($pm)) $state['params'] = $pm;
        }
        if (!empty($cfg['filter_config_json'])) {
            $fc = json_decode((string) $cfg['filter_config_json'], true);
            if (is_array($fc)) $state['filterConfig'] = $fc;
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
            if (is_array($plan)) $item['purchasePlan'] = $plan;
        }
        $savedTickets[] = $item;
    }
    $state['savedTickets'] = $savedTickets;

    $mStmt = $pdo->prepare(
        'SELECT id, created_at, target_round, games_a_json, games_b_json, note
         FROM manual_pick_history WHERE user_id = :uid ORDER BY sort_order ASC, created_at DESC'
    );
    $mStmt->execute([':uid' => $uid]);
    $manualHistory = [];
    foreach ($mStmt->fetchAll() as $row) {
        $ga = json_decode((string) $row['games_a_json'], true);
        $gb = json_decode((string) $row['games_b_json'], true);
        $rec = [
            'id' => (string) $row['id'],
            'createdAt' => (string) $row['created_at'],
            'targetRound' => (int) $row['target_round'],
            'gamesA' => is_array($ga) ? $ga : [],
            'gamesB' => is_array($gb) ? $gb : [],
        ];
        if ($row['note'] !== null && $row['note'] !== '') {
            $rec['note'] = (string) $row['note'];
        }
        $manualHistory[] = $rec;
    }
    $state['manualPickHistory'] = $manualHistory;

    return $state;
}

function p720_write_user_state($pdo, $userId, $input) {
    $uid = (int) $userId;
    if (!is_array($input)) {
        $input = [];
    }
    $defaults = p720_default_user_state();

    $activePreset = (isset($input['activePreset']) && is_string($input['activePreset']) && trim($input['activePreset']) !== '')
        ? trim($input['activePreset'])
        : $defaults['activePreset'];
    $weights = p720_normalize_weights(isset($input['weights']) ? $input['weights'] : null);
    $customPresets = (isset($input['customPresets']) && is_array($input['customPresets'])) ? array_slice($input['customPresets'], 0, 50) : [];
    $personalInput = p720_normalize_personal_input(isset($input['personalInput']) ? $input['personalInput'] : null);
    $purchasePlan = p720_normalize_purchase_plan(isset($input['purchasePlan']) ? $input['purchasePlan'] : null);

    $enabledMap = (isset($input['enabledMap']) && is_array($input['enabledMap'])) ? $input['enabledMap'] : null;
    $params = (isset($input['params']) && is_array($input['params'])) ? $input['params'] : null;
    $filterConfig = (isset($input['filterConfig']) && is_array($input['filterConfig'])) ? $input['filterConfig'] : null;

    $rawSaved = (isset($input['savedTickets']) && is_array($input['savedTickets'])) ? array_slice($input['savedTickets'], 0, 200) : [];
    $savedTickets = [];
    foreach ($rawSaved as $idx => $s) {
        if (!is_array($s)) continue;
        $id = (isset($s['id']) && is_string($s['id']) && trim($s['id']) !== '') ? trim($s['id']) : ('p720-set-' . ($idx + 1));
        $item = [
            'id' => $id,
            'createdAt' => (isset($s['createdAt']) && is_string($s['createdAt'])) ? $s['createdAt'] : p720_now_utc(),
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
        $id = (isset($m['id']) && is_string($m['id']) && trim($m['id']) !== '') ? trim($m['id']) : ('p720-pick-' . ($idx + 1));
        $rec = [
            'id' => $id,
            'createdAt' => (isset($m['createdAt']) && is_string($m['createdAt'])) ? $m['createdAt'] : p720_now_utc(),
            'targetRound' => isset($m['targetRound']) ? (int) $m['targetRound'] : 0,
            'gamesA' => p720_normalize_pick_entries(isset($m['gamesA']) ? $m['gamesA'] : [], 'p720-a'),
            'gamesB' => p720_normalize_pick_entries(isset($m['gamesB']) ? $m['gamesB'] : [], 'p720-b'),
        ];
        if (isset($m['note']) && is_string($m['note']) && $m['note'] !== '') {
            $rec['note'] = $m['note'];
        }
        $manualHistory[] = $rec;
    }

    $now = p720_now_utc();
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
             (user_id, id, sort_order, created_at, target_round, games_a_json, games_b_json, note)
             VALUES (:uid, :id, :ord, :ca, :tr, :ga, :gb, :note)'
        );
        foreach ($manualHistory as $idx => $m) {
            $insManual->execute([
                ':uid' => $uid,
                ':id' => $m['id'],
                ':ord' => $idx,
                ':ca' => $m['createdAt'],
                ':tr' => $m['targetRound'],
                ':ga' => json_encode($m['gamesA'], $jsonFlags),
                ':gb' => json_encode($m['gamesB'], $jsonFlags),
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

    return p720_read_user_state($pdo, $uid);
}
