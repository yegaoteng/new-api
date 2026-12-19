CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider TEXT NOT NULL,
  auth_id TEXT NOT NULL,
  username TEXT NOT NULL,
  email TEXT,
  avatar TEXT,
  role TEXT NOT NULL DEFAULT 'user',
  status TEXT NOT NULL DEFAULT 'active',
  created_at INTEGER NOT NULL,
  last_login INTEGER NOT NULL,
  password_hash TEXT,
  palette TEXT NOT NULL DEFAULT 'ink',
  active_title TEXT NOT NULL DEFAULT 'member',
  last_ip TEXT,
  post_ban_until INTEGER NOT NULL DEFAULT 0,
  UNIQUE(provider, auth_id)
);
CREATE TABLE IF NOT EXISTS sessions (
  sid TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS oauth_states (
  state TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  redirect_to TEXT,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  sort INTEGER NOT NULL DEFAULT 0,
  UNIQUE(kind, slug)
);
CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  category_id INTEGER,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'published',
  pinned INTEGER NOT NULL DEFAULT 0,
  locked INTEGER NOT NULL DEFAULT 0,
  views INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  content TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'published',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS mods (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  user_id INTEGER NOT NULL,
  category_id INTEGER,
  icon_url TEXT,
  source TEXT NOT NULL DEFAULT 'upload',
  external_id TEXT,
  loaders TEXT NOT NULL DEFAULT '[]',
  mc_versions TEXT NOT NULL DEFAULT '[]',
  tags TEXT NOT NULL DEFAULT '[]',
  environment TEXT NOT NULL DEFAULT 'both',
  downloads INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',
  featured INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS mod_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mod_id INTEGER NOT NULL,
  version_label TEXT NOT NULL DEFAULT '1.0.0',
  mc_versions TEXT NOT NULL DEFAULT '[]',
  loaders TEXT NOT NULL DEFAULT '[]',
  file_name TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  sha1 TEXT,
  sha512 TEXT,
  bucket_id INTEGER,
  object_key TEXT,
  direct_url TEXT,
  external_url TEXT,
  downloads INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS skins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  user_id INTEGER NOT NULL,
  category_id INTEGER,
  variant TEXT NOT NULL DEFAULT 'classic',
  texture_type TEXT NOT NULL DEFAULT 'skin',
  elytra INTEGER NOT NULL DEFAULT 0,
  hash TEXT,
  bucket_id INTEGER,
  object_key TEXT,
  direct_url TEXT,
  external_hash TEXT,
  source TEXT NOT NULL DEFAULT 'upload',
  downloads INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',
  featured INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS buckets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  label TEXT NOT NULL,
  name TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  region TEXT NOT NULL DEFAULT 'auto',
  access_key_id TEXT NOT NULL,
  secret_enc TEXT NOT NULL,
  force_path_style INTEGER NOT NULL DEFAULT 1,
  public_base_url TEXT NOT NULL DEFAULT '',
  url_style TEXT NOT NULL DEFAULT 'path',
  kind TEXT NOT NULL DEFAULT 'both',
  is_default INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ls_items (
  tid TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  likes INTEGER NOT NULL DEFAULT 0,
  type TEXT NOT NULL DEFAULT 'skin',
  elytra INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_posts_category ON posts(category_id, created_at);
CREATE INDEX IF NOT EXISTS idx_posts_user ON posts(user_id);
CREATE INDEX IF NOT EXISTS idx_comments_post ON comments(post_id, created_at);
CREATE INDEX IF NOT EXISTS idx_mods_status ON mods(status, created_at);
CREATE INDEX IF NOT EXISTS idx_mods_category ON mods(category_id);
CREATE INDEX IF NOT EXISTS idx_mod_files_mod ON mod_files(mod_id);
CREATE INDEX IF NOT EXISTS idx_skins_status ON skins(status, created_at);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_logs_created ON audit_logs(created_at);

INSERT OR IGNORE INTO categories(kind, slug, name, description, sort) VALUES
('forum','general','综合讨论','随便聊聊，分享你的 MC 日常',1),
('forum','help','求助问答','遇到问题就来这里',2),
('forum','showcase','闲聊','日常闲聊、水帖',3),
('forum','server','服务器推广','发布你的服务器',4),
('mod','technology','科技','机器、自动化与能源',1),
('mod','magic','魔法','神秘学与法术',2),
('mod','adventure','冒险','新维度、地牢与探索',3),
('mod','optimization','优化','性能与稳定性',4),
('mod','utility','实用工具','小工具与辅助',5),
('mod','client','客户端','仅客户端模组',6),
('mod','modpack','整合包','成套模组包',7),
('skin','original','原创','自制原创皮肤',1),
('skin','anime','动漫','动漫角色皮肤',2),
('skin','realistic','写实','写实风格皮肤',3),
('skin','minimal','极简','简洁配色皮肤',4),
('skin','cape','披风','披风材质',5);

INSERT OR IGNORE INTO settings(key, value) VALUES
('site_name','xfan mc'),
('site_tagline','模组 · 皮肤 · 社区'),
('announcement','欢迎来到 xfan mc 社区，发帖、发布模组与皮肤，从下方开始探索。'),
('footer','Powered by Prism on Cloudflare Workers'),
('mod_auto_approve','0'),
('skin_auto_approve','0'),
('allow_comment','1'),
('page_size','20'),
('featured_mod_ids','[]'),
('default_bucket_mod','0'),
('default_bucket_skin','0'),
('link_whitelist','comm.ffurry.cc.cd,littleskin.cn,modrinth.com,curseforge.com'),
('welcome_notices','欢迎加入 xfan mc，发帖、发布模组与皮肤，从这里开始探索。');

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
