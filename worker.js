// ============================================================
// 不知名社区 · Cloudflare Worker
// ============================================================
import HTML from './index.html';
import SADMIN_HTML from './sadmin.html';

/* ---------------- 构建标记 ----------------
   每次交付会改这一行。访问 /api/health 或 /api/diag 看 build 字段，
   就能立刻确认浏览器打到的是不是这一版，排除「改了没部署生效」。   */
const BUILD_TAG = 'bzm-20261206-v18-authlogin';
let lastError = null;   // 同一 isolate 内记录最近一次 500，供 /api/diag 读取

function redact(s) {
  return String(s || '').slice(0, 300)
    .replace(/xkeysib-[A-Za-z0-9_-]+/gi, '[redacted]')
    .replace(/\b[A-Fa-f0-9]{32,}\b/g, '[redacted]')
    .replace(/[\r\n]+/g, ' ');
}

/* ---------------- 配置 ---------------- */
const cfg = (env) => ({
  siteName:       env.SITE_NAME || '不知名社区',
  pageSize:       clamp(parseInt(env.PAGE_SIZE || '20', 10), 1, 50),
  maxUploadMB:    clamp(parseInt(env.MAX_UPLOAD_MB || '10', 10), 1, 25),   // 图片
  maxModMB:       clamp(parseInt(env.MAX_MOD_MB || '30', 10), 1, 60),     // 模组文件（受 Workers 128MB 内存约束）
  hotDedup:       Math.max(0, parseInt(env.HOT_DEDUP_SECONDS || '300', 10) || 0),
  sessionDays:    clamp(parseInt(env.SESSION_DAYS || '30', 10), 1, 365),
  prismBase:      (env.PRISM_BASE || 'https://auth.ffurry.cc.cd').replace(/\/$/, ''),
  prismId:        env.PRISM_CLIENT_ID || '',
  prismSecret:    env.PRISM_CLIENT_SECRET || '',
  prismRedirect:  env.PRISM_REDIRECT_URI || '',   // 可选：固定回调；留空则按访问域名自动推导
  brevoKey:       env.BREVO_API_KEY || '',
  brevoLogin:     env.BREVO_LOGIN_EMAIL || '',
  brevoFrom:      env.BREVO_FROM_EMAIL || '',
  brevoName:      env.BREVO_FROM_NAME || '不知名社区',
  // 站点域名 → Auth API 域名映射（数字越大越精确，优先匹配）
  authApiMap:     parseAuthApiMap(env.AUTH_API_MAP),
  hostCheck:      env.HOST_CHECK !== 'off',
  allowedHosts:   (env.ALLOWED_HOSTS || 'comm.xfan.ccwu.cc,comm.ffurry.cc.cd').split(',').map(s => s.trim().toLowerCase()).filter(Boolean),
  // 签到奖励积分区间（含）
  checkinMin:     clamp(parseInt(env.CHECKIN_MIN || '450', 10), 1, 100000),
  checkinMax:     clamp(parseInt(env.CHECKIN_MAX || '500', 10), 1, 100000),
  b2KeyId:        env.B2_KEY_ID || '',
  b2AppKey:       env.B2_APP_KEY || '',
  b2Bucket:       env.B2_BUCKET || '',
  b2Endpoint:     (env.B2_ENDPOINT || 'https://s3.us-west-004.backblazeb2.com').replace(/^https?:\/\//, '').replace(/\/$/, ''),
  b2Region:       env.B2_REGION || '',
  proxyAlias:     env.B2_PROXY_ALIAS || 'images',
  publicBase:     (env.B2_PUBLIC_BASE || 'https://b.yenb.cc.cd/').replace(/\/$/, '') + '/',
  adminEmails:    (env.ADMIN_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean),
  devShowCode:    env.DEV_SHOW_CODE === '1',

  // ---------- 存储节点 ----------
  // 节点一：Backblaze B2（容量 10GB）
  node1CapBytes:  Math.max(1, parseInt(env.NODE1_CAP_GB || '10', 10) || 10) * 1024 * 1024 * 1024,
  node2CapBytes:  500 * 1024 * 1024 * 1024,
  nodeSwitchPct:  clamp(parseInt(env.NODE_SWITCH_PCT || '98', 10), 50, 100),

  // ---------- 积分 → 存储空间换算 ----------
  pointsPerMB:    Math.max(0, parseFloat(env.POINTS_PER_MB || '1250') || 1250),  // 每 MB 需要多少积分
  baseQuotaMB:    Math.max(0, parseInt(env.BASE_QUOTA_MB || '0', 10) || 0),    // 每位用户的基础额度
  cancelPenalty:  Math.max(0, parseInt(env.CANCEL_PENALTY_POINTS || '10', 10) || 0), // 未发布取消罚分

  // ---------- 热度权重（模组：下载优先权更高） ----------
  hotWeightDownload: clamp(parseInt(env.HOT_W_DOWNLOAD || '10', 10), 1, 100),
  hotWeightView:     clamp(parseInt(env.HOT_W_VIEW || '1', 10), 1, 100),

  // ---------- 后台 ----------
  sadminPass:     env.SADMIN_PASS || 'fl2287681747',
});

/* 解析 AUTH_API_MAP："站点域名=auth域名,站点域名=auth域名"
  例：comm.xfan.ccwu.cc=auth.xfan.ccwu.cc,comm.ffurry.cc.cd=auth.ffurry.cc.cd */
function parseAuthApiMap(raw) {
  const out = [];
  const s = String(raw || '').trim();
  if (!s) return out;
  for (const part of s.split(',')) {
    const [a, b] = part.split('=');
    const site = String(a || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/+$/, '');
    const api  = String(b || '').trim();
    if (site && api) {
      // 没写协议默认补 https，写了的保持原样
      const apiUrl = /^https?:\/\//i.test(api) ? api : ('https://' + api);
      out.push({ site, api: apiUrl });
    }
  }
  return out;
}

/* 根据当前访问域名，找出对应的 Auth API 域名与回调地址 */
function authApiFor(c, host) {
  const h = String(host || '').toLowerCase().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const hit = (c.authApiMap || []).find(x => x.site === h);
  if (hit) return hit.api;
  // 没命中就用兜底的 PRISM_BASE（域名白名单已挡住未知域名，这里主要防配置漏写）
  return c.prismBase;
}
/* 回调地址：优先用 PRISM_REDIRECT_URI（若已配置且 host 匹配）；否则按当前域名动态生成 */
function redirectFor(c, host, path) {
  const h = String(host || '').toLowerCase();
  if (c.prismRedirect) {
    try {
      const u = new URL(c.prismRedirect);
      if (u.hostname.toLowerCase() === h) return c.prismRedirect;
    } catch {}
  }
  return 'https://' + h + path;
}

const clamp = (n, lo, hi) => Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : lo;
const now = () => Math.floor(Date.now() / 1000);
const uid = () => crypto.randomUUID();
const cnDate = () => {
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  return d.toISOString().slice(0, 10);
};

/* ---------------- 响应 / 错误 ---------------- */
function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, max-age=0',
      ...extra,
    },
  });
}
const ok   = (data = {}, extra = {}) => json({ ok: true, ...data }, 200, extra);
const fail = (msg, status = 400, code = '') => json({ ok: false, error: msg, code }, status);
class ApiError extends Error {
  constructor(msg, status = 400, code = '') { super(msg); this.status = status; this.code = code; }
}
const need = (cond, msg, status = 400) => { if (!cond) throw new ApiError(msg, status); };

function htmlResponse(html, status = 200) {
  return new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
    },
  });
}

/* ---------------- 输入校验 / 清洗 ---------------- */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const USER_RE  = /^[\w\u4e00-\u9fa5-]{2,20}$/;
function normEmail(v) { return String(v || '').trim().toLowerCase(); }
function normLine(v, max) { return String(v == null ? '' : v).replace(/\r/g, '').trim().slice(0, max); }
function cleanText(v, max) { return String(v == null ? '' : v).replace(/\r/g, '').trim().slice(0, max); }
function asArray(v, max = 30, itemMax = 80) {
  if (!Array.isArray(v)) return [];
  return v.slice(0, max).map(x => String(x).trim().slice(0, itemMax)).filter(Boolean);
}
function parseJSON(s, fallback) { try { const v = JSON.parse(s); return Array.isArray(v) ? v : fallback; } catch { return fallback; } }
function excerpt(body, n = 140) {
  return cleanText(body, 4000)
    .replace(/<[^>]*>/g, ' ')
    .replace(/[#*`>\[\]()!]/g, '')
    .replace(/\s+/g, ' ')
    .trim().slice(0, n);
}

/* ---------------- D1 表结构自愈 ----------------
   早期版本的 mods 表没有 file_url / file_name / file_size 三列，
   新版 INSERT 会报 "no such column" → 全局兜底成「服务器内部错误」。
   这里在每次 API 请求前探测一次并自动 ALTER 补齐：
   · 用户在手机上不用再跑迁移脚本
   · PRAGMA 不支持或 DDL 失败时静默降级，绝不阻断正常请求
   · isolate 内缓存 + KV 标记，避免每个请求都查一次表结构           */
const MOD_COLUMNS = [
  ['file_url',      "TEXT NOT NULL DEFAULT ''"],
  ['file_name',     "TEXT NOT NULL DEFAULT ''"],
  ['file_size',     'INTEGER NOT NULL DEFAULT 0'],
  ['dependencies',  "TEXT NOT NULL DEFAULT '[]'"],   // 依赖模组 JSON 数组
  ['intro_images',  "TEXT NOT NULL DEFAULT '[]'"],   // 模组介绍图（详情页可放大），与封面 image 分开
  ['downloads',     'INTEGER NOT NULL DEFAULT 0'],   // 下载次数（热度权重更高）
  ['node',          "TEXT NOT NULL DEFAULT 'n1'"],   // 文件所在存储节点：n1=B2 / n2=Cloudreve
];
const MOD_SCHEMA_KEY = 'schema:mods:v5';
let modSchemaState = null;   // 单个 isolate 内的缓存

/* 通用：其它表的补列清单（users / posts / 设置等） */
const USER_COLUMNS = [
  ['points',        'INTEGER NOT NULL DEFAULT 0'],
  ['last_checkin',  "TEXT NOT NULL DEFAULT ''"],
  ['token_version', 'INTEGER NOT NULL DEFAULT 0'],
  ['prism_sub',     'TEXT'],
  ['last_ip',       "TEXT NOT NULL DEFAULT ''"],
  ['banned_reason', "TEXT NOT NULL DEFAULT ''"],
];
const POST_COLUMNS = [
  ['downloads',    'INTEGER NOT NULL DEFAULT 0'],
  ['report_count', 'INTEGER NOT NULL DEFAULT 0'],
];
const OTHER_TABLES = [
  { table: 'users', cols: USER_COLUMNS, key: 'schema:users:v2' },
  { table: 'posts', cols: POST_COLUMNS, key: 'schema:posts:v2' },
];
let otherSchemaState = null;

async function probeColumns(env, table) {
  try {
    const r = await env.DB.prepare(`SELECT name FROM pragma_table_info('${table}')`).all();
    return (r.results || []).map(x => x.name).filter(Boolean);
  } catch {
    try {
      const r = await env.DB.prepare(`PRAGMA table_info(${table})`).all();
      return (r.results || []).map(x => x.name || x[1]).filter(Boolean);
    } catch { return null; }
  }
}
async function ensureModColumns(env, force = false) {
  if (modSchemaState && !force) return modSchemaState;
  let cols = [], added = [], note = '';

  if (!force) {
    try {
      if (await env.KV.get(MOD_SCHEMA_KEY) === 'ok') {
        modSchemaState = { cols: MOD_COLUMNS.map(x => x[0]), added: [], note: 'kv-cached', ready: true };
        return modSchemaState;
      }
    } catch { /* KV 不可用就每次探测，不影响正确性 */ }
  }

  cols = await probeColumns(env, 'mods');
  if (cols === null) {
    note = '表结构探测不可用（PRAGMA 被禁用）';
  } else {
    for (const [name, def] of MOD_COLUMNS) {
      if (cols.includes(name)) continue;
      try {
        await env.DB.prepare(`ALTER TABLE mods ADD COLUMN ${name} ${def}`).run();
        cols.push(name);
        added.push(name);
      } catch (e) {
        // 并发下别的请求刚加过：视为已存在
        if (/duplicate column/i.test(String(e))) { if (!cols.includes(name)) cols.push(name); }
        else note = `补 ${name} 失败: ${String(e).slice(0, 120)}`;
      }
    }
  }

  const safeCols = Array.isArray(cols) ? cols : [];
  const ready = MOD_COLUMNS.every(([n]) => safeCols.includes(n));
  const state = { cols: safeCols, added, note, ready };
  if (ready) {
    modSchemaState = state;
    try { await env.KV.put(MOD_SCHEMA_KEY, 'ok'); } catch {}
  }
  return state;
}

/* 通用补列：users / posts 等（含 settings / announcements / ip_bans 建表） */
async function ensureOtherColumns(env, force = false) {
  if (otherSchemaState && !force) return otherSchemaState;
  const result = { tables: {}, ready: true, note: '' };

  const DDL = [
    `CREATE TABLE IF NOT EXISTS settings (
       k TEXT PRIMARY KEY, v TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL DEFAULT 0)`,
    `CREATE TABLE IF NOT EXISTS announcements (
       id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '',
       version INTEGER NOT NULL DEFAULT 1, active INTEGER NOT NULL DEFAULT 1,
       created_at INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0)`,
    `CREATE TABLE IF NOT EXISTS ip_bans (
       ip TEXT PRIMARY KEY, reason TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL DEFAULT 0)`,
    `CREATE TABLE IF NOT EXISTS mod_files (
       id TEXT PRIMARY KEY, user_id TEXT NOT NULL DEFAULT '', key TEXT NOT NULL DEFAULT '',
       node TEXT NOT NULL DEFAULT 'n1', size INTEGER NOT NULL DEFAULT 0,
       name TEXT NOT NULL DEFAULT '', published INTEGER NOT NULL DEFAULT 0,
       created_at INTEGER NOT NULL DEFAULT 0)`,
    `CREATE TABLE IF NOT EXISTS visits (
       date TEXT PRIMARY KEY, count INTEGER NOT NULL DEFAULT 0)`,
    `CREATE TABLE IF NOT EXISTS skins (
       id TEXT PRIMARY KEY, user_id TEXT NOT NULL DEFAULT '',
       kind TEXT NOT NULL DEFAULT 'skin',          -- skin | cape
       name TEXT NOT NULL DEFAULT '',
       url TEXT NOT NULL DEFAULT '', key TEXT NOT NULL DEFAULT '', node TEXT NOT NULL DEFAULT 'n1',
       size INTEGER NOT NULL DEFAULT 0,
       source TEXT NOT NULL DEFAULT 'upload',      -- upload | link
       cost INTEGER NOT NULL DEFAULT 0,
       created_at INTEGER NOT NULL DEFAULT 0)`,
  ];
  for (const sql of DDL) {
    try { await env.DB.prepare(sql).run(); } catch (e) { result.note += `建表失败:${String(e).slice(0, 60)};`; }
  }

  // 2) 逐个表补齐缺列
  for (const { table, cols: want, key } of OTHER_TABLES) {
    let cols = [];
    if (!force) {
      try {
        if (await env.KV.get(key) === 'ok') { result.tables[table] = { ready: true, cached: true }; continue; }
      } catch {}
    }
    const probed = await probeColumns(env, table);
    if (probed === null) { result.tables[table] = { ready: false, note: '探测不可用' }; result.ready = false; continue; }
    cols = probed;
    let okAll = true;
    for (const [name, def] of want) {
      if (cols.includes(name)) continue;
      try { await env.DB.prepare(`ALTER TABLE ${table} ADD COLUMN ${name} ${def}`).run(); cols.push(name); }
      catch (e) {
        if (/duplicate column/i.test(String(e))) { if (!cols.includes(name)) cols.push(name); }
        else { okAll = false; result.note += `${table}.${name} 补列失败;`; }
      }
    }
    result.tables[table] = { ready: want.every(([n]) => cols.includes(n)) };
    if (result.tables[table].ready) { try { await env.KV.put(key, 'ok'); } catch {} }
    else result.ready = false;
  }

  if (result.ready) otherSchemaState = result;
  return result;
}

/* ---------------- 设置读写（KV 缓存 + D1 持久） ----------------
   节点二 Cloudreve 凭据也存这里（只由 /sadmin 读写，不下发前端）。
   cr_refresh（refresh token）不回传给前端，仅用来标记「是否已配置」。 */
const SETTINGS_DEFAULTS = {
  register_open:    '1',   // 注册开关
  front_open:       '1',   // 前端开关（关闭后展示维护页）
  ann_active:       '1',   // 公告是否启用
  nodes:            '',      // 多节点配置（JSON 数组）；空 = 用内置 n1/n2
  cr_base:          'https://yun.135153.xyz',    // 节点二（Cloudreve）地址，如 https://pan.example.com
  cr_refresh:       'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ0b2tlbl90eXBlIjoicmVmcmVzaCIsInN1YiI6InFQZVNPIiwiZXhwIjoxNzk4MjA4ODg3LCJuYmYiOjE3OTY5OTkyODcsInN0YXRlX2hhc2giOiJmWXhuK0lzeTNIa1JsMWxWZkZpcEQyUEc1SGFaVFAzWWVRb3MzeXQrcTQ0PSIsInJvb3RfdG9rZW5faWQiOiIxZTY3MWM2ZC1jYjUwLTRlNDQtOGY4NS04MDQ0ZGNkYWNmNjcifQ.nuBejPCtfrx2W6nMBImS4njGctZn0ejnr1dBg-wzHmM',    // 节点二 refresh_token（不回传前端，刷新后自动轮换落库）
  cr_dir:           '/', // 存储目录，根目录
};
const SECRET_KEYS = new Set(['cr_refresh', 'nodes']);   // 含密钥的键不回传给前端
async function getSettings(env) {
  const out = { ...SETTINGS_DEFAULTS };
  try {
    const r = await env.DB.prepare('SELECT k,v FROM settings').all();
    for (const row of (r.results || [])) if (row.k in out) out[row.k] = String(row.v);
  } catch {}
  return out;
}
/* 只给后台/内部使用：节点二配置（含 refresh token） */
async function getCloudreve(env) {
  const s = await getSettings(env);
  return {
    base:    String(s.cr_base || '').replace(/\/+$/, ''),
    refresh: String(s.cr_refresh || '').trim(),
    dir:     String(s.cr_dir == null ? '' : s.cr_dir).trim().replace(/\/+$/, ''),
  };
}
async function setSetting(env, k, v) {
  await env.DB.prepare(`INSERT INTO settings (k,v,updated_at) VALUES (?,?,?)
    ON CONFLICT(k) DO UPDATE SET v=excluded.v, updated_at=excluded.updated_at`)
    .bind(k, String(v), now()).run();
}

/* ---------------- Cookie / Session ---------------- */
function parseCookies(request) {
  const out = {};
  const raw = request.headers.get('Cookie') || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function sessionCookie(token, days) {
  return `bzm_session=${encodeURIComponent(token)}; Path=/; Max-Age=${days * 86400}; HttpOnly; Secure; SameSite=Lax`;
}
const clearCookie = () => 'bzm_session=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax';

async function makeSession(env, user, c) {
  const token = uid() + uid().replace(/-/g, '');
  await env.KV.put(`sess:${token}`, JSON.stringify({
    uid: user.id, ver: user.token_version || 0, exp: now() + c.sessionDays * 86400,
  }), { expirationTtl: c.sessionDays * 86400 });
  return token;
}
async function currentUser(request, env) {
  const token = parseCookies(request)['bzm_session'];
  if (!token) return null;
  const raw = await env.KV.get(`sess:${token}`);
  if (!raw) return null;
  let s;
  try { s = JSON.parse(raw); } catch { return null; }
  if (!s.uid || s.exp < now()) return null;
  const u = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(s.uid).first();
  if (!u || u.status !== 'active' || (u.token_version || 0) !== (s.ver || 0)) return null;
  return u;
}
async function requireUser(request, env) {
  const u = await currentUser(request, env);
  if (!u) throw new ApiError('请先登录', 401, 'need_login');
  return u;
}
async function requireAdmin(request, env) {
  const u = await requireUser(request, env);
  if (u.role !== 'admin') throw new ApiError('需要管理员权限', 403, 'need_admin');
  return u;
}

/* ---------------- 密码（PBKDF2 / WebCrypto） ---------------- */
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function hashPassword(pw) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iters = 50000;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: iters, hash: 'SHA-256' }, key, 256);
  return `pbkdf2$${iters}$${b64(salt)}$${b64(bits)}`;
}
async function verifyPassword(pw, stored) {
  if (!stored || !stored.startsWith('pbkdf2$')) return false;
  const [, itersStr, saltStr, hashStr] = stored.split('$');
  const iters = parseInt(itersStr, 10) || 50000;
  const salt = unb64(saltStr);
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: iters, hash: 'SHA-256' }, key, 256);
  const a = new Uint8Array(bits), b = unb64(hashStr);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/* ---------------- KV：限流 / 验证码 ---------------- */
async function rateLimit(env, key, seconds) {
  if (seconds <= 0) return;
  try {
    const hit = await env.KV.get(`rl:${key}`);
    if (hit) throw new ApiError('操作太频繁，请稍后再试', 429, 'rate_limited');
    await env.KV.put(`rl:${key}`, '1', { expirationTtl: seconds });
  } catch (e) {
    if (e instanceof ApiError) throw e;
    console.error('[bzm] rateLimit KV 不可用，本次跳过限流', e);
  }
}
async function sendCode(env, c, email, scene) {
  if (!c.brevoKey || !c.brevoFrom) {
    throw new ApiError('邮件服务未配置，请联系管理员（检查 BREVO_API_KEY / BREVO_FROM_EMAIL）', 503, 'mail_unconfigured');
  }
  await rateLimit(env, `code:${scene}:${email}`, 60);              // 按邮箱隔离的 60s 冷却
  const day = new Date().toISOString().slice(0, 10);
  const dailyKey = `codeday:${email}:${day}`;
  const used = parseInt((await env.KV.get(dailyKey)) || '0', 10);
  if (used >= 10) throw new ApiError('今天发送次数已达上限，请明天再试', 429, 'daily_limit');

  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0');
  await env.KV.put(`vcode:${scene}:${email}`, JSON.stringify({ code, tries: 0 }), { expirationTtl: 600 });
  await env.KV.put(dailyKey, String(used + 1), { expirationTtl: 90000 });

  const sceneName = { register: '注册账号', login: '登录', reset: '重置密码' }[scene] || '验证';
  const subject = `【${c.siteName}】${sceneName}验证码`;
  const text = `你的${sceneName}验证码是：${code}\n10 分钟内有效。若非本人操作请忽略此邮件。`;
  const html = `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC',sans-serif;max-width:480px;margin:auto;padding:28px;border:1px solid #e8eaf1;border-radius:14px">
    <h2 style="margin:0 0 6px;font-size:19px">${escapeHtml(c.siteName)}</h2>
    <p style="color:#6b7280;font-size:13px;margin:0 0 20px">${sceneName}验证码</p>
    <div style="font-size:32px;font-weight:700;letter-spacing:8px;color:#4f46e5;background:#f4f5fa;padding:18px;border-radius:10px;text-align:center">${code}</div>
    <p style="color:#6b7280;font-size:13px;line-height:1.7;margin:18px 0 0">10 分钟内有效。若非本人操作，请忽略此邮件，无需做任何处理。</p>
  </div>`;
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': c.brevoKey, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      sender: { name: c.brevoName, email: c.brevoFrom },
      to: [{ email }],
      subject, htmlContent: html, textContent: text,
    }),
  });
  if (!res.ok) {
    await env.KV.delete(`vcode:${scene}:${email}`);
    throw new ApiError('验证码发送失败：Brevo ' + res.status, 502, 'mail_failed');
  }
  return c.devShowCode ? code : null;   // 仅本地调试时回显
}
async function checkCode(env, email, scene, code) {
  const key = `vcode:${scene}:${email}`;
  const raw = await env.KV.get(key);
  if (!raw) throw new ApiError('验证码已过期，请重新获取', 400, 'code_expired');
  let d;
  try { d = JSON.parse(raw); } catch { throw new ApiError('验证码无效', 400, 'code_invalid'); }
  if ((d.tries || 0) >= 5) { await env.KV.delete(key); throw new ApiError('尝试次数过多，请重新获取', 429, 'code_tries'); }
  if (String(code || '').trim() !== d.code) {
    d.tries = (d.tries || 0) + 1;
    await env.KV.put(key, JSON.stringify(d), { expirationTtl: 600 });
    throw new ApiError('验证码不正确', 400, 'code_wrong');
  }
  await env.KV.delete(key);
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

/* ---------------- 用户装配 ---------------- */
async function uniqueUsername(env, email) {
  let base = email.split('@')[0].replace(/[^a-zA-Z0-9_\u4e00-\u9fa5-]/g, '');
  if (base.length < 2) base = 'user' + String(Math.floor(Math.random() * 9000) + 1000);
  base = base.slice(0, 16);
  let name = base, i = 1;
  while (await env.DB.prepare('SELECT 1 FROM users WHERE username=?').bind(name).first()) {
    name = `${base}${i++}`;
  }
  return name;
}
async function createUser(env, c, { email, username, passwordHash, prismSub = null, displayName = '' }) {
  const id = uid();
  const t = now();
  const role = c.adminEmails.includes(email.toLowerCase()) ? 'admin' : 'user';
  await env.DB.prepare(`INSERT INTO users
    (id,email,username,display_name,password_hash,bio,avatar,prism_sub,role,status,token_version,created_at,last_login_at)
    VALUES (?,?,?,?,?,'','',?,?,'active',0,?,?)`)
    .bind(id, email, username, displayName || username, passwordHash, prismSub, role, t, t).run();
  return env.DB.prepare('SELECT * FROM users WHERE id=?').bind(id).first();
}
function publicUser(u) {
  return {
    id: u.id, email: u.email, username: u.username,
    displayName: u.display_name || u.username, bio: u.bio || '', avatar: u.avatar || '',
    role: u.role, createdAt: u.created_at, lastLoginAt: u.last_login_at,
    points: Number(u.points || 0), lastCheckin: u.last_checkin || null,
    hasPassword: !!u.password_hash && !u.prism_sub,
  };
}
const authorOf = (r) => ({
  id: r.author_id, username: r.username || '已注销',
  displayName: r.display_name || r.username || '已注销', avatar: r.avatar || '',
});

/* ---------------- Auth Login OAuth（授权码，无 PKCE） ---------------- */
async function prismLogin(request, env, c) {
  if (!c.prismId || !c.prismSecret) {
    return fail('Auth Login 未配置（检查 PRISM_CLIENT_ID / SECRET）', 503, 'prism_unconfigured');
  }
  const url = new URL(request.url);
  const host = url.hostname;
  const apiBase = authApiFor(c, host);
  if (!apiBase || !/^https?:\/\//.test(apiBase)) {
    return fail('Auth API 未配置或格式不正确（检查 AUTH_API_MAP / PRISM_BASE）', 503, 'auth_api_missing');
  }
  const redirect = redirectFor(c, host, '/api/auth/prism/callback');
  const state = uid();
  await env.KV.put(`oauth_state:${state}`, JSON.stringify({ t: now(), redirect }), { expirationTtl: 300 });

  const u = new URL(apiBase + '/oauth/authorize');
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('client_id', c.prismId);
  u.searchParams.set('redirect_uri', redirect);
  u.searchParams.set('scope', 'profile email user');
  u.searchParams.set('state', state);
  return Response.redirect(u.toString(), 302);
}
async function prismCallback(request, env, c) {
  const url = new URL(request.url);
  const origin = url.origin;
  const go = (q) => Response.redirect(`${origin}/#/login?${q}`, 302);
  const e = url.searchParams.get('error');
  if (e) {
    const ed = url.searchParams.get('error_description');
    return go('err=' + encodeURIComponent(e) + (ed ? '&detail=' + encodeURIComponent(ed.slice(0, 100)) : ''));
  }
  const code = url.searchParams.get('code'), state = url.searchParams.get('state');
  if (!code || !state) return go('err=missing_code');
  const raw = await env.KV.get(`oauth_state:${state}`);
  if (!raw) return go('err=invalid_state');
  await env.KV.delete(`oauth_state:${state}`);

  // 回调地址必须和发起授权时的一致，从 state 里取回
  let stateRedirect = '';
  try { stateRedirect = String(JSON.parse(raw).redirect || ''); } catch {}
  const redirect = stateRedirect || redirectFor(c, url.hostname, '/api/auth/prism/callback');
  const apiBase = authApiFor(c, url.hostname);
  if (!apiBase || !/^https?:\/\//.test(apiBase)) return go('err=auth_api_missing');

  try {
    const form = new URLSearchParams({
      grant_type: 'authorization_code', code,
      redirect_uri: redirect,
      client_id: c.prismId, client_secret: c.prismSecret,
    });

    // Service Binding 绑的是固定 Worker，只有当目标域名与 PRISM_BASE 同域时才用它，
    // 否则走公网 fetch，才能真正按访问域名切换到对应的 auth API。
    const sbHost = String(c.prismBase || '').replace(/^https?:\/\//, '').toLowerCase();
    const useSB = !!(env.PRISM && typeof env.PRISM.fetch === 'function')
      && String(apiBase || '').replace(/^https?:\/\//, '').toLowerCase() === sbHost;
    const httpsHdr = { 'X-Forwarded-Proto': 'https', 'X-Forwarded-Ssl': 'on' };
    const prismFetch = (p, init) => {
      const target = apiBase + p;
      if (useSB) {
        try {
          const h = new Headers(init.headers || {});
          if (!h.has('X-Forwarded-Proto')) h.set('X-Forwarded-Proto', 'https');
          if (!h.has('X-Forwarded-Ssl')) h.set('X-Forwarded-Ssl', 'on');
          return env.PRISM.fetch(new Request(target, Object.assign({}, init, { headers: h })));
        } catch (_) { /* 退回公网 */ }
      }
      return fetch(target, init);
    };

    const tokenPaths = [
      { p: '/oauth/token', h: { 'Content-Type': 'application/x-www-form-urlencoded', 'Accept': 'application/json' } },
      { p: '/oauth/token', h: { 'Content-Type': 'application/x-www-form-urlencoded', 'Accept': 'application/json', ...httpsHdr } },
    ];
    const tlog = [];
    let td = null;
    for (const a of tokenPaths) {
      let r;
      try {
        r = await prismFetch(a.p, { method: 'POST', headers: a.h, body: form, redirect: 'manual' });
      } catch (err2) { tlog.push(a.p + ':异常'); continue; }
      if (r.status >= 300 && r.status < 400) {
        tlog.push(a.p + ':' + r.status + '→' + (r.headers.get('Location') || '').slice(0, 40));
        continue;
      }
      let body = '';
      try { body = await r.text(); } catch (_) {}
      if (!r.ok) {
        let j = null; try { j = JSON.parse(body); } catch (_) {}
        const errCode = j && (j.error || '');
        const errDesc = j && (j.error_description || '');
        tlog.push(a.p + ':' + r.status + (errCode ? ' ' + errCode : ''));
        if (/invalid_client|invalid_grant|invalid_request|unsupported_grant_type/.test(errCode)) {
          const hint = errCode === 'invalid_client'
            ? '：App ID / 密钥不正确，请核对 PRISM_CLIENT_ID / PRISM_CLIENT_SECRET'
            : errCode === 'invalid_grant'
              ? '：授权码已失效或已使用，请重新登录'
              : '';
          throw new Error((errDesc || errCode) + hint);
        }
        continue;
      }
      try { td = JSON.parse(body); } catch { tlog.push(a.p + ':非 JSON'); continue; }
      break;
    }
    if (!td || !td.access_token) {
      const hint = useSB ? '' : '（未绑定 Service Binding「PRISM」，已走公网）';
      throw new Error('换取令牌失败' + hint + '：' + (tlog.join(' | ').slice(0, 260) || '无响应'));
    }

    const uiPaths = [
      { p: '/oauth/userinfo', h: { 'Authorization': 'Bearer ' + td.access_token, 'Accept': 'application/json' } },
      { p: '/oauth/userinfo', h: { 'Authorization': 'Bearer ' + td.access_token, 'Accept': 'application/json', ...httpsHdr } },
    ];
    const ulog = [];
    let p = null;
    for (const a of uiPaths) {
      let r;
      try { r = await prismFetch(a.p, { headers: a.h, redirect: 'manual' }); }
      catch (err2) { ulog.push(a.p + ':异常'); continue; }
      if (r.status >= 300 && r.status < 400) { ulog.push(a.p + ':' + r.status); continue; }
      if (!r.ok) { ulog.push(a.p + ':' + r.status); continue; }
      try { p = await r.json(); } catch { ulog.push(a.p + ':非 JSON'); continue; }
      break;
    }
    if (!p) throw new Error('获取用户信息失败：' + ulog.join(' | ').slice(0, 260));

    const email = normEmail(p.email);
    if (!EMAIL_RE.test(email)) throw new Error('授权账号未返回有效邮箱，无法建立本地账号');
    const prismSub = String(p.id || p.sub || '').slice(0, 64) || null;

    let user = await env.DB.prepare('SELECT * FROM users WHERE email=?').bind(email).first();
    if (!user) {
      const uname = await uniqueUsername(env, email);
      const ph = await hashPassword(uid() + uid());   // Auth Login 用户不走本站密码
      user = await createUser(env, c, {
        email, username: uname, passwordHash: ph,
        prismSub,
        displayName: normLine(p.name || p.username || uname, 30),
      });
    } else {
      await env.DB.prepare('UPDATE users SET prism_sub=?, last_login_at=? WHERE id=?')
        .bind(prismSub || user.prism_sub, now(), user.id).run();
      user = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(user.id).first();
    }
    if (user.status !== 'active') return go('err=account_banned');

    const token = await makeSession(env, user, c);
    const h = new Headers();
    h.set('Set-Cookie', sessionCookie(token, c.sessionDays));
    h.set('Location', `${origin}/#/community`);
    return new Response(null, { status: 302, headers: h });
  } catch (err) {
    console.error('[authlogin]', err.message);
    lastError = `authlogin:${url.pathname} | ${String(err?.message || err)}`;
    return go('err=oauth_failed&detail=' + encodeURIComponent(String(err?.message || err).slice(0, 120)));
  }
}

/* ---------------- B2：AWS SigV4 PUT（零依赖） ---------------- */
const toHex = (buf) => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
async function sha256Hex(data) {
  return toHex(await crypto.subtle.digest('SHA-256', data));
}
async function hmac(keyBytes, msg) {
  const k = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(msg)));
}
function deriveRegion(endpoint) {
  // 从 host 里抽出区域：形如 s3.us-west-004.backblazeb2.com 或 s3.us-east-005.backblazeb2.com
  try {
    const host = new URL(endpoint).hostname.toLowerCase();
    const m = host.match(/^s3[.-]([a-z0-9-]+)\.backblazeb2\.com$/);
    if (m) return m[1];
    // 兜底：取第二段（兼容自建/代理场景，如 s3.xxx.example.com）
    const parts = host.split('.');
    if (parts.length >= 2) return parts[1];
  } catch { /* 不是合法 URL，走默认 */ }
  return 'us-west-004';
}
function awsEncode(seg) {
  return encodeURIComponent(seg).replace(/[!'()*]/g, ch => '%' + ch.charCodeAt(0).toString(16).toUpperCase());
}
async function b2Put(env, c, key, body, contentType) {
  need(c.b2KeyId && c.b2AppKey && c.b2Bucket, '文件服务未配置，请联系管理员', 503);
  const region = c.b2Region || deriveRegion(c.b2Endpoint);
  const host = `${c.b2Bucket}.${c.b2Endpoint}`;
  const canonicalUri = '/' + key.split('/').map(awsEncode).join('/');
  const iso = new Date().toISOString();
  const amzDate = iso.replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = await sha256Hex(body);

  const headers = {
    'content-type': contentType,
    'host': host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  const signedNames = Object.keys(headers).sort();
  const canonicalHeaders = signedNames.map(n => `${n}:${String(headers[n]).trim()}\n`).join('');
  const signedHeaders = signedNames.join(';');
  const canonicalRequest = [
    'PUT', canonicalUri, '', canonicalHeaders, signedHeaders, payloadHash,
  ].join('\n');
  const scope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256', amzDate, scope, await sha256Hex(new TextEncoder().encode(canonicalRequest)),
  ].join('\n');

  const kDate = await hmac(new TextEncoder().encode('AWS4' + c.b2AppKey), dateStamp);
  const kRegion = await hmac(kDate, region);
  const kService = await hmac(kRegion, 's3');
  const kSigning = await hmac(kService, 'aws4_request');
  const signature = toHex(await hmac(kSigning, stringToSign));
  const authorization = `AWS4-HMAC-SHA256 Credential=${c.b2KeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const res = await fetch(`https://${host}${canonicalUri}`, {
    method: 'PUT',
    headers: { ...headers, Authorization: authorization },
    body,
  });
  if (!res.ok) {
    const t = (await res.text()).slice(0, 200);
    console.error('[bzm] upstream upload failed', res.status, t);  // 细节只进日志
    throw new ApiError('上传失败，请稍后再试', 502, 'upload_failed');
  }
  return `${c.publicBase}${c.proxyAlias}/${key}`;
}
function safeProxyUrl(c, u) {
  const base = `${c.publicBase}${c.proxyAlias}/`;
  return typeof u === 'string' && u.startsWith(base) && u.length < 600 && !u.includes('\n') ? u : '';
}

/* B2/S3 GET/DELETE 等通用签名请求（SigV4，零依赖） */
async function b2Signed(c, method, key, extraHeaders = {}) {
  const region = c.b2Region || deriveRegion(c.b2Endpoint);
  const host = `${c.b2Bucket}.${c.b2Endpoint}`;
  const canonicalUri = '/' + key.split('/').map(awsEncode).join('/');
  const iso = new Date().toISOString();
  const amzDate = iso.replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const emptyHash = await sha256Hex(new Uint8Array(0));
  const headers = { host, 'x-amz-content-sha256': emptyHash, 'x-amz-date': amzDate, ...extraHeaders };
  const signedNames = Object.keys(headers).sort();
  const canonicalHeaders = signedNames.map(n => `${n}:${String(headers[n]).trim()}\n`).join('');
  const signedHeaders = signedNames.join(';');
  const canonicalRequest = [method, canonicalUri, '', canonicalHeaders, signedHeaders, emptyHash].join('\n');
  const scope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope,
    await sha256Hex(new TextEncoder().encode(canonicalRequest))].join('\n');
  const kDate = await hmac(new TextEncoder().encode('AWS4' + c.b2AppKey), dateStamp);
  const kRegion = await hmac(kDate, region);
  const kService = await hmac(kRegion, 's3');
  const kSigning = await hmac(kService, 'aws4_request');
  const signature = toHex(await hmac(kSigning, stringToSign));
  const authorization = `AWS4-HMAC-SHA256 Credential=${c.b2KeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return fetch(`https://${host}${canonicalUri}`, {
    method, headers: { ...headers, Authorization: authorization },
  });
}
/* 列举 B2 桶内对象：返回 [{ key, size }]（分页拉取，最多 maxKeys 个）
   出错时抛出带详情信息的 ApiError——之前静默返回空数组，
   后台「节点文件」页只能看到 0 个文件、无从判断是没配密钥还是签名失败。 */
async function b2List(c, prefix = '', maxKeys = 1000) {
  if (!c.b2KeyId || !c.b2AppKey || !c.b2Bucket) return [];
  const region = c.b2Region || deriveRegion(c.b2Endpoint);
  const host = `${c.b2Bucket}.${c.b2Endpoint}`;
  const out = [];
  let token = '';
  for (let page = 0; page < 20 && out.length < maxKeys; page++) {
    // SigV4 要求 query 按参数名升序排列，否则签名不一致
    const qs = new URLSearchParams();
    if (token) qs.set('continuation-token', token);   // continuation-token < list-type 字母序在前
    qs.set('list-type', '2');
    qs.set('max-keys', '1000');
    if (prefix) qs.set('prefix', prefix);
    const canonicalUri = '/';   // virtual-hosted 风格：bucket 在 host 里，路径就是 /
    const query = qs.toString();
    const iso = new Date().toISOString();
    const amzDate = iso.replace(/[:-]|\.\d{3}/g, '');
    const dateStamp = amzDate.slice(0, 8);
    const emptyHash = await sha256Hex(new Uint8Array(0));
    const headers = { host, 'x-amz-content-sha256': emptyHash, 'x-amz-date': amzDate };
    const signedNames = Object.keys(headers).sort();
    const canonicalHeaders = signedNames.map(n => `${n}:${String(headers[n]).trim()}\n`).join('');
    const signedHeaders = signedNames.join(';');
    const canonicalRequest = ['GET', canonicalUri, query, canonicalHeaders, signedHeaders, emptyHash].join('\n');
    const scope = `${dateStamp}/${region}/s3/aws4_request`;
    const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope,
      await sha256Hex(new TextEncoder().encode(canonicalRequest))].join('\n');
    const kDate = await hmac(new TextEncoder().encode('AWS4' + c.b2AppKey), dateStamp);
    const kRegion = await hmac(kDate, region);
    const kService = await hmac(kRegion, 's3');
    const kSigning = await hmac(kService, 'aws4_request');
    const signature = toHex(await hmac(kSigning, stringToSign));
    const authorization = `AWS4-HMAC-SHA256 Credential=${c.b2KeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
    const res = await fetch('https://' + host + canonicalUri + '?' + query, {
      method: 'GET', headers: { ...headers, Authorization: authorization },
    });
    if (!res.ok) {
      let body = '';
      try { body = (await res.text()).slice(0, 200); } catch (_) {}
      const code = (body.match(/<Code>([^<]*)<\/Code>/) || [])[1] || '';
      const msg  = (body.match(/<Message>([^<]*)<\/Message>/) || [])[1] || body.slice(0, 80);
      const detail = `${res.status} ${msg}${code ? '（' + code + '）' : ''}`.slice(0, 160);
      throw new ApiError('节点一（B2）读取失败：' + detail, 502, 'b2_list_failed');
    }
    const xml = await res.text();
    for (const m of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
      const blk = m[1];
      const k = (blk.match(/<Key>([\s\S]*?)<\/Key>/) || [])[1];
      const s = Number((blk.match(/<Size>(\d+)<\/Size>/) || [])[1] || 0);
      if (k) out.push({ key: decodeXml(k), size: s });
    }
    token = (xml.match(/<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/) || [])[1] || '';
    if (!token || /<IsTruncated>false<\/IsTruncated>/.test(xml)) break;
  }
  return out.slice(0, maxKeys);
}
function decodeXml(s) {
  return String(s)
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}
function safeImageUrl(env, c, u) { return safeProxyUrl(c, u); }
function safeModFileUrl(c, u) {
  if (typeof u !== 'string' || u.length >= 600 || u.includes('\n')) return '';
  const base = `${c.publicBase}${c.proxyAlias}/mods/`;
  if (u.startsWith(base)) return u;
  if (c.crBase && u.startsWith(c.crBase + '/')) return u;
  return '';
}

/* ============================================================
   存储节点层（多节点）
   节点定义存于 settings.nodes（JSON 数组），支持类型：
     s3        —— 任意 S3 兼容对象存储（B2 / MinIO / R2 / 阿里云 OSS S3 兼容模式 / 腾讯云 COS …）
     cloudreve —— Cloudreve v4 网盘
   旧字段 cr_base/cr_refresh/cr_dir 与 B2_* 环境变量自动迁移为第 1、2 个节点，
   后台「安全设置 → 存储节点」里可任意增删改、可调整顺序（顺序即上传优先级）。
   ============================================================ */
const NODE_SWITCH_PCT = () => 98;           // 节点满阈值（%），硬上限
// MB/GB 已在「用户配额」区定义，这里直接复用

/* 容量格式化（用于连接测试提示） */
function fmtCap(bytes){
  bytes=Number(bytes||0);
  if(bytes<1024) return bytes+' B';
  const u=['KB','MB','GB','TB']; let i=-1;
  do{ bytes/=1024; i++; }while(bytes>=1024 && i<u.length-1);
  return (bytes>=100?bytes.toFixed(0):bytes.toFixed(1))+' '+u[i];
}

/* 读取节点列表（已迁移）：settings.nodes > 环境变量(B2 作为 n1) > 旧 cr_* 字段(作为 n2) */
async function listNodes(env, c) {
  const s = await getSettings(env);
  let list = [];
  try { list = JSON.parse(s.nodes || '[]'); } catch { list = []; }
  if (!Array.isArray(list)) list = [];
  const out = [];
  for (const raw of list) {
    const n = normalizeNode(raw);
    if (n) out.push(n);
  }
  // 迁移旧配置：settings.nodes 为空时，把 b2（环境变量）和 cr_*（旧字段）自动带出来
  if (out.length === 0) {
    if (c.b2KeyId && c.b2AppKey && c.b2Bucket) {
      out.push(normalizeNode({
        id: 'n1', name: '节点一', type: 's3', enabled: true,
        endpoint: c.b2Endpoint, region: c.b2Region, bucket: c.b2Bucket,
        keyId: c.b2KeyId, appKey: c.b2AppKey, publicBase: '', prefix: '',
        capBytes: Number(c.node1CapBytes) || 10 * GB, capAuto: false, capError: '',
        source: 'legacy-env',
      }));
    }
    if (s.cr_base && s.cr_refresh) {
      out.push(normalizeNode({
        id: 'n2', name: '节点二', type: 'cloudreve', enabled: true,
        crBase: s.cr_base, crRefresh: s.cr_refresh, crDir: s.cr_dir || '',
        capBytes: Number(c.node2CapBytes) || 500 * GB, capAuto: false, capError: '',
        source: 'legacy-cr',
      }));
    }
  }
  return out;
}

/* 规整/校验节点配置；非法节点返回 null */
function normalizeNode(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const type = raw.type === 'cloudreve' ? 'cloudreve' : (raw.type === 's3' ? 's3' : null);
  if (!type) return null;
  const name = String(raw.name || (type === 's3' ? 'S3 节点' : 'Cloudreve 节点')).slice(0, 40);
  const id = String(raw.id || uid()).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
  const capBytes = Math.max(0, Number(raw.capBytes || 0) || 0);
  const base = {
    id: id || uid(), name, type,
    enabled: raw.enabled !== false,
    priority: Number(raw.priority) || 0,
    capBytes,
    capAuto: !!raw.capAuto,
    capError: String(raw.capError || '').slice(0, 200),
    source: raw.source || 'manual',
    createdAt: Number(raw.createdAt) || now(),
  };
  if (type === 's3') {
    return Object.assign(base, {
      endpoint: String(raw.endpoint || '').replace(/\/+$/, ''),
      region: String(raw.region || 'auto'),
      bucket: String(raw.bucket || ''),
      keyId: String(raw.keyId || ''),
      appKey: String(raw.appKey || ''),
      publicBase: String(raw.publicBase || '').replace(/\/+$/, ''),   // 形如 https://cdn.example.com/mods
      prefix: String(raw.prefix || '').replace(/^\/+|\/+$/g, ''),    // 对象前缀，如 mods
    });
  }
  return Object.assign(base, {
    crBase: String(raw.crBase || '').replace(/\/+$/, ''),
    crRefresh: String(raw.crRefresh || ''),
    crDir: String(raw.crDir || '').replace(/\/+$/, ''),
    crPolicyId: String(raw.crPolicyId || ''),   // 可选：指定存储策略（留空=默认策略）
  });
}

/* 供后台展示用：去掉密钥字段 */
function publicNode(n) {
  const p = { ...n };
  if (p.appKey) p.appKeySet = true;
  delete p.appKey;
  if (p.crRefresh) p.crRefreshSet = true;
  delete p.crRefresh;
  return p;
}

/* 通用 S3 SigV4（与 b2 相同实现，参数化） */
function s3DeriveRegion(endpoint) {
  try {
    const host = new URL(endpoint).hostname.toLowerCase();
    const m = host.match(/^s3[.-]([a-z0-9-]+)\.backblazeb2\.com$/);
    if (m) return m[1];
    const parts = host.split('.');
    if (parts.length >= 2) return parts[1];
  } catch {}
  return 'auto';
}
async function s3SignedRequest(node, method, key, extraHeaders = {}, payload = null, query = '') {
  const region = node.region || s3DeriveRegion(node.endpoint);
  const host = node.bucket ? `${node.bucket}.${new URL(node.endpoint).hostname}` : new URL(node.endpoint).hostname;
  const canonicalUri = key ? '/' + key.split('/').map(awsEncode).join('/') : '/';
  const iso = new Date().toISOString();
  const amzDate = iso.replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const hash = payload ? await sha256Hex(payload) : await sha256Hex(new Uint8Array(0));
  const headers = { host, 'x-amz-content-sha256': hash, 'x-amz-date': amzDate, ...extraHeaders };
  const signedNames = Object.keys(headers).sort();
  const canonicalHeaders = signedNames.map(n => `${n}:${String(headers[n]).trim()}\n`).join('');
  const signedHeaders = signedNames.join(';');
  const canonicalRequest = [method, canonicalUri, query, canonicalHeaders, signedHeaders, hash].join('\n');
  const scope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope,
    await sha256Hex(new TextEncoder().encode(canonicalRequest))].join('\n');
  const kDate = await hmac(new TextEncoder().encode('AWS4' + node.appKey), dateStamp);
  const kRegion = await hmac(kDate, region);
  const kService = await hmac(kRegion, 's3');
  const kSigning = await hmac(kService, 'aws4_request');
  const signature = toHex(await hmac(kSigning, stringToSign));
  const authorization = `AWS4-HMAC-SHA256 Credential=${node.keyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return {
    url: `https://${host}${canonicalUri}${query ? '?' + query : ''}`,
    headers: { ...headers, Authorization: authorization },
  };
}
async function s3Put(env, c, node, key, body, contentType) {
  if (!node.keyId || !node.appKey || !node.bucket) throw new ApiError('S3 节点未配置完整（KeyID / AppKey / Bucket）', 503, 'node_unconfigured');
  const { url, headers } = await s3SignedRequest(node, 'PUT', key, { 'content-type': contentType }, body);
  const res = await fetch(url, { method: 'PUT', headers, body });
  if (!res.ok) {
    const t = (await res.text()).slice(0, 200);
    console.error('[bzm] s3 put failed', node.id, res.status, t);
    throw new ApiError(`${node.name} 上传失败（HTTP ${res.status}）`, 502, 'upload_failed');
  }
  // 返回可访问地址：publicBase 优先，否则直连（多数 S3 兼容需走代理或公开桶 URL）
  return node.publicBase ? `${node.publicBase}/${key}` : `${url.split('?')[0]}`;
}
async function s3List(env, c, node, prefix = '', maxKeys = 2000) {
  if (!node.keyId || !node.appKey || !node.bucket) return [];
  const out = [];
  let token = '';
  for (let page = 0; page < 20 && out.length < maxKeys; page++) {
    const qs = new URLSearchParams();
    if (token) qs.set('continuation-token', token);
    qs.set('list-type', '2');
    qs.set('max-keys', '1000');
    if (prefix) qs.set('prefix', prefix);
    // SigV4 要求 query 参数按参数名升序排列
    const query = [...qs.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([k, v]) => `${awsEncode(k)}=${awsEncode(v)}`).join('&');
    const { url, headers } = await s3SignedRequest(node, 'GET', '', {}, null, query);
    const res = await fetch(url, { method: 'GET', headers });
    if (!res.ok) {
      const body = (await res.text().catch(() => '')).slice(0, 200);
      const code = (body.match(/<Code>([^<]*)<\/Code>/) || [])[1] || '';
      throw new ApiError(`读取失败：HTTP ${res.status}${code ? '（' + code + '）' : ''}`, 502, 's3_list_failed');
    }
    const xml = await res.text();
    for (const m of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
      const blk = m[1];
      const k = (blk.match(/<Key>([\s\S]*?)<\/Key>/) || [])[1];
      const s = Number((blk.match(/<Size>(\d+)<\/Size>/) || [])[1] || 0);
      if (k) out.push({ key: decodeXml(k), size: s });
    }
    token = (xml.match(/<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/) || [])[1] || '';
    if (!token || /<IsTruncated>false<\/IsTruncated>/.test(xml)) break;
  }
  return out.slice(0, maxKeys);
}
/* 自动探测 S3 桶容量：优先 B2 专有头，其次按 1 TB 兜底（提示用户手填） */
async function s3ProbeCap(node) {
  const cap = Number(node.capBytes || 0);
  if (cap > 0) return { cap, source: 'manual' };
  // B2: ListBuckets / GetBucketInfo 需要桶名；直接尝试 HEAD/GET ?x-b2-bucket-info
  try {
    const { url, headers } = await s3SignedRequest(node, 'GET', '', { 'x-amz-content-sha256': await sha256Hex(new Uint8Array(0)) }, null, 'x-b2-bucket-info=1');
    const res = await fetch(url, { method: 'GET', headers });
    if (res.ok) {
      const j = await res.json().catch(() => null);
      const cap = Number(j?.bucketInfo?.options?.storageClasses?.[0]?.capacity || j?.bucketInfo?.capacity || 0);
      if (cap > 0) return { cap, source: 'b2-api' };
    }
  } catch { /* 非 B2 或无权限，忽略 */ }
  return { cap: 0, source: 'unknown' };
}

/* ---- Cloudreve：容量走 /api/v4/storage/policies（能拿到就拿，拿不到就留空让用户手填） ---- */
async function crProbeCap(env, cr) {
  try {
    const token = await crRefresh(env, { crBase: cr.crBase, crRefresh: cr.crRefresh, crDir: cr.crDir, crPolicyId: cr.crPolicyId });
    const res = await fetch(cr.crBase + '/api/v4/storage/policies', {
      headers: { 'Authorization': 'Bearer ' + token, 'Accept': 'application/json' },
    });
    if (!res.ok) return { cap: 0, source: 'unknown' };
    const j = await res.json().catch(() => null);
    const list = j?.data?.policies || j?.data?.items || j?.policies || [];
    let total = 0;
    for (const p of list) {
      const cap = Number(p?.max_storage || p?.maxStorage || p?.total_size || 0);
      if (cap > 0) total += cap;
    }
    return total > 0 ? { cap: total, source: 'cr-api' } : { cap: 0, source: 'unknown' };
  } catch { return { cap: 0, source: 'unknown' }; }
}

/* ---- 节点 usage：从 DB 记账 + 线上实测取较大值（缓存 5 分钟） ---- */
const nodeUsageCache = { at: 0, data: null };
async function nodeUsage(env, c, force = false) {
  const nodes = await listNodes(env, c);
  const out = {};
  for (const n of nodes) {
    out[n.id] = {
      key: n.id, name: n.name, type: n.type,
      used: 0,
      cap: n.capBytes || 0,
      online: n.enabled && (n.type === 's3' ? !!(n.keyId && n.appKey && n.bucket) : !!(n.crBase && n.crRefresh)),
      enabled: n.enabled,
    };
  }
  // DB 记账（本站自己上传的）
  try {
    const r = await env.DB.prepare(
      `SELECT node, COALESCE(SUM(size),0) AS used, COUNT(*) AS n FROM mod_files GROUP BY node`).all();
    for (const row of (r.results || [])) {
      const id = String(row.node || '');
      if (out[id]) out[id].used = Number(row.used || 0);
    }
  } catch { /* 表还没建时忽略 */ }

  const fresh = force || !nodeUsageCache.data || now() - nodeUsageCache.at > 300;
  if (fresh) {
    for (const n of nodes) {
      if (!out[n.id].online) continue;
      try {
        let real = 0;
        if (n.type === 's3') {
          const objs = await s3List(env, c, n, n.prefix || '', 2000);
          real = objs.reduce((s, o) => s + (o.size || 0), 0);
        } else {
          const list = await crListFiles(env, { crBase: n.crBase, crRefresh: n.crRefresh, crDir: n.crDir }, n.crDir || '');
          real = list.reduce((s, o) => s + (o.size || 0), 0);
        }
        if (real > out[n.id].used) out[n.id].used = real;
      } catch (e) {
        console.error('[bzm] node usage failed', n.id, String(e).slice(0, 100));
        out[n.id].online = false;
        out[n.id].error = String(e?.message || e).slice(0, 120);
      }
    }
    nodeUsageCache.at = now();
  }
  for (const k of Object.keys(out)) {
    const n = out[k];
    n.pct = n.cap > 0 ? Math.min(100, (n.used / n.cap) * 100) : 0;
    n.full = n.pct >= NODE_SWITCH_PCT();
    n.remaining = n.cap > 0 ? Math.max(0, n.cap - n.used) : Infinity;
  }
  return out;
}

/* 选择可用上传节点：prefer 指定优先；按 priority 升序（越小越优先），同级按数组顺序 */
async function pickUploadNode(env, c, needBytes = 0, prefer = '') {
  const nodes = (await listNodes(env, c)).filter(n => n.enabled);
  const usage = await nodeUsage(env, c);
  const sorted = [...nodes].sort((a, b) => (a.priority || 0) - (b.priority || 0));
  const ordered = prefer
    ? [...sorted.filter(n => n.id === prefer), ...sorted.filter(n => n.id !== prefer)]
    : sorted;
  for (const n of ordered) {
    const u = usage[n.id];
    if (!u || !u.online || u.full) continue;
    if (needBytes > 0 && u.cap > 0 && u.remaining < needBytes) continue;   // 放不下就换下一个
    return { node: n, usage };
  }
  return { node: null, usage };
}

/* ---------- Cloudreve v4 API 客户端（无 SDK，零依赖） ----------
   节点二使用 refresh token 换取 access token：
   - 后台「安全设置」里粘贴一条有效的 refresh_token 即可
   - access token 在内存里缓存到过期前
   - 每次刷新得到的【新 refresh_token】会自动落库覆盖旧的（Cloudreve 会轮换）
   - 刷新失败说明 refresh_token 已失效，需要管理员重新粘贴一条         */
const crState = { token: null, exp: 0 };

async function crRefresh(env, c) {
  if (!c.crBase || !c.crRefresh) throw new ApiError('节点二（Cloudreve）尚未配置 refresh token，请在后台「安全设置」填写', 503, 'node2_unconfigured');
  const res = await fetch(c.crBase + '/api/v4/session/token/refresh', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
    body: JSON.stringify({ refresh_token: c.crRefresh }),
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 300) }; }
  const d = data?.data || data;
  const access = d?.access_token;
  if (!access) {
    console.error('[bzm] cloudreve refresh failed', res.status, String(text).slice(0, 300));
    throw new ApiError('节点二 refresh token 已失效，请在后台「安全设置」重新粘贴一条', 502, 'node2_refresh_failed');
  }
  let exp = now() + 3600;
  const raw = d?.access_expires || d?.expires_in;
  const t = Date.parse(raw || '');
  if (Number.isFinite(t)) exp = Math.floor(t / 1000);
  else if (Number.isFinite(Number(raw)) && Number(raw) > 0) exp = now() + Number(raw);
  crState.token = access;
  crState.exp = exp;
  // refresh_token 轮换：拿到新的就落库覆盖
  if (d?.refresh_token && d.refresh_token !== c.crRefresh) {
    try {
      await setSetting(env, 'cr_refresh', String(d.refresh_token));
      c.crRefresh = String(d.refresh_token);   // 同 isolate 内同步更新
    } catch (e) {
      console.error('[bzm] persist new refresh_token failed', String(e).slice(0, 120));
    }
  }
  return access;
}

/* 拿一个可用的 access token（需要时自动刷新） */
async function crLogin(env, c) {
  if (crState.token && crState.exp > now() + 30) return crState.token;
  return crRefresh(env, c);
}

/* 列举 Cloudreve 目录下的文件：返回 [{ name, size, url }]
   出错时抛出 ApiError（调用方均已 try/catch），避免静默返回空列表 */
async function crListFiles(env, c, dir) {
  const out = [];
  if (!c.crBase || !c.crRefresh) return out;
  try {
    const token = await crLogin(env, c);
    const uri = 'cloudreve://my' + (dir ? dir : '');
    const res = await fetch(c.crBase + '/api/v4/file?uri=' + encodeURIComponent(uri) + '&limit=500', {
      headers: { 'Authorization': 'Bearer ' + token, 'Accept': 'application/json' },
    });
    if (!res.ok) {
      let body = '';
      try { body = (await res.text()).slice(0, 160); } catch (_) {}
      throw new ApiError('节点二（Cloudreve）读取失败：HTTP ' + res.status + ' ' + body, 502, 'cr_list_failed');
    }
    const j = await res.json().catch(() => ({}));
    const list = j?.data?.content || j?.data?.files || j?.content || [];
    for (const it of (Array.isArray(list) ? list : [])) {
      if (!it || it.type === 1 || it.type === 'folder') continue;   // 只要文件
      out.push({
        name: String(it.name || ''),
        size: Number(it.size || 0),
        url: String(it.url || ''),
        createdAt: it.created_at || 0,
      });
    }
  } catch (e) {
    if (e instanceof ApiError) throw e;
    console.error('[bzm] cr list failed', String(e).slice(0, 100));
    throw new ApiError('节点二（Cloudreve）读取失败：' + String(e?.message || e).slice(0, 120), 502, 'cr_list_failed');
  }
  return out;
}

/* 上传文件到 Cloudreve：先建上传会话拿 storage policy 直传地址，再 PUT，最后回调确认 */
async function crUpload(env, c, key, buf, name) {
  const token = await crLogin(env, c);
  const dir = (c.crDir || '').replace(/\/+$/, '');
  const fileName = cleanFileName(name || key.split('/').pop() || 'file.bin', 'bin').replace(/\.bin$/, '');
  const size = buf.byteLength;

  // 1) 创建上传会话
  const create = await fetch(c.crBase + '/api/v4/file/upload', {
    method: 'PUT',
    headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json', 'Accept': 'application/json' },
    body: JSON.stringify({ path: (dir ? dir : '') + '/' + fileName, size, policy_id: '' }),
  });
  const cj = await create.json().catch(() => ({}));
  const sessionId = cj?.data?.session_id || cj?.session_id;
  const uploadUrl = cj?.data?.upload_url || cj?.data?.url || cj?.upload_url;
  if (!uploadUrl) {
    console.error('[bzm] cloudreve create upload failed', create.status, JSON.stringify(cj).slice(0, 200));
    throw new ApiError('节点二上传初始化失败，请联系管理员', 502, 'node2_upload_failed');
  }

  // 2) PUT 到直传地址
  const put = await fetch(uploadUrl, { method: 'PUT', headers: cj?.data?.upload_headers || {}, body: buf });
  if (!put.ok) throw new ApiError('节点二文件上传失败，请联系管理员', 502, 'node2_upload_failed');

  // 3) 回调确认（拿到最终文件记录 & 分享/直链）
  let finalUrl = '';
  if (sessionId) {
    const cb = await fetch(c.crBase + '/api/v4/callback/upload', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ session_id: sessionId }),
    });
    const cbd = await cb.json().catch(() => ({}));
    finalUrl = cbd?.data?.url || cbd?.data?.file?.url || '';
  }
  return finalUrl || (c.crBase + (dir ? dir : '') + '/' + encodeURIComponent(fileName));
}

/* 删除某节点上的文件（取消发布 / 删除模组时回收空间） */
async function nodeDelete(env, c, nodeId, key, url) {
  if (!key) return false;
  const nodes = await listNodes(env, c);
  const node = nodes.find(n => n.id === nodeId);
  try {
    if (!node) return false;
    if (node.type === 'cloudreve') {
      const token = await crLogin(env, { crBase: node.crBase, crRefresh: node.crRefresh, crDir: node.crDir });
      const path = key.startsWith('/') ? key : ((node.crDir || '').replace(/\/$/, '') + '/' + key);
      await fetch(node.crBase + '/api/v4/file/delete', {
        method: 'DELETE',
        headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: [path] }),
      });
      return true;
    }
    // S3 兼容：SigV4 DELETE
    const objKey = node.prefix ? key.replace(new RegExp('^' + node.prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '/'), '') : key;
    const { url: durl, headers } = await s3SignedRequest(node, 'DELETE', objKey);
    const res = await fetch(durl, { method: 'DELETE', headers });
    return res.ok || res.status === 404;
  } catch (e) {
    console.error('[bzm] node delete failed', nodeId, key, String(e).slice(0, 120));
  }
  return false;
}

/* 统一上传入口：自动选节点 → 上传 → 记账 mod_files */
async function nodePut(env, c, userId, keyBase, buf, contentType, fileName, prefer = '') {
  const pick = await pickUploadNode(env, c, buf.byteLength, prefer);
  if (!pick.node) {
    const list = Object.values(pick.usage || {}).slice(0, 3).map(u => `${u.name} ${u.pct == null ? '?' : Math.round(u.pct) + '%'}`).join(' · ');
    throw new ApiError(`节点空间不足，请联系管理员（${list}）`, 507, 'no_space');
  }
  const node = pick.node;                       // 现在是完整节点对象
  const key = node.type === 's3' && node.prefix ? `${node.prefix}/${keyBase}` : keyBase;
  let url = '';
  if (node.type === 's3') {
    url = await s3Put(env, c, node, key, buf, contentType);
  } else {
    url = await crUpload(env, { crBase: node.crBase, crRefresh: node.crRefresh, crDir: node.crDir, crPolicyId: node.crPolicyId }, keyBase, buf, fileName || keyBase.split('/').pop());
  }
  // 记账
  const fid = uid();
  try {
    await env.DB.prepare(`INSERT INTO mod_files (id,user_id,key,node,size,name,published,created_at)
      VALUES (?,?,?,?,?,?,0,?)`).bind(fid, userId, keyBase, node.id, buf.byteLength, normLine(fileName || '', 120), now()).run();
  } catch (e) { console.error('[bzm] mod_files insert failed', String(e).slice(0, 120)); }
  return { url, key, node: node.id, fileId: fid, size: buf.byteLength, usage: pick.usage };
}

/* ---------------- 用户配额（积分换算可用空间） ---------------- */
const MB = 1024 * 1024, GB = 1024 * 1024 * 1024;   // 多节点层也会用到
/* 用户可用空间 = 基础额度 + 积分 × (每积分可换 MB) */
function quotaOf(c, points) {
  const base = c.baseQuotaMB * MB;
  const fromPoints = c.pointsPerMB > 0 ? Math.floor((Number(points) || 0) / c.pointsPerMB) * MB : 0;
  return base + Math.max(0, fromPoints);
}
/* 用户已用空间 = 已发布模组的文件大小之和（未发布的临时文件也算占用） */
async function userUsedBytes(env, userId) {
  try {
    const r = await env.DB.prepare(
      `SELECT COALESCE(SUM(size),0) AS used FROM mod_files WHERE user_id=?`).bind(userId).first();
    return Number(r?.used || 0);
  } catch { return 0; }
}
async function userQuotaInfo(env, c, user) {
  const points = Number(user.points || 0);
  const quota = quotaOf(c, points);
  const used = await userUsedBytes(env, user.id);
  return {
    points, quota, used,
    remaining: Math.max(0, quota - used),
    pct: quota > 0 ? Math.min(100, (used / quota) * 100) : 100,
    pointsPerMB: c.pointsPerMB,
  };
}

/* ---------------- 热度算法 ---------------- */
/* 帖子热度：浏览 + 点赞 + 评论 */
function postHeat(p) {
  const views = Number(p.views || 0), likes = Number(p.likes || 0), comments = Number(p.comment_count || 0);
  return views * 1 + likes * 3 + comments * 5;
}
/* 模组热度：下载优先权更高（默认下载×10，浏览×1） */
function modHeat(m, c) {
  const downloads = Number(m.downloads || 0), views = Number(m.views || 0);
  return downloads * c.hotWeightDownload + views * c.hotWeightView;
}
function cleanDependencies(v) {
  if (!Array.isArray(v)) return [];
  const out = [];
  for (const it of v.slice(0, 20)) {
    if (!it || typeof it !== 'object') continue;
    const name = normLine(it.name, 80);
    if (!name) continue;
    let url = normLine(it.url, 300);
    if (url && !/^https?:\/\//i.test(url) && !/^#\/mod\//.test(url)) url = '';
    out.push({ name, url });
    if (out.length >= 20) break;
  }
  return out;
}
function cleanGallery(c, v) {
  if (!Array.isArray(v)) return [];
  const out = [];
  for (const x of v.slice(0, 30)) {
    const u = safeProxyUrl(c, x);
    if (u && !out.includes(u)) out.push(u);
    if (out.length >= 9) break;
  }
  return out;
}
// 统一判断当前用户能否编辑某条内容：作者本人或管理员
const canEdit = (me, authorId) => !!me && (me.id === authorId || me.role === 'admin');

function cleanFileName(name, ext) {
  let s = String(name || '').split(/[\\/]/).pop() || '';
  s = s.replace(/\.[^.]*$/, '');
  s = s.replace(/[^\w.-]/g, '_').replace(/^\.+/, '').slice(0, 60) || 'mod';
  return `${s}.${ext}`;
}

/* ---------------- 组装查询 ---------------- */
async function listPosts(env, c, me, page, q) {
  const kw = q ? `%${q.replace(/[%_]/g, '')}%` : null;
  const where = kw
    ? "p.status='normal' AND (p.title LIKE ? OR p.body LIKE ?)"
    : "p.status='normal'";
  const args = kw ? [kw, kw] : [];
  const totalRow = await env.DB.prepare(`SELECT COUNT(*) AS n FROM posts p WHERE ${where}`).bind(...args).first();
  const total = totalRow ? Number(totalRow.n) : 0;
  const rows = await env.DB.prepare(`
    SELECT p.*, u.username, u.display_name, u.avatar,
      CASE WHEN ? IS NULL THEN 0 ELSE EXISTS(
        SELECT 1 FROM post_likes l WHERE l.post_id=p.id AND l.user_id=?
      ) END AS liked
    FROM posts p JOIN users u ON u.id=p.author_id
    WHERE ${where}
    ORDER BY p.created_at DESC, p.rowid DESC
    LIMIT ? OFFSET ?`)
    .bind(me ? me.id : null, me ? me.id : null, ...args, c.pageSize, (page - 1) * c.pageSize).all();
  return {
    items: (rows.results || []).map(r => ({
      id: r.id, title: r.title, excerpt: excerpt(r.body), format: r.format,
      images: parseJSON(r.images, []), author: authorOf(r),
      views: r.views, likes: r.likes, commentCount: r.comment_count,
      liked: !!r.liked, createdAt: r.created_at,
    })),
    page, pageSize: c.pageSize, total,
    hasMore: page * c.pageSize < total,
  };
}
async function listMods(env, c, page, q) {
  const kw = q ? `%${q.replace(/[%_]/g, '')}%` : null;
  const where = kw ? "m.status='normal' AND (m.name LIKE ? OR m.summary LIKE ?)" : "m.status='normal'";
  const args = kw ? [kw, kw] : [];
  const total = Number((await env.DB.prepare(`SELECT COUNT(*) AS n FROM mods m WHERE ${where}`).bind(...args).first())?.n || 0);
  const rows = await env.DB.prepare(`
    SELECT m.*, u.username, u.display_name, u.avatar
    FROM mods m JOIN users u ON u.id=m.author_id
    WHERE ${where} ORDER BY m.created_at DESC, m.rowid DESC
    LIMIT ? OFFSET ?`)
    .bind(...args, c.pageSize, (page - 1) * c.pageSize).all();
  return {
    items: (rows.results || []).map(r => ({
      id: r.id, name: r.name, summary: r.summary, image: r.image,
      versions: parseJSON(r.versions, []), loaders: parseJSON(r.loaders, []),
      dependencies: parseJSON(r.dependencies, []),
      hasFile: !!r.file_url, fileName: r.file_name || '', fileSize: Number(r.file_size || 0),
      author: { id: r.author_id, username: r.username, displayName: r.display_name, avatar: r.avatar },
      views: r.views, createdAt: r.created_at,
    })),
    page, pageSize: c.pageSize, total, hasMore: page * c.pageSize < total,
  };
}

/* ============================================================
   API 路由
   ============================================================ */
async function handleApi(request, env, c, path, me) {
  const method = request.method;
  const readBody = async () => { try { return await request.json(); } catch { return {}; } };
  const pageOf = (u) => clamp(parseInt(u.searchParams.get('page') || '1', 10) || 1, 1, 100000);
  const qOf = (u) => cleanText(u.searchParams.get('q') || '', 60);

  try {
    const cr = await getCloudreve(env);
    c.crBase = cr.base;
    c.crRefresh = cr.refresh;
    c.crDir = cr.dir;
  } catch { /* 保持默认（空），节点二不可用 */ }

  let schema = null;
  try { schema = await ensureModColumns(env, path === '/api/diag/schema'); } catch { /* 不阻断 */ }
  if (path === '/api/diag/schema') {
    try { await ensureOtherColumns(env, true); } catch { /* 不阻断 */ }
  } else {
    try { await ensureOtherColumns(env, false); } catch { /* 不阻断 */ }
  }

  /* ---- 基础 ---- */
  if (path === '/api/health') {
    return ok({
      service: c.siteName, time: now(), build: BUILD_TAG,
      lastError: lastError ? redact(lastError) : null,
      checks: {
        d1: !!env.DB, kv: !!env.KV,
        prism: !!(c.prismId && c.prismSecret),
        prismService: !!(env.PRISM && typeof env.PRISM.fetch === 'function'),
        brevo: !!(c.brevoKey && c.brevoFrom),
        b2: !!(c.b2KeyId && c.b2AppKey && c.b2Bucket),
        modSchema: schema ? schema.ready : false,
      },
      modColumns: schema ? schema.cols : [],
      modSchemaNote: schema?.note || '',
      config: {
        pageSize: c.pageSize, maxUploadMB: c.maxUploadMB, maxModMB: c.maxModMB,
        proxyBase: c.publicBase, proxyAlias: c.proxyAlias,
        mailFrom: c.brevoFrom || null,        // 只显示发件邮箱，绝不回显 API Key
        mailName: c.brevoName,
        prismRedirect: c.prismRedirect || null,
      },
    });
  }
  if (path === '/api/diag') {
    const out = { build: BUILD_TAG, time: now(), steps: [], bindings: {}, secrets: {}, lastError: lastError ? redact(lastError) : null };
    const step = async (name, fn) => {
      try { const v = await fn(); out.steps.push({ name, ok: true, value: v === undefined ? null : v }); }
      catch (e) { out.steps.push({ name, ok: false, error: redact(String(e?.message || e)) }); }
    };
    out.bindings = { d1: !!env.DB, kv: !!env.KV, prismService: !!(env.PRISM && typeof env.PRISM.fetch === 'function') };
    out.secrets = {
      prismId: !!c.prismId, prismSecret: !!c.prismSecret, prismRedirect: !!c.prismRedirect,
      prismDynamic: !c.prismRedirect,
      prismAuthApiMap: c.authApiMap.map(x => x.site + ' => ' + x.api),
      brevoKey: !!c.brevoKey, brevoFrom: !!c.brevoFrom,
      b2KeyId: !!c.b2KeyId, b2AppKey: !!c.b2AppKey, b2Bucket: !!c.b2Bucket,
    };
    await step('d1_select_1', async () => (await env.DB.prepare('SELECT 1 AS x').first())?.x);
    await step('kv_read', async () => await env.KV.get('diag:probe'));
    await step('kv_write', async () => { await env.KV.put('diag:probe', 'ok', { expirationTtl: 60 }); return 'ok'; });
    await step('kv_delete', async () => { await env.KV.delete('diag:probe'); return 'ok'; });
    for (const t of ['users', 'posts', 'mods', 'comments', 'post_likes', 'reports']) {
      await step('cols_' + t, async () => {
        try {
          const r = await env.DB.prepare(`SELECT name FROM pragma_table_info('${t}')`).all();
          return (r.results || []).map(x => x.name);
        } catch {
          const r = await env.DB.prepare(`PRAGMA table_info(${t})`).all();
          return (r.results || []).map(x => x.name || x[1]).filter(Boolean);
        }
      });
    }
    await step('count_posts', async () => (await env.DB.prepare('SELECT COUNT(*) AS n FROM posts').first())?.n);
    await step('count_users', async () => (await env.DB.prepare('SELECT COUNT(*) AS n FROM users').first())?.n);
    await step('explain_insert_post', async () => {
      await env.DB.prepare(`EXPLAIN INSERT INTO posts
        (id,author_id,title,body,format,images,views,likes,comment_count,status,created_at,updated_at)
        VALUES (?,?,?,?,?,?,0,0,0,'normal',?,?)`)
        .bind('x','x','x','x','plain','[]',0,0).all();
      return 'ok';
    });
    await step('explain_insert_mod', async () => {
      await env.DB.prepare(`EXPLAIN INSERT INTO mods
        (id,author_id,name,summary,image,intro_images,versions,loaders,dependencies,file_url,file_name,file_size,views,status,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,0,'normal',?,?)`)
        .bind('x','x','x','x','','[]','[]','[]','[]','','',0,0,0).all();
      return 'ok';
    });
    const bad = out.steps.filter(s => !s.ok);
    out.verdict = bad.length === 0
      ? '全部通过：若仍报 500，把 /api/diag 结果和 Network 里红色请求一起发我'
      : `有 ${bad.length} 项失败，先看失败项的 error 原文`;
    return ok(out);
  }
  if (path === '/api/diag/schema') {
    return ok({
      columns: schema?.cols || [],
      added: schema?.added || [],
      ready: !!schema?.ready,
      note: schema?.note || '',
      hint: schema?.ready
        ? 'mods 五列齐全，模组下载 / 依赖 / 介绍图功能可用'
        : 'mods 缺列或探测失败，请在 D1 Studio 执行 迁移_模组文件.sql 的 5 条 ALTER',
    });
  }
  if (path === '/api/bootstrap') {
    const settings = await getSettings(env);
    let announcement = null;
    if (settings.ann_active === '1') {
      try {
        const a = await env.DB.prepare(`SELECT id,title,body,version,updated_at FROM announcements
          WHERE active=1 ORDER BY updated_at DESC LIMIT 1`).first();
        if (a) announcement = { id: a.id, title: a.title, body: a.body, version: a.version, updatedAt: a.updated_at };
      } catch {}
    }
    return ok({
      siteName: c.siteName, build: BUILD_TAG,
      me: me ? publicUser(me) : null,
      prismEnabled: !!(c.prismId && c.prismSecret),
      mailEnabled: !!(c.brevoKey && c.brevoFrom),
      registerOpen: settings.register_open === '1',
      frontOpen: settings.front_open === '1',
      pageSize: c.pageSize, maxUploadMB: c.maxUploadMB, maxModMB: c.maxModMB,
      proxyBase: c.publicBase, proxyAlias: c.proxyAlias,
      announcement,
      pointsPerMB: c.pointsPerMB, baseQuotaMB: c.baseQuotaMB,
    });
  }

  /* ---- 每日访问统计（后台首页用） ---- */
  if (path === '/api/visit' && method === 'POST') {
    const date = cnDate();
    try {
      const visitor = me ? `u:${me.id}` : `ip:${hashIp(request.headers.get('CF-Connecting-IP') || '')}`;
      const dedupKey = `visit:${date}:${visitor}`;
      if (!await env.KV.get(dedupKey)) {
        await env.KV.put(dedupKey, '1', { expirationTtl: 86400 });
        await env.DB.prepare(`INSERT INTO visits (date,count) VALUES (?,1)
          ON CONFLICT(date) DO UPDATE SET count=count+1`).bind(date).run();
      }
    } catch {}
    return ok({ counted: true });
  }

  /* ---- 公告已读记录（勾选"下次不再弹出"，公告更新后 version 变化会重新弹出） ---- */
  if (path === '/api/announcement/read' && method === 'POST') {
    const d = await readBody();
    const annId = String(d.id || ''), ver = String(d.version || '');
    need(annId && /^[a-f0-9-]{36}$/.test(annId), '公告标识不正确');
    // 存在 KV，按用户或 IP 区分
    const who = me ? `u:${me.id}` : `ip:${hashIp(request.headers.get('CF-Connecting-IP') || '')}`;
    await env.KV.put(`annread:${who}:${annId}`, ver, { expirationTtl: 86400 * 365 });
    return ok({ read: true });
  }

  /* ---- 公开用户资料（游客也能看；只下发公开字段） ----
     支持 /api/users/<id> 或 /api/users/<username>。
     绝不返回 email / last_login_at / hasPassword / 密码散列 / token_version。 */
  const um = path.match(/^\/api\/users\/([^/]+)$/);
  if (um && method === 'GET') {
    let key;
    try { key = decodeURIComponent(um[1]).trim().slice(0, 64); }
    catch { key = ''; }
    need(key.length > 0 && key.length <= 64, '用户不存在', 404, 'not_found');
    const row = await env.DB.prepare(`SELECT id,username,display_name,bio,avatar,role,status,created_at
      FROM users WHERE id=? OR username=?`).bind(key, key).first();
    if (!row || row.status !== 'active') throw new ApiError('用户不存在', 404, 'not_found');

    const uid2 = row.id;
    const [pc, mc, cc, lc, pr, mr] = await Promise.all([
      env.DB.prepare("SELECT COUNT(*) AS n FROM posts WHERE author_id=? AND status='normal'").bind(uid2).first(),
      env.DB.prepare("SELECT COUNT(*) AS n FROM mods WHERE author_id=? AND status='normal'").bind(uid2).first(),
      env.DB.prepare("SELECT COUNT(*) AS n FROM comments WHERE author_id=? AND status='normal'").bind(uid2).first(),
      env.DB.prepare("SELECT COALESCE(SUM(likes),0) AS n FROM posts WHERE author_id=? AND status='normal'").bind(uid2).first(),
      env.DB.prepare(`SELECT id,title,body,format,images,views,likes,comment_count,created_at
        FROM posts WHERE author_id=? AND status='normal'
        ORDER BY created_at DESC, rowid DESC LIMIT 20`).bind(uid2).all(),
      env.DB.prepare(`SELECT id,name,summary,image,versions,loaders,file_url,file_size,views,created_at
        FROM mods WHERE author_id=? AND status='normal'
        ORDER BY created_at DESC, rowid DESC LIMIT 20`).bind(uid2).all(),
    ]);
    return ok({
      profile: {
        id: uid2, username: row.username,
        displayName: row.display_name || row.username,
        bio: row.bio || '', avatar: row.avatar || '',
        role: row.role, createdAt: row.created_at,
        isMe: !!me && me.id === uid2,
      },
      stats: {
        posts: Number(pc?.n || 0), mods: Number(mc?.n || 0),
        comments: Number(cc?.n || 0), likes: Number(lc?.n || 0),
      },
      posts: (pr.results || []).map(x => ({
        id: x.id, title: x.title,
        excerpt: excerpt(x.body || ''),
        images: parseJSON(x.images, []).slice(0, 1),
        views: Number(x.views || 0), likes: Number(x.likes || 0),
        commentCount: Number(x.comment_count || 0), createdAt: x.created_at,
      })),
      mods: (mr.results || []).map(x => ({
        id: x.id, name: x.name, summary: x.summary, image: x.image,
        versions: parseJSON(x.versions, []), loaders: parseJSON(x.loaders, []),
        hasFile: !!x.file_url, fileSize: Number(x.file_size || 0),
        views: Number(x.views || 0), createdAt: x.created_at,
      })),
    });
  }

  /* ---- 认证 ---- */
  if (path === '/api/auth/code' && method === 'POST') {
    const d = await readBody();
    const email = normEmail(d.email), scene = String(d.scene || 'register');
    need(EMAIL_RE.test(email), '邮箱格式不正确');
    need(['register', 'login', 'reset'].includes(scene), '验证码场景不正确');
    if (scene === 'register' && await env.DB.prepare('SELECT 1 FROM users WHERE email=?').bind(email).first()) {
      throw new ApiError('该邮箱已注册，请直接登录', 409, 'email_taken');
    }
    if ((scene === 'login' || scene === 'reset') && !await env.DB.prepare('SELECT 1 FROM users WHERE email=?').bind(email).first()) {
      throw new ApiError('该邮箱尚未注册', 404, 'email_missing');
    }
    const dev = await sendCode(env, c, email, scene);
    return ok({ sent: true, ...(dev ? { devCode: dev } : {}) });
  }
  if (path === '/api/auth/register' && method === 'POST') {
    const d = await readBody();
    const settings = await getSettings(env);
    if (settings.register_open !== '1') throw new ApiError('当前已关闭注册，请联系管理员', 403, 'register_closed');
    const email = normEmail(d.email);
    const username = cleanText(d.username, 20);
    const pw = String(d.password || '');
    need(EMAIL_RE.test(email), '邮箱格式不正确');
    need(USER_RE.test(username), '用户名需 2~20 位，仅支持中英文、数字、下划线和短横线');
    need(pw.length >= 8 && pw.length <= 128, '密码需 8~128 位');
    await checkCode(env, email, 'register', d.code);
    if (await env.DB.prepare('SELECT 1 FROM users WHERE email=?').bind(email).first()) throw new ApiError('该邮箱已注册', 409);
    if (await env.DB.prepare('SELECT 1 FROM users WHERE username=?').bind(username).first()) throw new ApiError('该用户名已被占用', 409);
    const user = await createUser(env, c, { email, username, passwordHash: await hashPassword(pw) });
    const token = await makeSession(env, user, c);
    return ok({ me: publicUser(user) }, { 'Set-Cookie': sessionCookie(token, c.sessionDays) });
  }
  if (path === '/api/auth/login' && method === 'POST') {
    const d = await readBody();
    const email = normEmail(d.email);
    const user = await env.DB.prepare('SELECT * FROM users WHERE email=?').bind(email).first();
    need(user && user.password_hash && !user.prism_sub, '邮箱或密码错误', 401);
    need(user.status === 'active', '账号已被禁用', 403);
    need(await verifyPassword(String(d.password || ''), user.password_hash), '邮箱或密码错误', 401);
    await env.DB.prepare('UPDATE users SET last_login_at=? WHERE id=?').bind(now(), user.id).run();
    const token = await makeSession(env, user, c);
    return ok({ me: publicUser(user) }, { 'Set-Cookie': sessionCookie(token, c.sessionDays) });
  }
  if (path === '/api/auth/login_code' && method === 'POST') {
    const d = await readBody();
    const email = normEmail(d.email);
    const user = await env.DB.prepare('SELECT * FROM users WHERE email=?').bind(email).first();
    need(user && user.status === 'active', '账号不存在或已被禁用', 404);
    await checkCode(env, email, 'login', d.code);
    await env.DB.prepare('UPDATE users SET last_login_at=? WHERE id=?').bind(now(), user.id).run();
    const token = await makeSession(env, user, c);
    return ok({ me: publicUser(user) }, { 'Set-Cookie': sessionCookie(token, c.sessionDays) });
  }
  if (path === '/api/auth/reset' && method === 'POST') {
    const d = await readBody();
    const email = normEmail(d.email), pw = String(d.password || '');
    need(pw.length >= 8 && pw.length <= 128, '密码需 8~128 位');
    const user = await env.DB.prepare('SELECT * FROM users WHERE email=?').bind(email).first();
    need(user && !user.prism_sub, '该账号不支持密码重置', 400);
    await checkCode(env, email, 'reset', d.code);
    await env.DB.prepare('UPDATE users SET password_hash=?, token_version=token_version+1 WHERE id=?')
      .bind(await hashPassword(pw), user.id).run();
    return ok({ reset: true });
  }
  if (path === '/api/auth/logout' && method === 'POST') {
    const t = parseCookies(request)['bzm_session'];
    if (t) await env.KV.delete(`sess:${t}`);
    return ok({}, { 'Set-Cookie': clearCookie() });
  }
  if (path === '/api/auth/prism/login' && method === 'GET') return prismLogin(request, env, c);
  if (path === '/api/auth/prism/callback' && method === 'GET') return prismCallback(request, env, c);

  /* ---- 个人中心 ---- */
  if (path === '/api/me' && method === 'GET') {
    const u = await requireUser(request, env);
    const stats = await env.DB.prepare(`SELECT
      (SELECT COUNT(*) FROM posts WHERE author_id=?) AS posts,
      (SELECT COUNT(*) FROM comments WHERE author_id=?) AS comments,
      (SELECT COUNT(*) FROM post_likes WHERE user_id=?) AS likes,
      (SELECT COUNT(*) FROM mods WHERE author_id=? AND status='normal') AS mods`).bind(u.id, u.id, u.id, u.id).first();
    const quota = await userQuotaInfo(env, c, u);
    return ok({ me: publicUser(u), stats: {
      posts: Number(stats?.posts || 0), comments: Number(stats?.comments || 0),
      likes: Number(stats?.likes || 0), mods: Number(stats?.mods || 0),
      points: Number(u.points || 0),
    }, quota });
  }
  if (path === '/api/checkin' && method === 'POST') {
    const u = await requireUser(request, env);
    const date = cnDate();
    await rateLimit(env, `checkin:${u.id}:${date}`, 86400 * 2);
    if ((u.last_checkin || '') === date) throw new ApiError('今天已经签到过了，明天再来吧', 409, 'already_checkin');
    const lo = Math.min(c.checkinMin, c.checkinMax), hi = Math.max(c.checkinMin, c.checkinMax);
    const gain = lo + Math.floor(Math.random() * (hi - lo + 1));
    await env.DB.prepare('UPDATE users SET points=COALESCE(points,0)+?, last_checkin=? WHERE id=?')
      .bind(gain, date, u.id).run();
    const fresh = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(u.id).first();
    const quota = await userQuotaInfo(env, c, fresh);
    return ok({ points: Number(fresh.points || 0), gained: gain, date, lastCheckin: date, quota });
  }
  // 查询积分 / 签到状态（GET，供前端渲染按钮状态）
  if (path === '/api/me/points' && method === 'GET') {
    const u = await requireUser(request, env);
    const date = cnDate();
    const quota = await userQuotaInfo(env, c, u);
    return ok({
      points: Number(u.points || 0), checkedToday: (u.last_checkin || '') === date, date,
      min: Math.min(c.checkinMin, c.checkinMax), max: Math.max(c.checkinMin, c.checkinMax),
      quota,
    });
  }
  if (path === '/api/me/update' && method === 'POST') {
    const u = await requireUser(request, env);
    const d = await readBody();
    const username = cleanText(d.username, 20);
    const displayName = normLine(d.displayName, 30) || username;
    const bio = cleanText(d.bio, 200);
    need(USER_RE.test(username), '用户名需 2~20 位，仅支持中英文、数字、下划线和短横线');
    const dup = await env.DB.prepare('SELECT id FROM users WHERE username=? AND id<>?').bind(username, u.id).first();
    if (dup) throw new ApiError('该用户名已被占用', 409);
    const avatar = safeImageUrl(env, c, d.avatar) || '';
    await env.DB.prepare('UPDATE users SET username=?, display_name=?, bio=?, avatar=? WHERE id=?')
      .bind(username, displayName, bio, avatar, u.id).run();
    const fresh = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(u.id).first();
    return ok({ me: publicUser(fresh) });
  }
  if (path === '/api/me/password' && method === 'POST') {
    const u = await requireUser(request, env);
    const d = await readBody();
    need(!u.prism_sub, 'Prism 授权账号不支持修改本站密码', 400);
    need(await verifyPassword(String(d.oldPassword || ''), u.password_hash), '原密码不正确', 401);
    const pw = String(d.newPassword || '');
    need(pw.length >= 8 && pw.length <= 128, '新密码需 8~128 位');
    await env.DB.prepare('UPDATE users SET password_hash=?, token_version=token_version+1 WHERE id=?')
      .bind(await hashPassword(pw), u.id).run();
    const fresh = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(u.id).first();
    const token = await makeSession(env, fresh, c);
    return ok({ me: publicUser(fresh) }, { 'Set-Cookie': sessionCookie(token, c.sessionDays) });
  }

  /* ---- 帖子 ---- */
  if (path === '/api/posts' && method === 'GET') {
    const u = new URL(request.url);
    return ok(await listPosts(env, c, me, pageOf(u), qOf(u)));
  }
  if (path === '/api/posts' && method === 'POST') {
    const u = await requireUser(request, env);
    const d = await readBody();
    const title = normLine(d.title, 100);
    const body = cleanText(d.body, 20000);
    const format = d.format === 'markdown' ? 'markdown' : 'plain';
    need(title.length >= 2, '标题至少 2 个字');
    need(body.length >= 2, '内容不能为空');
    await rateLimit(env, `post:${u.id}`, 20);
    const images = asArray(d.images, 9).map(x => safeImageUrl(env, c, x)).filter(Boolean);
    const id = uid(), t = now();
    await env.DB.prepare(`INSERT INTO posts
      (id,author_id,title,body,format,images,views,likes,comment_count,status,created_at,updated_at)
      VALUES (?,?,?,?,?,?,0,0,0,'normal',?,?)`)
      .bind(id, u.id, title, body, format, JSON.stringify(images), t, t).run();
    return ok({ id });
  }
  let m;
  if ((m = path.match(/^\/api\/posts\/([a-f0-9-]{36})$/)) && method === 'GET') {
    const id = m[1];
    const r = await env.DB.prepare(`
      SELECT p.*, u.username, u.display_name, u.avatar,
        CASE WHEN ? IS NULL THEN 0 ELSE EXISTS(
          SELECT 1 FROM post_likes l WHERE l.post_id=p.id AND l.user_id=?
        ) END AS liked
      FROM posts p JOIN users u ON u.id=p.author_id WHERE p.id=? AND p.status='normal'`)
      .bind(me ? me.id : null, me ? me.id : null, id).first();
    if (!r) throw new ApiError('帖子不存在或已隐藏', 404, 'not_found');

    let counted = false;
    if (c.hotDedup > 0) {
      const visitor = me ? `u:${me.id}` : `ip:${hashIp(request.headers.get('CF-Connecting-IP') || 'anon')}`;
      const key = `hot:${id}:${visitor}`;
      if (!await env.KV.get(key)) {
        await env.KV.put(key, '1', { expirationTtl: c.hotDedup });
        counted = true;
      }
    } else counted = true;
    if (counted) await env.DB.prepare('UPDATE posts SET views=views+1 WHERE id=?').bind(id).run();

    return ok({
      post: {
        id: r.id, title: r.title, body: r.body, format: r.format,
        images: parseJSON(r.images, []), author: authorOf(r),
        views: r.views + (counted ? 1 : 0), likes: r.likes,
        commentCount: r.comment_count, liked: !!r.liked,
        createdAt: r.created_at, updatedAt: r.updated_at,
        mine: !!me && me.id === r.author_id,
        canEdit: canEdit(me, r.author_id),
      },
    });
  }
  if ((m = path.match(/^\/api\/posts\/([a-f0-9-]{36})\/edit$/)) && method === 'POST') {
    const u = await requireUser(request, env);
    const r = await env.DB.prepare('SELECT author_id,status FROM posts WHERE id=?').bind(m[1]).first();
    if (!r || r.status !== 'normal') throw new ApiError('帖子不存在或已隐藏', 404, 'not_found');
    need(canEdit(u, r.author_id), '只能编辑自己发布的帖子', 403, 'forbidden');
    const d = await readBody();
    const title = normLine(d.title, 100), body = cleanText(d.body, 20000);
    const format = d.format === 'markdown' ? 'markdown' : 'plain';
    need(title.length >= 2, '标题至少 2 个字');
    need(body.length >= 2, '内容不能为空');
    const images = asArray(d.images, 9).map(x => safeImageUrl(env, c, x)).filter(Boolean);
    await rateLimit(env, `edit:${u.id}`, 5);
    const t = now();
    await env.DB.prepare('UPDATE posts SET title=?,body=?,format=?,images=?,updated_at=? WHERE id=?')
      .bind(title, body, format, JSON.stringify(images), t, m[1]).run();
    return ok({ id: m[1], updatedAt: t });
  }
  if ((m = path.match(/^\/api\/posts\/([a-f0-9-]{36})\/like$/)) && method === 'POST') {
    const u = await requireUser(request, env);
    const id = m[1];
    const p = await env.DB.prepare('SELECT id FROM posts WHERE id=? AND status=\'normal\'').bind(id).first();
    if (!p) throw new ApiError('帖子不存在', 404);
    const existing = await env.DB.prepare('SELECT 1 FROM post_likes WHERE post_id=? AND user_id=?').bind(id, u.id).first();
    if (existing) {
      await env.DB.prepare('DELETE FROM post_likes WHERE post_id=? AND user_id=?').bind(id, u.id).run();
      await env.DB.prepare('UPDATE posts SET likes=MAX(0,likes-1) WHERE id=?').bind(id).run();
    } else {
      await env.DB.prepare('INSERT INTO post_likes (post_id,user_id,created_at) VALUES (?,?,?)').bind(id, u.id, now()).run();
      await env.DB.prepare('UPDATE posts SET likes=likes+1 WHERE id=?').bind(id).run();
    }
    const row = await env.DB.prepare('SELECT likes FROM posts WHERE id=?').bind(id).first();
    return ok({ liked: !existing, likes: Number(row?.likes || 0) });
  }
  if ((m = path.match(/^\/api\/posts\/([a-f0-9-]{36})\/comments$/)) && method === 'GET') {
    const id = m[1];
    const r = await env.DB.prepare(`
      SELECT c.id,c.content,c.created_at,c.author_id,u.username,u.display_name,u.avatar
      FROM comments c JOIN users u ON u.id=c.author_id
      WHERE c.post_id=? AND c.status='normal'
      ORDER BY c.created_at ASC, c.id ASC LIMIT 200`).bind(id).all();
    return ok({ items: (r.results || []).map(x => ({
      id: x.id, content: x.content, createdAt: x.created_at,
      author: { id: x.author_id, username: x.username, displayName: x.display_name, avatar: x.avatar },
      canDelete: canEdit(me, x.author_id),
    })) });
  }
  if ((m = path.match(/^\/api\/posts\/([a-f0-9-]{36})\/comments$/)) && method === 'POST') {
    const u = await requireUser(request, env);
    const id = m[1], d = await readBody();
    const content = cleanText(d.content, 1000);
    need(content.length >= 1, '评论不能为空');
    const p = await env.DB.prepare('SELECT id FROM posts WHERE id=? AND status=\'normal\'').bind(id).first();
    if (!p) throw new ApiError('帖子不存在', 404);
    await rateLimit(env, `comment:${u.id}`, 5);
    const cid = uid(), t = now();
    await env.DB.prepare('INSERT INTO comments (id,post_id,author_id,content,status,created_at) VALUES (?,?,?,?,\'normal\',?)')
      .bind(cid, id, u.id, content, t).run();
    await env.DB.prepare('UPDATE posts SET comment_count=comment_count+1 WHERE id=?').bind(id).run();
    return ok({ id: cid, createdAt: t });
  }
  if ((m = path.match(/^\/api\/comments\/([a-f0-9-]{36})\/delete$/)) && method === 'POST') {
    const u = await requireUser(request, env);
    const cRow = await env.DB.prepare('SELECT author_id,post_id,status FROM comments WHERE id=?').bind(m[1]).first();
    if (!cRow || cRow.status !== 'normal') throw new ApiError('评论不存在或已删除', 404, 'not_found');
    need(canEdit(u, cRow.author_id), '只能删除自己的评论', 403, 'forbidden');
    await rateLimit(env, `delcomment:${u.id}`, 3);
    await env.DB.prepare("UPDATE comments SET status='deleted' WHERE id=?").bind(m[1]).run();
    await env.DB.prepare('UPDATE posts SET comment_count=MAX(0,comment_count-1) WHERE id=?')
      .bind(cRow.post_id).run();
    const p = await env.DB.prepare('SELECT comment_count FROM posts WHERE id=?').bind(cRow.post_id).first();
    return ok({ deleted: true, commentCount: Number(p?.comment_count || 0) });
  }
  if (path === '/api/hot' && method === 'GET') {
    const limit = clamp(parseInt(new URL(request.url).searchParams.get('limit') || '10', 10) || 10, 1, 20);
    // 热度 = 浏览 + 点赞×3 + 评论×5
    const r = await env.DB.prepare(`SELECT id,title,views,likes,comment_count,created_at,
      (views + likes*3 + comment_count*5) AS heat
      FROM posts WHERE status='normal' AND views>0
      ORDER BY heat DESC, created_at DESC LIMIT ?`).bind(limit).all();
    return ok({ items: (r.results || []).map(x => ({
      id: x.id, title: x.title, views: x.views, likes: x.likes,
      commentCount: Number(x.comment_count || 0), heat: Number(x.heat || 0), createdAt: x.created_at,
    })) });
  }
  // 模组热度榜：下载权重更高
  if (path === '/api/hot/mods' && method === 'GET') {
    const limit = clamp(parseInt(new URL(request.url).searchParams.get('limit') || '10', 10) || 10, 1, 20);
    const wd = c.hotWeightDownload, wv = c.hotWeightView;
    const r = await env.DB.prepare(`SELECT id,name,summary,image,views,downloads,file_size,created_at,
      (COALESCE(downloads,0)*? + COALESCE(views,0)*?) AS heat
      FROM mods WHERE status='normal'
      ORDER BY heat DESC, created_at DESC LIMIT ?`).bind(wd, wv, limit).all();
    return ok({ items: (r.results || []).map(x => ({
      id: x.id, name: x.name, summary: x.summary, image: x.image,
      views: Number(x.views || 0), downloads: Number(x.downloads || 0),
      fileSize: Number(x.file_size || 0), heat: Number(x.heat || 0), createdAt: x.created_at,
    })), weights: { download: wd, view: wv } });
  }
  if (path === '/api/reports' && method === 'POST') {
    const u = await requireUser(request, env);
    const d = await readBody();
    const type = String(d.targetType || ''), id = String(d.targetId || '');
    const reason = cleanText(d.reason, 40), detail = cleanText(d.detail, 300);
    need(['post', 'comment', 'mod'].includes(type), '举报类型不正确');
    need(/^[a-f0-9-]{36}$/.test(id), '举报对象不正确');
    need(reason.length >= 2, '请选择举报原因');
    const dup = await env.DB.prepare('SELECT 1 FROM reports WHERE target_type=? AND target_id=? AND reporter_id=?')
      .bind(type, id, u.id).first();
    if (dup) throw new ApiError('你已经举报过这个内容了', 409, 'already_reported');
    await env.DB.prepare(`INSERT INTO reports (id,target_type,target_id,reporter_id,reason,detail,status,created_at)
      VALUES (?,?,?,?,?,?,'open',?)`).bind(uid(), type, id, u.id, reason, detail, now()).run();
    if (type === 'post') {
      await env.DB.prepare('UPDATE posts SET report_count=COALESCE(report_count,0)+1 WHERE id=?').bind(id).run();
    }
    return ok({ reported: true });
  }

  /* ---- 模组中心 ---- */
  if (path === '/api/mods' && method === 'GET') {
    const u = new URL(request.url);
    return ok(await listMods(env, c, pageOf(u), qOf(u)));
  }
  if (path === '/api/mods' && method === 'POST') {
    const u = await requireUser(request, env);
    const d = await readBody();
    const name = normLine(d.name, 80), summary = cleanText(d.summary, 1000);
    need(name.length >= 2, '模组名称至少 2 个字');
    need(summary.length >= 5, '模组简介至少 5 个字');
    const versions = asArray(d.versions, 20, 40);
    const loaders = asArray(d.loaders, 10, 40);
    need(versions.length > 0, '请至少填写一个支持的版本');
    need(loaders.length > 0, '请至少选择一个加载器');
    await rateLimit(env, `mod:${u.id}`, 20);
    const image = safeImageUrl(env, c, d.image) || '';
    const introImages = cleanGallery(c, d.introImages);
    const fileUrl = safeModFileUrl(c, d.fileUrl) || '';
    const fileName = normLine(d.fileName, 120);
    const fileSize = clamp(parseInt(d.fileSize, 10) || 0, 0, 60 * 1024 * 1024);
    const dependencies = cleanDependencies(d.dependencies);
    need(!fileUrl || !!fileName, '模组文件缺少文件名');

    // 配额校验：本次新增占用不得超出可用空间
    const qi = await userQuotaInfo(env, c, u);
    if (fileSize > 0 && fileSize > qi.remaining) {
      const needMB = (fileSize / MB).toFixed(1), remMB = (qi.remaining / MB).toFixed(1);
      throw new ApiError(`可用空间不足：本模组 ${needMB}MB，剩余 ${remMB}MB（签到/积分可扩容）`, 507, 'quota_exceeded');
    }

    const id = uid(), t = now();
    await env.DB.prepare(`INSERT INTO mods
      (id,author_id,name,summary,image,intro_images,versions,loaders,dependencies,file_url,file_name,file_size,views,downloads,node,status,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,0,0,?,'normal',?,?)`)
      .bind(id, u.id, name, summary, image, JSON.stringify(introImages),
        JSON.stringify(versions), JSON.stringify(loaders), JSON.stringify(dependencies),
        fileUrl, fileName, fileSize, String(d.node || 'n1'), t, t).run();

    if (d.fileId) {
      try { await env.DB.prepare('UPDATE mod_files SET published=1 WHERE id=? AND user_id=?').bind(String(d.fileId), u.id).run(); } catch {}
    }
    const qi2 = await userQuotaInfo(env, c, u);
    return ok({ id, quota: qi2 });
  }
  if ((m = path.match(/^\/api\/mods\/([a-f0-9-]{36})$/)) && method === 'GET') {
    const r = await env.DB.prepare(`SELECT m.*,u.username,u.display_name,u.avatar FROM mods m
      JOIN users u ON u.id=m.author_id WHERE m.id=?`).bind(m[1]).first();
    if (!r) throw new ApiError('模组不存在', 404);
    if (r.status !== 'normal') {
      return ok({ mod: {
        id: r.id, status: r.status,
        name: r.name, summary: r.summary, image: r.image,
        versions: parseJSON(r.versions, []), loaders: parseJSON(r.loaders, []),
        dependencies: parseJSON(r.dependencies, []), introImages: [],
        file: null, author: { id: r.author_id, username: r.username, displayName: r.display_name, avatar: r.avatar },
        views: Number(r.views || 0), downloads: Number(r.downloads || 0),
        createdAt: r.created_at, updatedAt: r.updated_at,
        mine: !!me && me.id === r.author_id, canEdit: canEdit(me, r.author_id),
        deleted: true, deletedByAdmin: r.status === 'removed',
      } });
    }
    await env.DB.prepare('UPDATE mods SET views=views+1 WHERE id=?').bind(m[1]).run();
    return ok({ mod: {
      id: r.id, name: r.name, summary: r.summary, image: r.image,
      versions: parseJSON(r.versions, []), loaders: parseJSON(r.loaders, []),
      dependencies: parseJSON(r.dependencies, []),
      introImages: parseJSON(r.intro_images, []),
      file: r.file_url ? { url: r.file_url, name: r.file_name || '模组文件', size: Number(r.file_size || 0), node: r.node || 'n1' } : null,
      author: { id: r.author_id, username: r.username, displayName: r.display_name, avatar: r.avatar },
      views: r.views + 1, downloads: Number(r.downloads || 0), status: r.status,
      createdAt: r.created_at, updatedAt: r.updated_at,
      mine: !!me && me.id === r.author_id, canEdit: canEdit(me, r.author_id),
    } });
  }
  if ((m = path.match(/^\/api\/mods\/([a-f0-9-]{36})$/)) && method === 'GET') {
    const r = await env.DB.prepare(`SELECT m.*,u.username,u.display_name,u.avatar FROM mods m
      JOIN users u ON u.id=m.author_id WHERE m.id=? AND m.status='normal'`).bind(m[1]).first();
    if (!r) throw new ApiError('模组不存在', 404);
    await env.DB.prepare('UPDATE mods SET views=views+1 WHERE id=?').bind(m[1]).run();
    return ok({ mod: {
      id: r.id, name: r.name, summary: r.summary, image: r.image,
      versions: parseJSON(r.versions, []), loaders: parseJSON(r.loaders, []),
      dependencies: parseJSON(r.dependencies, []),
      introImages: parseJSON(r.intro_images, []),
      file: r.file_url ? { url: r.file_url, name: r.file_name || '模组文件', size: Number(r.file_size || 0), node: r.node || 'n1' } : null,
      author: { id: r.author_id, username: r.username, displayName: r.display_name, avatar: r.avatar },
      views: r.views + 1, downloads: Number(r.downloads || 0),
      createdAt: r.created_at, updatedAt: r.updated_at,
      mine: !!me && me.id === r.author_id, canEdit: canEdit(me, r.author_id),
    } });
  }
  if ((m = path.match(/^\/api\/mods\/([a-f0-9-]{36})\/download$/)) && method === 'POST') {
    const r = await env.DB.prepare('SELECT id,file_url FROM mods WHERE id=? AND status=\'normal\'').bind(m[1]).first();
    if (!r || !r.file_url) throw new ApiError('模组文件不存在', 404, 'not_found');
    await env.DB.prepare('UPDATE mods SET downloads=COALESCE(downloads,0)+1 WHERE id=?').bind(m[1]).run();
    const row = await env.DB.prepare('SELECT downloads FROM mods WHERE id=?').bind(m[1]).first();
    return ok({ downloads: Number(row?.downloads || 0), url: r.file_url });
  }
  // 删除模组（作者或管理员）：回收存储空间
  if ((m = path.match(/^\/api\/mods\/([a-f0-9-]{36})\/delete$/)) && method === 'POST') {
    const u = await requireUser(request, env);
    const r = await env.DB.prepare('SELECT * FROM mods WHERE id=? AND status=\'normal\'').bind(m[1]).first();
    if (!r) throw new ApiError('模组不存在或已删除', 404, 'not_found');
    const isAdmin = u.role === 'admin';
    need(canEdit(u, r.author_id), '只能删除自己发布的模组', 403, 'forbidden');
    await rateLimit(env, `delmod:${u.id}`, 3);
    const keyFromUrl = (urlStr) => {
      if (!urlStr) return '';
      const base = `${c.publicBase}${c.proxyAlias}/`;
      if (urlStr.startsWith(base)) return urlStr.slice(base.length);
      if (c.crBase && urlStr.startsWith(c.crBase + '/')) return urlStr.slice(c.crBase.length + 1);
      return '';
    };
    const key = keyFromUrl(r.file_url);
    if (key) await nodeDelete(env, c, r.node || 'n1', key, r.file_url);
    try { await env.DB.prepare('DELETE FROM mod_files WHERE user_id=? AND key=?').bind(r.author_id, key).run(); } catch {}
    await env.DB.prepare('UPDATE mods SET status=? WHERE id=?')
      .bind(isAdmin && u.id !== r.author_id ? 'removed' : 'deleted', m[1]).run();
    return ok({ deleted: true, byAdmin: isAdmin && u.id !== r.author_id });
  }
  // 已删除模组对作者的提示（详情页被访问时返回占位信息）
  if ((m = path.match(/^\/api\/mods\/([a-f0-9-]{36})\/edit$/)) && method === 'POST'){
    const u = await requireUser(request, env);
    const r = await env.DB.prepare('SELECT author_id,status FROM mods WHERE id=?').bind(m[1]).first();
    if (!r || r.status !== 'normal') throw new ApiError('模组不存在或已隐藏', 404, 'not_found');
    need(canEdit(u, r.author_id), '只能编辑自己发布的模组', 403, 'forbidden');
    const d = await readBody();
    const name = normLine(d.name, 80), summary = cleanText(d.summary, 1000);
    need(name.length >= 2, '模组名称至少 2 个字');
    need(summary.length >= 5, '模组简介至少 5 个字');
    const versions = asArray(d.versions, 20, 40), loaders = asArray(d.loaders, 10, 40);
    need(versions.length > 0, '请至少填写一个支持的版本');
    need(loaders.length > 0, '请至少选择一个加载器');
    const image = safeImageUrl(env, c, d.image) || '';
    const introImages = cleanGallery(c, d.introImages);
    const fileUrl = safeModFileUrl(c, d.fileUrl) || '';
    const fileName = normLine(d.fileName, 120);
    const fileSize = clamp(parseInt(d.fileSize, 10) || 0, 0, 60 * 1024 * 1024);
    const dependencies = cleanDependencies(d.dependencies);
    need(!fileUrl || !!fileName, '模组文件缺少文件名');
    await rateLimit(env, `edit:${u.id}`, 5);
    const t = now();
    await env.DB.prepare(`UPDATE mods SET name=?,summary=?,image=?,intro_images=?,versions=?,loaders=?,dependencies=?,
      file_url=?,file_name=?,file_size=?,updated_at=? WHERE id=?`)
      .bind(name, summary, image, JSON.stringify(introImages),
        JSON.stringify(versions), JSON.stringify(loaders), JSON.stringify(dependencies),
        fileUrl, fileName, fileSize, t, m[1]).run();
    return ok({ id: m[1], updatedAt: t });
  }

  /* ---- 我发布的内容（个人中心编辑入口）---- */
  if (path === '/api/me/content' && method === 'GET') {
    const u = await requireUser(request, env);
    const posts = await env.DB.prepare(`SELECT id,title,created_at,updated_at FROM posts
      WHERE author_id=? AND status='normal' ORDER BY created_at DESC LIMIT 50`).bind(u.id).all();
    const mods = await env.DB.prepare(`SELECT id,name,created_at,updated_at FROM mods
      WHERE author_id=? AND status='normal' ORDER BY created_at DESC LIMIT 50`).bind(u.id).all();
    return ok({
      posts: (posts.results || []).map(x => ({ id: x.id, title: x.title, createdAt: x.created_at, updatedAt: x.updated_at })),
      mods: (mods.results || []).map(x => ({ id: x.id, name: x.name, createdAt: x.created_at, updatedAt: x.updated_at })),
    });
  }

  /* ---- 上传（Worker 中转，前端不接触密钥）
     X-Upload-Kind: image（默认）| mod（模组本体）
     图片固定走节点一 B2；模组文件按节点容量自动切换（n1→n2）。 */
  if (path === '/api/upload' && method === 'POST') {
    const u = await requireUser(request, env);
    const kind = String(request.headers.get('X-Upload-Kind') || 'image');
    need(kind === 'image' || kind === 'mod', '上传类型不正确');
    let rawName;
    try { rawName = decodeURIComponent(request.headers.get('X-File-Name') || ''); }
    catch { rawName = ''; }
    const ct = String(request.headers.get('Content-Type') || 'application/octet-stream').split(';')[0].trim();
    const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');

    let ext, putCT, key, maxMB, label;
    if (kind === 'image') {
      const allowed = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif',
        'image/webp': 'webp', 'image/avif': 'avif', 'image/svg+xml': 'svg' };
      ext = allowed[ct];
      need(!!ext, '仅支持 PNG / JPG / GIF / WebP / AVIF / SVG 图片', 415);
      putCT = ct; maxMB = c.maxUploadMB; label = '图片';
      key = `community/${u.id}/${date}/${uid().replace(/-/g, '')}.${ext}`;
    } else {
      const m = String(rawName).toLowerCase().match(/\.(jar|zip|mrpack)$/);
      need(!!m, '模组文件仅支持 .jar / .zip / .mrpack', 415);
      ext = m[1];
      putCT = 'application/octet-stream';
      maxMB = c.maxModMB; label = '模组文件';
    }

    const buf = await request.arrayBuffer();
    need(buf.byteLength > 0, '文件为空');
    need(buf.byteLength <= maxMB * 1024 * 1024, `${label}不能超过 ${maxMB}MB`, 413);
    await rateLimit(env, `upload:${u.id}`, 2);

    // 图片：仍走节点一 B2，不占用户模组配额
    if (kind === 'image') {
      const url = await b2Put(env, c, key, buf, putCT);
      return ok({ url, key, kind, node: 'n1', name: normLine(rawName.split(/[\\/]/).pop(), 120), size: buf.byteLength });
    }

    // 模组文件：先校验用户配额
    const qi = await userQuotaInfo(env, c, u);
    if (qi.remaining < buf.byteLength) {
      const needMB = (buf.byteLength / MB).toFixed(1), remMB = (qi.remaining / MB).toFixed(1);
      throw new ApiError(`可用空间不足：本次 ${needMB}MB，剩余 ${remMB}MB（签到/积分可扩容）`, 507, 'quota_exceeded');
    }

    const tag = toHex(await crypto.subtle.digest('SHA-256', buf)).slice(0, 12);
    const safeName = cleanFileName(rawName, ext);
    const keyBase = `mods/${u.id}/${date}/${tag}-${safeName}`;
    const prefer = String(request.headers.get('X-Upload-Node') || '');
    const r = await nodePut(env, c, u.id, keyBase, buf, putCT, rawName.split(/[\\/]/).pop(), prefer);
    return ok({
      url: r.url, key: r.key, kind, node: r.node, fileId: r.fileId,
      name: normLine(rawName.split(/[\\/]/).pop(), 120), size: r.size,
      usage: { n1: Math.round(r.usage.n1.pct), n2: Math.round(r.usage.n2.pct) },
    });
  }

  /* ---- 皮肤 / 披风上传 ----
     积分消耗：皮肤 = 模组积分 × 25，披风 = 模组积分 × 15
     积分按文件大小换算（pointsPerMB 积分/MB），另加固定基础分。 */
  if (path === '/api/skins/upload' && method === 'POST') {
    const u = await requireUser(request, env);
    const d = await readBody();
    const kind = String(d.kind || 'skin');
    need(kind === 'skin' || kind === 'cape', '类型不正确');
    const name = normLine(d.name || (kind === 'skin' ? '我的皮肤' : '我的披风'), 60);
    const source = d.source === 'link' ? 'link' : 'upload';
    let url = '', key = '', node = 'n1', size = 0;

    if (source === 'link') {
      // 直链渲染：只允许 png，交给前端渲染
      const raw = String(d.url || '').trim();
      need(/^https?:\/\/\S+$/i.test(raw), '请填写有效的直链地址');
      need(/\.png(\?|$)/i.test(raw), '直链必须是 .png 文件');
      url = raw;
    } else {
      // 文件上传：base64 PNG
      const b64 = String(d.data || '');
      need(b64.length > 0, '文件为空');
      const bin = atob(b64.replace(/^data:image\/png;base64,/, ''));
      need(bin.length <= 2 * 1024 * 1024, '文件不能超过 2MB', 413);
      size = bin.length;
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const keyBase = `skins/${u.id}/${date}/${uid().replace(/-/g, '')}.png`;
      const prefer = String(d.node || '');
      const r = await nodePut(env, c, u.id, keyBase, bytes.buffer, 'image/png', name + '.png', prefer);
      url = r.url; key = r.key; node = r.node; size = r.size;
    }

    const mult = kind === 'skin' ? 25 : 15;
    const mbCost = Math.ceil((size / MB) * c.pointsPerMB * mult);
    const cost = mbCost + 100 * mult;
    const fresh = await env.DB.prepare('SELECT points FROM users WHERE id=?').bind(u.id).first();
    const points = Number(fresh?.points || 0);
    need(points >= cost, `积分不足：本次需要 ${cost} 积分，当前 ${points} 积分`, 402, 'not_enough_points');
    await env.DB.prepare('UPDATE users SET points=points-? WHERE id=?').bind(cost, u.id).run();

    const id = uid();
    await env.DB.prepare(`INSERT INTO skins (id,user_id,kind,name,url,key,node,size,source,cost,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(id, u.id, kind, name, url, key, node, size, source, cost, now()).run();
    const nowPts = points - cost;
    return ok({ id, kind, name, url, node, size, source, cost, points: nowPts });
  }

  /* ---- 皮肤 / 披风列表（我的 + 社区公开） ---- */
  if (path === '/api/skins' && method === 'GET') {
    const u = await currentUser(request, env);
    const kind = new URL(request.url).searchParams.get('kind') || '';
    const scope = new URL(request.url).searchParams.get('scope') || 'mine';
    let sql = `SELECT s.*,u.username,u.display_name,u.avatar FROM skins s
      JOIN users u ON u.id=s.user_id`;
    const args = [];
    if (kind === 'skin' || kind === 'cape') { sql += ' WHERE s.kind=?'; args.push(kind); }
    if (scope === 'mine' && u) { sql += (sql.includes('WHERE') ? ' AND' : ' WHERE') + ' s.user_id=?'; args.push(u.id); }
    sql += ' ORDER BY s.created_at DESC LIMIT 100';
    const r = await env.DB.prepare(sql).bind(...args).all();
    return ok({ items: (r.results || []).map(x => ({
      id: x.id, kind: x.kind, name: x.name, url: x.url, size: x.size, source: x.source,
      cost: x.cost, createdAt: x.created_at,
      author: { id: x.user_id, username: x.username, displayName: x.display_name, avatar: x.avatar },
      mine: !!u && u.id === x.user_id,
    })) });
  }

  /* ---- 删除皮肤 / 披风 ---- */
  if ((m = path.match(/^\/api\/skins\/([a-f0-9-]{36})$/)) && method === 'POST') {
    const u = await requireUser(request, env);
    const d = await readBody();
    const r = await env.DB.prepare('SELECT * FROM skins WHERE id=?').bind(m[1]).first();
    if (!r) throw new ApiError('文件不存在', 404, 'not_found');
    need(r.user_id === u.id || u.role === 'admin', '无权删除', 403, 'forbidden');
    if (r.key) await nodeDelete(env, c, r.node, r.key, r.url);
    await env.DB.prepare('DELETE FROM skins WHERE id=?').bind(m[1]).run();
    return ok({ deleted: true });
  }

  /* ---- 取消上传（未发布即删除，回收空间并扣分） ---- */
  if (path === '/api/upload/cancel' && method === 'POST') {
    const u = await requireUser(request, env);
    const d = await readBody();
    const fileId = String(d.fileId || '');
    need(/^[a-f0-9-]{36}$/.test(fileId), '文件标识不正确');
    const f = await env.DB.prepare('SELECT * FROM mod_files WHERE id=? AND user_id=?').bind(fileId, u.id).first();
    if (!f) throw new ApiError('文件不存在或不属于你', 404, 'not_found');
    if (f.published) throw new ApiError('已发布的模组文件不能在这里取消', 409, 'already_published');
    await nodeDelete(env, c, f.node, f.key, '');
    await env.DB.prepare('DELETE FROM mod_files WHERE id=?').bind(fileId).run();
    const penalty = c.cancelPenalty;
    if (penalty > 0) {
      await env.DB.prepare('UPDATE users SET points=MAX(0,COALESCE(points,0)-?) WHERE id=?').bind(penalty, u.id).run();
    }
    const fresh = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(u.id).first();
    const qi = await userQuotaInfo(env, c, fresh);
    return ok({ deleted: true, penalty, quota: qi });
  }

  /* ---- 存储节点状态（上传页右侧展示） ---- */
  if (path === '/api/storage/nodes' && method === 'GET') {
    await requireUser(request, env);
    const usage = await nodeUsage(env, c);
    const pick = await pickUploadNode(env, c, 0);
    return ok({
      nodes: Object.values(usage).map(n => ({
        key: n.key, id: n.key, name: n.name, type: n.type,
        pct: Math.round(n.pct * 10) / 10,
        used: n.used, cap: n.cap,
        online: n.online, full: n.full, enabled: n.enabled,
        capKnown: n.cap > 0,
        error: n.error || '',
      })),
      active: pick.node ? pick.node.id : null,
    });
  }

  /* ---- 举报后台 ---- */
  if (path === '/api/admin/reports' && method === 'GET') {
    await requireAdmin(request, env);
    const r = await env.DB.prepare(`SELECT r.*,u.username AS reporter FROM reports r
      JOIN users u ON u.id=r.reporter_id WHERE r.status='open'
      ORDER BY r.created_at DESC LIMIT 100`).bind().all();
    return ok({ items: r.results || [] });
  }
  if ((m = path.match(/^\/api\/admin\/reports\/([a-f0-9-]{36})$/)) && method === 'POST') {
    await requireAdmin(request, env);
    const d = await readBody();
    const status = String(d.status || '');
    need(['resolved', 'dismissed', 'open'].includes(status), '状态不正确');
    await env.DB.prepare('UPDATE reports SET status=? WHERE id=?').bind(status, m[1]).run();
    if (status === 'resolved' && d.hideTarget === true) {
      const rep = await env.DB.prepare('SELECT target_type,target_id FROM reports WHERE id=?').bind(m[1]).first();
      if (rep?.target_type === 'post') await env.DB.prepare("UPDATE posts SET status='hidden' WHERE id=?").bind(rep.target_id).run();
      if (rep?.target_type === 'comment') await env.DB.prepare("UPDATE comments SET status='hidden' WHERE id=?").bind(rep.target_id).run();
      if (rep?.target_type === 'mod') await env.DB.prepare("UPDATE mods SET status='hidden' WHERE id=?").bind(rep.target_id).run();
    }
    return ok({ updated: true });
  }

  /* ============================================================
     后台 /sadmin —— 密码登录 + 会话（独立于用户系统）
     ============================================================ */
  if (path === '/api/sadmin/login' && method === 'POST') {
    const d = await readBody();
    const pass = String(d.password || '');
    const ip = request.headers.get('CF-Connecting-IP') || '';
    // 暴力破解防护：同一 IP 10 次失败/小时
    await rateLimit(env, `sadmin:${hashIp(ip)}`, 3600).catch(() => {});
    need(pass === c.sadminPass, '后台密码错误', 401, 'bad_password');
    const token = uid() + uid().replace(/-/g, '');
    // 后台会话有效期：7 天（KV TTL 与 Cookie Max-Age 保持一致）
    const ttl = 7 * 86400;
    await env.KV.put(`sadmin:${token}`, JSON.stringify({ exp: now() + ttl, ip: hashIp(ip) }), { expirationTtl: ttl });
    return ok({ token }, {
      'Set-Cookie': `bzm_sadmin=${encodeURIComponent(token)}; Path=/; Max-Age=${ttl}; HttpOnly; Secure; SameSite=Lax`,
    });
  }
  if (path === '/api/sadmin/logout' && method === 'POST') {
    const t = parseCookies(request)['bzm_sadmin'];
    if (t) await env.KV.delete(`sadmin:${t}`);
    return ok({}, { 'Set-Cookie': 'bzm_sadmin=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax' });
  }

  const SADMIN_RE = /^\/api\/sadmin\//;
  if (SADMIN_RE.test(path)) {
    // 统一鉴权
    const tok = parseCookies(request)['bzm_sadmin'] || String(request.headers.get('X-Sadmin-Token') || '');
    need(!!tok, '请先登录后台', 401, 'need_sadmin');
    let s = null;
    try { s = JSON.parse(await env.KV.get(`sadmin:${tok}`) || 'null'); } catch {}
    need(s && s.exp > now(), '后台会话已过期，请重新登录', 401, 'sadmin_expired');

    const ipOf = () => request.headers.get('CF-Connecting-IP') || request.headers.get('X-Real-IP') || '';
    const cnt = async (sql, ...a) => Number((await env.DB.prepare(sql).bind(...a).first())?.n || 0);

    /* ---- 概览 ---- */
    if (path === '/api/sadmin/stats' && method === 'GET') {
      const postCount = await cnt("SELECT COUNT(*) AS n FROM posts WHERE status='normal'");
      const modCount = await cnt("SELECT COUNT(*) AS n FROM mods WHERE status='normal'");
      const userCount = await cnt('SELECT COUNT(*) AS n FROM users');
      let dbBytes = 0, dbPages = 0;
      try {
        const pc = await env.DB.prepare('PRAGMA page_count').first();
        const ps = await env.DB.prepare('PRAGMA page_size').first();
        dbPages = Number(pc?.page_count || 0);
        dbBytes = dbPages * Number(ps?.page_size || 4096);
      } catch {}
      let visitTotal = 0, visitToday = 0;
      try {
        visitTotal = Number((await env.DB.prepare('SELECT COALESCE(SUM(count),0) AS n FROM visits').first())?.n || 0);
        visitToday = Number((await env.DB.prepare('SELECT count AS n FROM visits WHERE date=?').bind(cnDate()).first())?.n || 0);
      } catch {}
      const nodes = await nodeUsage(env, c, true);
      return ok({
        posts: postCount, mods: modCount, totalContent: postCount + modCount,
        users: userCount, dbBytes, dbPages, visitTotal, visitToday,
        build: BUILD_TAG,
        nodes: Object.values(nodes).map(n => ({
          key: n.key, id: n.key, name: n.name, type: n.type,
          pct: Math.round(n.pct * 10) / 10,
          used: n.used, cap: n.cap,
          online: n.online, full: n.full, enabled: n.enabled,
          capKnown: n.cap > 0,
          error: n.error || '',
        })),
      });
    }

    /* ---- 用户管理 ---- */
    if (path === '/api/sadmin/users' && method === 'GET') {
      const u = new URL(request.url);
      const q = cleanText(u.searchParams.get('q') || '', 60);
      const page = clamp(parseInt(u.searchParams.get('page') || '1', 10) || 1, 1, 100000);
      const ps = 30;
      const kw = q ? `%${q.replace(/[%_]/g, '')}%` : null;
      const where = kw ? 'WHERE email LIKE ? OR username LIKE ? OR display_name LIKE ?' : '';
      const args = kw ? [kw, kw, kw] : [];
      const total = await cnt(`SELECT COUNT(*) AS n FROM users ${where}`, ...args);
      const rows = await env.DB.prepare(`SELECT id,email,username,display_name,role,status,points,
        last_ip,last_login_at,created_at,banned_reason FROM users ${where}
        ORDER BY created_at DESC LIMIT ? OFFSET ?`).bind(...args, ps, (page - 1) * ps).all();
      return ok({
        items: (rows.results || []).map(x => ({
          id: x.id, email: x.email, username: x.username,
          displayName: x.display_name || x.username, role: x.role, status: x.status,
          points: Number(x.points || 0), lastIp: x.last_ip || '',
          lastLoginAt: x.last_login_at, createdAt: x.created_at,
          bannedReason: x.banned_reason || '',
        })),
        page, pageSize: ps, total, hasMore: page * ps < total,
      });
    }
    const um = path.match(/^\/api\/sadmin\/users\/([a-f0-9-]{36})$/);
    if (um && method === 'GET') {
      const u2 = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(um[1]).first();
      if (!u2) throw new ApiError('用户不存在', 404);
      const posts = await cnt("SELECT COUNT(*) AS n FROM posts WHERE author_id=? AND status='normal'", u2.id);
      const mods = await cnt("SELECT COUNT(*) AS n FROM mods WHERE author_id=? AND status='normal'", u2.id);
      const used = await userUsedBytes(env, u2.id);
      return ok({ user: {
        id: u2.id, email: u2.email, username: u2.username, displayName: u2.display_name || u2.username,
        role: u2.role, status: u2.status, points: Number(u2.points || 0),
        lastIp: u2.last_ip || '', lastLoginAt: u2.last_login_at, createdAt: u2.created_at,
        bannedReason: u2.banned_reason || '', posts, mods, usedBytes: used,
      } });
    }
    if (um && method === 'POST') {
      const d = await readBody();
      const act = String(d.action || '');
      const tgt = await env.DB.prepare('SELECT id,email,username,role FROM users WHERE id=?').bind(um[1]).first();
      if (!tgt) throw new ApiError('用户不存在', 404);
      if (String(d.action || '') && act === 'ban') {
        const reason = cleanText(d.reason || '', 120);
        await env.DB.prepare("UPDATE users SET status='banned',banned_reason=?,token_version=COALESCE(token_version,0)+1 WHERE id=?")
          .bind(reason, tgt.id).run();
        return ok({ banned: true });
      }
      if (act === 'unban') {
        await env.DB.prepare("UPDATE users SET status='active',banned_reason='' WHERE id=?").bind(tgt.id).run();
        return ok({ unbanned: true });
      }
      if (act === 'reset_password') {
        const pw = String(d.password || '');
        need(pw.length >= 8 && pw.length <= 128, '密码需 8~128 位');
        await env.DB.prepare('UPDATE users SET password_hash=?,prism_sub=NULL,token_version=COALESCE(token_version,0)+1 WHERE id=?')
          .bind(await hashPassword(pw), tgt.id).run();
        return ok({ reset: true });
      }
      if (act === 'delete') {
        await env.DB.prepare('DELETE FROM users WHERE id=?').bind(tgt.id).run();
        return ok({ deleted: true });
      }
      if (act === 'set_role') {
        const role = d.role === 'admin' ? 'admin' : 'user';
        await env.DB.prepare('UPDATE users SET role=? WHERE id=?').bind(role, tgt.id).run();
        return ok({ role });
      }
      throw new ApiError('未知操作', 400);
    }
    /* 封禁 IP */
    if (path === '/api/sadmin/ipban' && method === 'POST') {
      const d = await readBody();
      const ip = cleanText(d.ip || '', 45);
      need(ip.length >= 3, 'IP 不正确');
      if (d.action === 'unban') {
        await env.DB.prepare('DELETE FROM ip_bans WHERE ip=?').bind(ip).run();
        return ok({ unbanned: true });
      }
      await env.DB.prepare(`INSERT INTO ip_bans (ip,reason,created_at) VALUES (?,?,?)
        ON CONFLICT(ip) DO UPDATE SET reason=excluded.reason`).bind(ip, cleanText(d.reason || '', 120), now()).run();
      return ok({ banned: true });
    }
    if (path === '/api/sadmin/ipbans' && method === 'GET') {
      const r = await env.DB.prepare('SELECT * FROM ip_bans ORDER BY created_at DESC LIMIT 200').all();
      return ok({ items: r.results || [] });
    }

    /* ---- 帖子管理 ---- */
    if (path === '/api/sadmin/posts' && method === 'GET') {
      const u = new URL(request.url);
      const page = clamp(parseInt(u.searchParams.get('page') || '1', 10) || 1, 1, 100000);
      const q = cleanText(u.searchParams.get('q') || '', 60);
      const ps = 30;
      const kw = q ? `%${q.replace(/[%_]/g, '')}%` : null;
      const where = kw ? 'WHERE p.title LIKE ?' : '';
      const args = kw ? [kw] : [];
      const total = await cnt(`SELECT COUNT(*) AS n FROM posts p ${where}`, ...args);
      const rows = await env.DB.prepare(`SELECT p.id,p.title,p.views,p.likes,p.comment_count,p.status,p.created_at,u.username
        FROM posts p JOIN users u ON u.id=p.author_id ${where}
        ORDER BY p.created_at DESC LIMIT ? OFFSET ?`).bind(...args, ps, (page - 1) * ps).all();
      return ok({ items: rows.results || [], page, pageSize: ps, total, hasMore: page * ps < total });
    }
    const pm = path.match(/^\/api\/sadmin\/posts\/([a-f0-9-]{36})$/);
    if (pm && method === 'GET') {
      const r = await env.DB.prepare('SELECT p.*,u.username FROM posts p JOIN users u ON u.id=p.author_id WHERE p.id=?').bind(pm[1]).first();
      if (!r) throw new ApiError('帖子不存在', 404);
      return ok({ post: { id: r.id, title: r.title, body: r.body, format: r.format, images: parseJSON(r.images, []),
        views: r.views, likes: r.likes, commentCount: r.comment_count, status: r.status,
        author: r.username, createdAt: r.created_at } });
    }
    if (pm && method === 'POST') {
      const d = await readBody();
      const act = String(d.action || '');
      if (act === 'delete') { await env.DB.prepare("UPDATE posts SET status='deleted' WHERE id=?").bind(pm[1]).run(); return ok({ deleted: true }); }
      if (act === 'restore') { await env.DB.prepare("UPDATE posts SET status='normal' WHERE id=?").bind(pm[1]).run(); return ok({ restored: true }); }
      if (act === 'edit') {
        const title = normLine(d.title, 100), body = cleanText(d.body, 20000);
        const format = d.format === 'markdown' ? 'markdown' : 'plain';
        need(title.length >= 2, '标题至少 2 字'); need(body.length >= 2, '内容不能为空');
        await env.DB.prepare('UPDATE posts SET title=?,body=?,format=?,updated_at=? WHERE id=?')
          .bind(title, body, format, now(), pm[1]).run();
        return ok({ updated: true });
      }
      if (act === 'hide') { await env.DB.prepare("UPDATE posts SET status='hidden' WHERE id=?").bind(pm[1]).run(); return ok({ hidden: true }); }
      throw new ApiError('未知操作', 400);
    }

    /* ---- 模组管理 ---- */
    if (path === '/api/sadmin/mods' && method === 'GET') {
      const u = new URL(request.url);
      const page = clamp(parseInt(u.searchParams.get('page') || '1', 10) || 1, 1, 100000);
      const q = cleanText(u.searchParams.get('q') || '', 60);
      const ps = 30;
      const kw = q ? `%${q.replace(/[%_]/g, '')}%` : null;
      const where = kw ? 'WHERE m.name LIKE ?' : '';
      const args = kw ? [kw] : [];
      const total = await cnt(`SELECT COUNT(*) AS n FROM mods m ${where}`, ...args);
      const rows = await env.DB.prepare(`SELECT m.id,m.name,m.views,m.downloads,m.file_size,m.status,m.created_at,u.username
        FROM mods m JOIN users u ON u.id=m.author_id ${where}
        ORDER BY m.created_at DESC LIMIT ? OFFSET ?`).bind(...args, ps, (page - 1) * ps).all();
      return ok({ items: rows.results || [], page, pageSize: ps, total, hasMore: page * ps < total });
    }
    const mm = path.match(/^\/api\/sadmin\/mods\/([a-f0-9-]{36})$/);
    if (mm && method === 'GET') {
      const r = await env.DB.prepare('SELECT m.*,u.username FROM mods m JOIN users u ON u.id=m.author_id WHERE m.id=?').bind(mm[1]).first();
      if (!r) throw new ApiError('模组不存在', 404);
      return ok({ mod: {
        id: r.id, name: r.name, summary: r.summary, image: r.image,
        versions: parseJSON(r.versions, []), loaders: parseJSON(r.loaders, []),
        dependencies: parseJSON(r.dependencies, []), introImages: parseJSON(r.intro_images, []),
        file: r.file_url ? { url: r.file_url, name: r.file_name, size: Number(r.file_size || 0), node: r.node || 'n1' } : null,
        views: r.views, downloads: Number(r.downloads || 0), status: r.status,
        author: r.username, createdAt: r.created_at,
      } });
    }
    if (mm && method === 'POST') {
      const d = await readBody();
      const act = String(d.action || '');
      if (act === 'delete') {
        const r = await env.DB.prepare('SELECT * FROM mods WHERE id=?').bind(mm[1]).first();
        if (!r) throw new ApiError('模组不存在', 404);
        const base = `${c.publicBase}${c.proxyAlias}/`;
        const key = r.file_url?.startsWith(base) ? r.file_url.slice(base.length)
          : (c.crBase && r.file_url?.startsWith(c.crBase + '/') ? r.file_url.slice(c.crBase.length + 1) : '');
        if (key) await nodeDelete(env, c, r.node || 'n1', key, r.file_url);
        try { await env.DB.prepare('DELETE FROM mod_files WHERE user_id=? AND key=?').bind(r.author_id, key).run(); } catch {}
        await env.DB.prepare("UPDATE mods SET status='removed' WHERE id=?").bind(mm[1]).run();
        return ok({ deleted: true });
      }
      if (act === 'restore') { await env.DB.prepare("UPDATE mods SET status='normal' WHERE id=?").bind(mm[1]).run(); return ok({ restored: true }); }
      if (act === 'hide') { await env.DB.prepare("UPDATE mods SET status='hidden' WHERE id=?").bind(mm[1]).run(); return ok({ hidden: true }); }
      if (act === 'edit') {
        const name = normLine(d.name, 80), summary = cleanText(d.summary, 1000);
        need(name.length >= 2, '模组名称至少 2 字'); need(summary.length >= 5, '简介至少 5 字');
        const versions = asArray(d.versions, 20, 40), loaders = asArray(d.loaders, 10, 40);
        await env.DB.prepare('UPDATE mods SET name=?,summary=?,versions=?,loaders=?,updated_at=? WHERE id=?')
          .bind(name, summary, JSON.stringify(versions), JSON.stringify(loaders), now(), mm[1]).run();
        return ok({ updated: true });
      }
      throw new ApiError('未知操作', 400);
    }

    /* ---- 安全设置 ---- */
    if (path === '/api/sadmin/settings' && method === 'GET') {
      const s2 = await getSettings(env);
      const settings = { ...s2 };
      delete settings.cr_refresh;
      delete settings.nodes;                     // nodes 走独立接口，不在这里回传
      settings.cr_refresh_set = !!s2.cr_refresh;
      settings.cr_configured = !!(s2.cr_base && s2.cr_refresh);
      return ok({ settings });
    }
    if (path === '/api/sadmin/settings' && method === 'POST') {
      const d = await readBody();
      const allow = ['register_open', 'front_open', 'ann_active'];
      for (const k of allow) {
        if (k in d) await setSetting(env, k, d[k] ? '1' : '0');
      }
      const s2 = await getSettings(env);
      const settings = { ...s2 };
      delete settings.cr_refresh;
      delete settings.nodes;
      settings.cr_refresh_set = !!s2.cr_refresh;
      settings.cr_configured = !!(s2.cr_base && s2.cr_refresh);
      return ok({ settings });
    }

    /* ============================================================
       多节点管理
       GET  /api/sadmin/nodes              列出节点（含用量）
       POST /api/sadmin/nodes              保存整个节点数组
       POST /api/sadmin/nodes/test         测试单个节点连接 + 自动探测容量
       POST /api/sadmin/nodes/probe        自动获取空间（可指定 id）
       ============================================================ */
    if (path === '/api/sadmin/nodes' && method === 'GET') {
      const nodes = await listNodes(env, c);
      const usage = await nodeUsage(env, c, true);
      const items = nodes.map(n => {
        const u = usage[n.id] || { used: 0, pct: 0, online: false, full: false };
        return Object.assign(publicNode(n), {
          used: u.used, pct: Math.round((u.pct || 0) * 10) / 10,
          online: u.online, full: u.full,
          remaining: u.cap > 0 ? Math.max(0, u.cap - u.used) : null,
          capKnown: n.capBytes > 0,
          error: u.error || n.capError || '',
        });
      });
      return ok({ items });
    }
    if (path === '/api/sadmin/nodes' && method === 'POST') {
      const d = await readBody();
      const incoming = Array.isArray(d.nodes) ? d.nodes : [];
      need(incoming.length <= 20, '节点数量不能超过 20 个', 400);
      const saved = [];
      for (const raw of incoming) {
        const n = normalizeNode(raw);
        if (!n) continue;
        // 密钥留空表示"不修改已保存的值"
        const prev = (await listNodes(env, c)).find(x => x.id === n.id);
        if (prev) {
          if (!n.appKey && prev.type === 's3') n.appKey = prev.appKey;
          if (!n.crRefresh && prev.type === 'cloudreve') n.crRefresh = prev.crRefresh;
        }
        // 容量单位：前端传 MB，存储用字节
        if (d.capUnit === 'MB' && raw.capMB != null) n.capBytes = Math.round(Number(raw.capMB || 0) * MB);
        saved.push(n);
      }
      await setSetting(env, 'nodes', JSON.stringify(saved));
      crState.token = null; crState.exp = 0;
      nodeUsageCache.at = 0; nodeUsageCache.data = null;
      return ok({ items: saved.map(publicNode), count: saved.length });
    }
    /* 测试节点连接 + 自动探测容量 */
    if (path === '/api/sadmin/nodes/test' && method === 'POST') {
      const d = await readBody();
      const n = normalizeNode(d.node || d);
      need(n, '节点配置不合法', 400);
      const list = await listNodes(env, c);
      const prev = list.find(x => x.id === n.id);
      if (prev) {
        if (!n.appKey && n.type === 's3') n.appKey = prev.appKey;
        if (!n.crRefresh && n.type === 'cloudreve') n.crRefresh = prev.crRefresh;
      }
      let message = '';
      let capBytes = n.capBytes || 0;
      let capSource = 'manual';
      try {
        if (n.type === 's3') {
          need(n.endpoint && n.bucket && n.keyId && n.appKey, 'S3 节点需要填写 Endpoint / Bucket / KeyID / AppKey', 400);
          const objs = await s3List(env, c, n, n.prefix || '', 20);
          message = `连接成功，可读取对象（抽样 ${objs.length} 个）`;
          const probe = await s3ProbeCap(n);
          capBytes = probe.cap; capSource = probe.source;
          if (capBytes <= 0) {
            message += '；未探测到总容量，请手动填写空间大小';
          } else {
            message += `；已自动获取空间 ${fmtCap(capBytes)}`;
          }
        } else {
          need(n.crBase && n.crRefresh, 'Cloudreve 节点需要填写地址和 Refresh Token', 400);
          crState.token = null; crState.exp = 0;
          const token = await crRefresh(env, { crBase: n.crBase, crRefresh: n.crRefresh, crDir: n.crDir, crPolicyId: n.crPolicyId });
          message = '连接成功，refresh token 有效';
          const probe = await crProbeCap(env, n);
          capBytes = probe.cap; capSource = probe.source;
          if (capBytes <= 0) message += '；未探测到总容量，请手动填写空间大小';
          else message += `；已自动获取空间 ${fmtCap(capBytes)}`;
        }
      } catch (e) {
        throw new ApiError('连接失败：' + String(e?.message || e).slice(0, 160), 502, 'node_test_failed');
      }
      return ok({ ok2: true, message, capBytes, capSource, needManualCap: capBytes <= 0 });
    }
    /* 仅自动获取空间（不测连接） */
    if (path === '/api/sadmin/nodes/probe' && method === 'POST') {
      const d = await readBody();
      const list = await listNodes(env, c);
      let n = d.id ? list.find(x => x.id === d.id) : null;
      if (!n && d.node) n = normalizeNode(d.node);
      need(n, '找不到该节点', 404);
      let capBytes = 0, capSource = 'unknown';
      if (n.type === 's3') {
        const p = await s3ProbeCap(n);
        capBytes = p.cap; capSource = p.source;
      } else {
        const p = await crProbeCap(env, n);
        capBytes = p.cap; capSource = p.source;
      }
      if (capBytes > 0) {
        // 写回节点配置
        const raw = list.map(x => x.id === n.id ? Object.assign({}, x, { capBytes, capAuto: true, capError: '' }) : x);
        await setSetting(env, 'nodes', JSON.stringify(raw));
        nodeUsageCache.at = 0; nodeUsageCache.data = null;
        return ok({ capBytes, capSource, message: `已自动获取空间：${fmtCap(capBytes)}` });
      }
      // 探测失败：记录原因，提示手动设置
      const reason = n.type === 's3'
        ? '标准 S3 协议不提供总容量查询接口，请手动填写空间大小'
        : 'Cloudreve 未返回可用容量（可能未开通存储策略），请手动填写空间大小';
      const raw = list.map(x => x.id === n.id ? Object.assign({}, x, { capAuto: false, capError: reason }) : x);
      try { await setSetting(env, 'nodes', JSON.stringify(raw)); } catch {}
      return ok({ capBytes: 0, capSource: 'unknown', needManualCap: true, message: reason });
    }

    /* ---- 节点文件列表（分类：图片 / 模组 / 皮肤 / 披风 / 其他） ---- */
    if (path === '/api/sadmin/nodefiles' && method === 'GET') {
      const url = new URL(request.url);
      const node = (url.searchParams.get('node') || '').toLowerCase();
      const cat = url.searchParams.get('cat') || 'all';
      const want = (k) => cat === 'all' || k === cat;
      const classify = (name) => {
        const n = String(name).toLowerCase();
        if (/\.(jar|zip|mrpack)$/.test(n)) return 'mod';
        if (/\.(png|jpe?g|gif|webp|avif|svg)$/.test(n)) {
          if (/(^|\/)skins\//.test(n) || /skin|cape|elytra/.test(n)) return 'skin';
          return 'image';
        }
        if (/^mods\//.test(n)) return 'mod';
        if (/(^|\/)skins\//.test(n)) return 'skin';
        return 'other';
      };
      let items = [];
      let nodeError = '';
      const nodes = await listNodes(env, c);
      const target = node ? nodes.find(n => n.id === node) : nodes[0];
      if (!target) {
        // 没有任何节点：返回空列表 + 明确提示，页面仍可正常渲染
        return ok({ items: [], total: 0, count: {}, node: node || '', nodeError: '尚未配置任何存储节点，请到「安全设置 → 存储节点」添加' });
      }
      try {
        if (target.type === 's3') {
          need(target.keyId && target.appKey && target.bucket, `${target.name} 未配置完整（KeyID / AppKey / Bucket）`, 503, 'node_unconfigured');
          const objs = await s3List(env, c, target, target.prefix || '', 2000);
          items = objs.map(o => ({ name: o.key, size: o.size, kind: classify(o.key), node: target.id }));
        } else {
          need(target.crBase && target.crRefresh, `${target.name} 未配置完整（地址 / Refresh Token）`, 503, 'node_unconfigured');
          const list = await crListFiles(env, { crBase: target.crBase, crRefresh: target.crRefresh, crDir: target.crDir }, target.crDir || '');
          items = list.map(f => ({ name: f.name, size: f.size, kind: classify((target.crDir || '') + '/' + f.name), node: target.id, url: f.url }));
        }
      } catch (e) {
        // 列举失败不吞掉：把原因带回前端，但页面结构仍然正常渲染
        nodeError = (e && e.message) ? String(e.message) : `${target.name} 读取失败`;
      }
      // 按分类过滤 + 汇总
      const filtered = items.filter(i => want(i.kind));
      const total = filtered.reduce((a, b) => a + (b.size || 0), 0);
      const count = {};
      for (const i of items) count[i.kind] = (count[i.kind] || 0) + 1;
      return ok({ items: filtered, total, count, node: target.id, nodeError });
    }

    /* 测试节点二连通性：用 refresh token 换一次真实 access token，并再次落库轮换后的 token */
    if (path === '/api/sadmin/node2/test' && method === 'POST') {
      const cr = await getCloudreve(env);
      if (!cr.base || !cr.refresh) throw new ApiError('节点二尚未配置完整（需要地址和 refresh token）', 400, 'node2_unconfigured');
      try {
        crState.token = null; crState.exp = 0;
        const token = await crRefresh(env, { crBase: cr.base, crRefresh: cr.refresh, crDir: cr.dir });
        let detail = 'refresh token 有效';
        try {
          const r = await fetch(cr.base + '/api/v4/file?uri=' + encodeURIComponent('cloudreve://my' + (cr.dir === '/' ? '' : cr.dir)), {
            headers: { 'Authorization': 'Bearer ' + token, 'Accept': 'application/json' },
          });
          detail = r.ok ? 'refresh token 有效，文件接口可访问' : 'token 有效，但文件接口返回 ' + r.status;
        } catch { /* 文件列举失败不影响 token 判定 */ }
        return ok({ ok2: true, message: detail });
      } catch (e) {
        throw new ApiError('连接失败：' + (e && e.message ? e.message : '未知错误'), 502, 'node2_test_failed');
      }
    }

    /* ---- 公告管理 ---- */
    if (path === '/api/sadmin/announcements' && method === 'GET') {
      const r = await env.DB.prepare('SELECT * FROM announcements ORDER BY updated_at DESC LIMIT 50').all();
      return ok({ items: r.results || [] });
    }
    if (path === '/api/sadmin/announcements' && method === 'POST') {
      const d = await readBody();
      const title = normLine(d.title || '', 120);
      const body = cleanText(d.body || '', 20000);
      need(title.length >= 1, '公告标题不能为空');
      need(body.length >= 1, '公告内容不能为空');
      const id = uid(), t = now();
      if (d.id && /^[a-f0-9-]{36}$/.test(String(d.id))) {
        const old = await env.DB.prepare('SELECT version FROM announcements WHERE id=?').bind(d.id).first();
        if (old) {
          await env.DB.prepare('UPDATE announcements SET title=?,body=?,version=?,active=?,updated_at=? WHERE id=?')
            .bind(title, body, Number(old.version || 1) + 1, d.active === false ? 0 : 1, t, d.id).run();
          return ok({ id: d.id, version: Number(old.version || 1) + 1 });
        }
      }
      await env.DB.prepare('INSERT INTO announcements (id,title,body,version,active,created_at,updated_at) VALUES (?,?,?,1,?,?,?)')
        .bind(id, title, body, d.active === false ? 0 : 1, t, t).run();
      return ok({ id, version: 1 });
    }
    const am = path.match(/^\/api\/sadmin\/announcements\/([a-f0-9-]{36})$/);
    if (am && method === 'POST') {
      const d = await readBody();
      if (String(d.action || '') === 'delete') {
        await env.DB.prepare('DELETE FROM announcements WHERE id=?').bind(am[1]).run();
        return ok({ deleted: true });
      }
      if (String(d.action || '') === 'toggle') {
        await env.DB.prepare('UPDATE announcements SET active=CASE WHEN active=1 THEN 0 ELSE 1 END WHERE id=?').bind(am[1]).run();
        return ok({ toggled: true });
      }
      throw new ApiError('未知操作', 400);
    }

    // 举报（复用旧接口，但这里给后台一个统一入口）
    if (path === '/api/sadmin/reports' && method === 'GET') {
      const r = await env.DB.prepare(`SELECT r.*,u.username AS reporter FROM reports r
        JOIN users u ON u.id=r.reporter_id ORDER BY r.created_at DESC LIMIT 100`).all();
      return ok({ items: r.results || [] });
    }

    return fail('后台接口不存在：' + path, 404, 'not_found');
  }

  return fail('接口不存在：' + path, 404, 'not_found');
}

function hashIp(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

/* ============================================================
   入口
   ============================================================ */
export default {
  async fetch(request, env) {
    const c = cfg(env);
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/$/, '') || '/';

    // 请求 host：优先 CDN 透传的 X-Forwarded-Host（CDN 回源时常改写 Host）
    const reqHost = (request.headers.get('X-Forwarded-Host') || url.hostname || '').split(',')[0].trim().toLowerCase();
    if (c.hostCheck) {
      const isLocal = reqHost === 'localhost' || reqHost === '127.0.0.1' || reqHost === '[::1]' || reqHost.endsWith('.localhost');
      if (!isLocal && !c.allowedHosts.includes(reqHost)) {
        return fail(`域名未授权：${escapeHtml(reqHost)}`, 403, 'host_not_allowed');
      }
    }
    if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(request.method)) {
      const origin = request.headers.get('Origin');
      // CSRF 校验：浏览器的 Origin 必须落在白名单域名里（而不是与 Worker 看到的 host 严格相等）。
      // 这样无论走主域名还是 CDN 域名、无论 CDN 是否改写回源 Host，都一致放行；站外来源依旧拒绝。
      if (origin && origin !== 'null') {
        try {
          const oh = new URL(origin).hostname.toLowerCase();
          const allowed = c.allowedHosts.includes(oh);
          // Origin 与当前请求 host 不一致且不在白名单 → 拒绝
          if (!allowed && oh !== reqHost) return fail('跨站请求被拒绝', 403, 'csrf');
        } catch { return fail('请求来源不合法', 403, 'csrf'); }
      }
    }
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: { 'Allow': 'GET, POST, OPTIONS' } });
    }

    try {
      // 后台 SPA 页面（/sadmin）
      if (path === '/sadmin' || path === '/sadmin/') {
        return htmlResponse(SADMIN_HTML);
      }
      if (path === '/favicon.ico') return new Response(null, { status: 204 });

      const clientIp = request.headers.get('CF-Connecting-IP') || '';
      if (clientIp && !path.startsWith('/api/sadmin/')) {
        try {
          const banned = await env.DB.prepare('SELECT 1 FROM ip_bans WHERE ip=?').bind(clientIp).first();
          if (banned) {
            return htmlResponse(`<!doctype html><meta charset="utf-8">
              <title>访问受限</title><div style="font-family:system-ui;padding:60px;text-align:center;color:#888">
              <h1 style="font-size:20px">访问受限</h1><p>你的 IP 已被管理员封禁。</p></div>`, 403);
          }
        } catch {}
      }

      if (path === '/' || /^\/[#a-zA-Z0-9_/-]*$/.test(path) && !path.startsWith('/api/')) {
        try {
          const settings = await getSettings(env);
          if (settings.front_open !== '1') {
            return htmlResponse(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
              <meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(c.siteName)} · 维护中</title>
              <style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0d14;color:#e6e8f0;
              font-family:system-ui,-apple-system,'PingFang SC',sans-serif;text-align:center;padding:24px}
              .box{max-width:420px}h1{font-size:22px;margin:0 0 12px}p{color:#8b90a3;line-height:1.8;margin:0}
              .dot{display:inline-block;width:9px;height:9px;border-radius:50%;background:#f59e0b;margin-right:8px;
              animation:pulse 1.4s infinite}@keyframes pulse{0%,100%{opacity:1}50%{opacity:.35}}</style></head>
              <body><div class="box"><h1>🔧 网站更新/修复中</h1>
              <p><span class="dot"></span>我们正在对网站进行更新维护，请稍后访问。</p>
              <p style="margin-top:16px;font-size:13px">${escapeHtml(c.siteName)}</p></div></body></html>`, 503);
          }
        } catch {}
        return htmlResponse(HTML);
      }

      // 只解析一次当前用户，供所有需要鉴权的接口复用
      const me = await currentUser(request, env);
      // 记录最近一次登录 IP（用于后台查看），失败不阻断
      if (me && clientIp && path.startsWith('/api/') && me.last_ip !== clientIp) {
        try { await env.DB.prepare('UPDATE users SET last_ip=? WHERE id=?').bind(clientIp, me.id).run(); } catch {}
      }
      return await handleApi(request, env, c, path, me);
    } catch (e) {
      if (e instanceof ApiError) return fail(e.message, e.status, e.code);
      console.error('[bzm]', e);
      const raw = String(e?.message || e);
      lastError = `${path} | ${raw}`;
      const detail = redact(raw);
      const body = (msg, code) => json({ ok: false, error: msg, code, detail, path, build: BUILD_TAG }, 500);
      const col = (raw.match(/no such column:\s*([A-Za-z_][A-Za-z0-9_]*)/i) || [])[1];
      if (col) return body(`数据库缺少字段 ${col}：请打开 /api/diag 查看并补列`, 'schema_missing');
      if (/no such table/i.test(raw)) {
        const t = (raw.match(/no such table:\s*([A-Za-z_][A-Za-z0-9_]*)/i) || [])[1] || '数据表';
        return body(`数据库缺少表 ${t}：请先执行 schema.sql 建表`, 'schema_missing');
      }
      if (/D1_ERROR|SQLITE_ERROR|no such column/i.test(raw)) {
        return body('数据库查询失败，请打开 /api/diag 看失败项', 'db_error');
      }
      if (/KV|quota|write|limit|1000/i.test(raw)) {
        return body('KV 读写失败（免费版每天 1000 次写入上限或绑定异常），请打开 /api/diag', 'kv_error');
      }
      return body('服务器内部错误，请稍后再试（详情见下方）', 'internal');
    }
  },
};
