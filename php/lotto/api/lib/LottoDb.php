<?php
if (!defined('LOTTO_API_BOOTSTRAPPED')) {
    http_response_code(403);
    exit('Forbidden');
}

function lotto_now_utc($offsetSeconds = 0) {
    return gmdate('Y-m-d\TH:i:s\Z', time() + (int) $offsetSeconds);
}

function lotto_open_sqlite($dbPath) {
    if (!class_exists('PDO') || !in_array('sqlite', PDO::getAvailableDrivers(), true)) {
        throw new RuntimeException('서버에 PDO SQLite 드라이버가 활성화되어 있지 않습니다.');
    }

    $dir = dirname($dbPath);
    if (!is_dir($dir)) {
        if (!@mkdir($dir, 0755, true) && !is_dir($dir)) {
            throw new RuntimeException('데이터베이스 폴더를 생성할 수 없습니다: ' . $dir);
        }
    }

    $htaccessPath = $dir . DIRECTORY_SEPARATOR . '.htaccess';
    if (!file_exists($htaccessPath)) {
        $deny = "<IfModule mod_authz_core.c>\n  Require all denied\n</IfModule>\n<IfModule !mod_authz_core.c>\n  Order allow,deny\n  Deny from all\n</IfModule>\n";
        @file_put_contents($htaccessPath, $deny);
    }

    $pdo = new PDO('sqlite:' . $dbPath, null, null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_TIMEOUT => 5,
    ]);

    try {
        $pdo->exec('PRAGMA journal_mode = WAL');
    } catch (Exception $e) {
        // Fallback silently if hosting filesystem restricts WAL
    } catch (Throwable $t) {
        // PHP 7+ Error fallback
    }

    $pdo->exec('PRAGMA busy_timeout = 5000');
    $pdo->exec('PRAGMA foreign_keys = ON');

    return $pdo;
}

function lotto_ensure_schema($pdo, $schemaFilePath) {
    static $initialized = false;
    if ($initialized) {
        return;
    }

    if (!is_file($schemaFilePath)) {
        throw new RuntimeException('SQLite 스키마 파일(schema.sql)을 찾을 수 없습니다.');
    }

    $sql = @file_get_contents($schemaFilePath);
    if (!is_string($sql) || trim($sql) === '') {
        throw new RuntimeException('SQLite 스키마 파일 내용이 비어 있습니다.');
    }

    // Strip SQL single-line comments before splitting statements
    $lines = preg_split('/\r?\n/', $sql);
    $cleanLines = [];
    if (is_array($lines)) {
        foreach ($lines as $line) {
            $trimmedLine = ltrim($line);
            if (substr($trimmedLine, 0, 2) === '--') {
                continue;
            }
            $cleanLines[] = $line;
        }
    }
    $cleanSql = implode("\n", $cleanLines);

    $statements = explode(';', $cleanSql);
    foreach ($statements as $stmt) {
        $trimmed = trim($stmt);
        if ($trimmed === '') {
            continue;
        }
        if (stripos($trimmed, 'PRAGMA ') === 0) {
            continue;
        }
        $pdo->exec($trimmed);
    }

    // Safely migrate existing SQLite DBs lacking 2nd~5th prize amount columns
    $cols = [];
    $colRows = $pdo->query('PRAGMA table_info(draws)')->fetchAll();
    if (is_array($colRows)) {
        foreach ($colRows as $cr) {
            if (isset($cr['name'])) {
                $cols[(string) $cr['name']] = true;
            }
        }
    }
    $extraPrizeCols = [
        'second_prize_amount' => 'INTEGER NOT NULL DEFAULT 0',
        'third_prize_amount' => 'INTEGER NOT NULL DEFAULT 0',
        'fourth_prize_amount' => 'INTEGER NOT NULL DEFAULT 50000',
        'fifth_prize_amount' => 'INTEGER NOT NULL DEFAULT 5000',
    ];
    foreach ($extraPrizeCols as $colName => $colDef) {
        if (!isset($cols[$colName])) {
            $pdo->exec('ALTER TABLE draws ADD COLUMN ' . $colName . ' ' . $colDef);
        }
    }

    $initialized = true;
}

function lotto_get_meta($pdo, $key, $defaultValue = null) {
    $stmt = $pdo->prepare('SELECT meta_value FROM app_meta WHERE meta_key = :k');
    $stmt->execute([':k' => (string) $key]);
    $val = $stmt->fetchColumn();
    if ($val === false || $val === null) {
        return $defaultValue;
    }
    return (string) $val;
}

function lotto_set_meta($pdo, $key, $value) {
    $stmt = $pdo->prepare(
        'INSERT OR REPLACE INTO app_meta (meta_key, meta_value, updated_at) VALUES (:k, :v, :u)'
    );
    $stmt->execute([
        ':k' => (string) $key,
        ':v' => (string) $value,
        ':u' => lotto_now_utc(),
    ]);
}
