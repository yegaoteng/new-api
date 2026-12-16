CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  target_id INTEGER NOT NULL,
  reporter_id INTEGER NOT NULL,
  target_username TEXT NOT NULL DEFAULT '',
  target_title TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  handler_id INTEGER,
  handler_name TEXT,
  action TEXT,
  action_label TEXT,
  ban_value INTEGER NOT NULL DEFAULT 0,
  ban_unit TEXT,
  result TEXT,
  created_at INTEGER NOT NULL,
  handled_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status, created_at);
CREATE INDEX IF NOT EXISTS idx_reports_reporter ON reports(reporter_id);

INSERT OR IGNORE INTO settings(key, value) VALUES('welcome_notices','欢迎加入 xfan mc，发帖、发布模组与皮肤，从这里开始探索。');
