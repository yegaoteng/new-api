import { parseCookies, nowSec, esc } from './core.js';
import { randomHex, constantTimeEqual, signSession, verifySession, hmacHex } from './crypto.js';
import { audit } from './db.js';

const DAY = 86400;

function secret(ctx) {
  return ctx.env.SESSION_SECRET || ctx.env.MASTER_KEY || 'prism-local';
}

function base(env) {
  return String(env.BASE_URL || 'https://localhost').replace(/\/$/, '');
}

export function callbackUri(env, provider) {
  return `${base(env)}/auth/callback/${provider}`;
}

export function providerConfig(env, provider) {
  if (provider === 'littleskin') return {
    id: 'littleskin',
    label: 'LittleSkin',
    authorize: `${env.LITTLESKIN_ORIGIN || 'https://littleskin.cn'}/oauth/authorize`,
    token: `${env.LITTLESKIN_ORIGIN || 'https://littleskin.cn'}/oauth/token`,
    userinfo: `${env.LITTLESKIN_API_BASE || 'https://littleskin.cn'}/api/user`,
    clientId: env.LITTLESKIN_CLIENT_ID || '',
    clientSecret: env.LITTLESKIN_CLIENT_SECRET || '',
    scope: env.LITTLESKIN_SCOPE || 'User.Read',
  };
  return {
    id: 'authlogin',
    label: 'Auth Login',
    authorize: `${env.AUTH_ORIGIN || 'https://auth.ffurry.cc.cd'}/oauth/authorize`,
    token: `${env.AUTH_ORIGIN || 'https://auth.ffurry.cc.cd'}/oauth/token`,
    userinfo: `${env.AUTH_ORIGIN || 'https://auth.ffurry.cc.cd'}/oauth/userinfo`,
    clientId: env.AUTH_CLIENT_ID || '',
    clientSecret: env.AUTH_CLIENT_SECRET || '',
    scope: env.AUTH_SCOPE || 'profile email user',
  };
}

export function authorizeUrl(env, provider, state) {
  const c = providerConfig(env, provider);
  const p = new URLSearchParams({
    client_id: c.clientId,
    redirect_uri: callbackUri(env, provider),
    response_type: 'code',
    scope: c.scope,
    state,
  });
  return `${c.authorize}?${p}`;
}

export async function exchangeCode(env, provider, code) {
  const c = providerConfig(env, provider);
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    client_id: c.clientId,
    client_secret: c.clientSecret,
    redirect_uri: callbackUri(env, provider),
  });
  const res = await fetch(c.token, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'accept': 'application/json' },
    body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) throw new Error(data.error_description || data.error || 'token_failed');
  return data;
}

export async function fetchProfile(env, provider, accessToken) {
  const c = providerConfig(env, provider);
  const res = await fetch(c.userinfo, {
    headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' },
  });
  if (!res.ok) return null;
  let d = await res.json().catch(() => null);
  if (!d) return null;
  if (d.data && typeof d.data === 'object') d = d.data;
  if (d.user && typeof d.user === 'object') d = d.user;
  const id = d.id ?? d.uid ?? d.user_id ?? d.uuid ?? d.sub ?? d.player?.id ?? '';
  const username = d.username ?? d.name ?? d.nickname ?? d.player?.name ?? d.email ?? '';
  if (!id && !username) return null;
  return {
    id: String(id || username),
    username: String(username || id),
    email: d.email ? String(d.email) : null,
    avatar: d.avatar ?? d.avatar_url ?? null,
  };
}

export async function loadSession(ctx) {
  const raw = parseCookies(ctx.req).prism_sid;
  if (!raw) return;
  const data = await verifySession(raw, secret(ctx));
  if (!data?.sid || Number(data.exp) < nowSec()) return;
  const row = await ctx.database.get(
    'SELECT s.sid AS sess, u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.sid=? AND s.expires_at>?',
    [data.sid, nowSec()]
  );
  if (!row || row.status !== 'active') return;
  ctx.sid = data.sid;
  if (row.id === 1) { row.role = 'owner'; if (!row.active_title) row.active_title = 'owner'; }
  ctx.user = row;
}

export function isOwner(ctx) {
  return !!ctx.user && (ctx.user.role === 'owner' || ctx.user.id === 1);
}

export function isAdmin(ctx) {
  return !!ctx.user && (isOwner(ctx) || ctx.user.role === 'admin');
}

export function requireLogin(ctx) {
  if (ctx.user) return null;
  return ctx.redirect(`/login?next=${encodeURIComponent(ctx.url.pathname + ctx.url.search)}`);
}

export async function requireAdmin(ctx) {
  const api = ctx.url.pathname.startsWith('/api/') || ctx.req.headers.get('x-prism-api') === '1';
  if (!ctx.user) {
    console.error('[prism:guard] no user', ctx.req?.method, ctx.url?.pathname, api ? 'api' : 'page', 'actionAuth', !!ctx.actionAuth);
    if (api) return ctx.json({ ok: false, error: 'login_required', message: '页面状态已过期，请刷新页面后重试' }, 401);
    return ctx.redirect(`/login?next=${encodeURIComponent(ctx.url.pathname + ctx.url.search)}`);
  }
  if (!(await recheckAdmin(ctx))) {
    console.error('[prism:guard] not admin', ctx.user.id, ctx.user.role, ctx.req.method, ctx.url.pathname);
    if (api) return ctx.json({ ok: false, error: 'permission_denied', message: '提交未通过，请刷新页面后重试' }, 403);
    return ctx.text('403', 403);
  }
  return null;
}

export async function csrfToken(ctx) {
  return await hmacHex(secret(ctx), `csrf:u:${ctx.user?.id || 0}`);
}

export async function legacyCsrf(ctx) {
  return await hmacHex(secret(ctx), `csrf:${ctx.sid || 'anon'}:${ctx.user?.id || 0}`);
}

function sameOrigin(ctx) {
  const raw = ctx.req?.headers?.get?.('origin') || ctx.req?.headers?.get?.('referer') || '';
  if (!raw) return false;
  try {
    const a = new URL(raw), b = new URL(ctx.env.BASE_URL || 'https://localhost');
    return a.protocol === b.protocol && a.host === b.host;
  } catch { return false; }
}

async function csrfOk(ctx, token) {
  if (ctx.actionAuth) return true;
  const t = String(token || '');
  if (t && await constantTimeEqual(t, await csrfToken(ctx))) return true;
  if (t && await constantTimeEqual(t, await legacyCsrf(ctx))) return true;
  if (sameOrigin(ctx)) {
    console.error('[prism:csrf] token miss, accepted by same-origin', ctx.req?.method, ctx.url?.pathname, ctx.user?.id);
    return true;
  }
  console.error('[prism:csrf] rejected', ctx.req?.method, ctx.url?.pathname, 'token', t ? 'present' : 'none', 'origin', ctx.req?.headers?.get?.('origin') || '', 'user', ctx.user?.id);
  return false;
}

export async function checkCsrf(ctx, token) {
  if (!ctx.user) {
    await loadSession(ctx);
    if (!ctx.user) return false;
  }
  return await csrfOk(ctx, token);
}

export async function checkPublicCsrf(ctx, token) {
  return await csrfOk(ctx, token);
}

export async function actionToken(ctx) {
  if (!ctx.user || !ctx.sid) return '';
  const bucket = Math.floor(nowSec() / 3600);
  return `${bucket}.${ctx.user.id}.${ctx.sid}.${await hmacHex(secret(ctx), `act:${ctx.user.id}:${ctx.sid}:${bucket}`)}`;
}

export async function restoreAction(ctx, token) {
  const t = String(token || '');
  if (!t) return false;
  const parts = t.split('.');
  if (parts.length !== 4) return false;
  const [bucket, uid, sid, mac] = parts;
  const now = Math.floor(nowSec() / 3600);
  if (![now, now - 1].includes(Number(bucket))) return false;
  const want = await hmacHex(secret(ctx), `act:${uid}:${sid}:${bucket}`);
  if (!await constantTimeEqual(mac, want)) return false;
  try {
    const row = await ctx.database.get('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.sid=? AND s.expires_at>? AND u.id=?', [sid, nowSec(), Number(uid)]);
    if (!row || row.status !== 'active') return false;
    ctx.sid = sid;
    ctx.user = row;
    if (Number(row.id) === 1) ctx.user.role = 'owner';
    ctx.actionAuth = true;
    return true;
  } catch (e) { return false; }
}

export async function recheckAdmin(ctx) {
  if (ctx.actionAuth && ctx.user) { if (Number(ctx.user.id) === 1) ctx.user.role = 'owner'; return true; }
  if (!ctx.user) { await loadSession(ctx); if (!ctx.user) return false; }
  if (isAdmin(ctx)) return true;
  try {
    const id = Number(ctx.user.id || 0);
    if (id === 1) { ctx.user.role = 'owner'; return true; }
    const row = await ctx.database.get('SELECT id,role FROM users WHERE id=?', [id]);
    if (row && (Number(row.id) === 1 || ['owner', 'admin'].includes(String(row.role)))) {
      ctx.user.role = row.role === 'admin' ? 'admin' : 'owner';
      console.error('[prism:guard] role repaired from DB', id, row.role);
      return true;
    }
  } catch (e) { }
  console.error('[prism:guard] role check failed', ctx.user?.id, ctx.user?.role);
  return false;
}

function safeNext(v) {
  const s = String(v || '');
  return s.startsWith('/') && !s.startsWith('//') ? s : '/';
}

export async function upsertUser(ctx, provider, me) {
  const ids = String(ctx.env.ADMIN_IDS || '').split(',').map(s => s.trim()).filter(Boolean);
  const admin = ids.some(x => x === me.id || x === `${provider}:${me.id}`);
  const ex = await ctx.database.get('SELECT * FROM users WHERE provider=? AND auth_id=?', [provider, me.id]);
  if (ex) {
    await ctx.database.run('UPDATE users SET username=?,email=?,avatar=?,last_login=?,role=CASE WHEN ?=1 THEN \'admin\' ELSE role END WHERE id=?', [me.username, me.email, me.avatar ? String(me.avatar) : null, nowSec(), admin ? 1 : 0, ex.id]);
    return ex.id;
  }
  const r = await ctx.database.run(
    'INSERT INTO users(provider,auth_id,username,email,avatar,role,active_title,status,created_at,last_login) VALUES(?,?,?,?,?,?,?,?,?,?)',
    [provider, me.id, me.username, me.email, me.avatar ? String(me.avatar) : null, admin ? 'admin' : 'user', admin ? 'admin' : 'member', 'active', nowSec(), nowSec()]
  );
  let uid = r?.meta?.last_row_id;
  if (!uid) {
    const u = await ctx.database.get('SELECT id FROM users WHERE provider=? AND auth_id=?', [provider, me.id]);
    uid = u?.id;
  }
  return uid;
}

export async function createSession(ctx, uid) {
  const sid = randomHex(24);
  const exp = nowSec() + 30 * DAY;
  await ctx.database.run('INSERT INTO sessions(sid,user_id,expires_at,created_at) VALUES(?,?,?,?)', [sid, uid, exp, nowSec()]);
  ctx.setCookie('prism_sid', await signSession({ sid, exp }, secret(ctx)), { maxAge: 30 * DAY });
  ctx.sid = sid;
}

export async function begin(ctx) {
  const provider = ctx.params.provider === 'littleskin' ? 'littleskin' : 'authlogin';
  const state = randomHex(24);
  await ctx.database.run('INSERT INTO oauth_states(state,provider,redirect_to,expires_at) VALUES(?,?,?,?)', [state, provider, safeNext(ctx.query.get('next')), nowSec() + 600]);
  return ctx.redirect(authorizeUrl(ctx.env, provider, state));
}

export async function consumeState(ctx, provider, state) {
  const row = await ctx.database.get('SELECT * FROM oauth_states WHERE state=?', [state]);
  await ctx.database.run('DELETE FROM oauth_states WHERE state=?', [state]);
  if (!row || row.provider !== provider || Number(row.expires_at) < nowSec() || !constantTimeEqual(String(row.state), String(state))) return null;
  return row;
}

export async function finishLogin(ctx, provider, code, state, fallback = '/') {
  const row = await consumeState(ctx, provider, state);
  if (!row) throw new Error('state_invalid');
  const tok = await exchangeCode(ctx.env, provider, code);
  const me = await fetchProfile(ctx.env, provider, tok.access_token);
  if (!me) throw new Error('profile_failed');
  const uid = await upsertUser(ctx, provider, me);
  const ip = ctx.req.headers.get('cf-connecting-ip') || String(ctx.req.headers.get('x-forwarded-for') || '').split(',')[0].trim();
  if (ip) await ctx.database.run('UPDATE users SET last_ip=? WHERE id=?', [ip.slice(0, 64), uid]);
  await createSession(ctx, uid);
  await audit(ctx, `login:${provider}`, me.username);
  return safeNext(row.redirect_to || fallback);
}

export async function callback(ctx) {
  const provider = ctx.params.provider === 'littleskin' || ctx.query.get('provider') === 'littleskin' ? 'littleskin' : 'authlogin';
  const code = ctx.query.get('code');
  const state = ctx.query.get('state');
  if (ctx.query.get('error') || !code || !state) return ctx.redirect('/login?error=denied');
  try {
    return ctx.redirect(await finishLogin(ctx, provider, code, state));
  } catch (e) {
    return ctx.redirect(`/login?error=${encodeURIComponent(e.message || 'login_failed')}`);
  }
}

export async function logout(ctx) {
  if (ctx.sid) await ctx.database.run('DELETE FROM sessions WHERE sid=?', [ctx.sid]);
  ctx.clearCookie('prism_sid');
  return ctx.redirect('/');
}

export function loginErrorText(code) {
  const map = { denied: '授权已取消', state_invalid: '登录状态已过期，请重试', token_failed: '令牌换取失败', profile_failed: '用户信息获取失败' };
  return esc(map[String(code)] || (code ? '登录失败，请重试' : ''));
}
