-- 720PGC Application SQLite Schema (PHP 7.0+ / SQLite 3.x compatible)
-- Shared tables: draws, app_meta
-- User-scoped tables (must include user_id for dothome-auth delete_account cascade):
--   user_configs, saved_tickets, manual_pick_history

CREATE TABLE IF NOT EXISTS draws (
    round INTEGER PRIMARY KEY,
    draw_date TEXT NOT NULL,
    win_group INTEGER NOT NULL,
    d0 INTEGER NOT NULL,
    d1 INTEGER NOT NULL,
    d2 INTEGER NOT NULL,
    d3 INTEGER NOT NULL,
    d4 INTEGER NOT NULL,
    d5 INTEGER NOT NULL,
    b0 INTEGER NOT NULL,
    b1 INTEGER NOT NULL,
    b2 INTEGER NOT NULL,
    b3 INTEGER NOT NULL,
    b4 INTEGER NOT NULL,
    b5 INTEGER NOT NULL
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

CREATE INDEX IF NOT EXISTS idx_p720_saved_tickets_user_sort
    ON saved_tickets(user_id, sort_order ASC, created_at DESC);

CREATE TABLE IF NOT EXISTS manual_pick_history (
    user_id INTEGER NOT NULL,
    id TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    target_round INTEGER NOT NULL,
    games_a_json TEXT NOT NULL,
    games_b_json TEXT NOT NULL,
    note TEXT,
    PRIMARY KEY (user_id, id)
);

CREATE INDEX IF NOT EXISTS idx_p720_manual_pick_user_sort
    ON manual_pick_history(user_id, sort_order ASC, created_at DESC);
