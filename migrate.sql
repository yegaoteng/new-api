ALTER TABLE users ADD COLUMN password_hash TEXT;
ALTER TABLE users ADD COLUMN palette TEXT NOT NULL DEFAULT 'ink';
ALTER TABLE users ADD COLUMN active_title TEXT NOT NULL DEFAULT 'member';
ALTER TABLE users ADD COLUMN last_ip TEXT;
ALTER TABLE users ADD COLUMN post_ban_until INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS email_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  purpose TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  sent_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_email_codes ON email_codes(email, purpose, sent_at);

CREATE TABLE IF NOT EXISTS titles (
  slug TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS user_titles (
  user_id INTEGER NOT NULL,
  title_slug TEXT NOT NULL,
  PRIMARY KEY(user_id, title_slug)
);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  read_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id, read_at);

INSERT OR IGNORE INTO titles(slug, name, sort) VALUES
('member','普通用户',0), ('explorer','社区探索者',1), ('admin','管理员',2), ('owner','站长',3);

INSERT OR IGNORE INTO settings(key, value) VALUES
('link_whitelist','comm.xfan.ccwu.cc,littleskin.cn,modrinth.com,curseforge.com'),
('welcome_notices','欢迎加入 xfan mc，发帖、发布模组与皮肤，从这里开始探索。');
