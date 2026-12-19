import { Router, createCtx, finalize } from './core.js';
import { siteSettings } from './db.js';
import { loadSession, requireLogin, requireAdmin, begin, callback, logout } from './oauth.js';
import * as pages from './pages.js';
import * as api from './api.js';
import * as admin from './admin.js';
import * as auth from './auth.js';
import * as appearance from './appearance.js';
import SKINLIB from './skinlib.js';
import * as moderation from './moderation.js';

const r = new Router();

r.get('/assets/skinview3d.js', () => new Response(SKINLIB, { headers: { 'content-type': 'application/javascript; charset=utf-8', 'cache-control': 'public, max-age=86400' } }));

function guard(fn, level = 'user') {
  return async ctx => {
    const g = level === 'admin' ? await requireAdmin(ctx) : requireLogin(ctx);
    return g || await fn(ctx);
  };
}

r.get('/', pages.home);
r.get('/login', pages.loginPage);
r.get('/register', pages.registerPage);
r.get('/forgot', pages.forgotPage);
r.get('/go', appearance.goPage);
r.get('/mail', guard(appearance.mailPage));
r.get('/appearance', guard(appearance.appearancePage));
r.get('/auth/login/:provider', begin);
r.get('/auth/callback/:provider', callback);
r.get('/auth/callback', callback);
r.post('/auth/logout', logout);
r.get('/me', guard(pages.mePage));

r.get('/forum', pages.home);
r.get('/forum/new', guard(pages.forumNew));
r.get('/forum/:id', pages.forumDetail);
r.get('/forum/:id/edit', guard(pages.forumEdit));
r.get('/mods', pages.modsIndex);
r.get('/mods/publish', guard(pages.modsPublish));
r.get('/mods/external/:source/:id', pages.externalDetail);
r.get('/mods/:slug/edit', guard(pages.modEdit));
r.get('/mods/:slug', pages.modsDetail);
r.get('/skins', pages.skinsIndex);
r.get('/skins/publish', guard(pages.skinsPublish));
r.get('/skins/ls/:name', pages.littleSkinDetail);
r.get('/skins/:slug/edit', guard(pages.skinsEdit));
r.get('/skins/:slug', pages.skinsDetail);
r.get('/d/mod/:fileId', api.downloadMod);
r.get('/d/cf/:modId/:fileId', api.curseforgeDownload);
r.get('/d/skin/:id', api.downloadSkin);

r.get('/api/notifications', apiWrap(auth.listNotifications));
r.get('/api/me', apiWrap(api.apiMe));
r.get('/api/buckets', apiWrap(api.apiBuckets));
r.get('/api/mods/search', apiWrap(api.modSearchApi));
r.get('/api/mods/categories', apiWrap(api.categoriesApi));
r.get('/api/skins/search', apiWrap(api.skinSearchApi));
r.get('/api/external/:source/:id', apiWrap(api.externalApi));
r.get('/api/littleskin/:type/:value', apiWrap(api.littleskinApi));
r.get('/tex/:kind/:ref', api.textureProxy);
r.get('/api/yggdrasil', apiWrap(api.yggdrasilMeta));
r.post('/api/uploads/presign', apiWrap(api.presign));
r.post('/api/uploads/put', apiWrap(api.uploadPut));
r.post('/api/forum/posts', apiWrap(api.createPost));
r.post('/api/forum/comments', apiWrap(api.createComment));
r.post('/api/auth/code', apiWrap(auth.requestCode));
r.post('/api/auth/register', apiWrap(auth.register));
r.post('/api/auth/login', apiWrap(auth.login));
r.post('/api/auth/reset', apiWrap(auth.resetPassword));
r.post('/api/me/profile', apiWrap(auth.updateProfile));
r.post('/api/mail/read', apiWrap(auth.readMail));
r.post('/api/mail/delete', apiWrap(appearance.deleteMail));
r.post('/api/me/avatar', apiWrap(auth.saveAvatar));
r.post('/api/appearance/save', apiWrap(appearance.saveAppearance));
r.post('/api/appearance/palette', apiWrap(appearance.setPalette));
r.post('/api/appearance/title', apiWrap(appearance.setTitle));
r.post('/api/appearance/egg', apiWrap(appearance.unlockEgg));
r.post('/api/mods', apiWrap(api.createMod));
r.post('/api/mods/:id/files', apiWrap(api.addModFile));
r.post('/api/forum/posts/:id/edit', apiWrap(api.updatePost));
r.post('/api/forum/posts/:id/delete', apiWrap(api.deletePost));
r.post('/api/mods/:id/edit', apiWrap(api.updateMod));
r.post('/api/mods/:id/delete', apiWrap(api.deleteMod));
r.post('/api/skins/:id/edit', apiWrap(api.updateSkin));
r.post('/api/skins/:id/delete', apiWrap(api.deleteSkin));
r.post('/api/skins', apiWrap(api.createSkin));
r.post('/api/external/import', apiWrap(api.importExternal));

r.get('/textures/:hash', api.compatTexture);
r.get('/raw/:id.png', api.compatRaw);
r.get('/skin/:name.png', api.compatSkin);
r.get('/cape/:name.png', api.compatCape);
r.get('/csl/:name.json', api.compatCsl);

r.get('/manage', guard(moderation.managePage, 'admin'));
r.get('/manage/:section', guard(moderation.managePage, 'admin'));
r.post('/api/reports', apiWrap(moderation.createReport));
r.post('/api/reports/:id/handle', apiWrap(moderation.handleReport));
r.post('/api/admin/notify-push', apiWrap(moderation.notifyPush));
r.get('/admin', guard(admin.adminPage, 'admin'));
r.get('/admin/:section', guard(admin.adminPage, 'admin'));
r.post('/admin/action/:name', admin.adminAction);

function legacyGetBack(ctx) {
  const ref = ctx.req.headers.get('referer') || '';
  let back = '/';
  try {
    const u = new URL(ref);
    if (u.host === new URL(ctx.env.BASE_URL || 'https://localhost').host) back = u.pathname + u.search;
  } catch {}
  if (!back.startsWith('/') || back.startsWith('//')) back = '/';
  console.error('[prism:legacy-get]', ctx.url.pathname, '->', back);
  ctx.native = true;
  return ctx.redirect(back);
}
for (const p of ['/api/reports', '/api/reports/:id/handle', '/api/forum/posts', '/api/forum/comments', '/api/mods', '/api/skins', '/api/me/profile', '/api/auth/login', '/api/auth/register', '/api/auth/reset', '/api/external/import']) r.get(p, legacyGetBack);

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const ctx = createCtx(req, env, url);
    try {
      await loadSession(ctx);
      const isNative = req.method === 'POST' && (req.headers.get('content-type') || '').includes('application/x-www-form-urlencoded') && !req.headers.get('x-prism-api') && !(req.headers.get('accept') || '').includes('application/json');
      if (isNative) {
        try {
          const fd = await req.formData();
          ctx.nativeBody = {};
          for (const [k, v] of fd) ctx.nativeBody[k] = String(v);
          ctx.native = true;
        } catch (e) { console.error('[prism:native] body parse failed', e?.message); }
      }
      ctx.database.configure(await ctx.database.controlMode());
      ctx.settings = await siteSettings(ctx);
      if (req.method === 'POST') console.error('[prism:submit]', ctx.url.pathname, 'user', ctx.user?.id, ctx.user?.role, 'origin', req.headers.get('origin') || '', 'cookie', !!req.headers.get('cookie'), 'ct', req.headers.get('content-type') || '', 'native', !!ctx.native);
      let res = await r.handle(ctx);
      if (req.method === 'POST') console.error('[prism:submit:res]', ctx.url.pathname, res?.status, res?.headers?.get?.('content-type') || '');
      if (res === null) res = ctx.url.pathname.startsWith('/api/')
        ? ctx.json({ ok: false, error: 'not_found' }, 404)
        : await pages.notFound(ctx);
      if (apiScope(ctx)) res = apiNormalize(ctx, res);
      if (ctx.native) res = await nativeFinish(ctx, res);
      if (typeof res === 'string') res = ctx.html(res, ctx.status || 200);
      return finalize(res, ctx);
    } catch (e) {
      console.error('[prism]', ctx.req.method, ctx.url.pathname, e?.stack || e);
      if (apiScope(ctx)) {
        return finalize(ctx.json({ ok: false, error: 'server_error', detail: String(e?.message || e).slice(0, 200) }, 500), ctx);
      }
      const page = await pages.errorPage(ctx, e).catch(() => '<!doctype html><title>出错</title>');
      return finalize(typeof page === 'string' ? ctx.html(page, 500) : page, ctx);
    }
  },
};

function apiWrap(fn) {
  return async ctx => {
    try { return await fn(ctx); }
    catch (e) {
      console.error('[prism:api]', ctx.req.method, ctx.url.pathname, e?.stack || e);
      return ctx.json({ ok: false, error: 'server_error', detail: String(e?.message || e).slice(0, 200) }, 500);
    }
  };
}

function apiNormalize(ctx, res) {
  if (ctx.native) return res;
  if (typeof res === 'string' || !res || typeof res.headers?.get !== 'function') {
    console.error('[prism:api:normalize] non-response', ctx.req.method, ctx.url.pathname, ctx.user?.id, typeof res);
    return ctx.json({ ok: false, error: 'bad_response', message: '响应异常，请重试', diag: submitDiag(ctx, typeof res) }, 403);
  }
  const loc = res.headers.get('location') || '';
  if (loc.includes('/login')) return ctx.json({ ok: false, error: 'login_required', message: '请先登录' }, 401);
  if (res.status >= 300 && res.status < 400) return ctx.json({ ok: false, error: 'login_required', message: '请先登录' }, 401);
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('json')) {
    console.error('[prism:api:normalize] non-json', ctx.req.method, ctx.url.pathname, res.status, ct, ctx.user?.id);
    return ctx.json({ ok: false, error: 'bad_response', message: '响应异常，请重试', diag: submitDiag(ctx, ct) }, res.status >= 500 ? 500 : 403);
  }
  return res;
}

function submitDiag(ctx, ct) {
  return { path: ctx.url.pathname, method: ctx.req.method, user: ctx.user?.id || 0, cookie: !!ctx.req.headers.get('cookie'), origin: ctx.req.headers.get('origin') || '', ct: String(ct || '') };
}

function apiScope(ctx) {
  if (ctx.native) return false;
  return ctx.url.pathname.startsWith('/api/') || ctx.req.headers.get('x-prism-api') === '1' || (ctx.req.headers.get('accept') || '').includes('application/json');
}

async function nativeFinish(ctx, res) {
  if (res && res.status >= 300 && res.status < 400) return res;
  const ref = ctx.req.headers.get('referer') || '';
  let back = ctx.nativeBody?.next || '/';
  try {
    const u = new URL(ref);
    if (u.host === new URL(ctx.env.BASE_URL || 'https://localhost').host) back = u.pathname + u.search;
  } catch {}
  if (back === '/' || !back.startsWith('/') || back.startsWith('//')) {
    const pn = ctx.url.pathname;
    back = pn.startsWith('/admin/') ? '/admin/reports' : pn.startsWith('/manage/') ? '/manage/reports' : '/';
  }
  let msg = '', notLogged = false;
  try {
    if (res && typeof res.clone === 'function' && (res.headers.get('content-type') || '').includes('json')) {
      const j = JSON.parse(await res.clone().text().catch(() => '{}'));
      msg = j.ok ? '' : (j.message || j.error || '操作未完成');
      notLogged = j.error === 'login_required';
      if (j.ok && j.url && String(j.url).startsWith('/') && !String(j.url).startsWith('//')) back = String(j.url);
    }
  } catch {}
  if (notLogged) back = '/login?next=' + encodeURIComponent(back);
  console.error('[prism:native] finish', ctx.url.pathname, res?.status, msg || 'ok', '->', back);
  return ctx.redirect(notLogged ? back : back + (msg ? (back.includes('?') ? '&' : '?') + 'msg=' + encodeURIComponent(msg) : ''));
}
