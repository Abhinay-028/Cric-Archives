-- Cloudflare D1 (SQLite) schema for Abhinay-028/cricket-portfolio
-- Stores ONLY personal match appearances (no full 22-player scorecards).
-- Nullable metrics stay NULL when unrecorded rather than being coerced to 0.

CREATE TABLE IF NOT EXISTS profile (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  full_name TEXT NOT NULL,
  display_name TEXT NOT NULL,
  headline TEXT,
  role TEXT NOT NULL,
  bowling_style TEXT,
  batting_hand TEXT,
  location TEXT,
  institution TEXT,
  bio TEXT,
  motto TEXT,
  avatar_url TEXT,
  github_url TEXT,
  linkedin_url TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS milestones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  date_label TEXT NOT NULL,
  title TEXT NOT NULL,
  subtitle TEXT,
  detail TEXT,
  tag TEXT
);

CREATE TABLE IF NOT EXISTS cricheroes_accounts (
  id TEXT PRIMARY KEY CHECK (id IN ('cricheroes_1', 'cricheroes_2', 'cricheroes_3')),
  label TEXT NOT NULL,
  display_names_json TEXT NOT NULL DEFAULT '[]',
  profile_url TEXT NOT NULL DEFAULT '',
  matches_url TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  last_synced_at TEXT,
  last_status TEXT,
  last_found_count INTEGER DEFAULT 0,
  last_added_count INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS matches (
  uid TEXT PRIMARY KEY,
  source TEXT NOT NULL CHECK (source IN ('cricheroes_1', 'cricheroes_2', 'cricheroes_3', 'manual')),
  app_name TEXT NOT NULL DEFAULT 'CricHeroes',
  proof_url TEXT,
  date TEXT NOT NULL,
  tournament TEXT,
  opponent TEXT NOT NULL,
  venue TEXT,
  format TEXT NOT NULL CHECK (format IN ('T20', 'One-Day', 'Custom', 'Multi-Day')),
  level TEXT NOT NULL CHECK (level IN ('university', 'club', 'college', 'friendly')),
  ball_type TEXT NOT NULL CHECK (ball_type IN ('leather', 'tennis', 'soft')),
  result TEXT CHECK (result IN ('W', 'L', 'T', 'NR') OR result IS NULL),

  batted INTEGER NOT NULL DEFAULT 0 CHECK (batted IN (0, 1)),
  runs INTEGER,
  balls_faced INTEGER,
  not_out INTEGER CHECK (not_out IN (0, 1) OR not_out IS NULL),
  fours INTEGER,
  sixes INTEGER,
  dismissal TEXT,

  bowled INTEGER NOT NULL DEFAULT 0 CHECK (bowled IN (0, 1)),
  balls_bowled INTEGER,
  maidens INTEGER,
  runs_conceded INTEGER,
  wickets INTEGER,
  dot_balls INTEGER,
  fours_conceded INTEGER,
  sixes_conceded INTEGER,
  wides INTEGER,
  no_balls INTEGER,

  catches INTEGER NOT NULL DEFAULT 0,
  run_outs INTEGER NOT NULL DEFAULT 0,
  stumpings INTEGER NOT NULL DEFAULT 0,

  diary_note TEXT,
  highlight_tag TEXT CHECK (highlight_tag IN ('best_spell', 'milestone', 'lesson') OR highlight_tag IS NULL),
  photo_url TEXT,
  photo_caption TEXT,

  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_matches_date ON matches(date DESC);
CREATE INDEX IF NOT EXISTS idx_matches_filters ON matches(ball_type, level, format);
CREATE INDEX IF NOT EXISTS idx_matches_source ON matches(source);

CREATE TABLE IF NOT EXISTS sync_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id TEXT,
  account_label TEXT NOT NULL,
  ran_at TEXT NOT NULL,
  found_count INTEGER NOT NULL DEFAULT 0,
  added_count INTEGER NOT NULL DEFAULT 0,
  updated_count INTEGER NOT NULL DEFAULT 0,
  skipped_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('ok', 'blocked', 'error', 'skipped', 'empty')),
  note TEXT,
  run_url TEXT
);

CREATE INDEX IF NOT EXISTS idx_sync_runs_ran_at ON sync_runs(id DESC);
