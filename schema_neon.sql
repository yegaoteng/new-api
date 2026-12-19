-- Neon 初始化脚本：仅创建内容表（帖子 / 评论 / 模组 / 模组文件 / 皮肤 / 分类）

-- 登录凭据、会话、设置、通知、举报、操作日志与存储桶始终留在 Cloudflare D1



CREATE TABLE IF NOT EXISTS categories (
  id BIGINT PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  sort BIGINT NOT NULL DEFAULT 0,
  UNIQUE(kind, slug)
);

CREATE TABLE IF NOT EXISTS posts (
  id BIGINT PRIMARY KEY AUTOINCREMENT,
  user_id BIGINT NOT NULL,
  category_id BIGINT,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'published',
  pinned BIGINT NOT NULL DEFAULT 0,
  locked BIGINT NOT NULL DEFAULT 0,
  views BIGINT NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS comments (
  id BIGINT PRIMARY KEY AUTOINCREMENT,
  post_id BIGINT NOT NULL,
  user_id BIGINT NOT NULL,
  content TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'published',
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS mods (
  id BIGINT PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  user_id BIGINT NOT NULL,
  category_id BIGINT,
  icon_url TEXT,
  source TEXT NOT NULL DEFAULT 'upload',
  external_id TEXT,
  loaders TEXT NOT NULL DEFAULT '[]',
  mc_versions TEXT NOT NULL DEFAULT '[]',
  tags TEXT NOT NULL DEFAULT '[]',
  environment TEXT NOT NULL DEFAULT 'both',
  downloads BIGINT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',
  featured BIGINT NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS mod_files (
  id BIGINT PRIMARY KEY AUTOINCREMENT,
  mod_id BIGINT NOT NULL,
  version_label TEXT NOT NULL DEFAULT '1.0.0',
  mc_versions TEXT NOT NULL DEFAULT '[]',
  loaders TEXT NOT NULL DEFAULT '[]',
  file_name TEXT NOT NULL,
  size BIGINT NOT NULL DEFAULT 0,
  sha1 TEXT,
  sha512 TEXT,
  bucket_id BIGINT,
  object_key TEXT,
  direct_url TEXT,
  external_url TEXT,
  downloads BIGINT NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS skins (
  id BIGINT PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  user_id BIGINT NOT NULL,
  category_id BIGINT,
  variant TEXT NOT NULL DEFAULT 'classic',
  texture_type TEXT NOT NULL DEFAULT 'skin',
  elytra INTEGER NOT NULL DEFAULT 0,
  hash TEXT,
  bucket_id BIGINT,
  object_key TEXT,
  direct_url TEXT,
  external_hash TEXT,
  source TEXT NOT NULL DEFAULT 'upload',
  downloads BIGINT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',
  featured BIGINT NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_posts_category ON posts(category_id, created_at);

CREATE INDEX IF NOT EXISTS idx_posts_user ON posts(user_id);

CREATE INDEX IF NOT EXISTS idx_comments_post ON comments(post_id, created_at);

CREATE INDEX IF NOT EXISTS idx_mods_status ON mods(status, created_at);

CREATE INDEX IF NOT EXISTS idx_mods_category ON mods(category_id);

CREATE INDEX IF NOT EXISTS idx_mod_files_mod ON mod_files(mod_id);

CREATE INDEX IF NOT EXISTS idx_skins_status ON skins(status, created_at);

INSERT INTO categories(kind, slug, name, description, sort) VALUES
('forum','general','综合讨论','随便聊聊，分享你的 MC 日常',1),
('forum','help','求助问答','遇到问题就来这里',2),
('forum','showcase','作品展示','建筑、地图、整合包展示',3),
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
('skin','cape','披风','披风材质',5)
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS ls_items (
  tid TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  likes INTEGER NOT NULL DEFAULT 0,
  type TEXT NOT NULL DEFAULT 'skin',
  elytra INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
