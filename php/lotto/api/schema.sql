-- LottoPGC Application SQLite Schema (PHP 7.0+ / SQLite 3.x compatible)
-- Shared tables: draws, app_meta
-- User-scoped tables (must include user_id for dothome-auth delete_account cascade):
--   user_configs, saved_tickets, manual_pick_history

CREATE TABLE IF NOT EXISTS draws (
    round INTEGER PRIMARY KEY,
    draw_date TEXT NOT NULL,
    n1 INTEGER NOT NULL,
    n2 INTEGER NOT NULL,
    n3 INTEGER NOT NULL,
    n4 INTEGER NOT NULL,
    n5 INTEGER NOT NULL,
    n6 INTEGER NOT NULL,
    bonus INTEGER NOT NULL,
    first_prize_amount INTEGER NOT NULL DEFAULT 0,
    first_prize_winners INTEGER NOT NULL DEFAULT 0,
    second_prize_amount INTEGER NOT NULL DEFAULT 0,
    third_prize_amount INTEGER NOT NULL DEFAULT 0,
    fourth_prize_amount INTEGER NOT NULL DEFAULT 50000,
    fifth_prize_amount INTEGER NOT NULL DEFAULT 5000
);

CREATE TABLE IF NOT EXISTS app_meta (
    meta_key TEXT PRIMARY KEY,
    meta_value TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_configs (
    user_id INTEGER PRIMARY KEY,
    active_preset TEXT NOT NULL DEFAULT 'balanced',
    weights_json TEXT NOT NULL,
    enabled_json TEXT,
    params_json TEXT,
    filter_config_json TEXT,
    custom_presets_json TEXT NOT NULL DEFAULT '[]',
    personal_input_json TEXT NOT NULL,
    purchase_plan_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS saved_tickets (
    user_id INTEGER NOT NULL,
    id TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    target_round INTEGER NOT NULL,
    preset_name TEXT NOT NULL,
    purchase_plan_json TEXT,
    tickets_json TEXT NOT NULL,
    PRIMARY KEY (user_id, id)
);

CREATE INDEX IF NOT EXISTS idx_saved_tickets_user_sort
    ON saved_tickets(user_id, sort_order ASC, created_at DESC);

CREATE TABLE IF NOT EXISTS manual_pick_history (
    user_id INTEGER NOT NULL,
    id TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    target_round INTEGER NOT NULL,
    group_a_json TEXT NOT NULL,
    group_b_json TEXT NOT NULL,
    games_a_json TEXT,
    games_b_json TEXT,
    note TEXT,
    PRIMARY KEY (user_id, id)
);

CREATE INDEX IF NOT EXISTS idx_manual_pick_history_user_sort
    ON manual_pick_history(user_id, sort_order ASC, created_at DESC);
