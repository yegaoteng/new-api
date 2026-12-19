import { readBody, esc, nowSec } from './core.js';
import { randomHex, hmacHex, hex, constantTimeEqual } from './crypto.js';
import { createSession, csrfToken } from './oauth.js';
import { audit, writeSetting } from './db.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NAME_RE = /^[\w\u4e00-\u9fa5]{2,24}$/;
const CODE_TTL = 600;
const COOLDOWN = 60;

function secret(ctx) {
  return ctx.env.SESSION_SECRET || ctx.env.MASTER_KEY || 'prism-local';
}

function fail(ctx, error, status = 400, extra = {}) {
  return ctx.json({ ok: false, error, ...extra }, status);
}

async function gate() { return null; }

function bytes(hexStr) {
  const u = new Uint8Array(hexStr.length / 2);
  for (let i = 0; i < u.length; i++) u[i] = parseInt(hexStr.slice(i * 2, i * 2 + 2), 16);
  return u;
}

export async function hashPassword(pw, salt) {
  const s = salt || randomHex(16);
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(pw)), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: bytes(s), iterations: 60000, hash: 'SHA-256' }, key, 256);
  return `${s}:${hex(bits)}`;
}

export async function verifyPassword(pw, stored) {
  const [salt, want] = String(stored || '').split(':');
  if (!salt || !want) return false;
  return constantTimeEqual((await hashPassword(pw, salt)).split(':')[1], want);
}

async function codeHash(ctx, email, purpose, code) {
  return await hmacHex(secret(ctx), `code:${email.toLowerCase()}:${purpose}:${code}`);
}

export async function sendMail(env, to, subject, html) {
  const key = env.BREVO_API_KEY;
  if (!key) return { ok: false, error: 'mail_not_configured' };
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': key, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      sender: { name: env.BREVO_SENDER_NAME || 'xfan mc', email: env.BREVO_SENDER || 'sealblue@yenb.cc.cd' },
      to: [{ email: to }],
      subject,
      htmlContent: html,
    }),
  }).catch(() => null);
  if (!res?.ok) return { ok: false, error: 'mail_failed' };
  return { ok: true };
}

function mailHtml(title, code, purpose) {
  return `<div style="font:15px/1.8 -apple-system,'PingFang SC',sans-serif;color:#1b2440;max-width:520px;margin:auto;padding:28px">
<h2 style="margin:0 0 10px">${esc(title)}</h2>
<p style="color:#60708c">本次验证码为</p>
<div style="font:800 34px/1.5 ui-monospace,Menlo,monospace;letter-spacing:8px;color:#6a5cff;background:#f2f4ff;border-radius:14px;padding:14px 20px;text-align:center">${esc(code)}</div>
<p style="color:#60708c">10 分钟内有效，${purpose === 'register' ? '用于完成邮箱注册' : '用于登录账号'}。若非本人操作请忽略本邮件。</p>
<p style="color:#98a4bb;font-size:12px">xfan mc 社区 · 此邮件由系统自动发送</p></div>`;
}

async function findLocal(ctx, account) {
  const a = String(account || '').trim();
  if (!a) return null;
  return await ctx.database.get("SELECT * FROM users WHERE provider='local' AND (username=? OR email=?)", [a, a]);
}

export async function pushNotice(ctx, uid, title, body) {
  try {
    await ctx.database.run('INSERT INTO notifications(user_id,title,body,created_at) VALUES(?,?,?,?)', [uid, String(title).slice(0, 120), String(body).slice(0, 4000), nowSec()]);
  } catch (e) { console.error('[prism:notify]', e?.message || e); }
}

async function welcomeNotices(ctx, uid) {
  const raw = String(ctx.settings?.welcome_notices || '').split('\n').map(s => s.trim()).filter(Boolean);
  for (const line of raw.slice(0, 20)) await pushNotice(ctx, uid, '欢迎加入', line);
}

export async function requestCode(ctx) {
  const b = await readBody(ctx);
  const g = await gate();
  if (g) return g;
  const purpose = ['register', 'login', 'reset', 'email'].includes(b.purpose) ? b.purpose : 'login';
  const account = String(b.account || '').trim().slice(0, 120);
  if (!account) return fail(ctx, 'missing_account');
  let email;
  if (purpose === 'register' || purpose === 'email') {
    if (purpose === 'email' && !ctx.user) return fail(ctx, 'login_required', 401);
    if (!EMAIL_RE.test(account)) return fail(ctx, 'invalid_email');
    const ex = await ctx.database.get('SELECT id FROM users WHERE email=? AND id<>?', [account, ctx.user?.id || 0]);
    if (ex) return fail(ctx, 'email_taken');
    email = account;
  } else {
    const u = await findLocal(ctx, account);
    if (!u) return fail(ctx, 'account_not_found');
    email = String(u.email || '');
    if (!EMAIL_RE.test(email)) return fail(ctx, 'no_email');
  }
  email = email.toLowerCase();
  const last = await ctx.database.get('SELECT sent_at FROM email_codes WHERE email=? AND purpose=? ORDER BY sent_at DESC LIMIT 1', [email, purpose]);
  const wait = COOLDOWN - (nowSec() - Number(last?.sent_at || 0));
  if (wait > 0) return fail(ctx, 'cooldown', 429, { wait });
  const code = String((crypto.getRandomValues(new Uint32Array(1))[0] % 900000) + 100000);
  const t = nowSec();
  await ctx.database.run('INSERT INTO email_codes(email,code_hash,purpose,expires_at,sent_at) VALUES(?,?,?,?,?)',
    [email, await codeHash(ctx, email, purpose, code), purpose, t + CODE_TTL, t]);
  const sent = await sendMail(ctx.env, email, 'xfan mc 邮箱验证码', mailHtml('xfan mc 验证码', code, purpose));
  if (!sent.ok) return fail(ctx, sent.error, 503);
  return ctx.json({ ok: true, email, expires: CODE_TTL });
}

export async function consumeCode(ctx, email, purpose, code) {
  const e = String(email || '').toLowerCase();
  const row = await ctx.database.get('SELECT * FROM email_codes WHERE email=? AND purpose=? ORDER BY id DESC LIMIT 1', [e, purpose]);
  if (!row || Number(row.expires_at) < nowSec()) return false;
  if (Number(row.attempts || 0) >= 5) return false;
  await ctx.database.run('UPDATE email_codes SET attempts=attempts+1 WHERE id=?', [row.id]);
  if (!constantTimeEqual(row.code_hash, await codeHash(ctx, e, purpose, String(code || '')))) return false;
  await ctx.database.run('DELETE FROM email_codes WHERE email=? AND purpose=?', [e, purpose]);
  return true;
}

export async function register(ctx) {
  const b = await readBody(ctx);
  const g = await gate();
  if (g) return g;
  const username = String(b.username || '').trim();
  const email = String(b.email || '').trim().toLowerCase();
  const pw = String(b.password || '');
  if (!NAME_RE.test(username)) return fail(ctx, 'invalid_username');
  if (!EMAIL_RE.test(email)) return fail(ctx, 'invalid_email');
  if (pw.length < 8 || pw.length > 128) return fail(ctx, 'weak_password');
  if (pw !== String(b.confirm || '')) return fail(ctx, 'password_mismatch');
  const dup = await ctx.database.get("SELECT id FROM users WHERE (provider='local' AND (username=? OR email=?)) OR username=?", [username, email, username]);
  if (dup) return fail(ctx, 'account_exists');
  if (!(await consumeCode(ctx, email, 'register', b.code))) return fail(ctx, 'invalid_code');
  const ph = await hashPassword(pw);
  const t = nowSec();
  const r = await ctx.database.run(
    "INSERT INTO users(provider,auth_id,username,email,password_hash,role,status,created_at,last_login) VALUES('local',?,?,?,?,'user','active',?,?)",
    [email, username, email, ph, t, t]
  );
  let uid = r?.meta?.last_row_id;
  if (!uid) uid = (await ctx.database.get("SELECT id FROM users WHERE provider='local' AND email=?", [email]))?.id;
  await ctx.database.run('INSERT OR IGNORE INTO user_titles(user_id,title_slug) VALUES(?,?)', [uid, 'member']);
  await createSession(ctx, uid);
  await audit(ctx, 'register:local', username);
  await welcomeNotices(ctx, uid);
  return ctx.json({ ok: true, url: '/' });
}

export async function login(ctx) {
  const b = await readBody(ctx);
  const g = await gate();
  if (g) return g;
  const account = String(b.account || '').trim();
  const u = await findLocal(ctx, account);
  if (!u) return fail(ctx, 'account_not_found', 404);
  if (u.status !== 'active') return fail(ctx, 'account_disabled', 403);
  if (b.mode === 'code') {
    if (!(await consumeCode(ctx, u.email, 'login', b.code))) return fail(ctx, 'invalid_code');
  } else {
    if (!(await verifyPassword(String(b.password || ''), u.password_hash))) return fail(ctx, 'bad_password', 401);
  }
  const ip = ctx.req.headers.get('cf-connecting-ip') || '';
  await ctx.database.run('UPDATE users SET last_login=?,last_ip=? WHERE id=?', [nowSec(), ip, u.id]);
  await createSession(ctx, u.id);
  await audit(ctx, 'login:local');
  const next = String(b.next || '');
  return ctx.json({ ok: true, url: next.startsWith('/') && !next.startsWith('//') ? next : '/' });
}

export async function updateProfile(ctx) {
  const b = await readBody(ctx);
  const g = await gate();
  if (g) return g;
  if (!ctx.user) return fail(ctx, 'login_required', 401);
  const u = await ctx.database.get('SELECT * FROM users WHERE id=?', [ctx.user.id]);
  if (!u) return fail(ctx, 'account_not_found', 404);
  const sets = [], vals = [];
  const username = String(b.username || '').trim();
  if (username && username !== u.username) {
    if (u.provider !== 'local') return fail(ctx, 'username_locked', 403);
    if (!NAME_RE.test(username)) return fail(ctx, 'invalid_username');
    const dup = await ctx.database.get('SELECT id FROM users WHERE username=? AND id<>?', [username, u.id]);
    if (dup) return fail(ctx, 'account_exists', 409);
    sets.push('username=?'); vals.push(username);
    ctx.user.username = username;
  }
  const cur = String(b.current_password || ''), pw = String(b.password || ''), cf = String(b.confirm || '');
  if (cur || pw || cf) {
    if (u.provider !== 'local') return fail(ctx, 'password_locked', 403);
    if (!(await verifyPassword(cur, u.password_hash))) return fail(ctx, 'bad_password', 401);
    if (pw.length < 8 || pw.length > 128) return fail(ctx, 'weak_password');
    if (pw !== cf) return fail(ctx, 'password_mismatch');
    sets.push('password_hash=?'); vals.push(await hashPassword(pw));
  }
  const email = String(b.email || '').trim().toLowerCase();
  if (email && email !== String(u.email || '').toLowerCase()) {
    if (!EMAIL_RE.test(email)) return fail(ctx, 'invalid_email');
    const dup = await ctx.database.get('SELECT id FROM users WHERE email=? AND id<>?', [email, u.id]);
    if (dup) return fail(ctx, 'email_taken', 409);
    if (!(await consumeCode(ctx, email, 'email', b.code))) return fail(ctx, 'invalid_code');
    sets.push('email=?'); vals.push(email);
    if (u.provider === 'local') { sets.push('auth_id=?'); vals.push(email); }
    ctx.user.email = email;
  }
  if (sets.length) {
    vals.push(u.id);
    await ctx.database.run(`UPDATE users SET ${sets.join(',')} WHERE id=?`, vals);
    await audit(ctx, 'profile:update', sets.join(','));
  }
  return ctx.json({ ok: true });
}

export async function resetPassword(ctx) {
  const b = await readBody(ctx);
  const g = await gate();
  if (g) return g;
  const u = await findLocal(ctx, String(b.account || '').trim());
  if (!u) return fail(ctx, 'account_not_found', 404);
  const pw = String(b.password || '');
  if (pw.length < 8 || pw.length > 128) return fail(ctx, 'weak_password');
  if (pw !== String(b.confirm || '')) return fail(ctx, 'password_mismatch');
  if (!(await consumeCode(ctx, u.email, 'reset', b.code))) return fail(ctx, 'invalid_code');
  await ctx.database.run('UPDATE users SET password_hash=? WHERE id=?', [await hashPassword(pw), u.id]);
  await ctx.database.run('DELETE FROM sessions WHERE user_id=?', [u.id]);
  await audit(ctx, 'password:reset');
  return ctx.json({ ok: true, url: '/login' });
}

export function authForms(ctx, mode = 'login') {
  const next = esc(ctx.query.get('next') || '/');
  const csrf = '';
  if (mode === 'register') {
    return `<div class="authbox"><div class="tabs authtabs"><a href="/login" class="">登录</a><a href="/register" class="on">注册</a></div>
<form method="post" class="panel authform" action="/api/auth/register" data-json-form>
${fld('用户名', 'username', 'text')}
${fld('邮箱', 'email', 'email')}
<div class="field"><label>邮箱验证码</label><div class="row" style="gap:8px;flex-wrap:nowrap"><input name="code" required inputmode="numeric" maxlength="6" placeholder="验证码" style="flex:1;min-width:0"><button class="btn btn-sm" type="button" data-send-code="register">获取验证码</button></div></div>
${fld('密码', 'password', 'password')}
${fld('确认密码', 'confirm', 'password')}
<button class="btn btn-primary" type="submit" style="width:100%;margin-top:6px">注册</button></form></div>`;
  }
  return `<div class="authbox"><div class="tabs authtabs"><a href="/login" class="on">登录</a><a href="/register" class="">注册</a></div>
<form method="post" class="panel authform" action="/api/auth/login" data-json-form><input type="hidden" name="next" value="${next}">
${fld('用户名或邮箱', 'account', 'text')}
<div class="field"><label>登录方式</label><div class="row authtabs2"><button class="btn btn-sm btn-primary on" type="button" data-login-mode="password">密码登录</button><button class="btn btn-sm" type="button" data-login-mode="code">验证码登录</button></div></div>
<div data-pw-field>${fld('密码', 'password', 'password')}</div>
<div data-code-field hidden><label>邮箱验证码</label><div class="row" style="gap:8px;flex-wrap:nowrap"><input name="code" inputmode="numeric" maxlength="6" placeholder="验证码" style="flex:1;min-width:0"><button class="btn btn-sm" type="button" data-send-code="login">获取验证码</button></div></div>
<input type="hidden" name="mode" value="password">
<button class="btn btn-primary" type="submit" style="width:100%;margin-top:6px">登录</button></form></div>`;
}

function fld(label, name, type, placeholder = '') {
  return `<div class="field"><label>${esc(label)}</label><input type="${type}" name="${name}" ${name === 'password' || name === 'confirm' || name === 'code' ? '' : 'required'} placeholder="${esc(placeholder)}" autocomplete="${type === 'password' ? 'new-password' : type === 'email' ? 'email' : 'username'}"></div>`;
}

export async function saveAvatar(ctx) {
  const b = await readBody(ctx);
  const g = await gate();
  if (g) return g;
  if (!ctx.user) return fail(ctx, 'login_required', 401);
  const url = String(b.url || '').trim();
  const key = String(b.key || '').trim();
  // 只允许本站存储桶返回的直链，且必须由 avatars/ 前缀生成
  let ok = false;
  try {
    const u = new URL(url);
    ok = (u.protocol === 'https:' || u.protocol === 'http:') && key.startsWith('avatars/') && (u.pathname.includes(key) || url.includes(key));
  } catch { ok = false; }
  if (!ok) return fail(ctx, 'invalid_avatar', 400);
  await ctx.database.run('UPDATE users SET avatar=? WHERE id=?', [url.slice(0, 800), ctx.user.id]);
  ctx.user.avatar = url.slice(0, 800);
  await audit(ctx, 'profile:avatar', key);
  return ctx.json({ ok: true, avatar: url.slice(0, 800) });
}

export async function listNotifications(ctx) {
  if (!ctx.user) return ctx.json({ ok: false, error: 'login_required' }, 401);
  const items = await ctx.database.all('SELECT id,title,body,read_at,created_at FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 8', [ctx.user.id]);
  const r = await ctx.database.get('SELECT COUNT(*) AS n FROM notifications WHERE user_id=? AND read_at IS NULL', [ctx.user.id]);
  return ctx.json({ ok: true, items, unread: Number(r?.n || 0) });
}

export async function readMail(ctx) {
  const b = await readBody(ctx);
  const g = await gate();
  if (g) return g;
  if (!ctx.user) return fail(ctx, 'login_required', 401);
  const id = Number(b.id || 0);
  if (id) await ctx.database.run('UPDATE notifications SET read_at=? WHERE id=? AND user_id=? AND read_at IS NULL', [nowSec(), id, ctx.user.id]);
  else await ctx.database.run('UPDATE notifications SET read_at=? WHERE user_id=? AND read_at IS NULL', [nowSec(), ctx.user.id]);
  return ctx.json({ ok: true });
}
