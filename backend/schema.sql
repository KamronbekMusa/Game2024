
CREATE TABLE IF NOT EXISTS players (
  telegram_id TEXT PRIMARY KEY,
  username TEXT,
  display_name TEXT NOT NULL DEFAULT 'Player',
  photo_url TEXT,
  coins INTEGER NOT NULL DEFAULT 50 CHECK (coins >= 0),
  tickets INTEGER NOT NULL DEFAULT 5 CHECK (tickets BETWEEN 0 AND 5),
  ticket_next_at TIMESTAMPTZ,
  best_score INTEGER NOT NULL DEFAULT 0 CHECK (best_score >= 0),
  games_played INTEGER NOT NULL DEFAULT 0 CHECK (games_played >= 0),
  max_tile INTEGER NOT NULL DEFAULT 0 CHECK (max_tile >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS player_boosters (
  telegram_id TEXT NOT NULL REFERENCES players(telegram_id) ON DELETE CASCADE,
  booster_key TEXT NOT NULL CHECK (
    booster_key IN ('undo', 'shuffle', 'erase')
  ),
  stock INTEGER NOT NULL DEFAULT 3 CHECK (stock BETWEEN 0 AND 3),
  level INTEGER NOT NULL DEFAULT 1 CHECK (level BETWEEN 1 AND 24),
  next_at TIMESTAMPTZ,
  PRIMARY KEY (telegram_id, booster_key)
);

CREATE TABLE IF NOT EXISTS game_results (
  id BIGSERIAL PRIMARY KEY,
  telegram_id TEXT NOT NULL REFERENCES players(telegram_id) ON DELETE CASCADE,
  game_id TEXT NOT NULL,
  score INTEGER NOT NULL CHECK (score >= 0),
  max_tile INTEGER NOT NULL CHECK (max_tile >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (telegram_id, game_id)
);

CREATE INDEX IF NOT EXISTS game_results_created_score_idx
ON game_results (created_at DESC, score DESC);

CREATE INDEX IF NOT EXISTS game_results_player_idx
ON game_results (telegram_id, created_at DESC);
