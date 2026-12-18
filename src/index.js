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
    const g = level === 'admin' ? requireAdmin(ctx) : requireLogin(ctx);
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
r.get('/skins/:slug', pages.skinsDetail);
r.get('/d/mod/:fileId', api.downloadMod);
r.get('/d/cf/:modId/:fileId', api.curseforgeDownload);
r.get('/d/skin/:id', api.downloadSkin);

r.get('/api/notifications', auth.listNotifications);
r.get('/api/me', api.apiMe);
r.get('/api/buckets', api.apiBuckets);
r.get('/api/mods/search', api.modSearchApi);
r.get('/api/mods/categories', api.categoriesApi);
r.get('/api/skins/search', api.skinSearchApi);
r.get('/api/external/:source/:id', api.externalApi);
r.get('/api/littleskin/:type/:value', api.littleskinApi);
r.get('/tex/:kind/:ref', api.textureProxy);
r.get('/api/yggdrasil', api.yggdrasilMeta);
r.post('/api/uploads/presign', api.presign);
r.post('/api/forum/posts', api.createPost);
r.post('/api/forum/comments', api.createComment);
r.post('/api/auth/code', auth.requestCode);
r.post('/api/auth/register', auth.register);
r.post('/api/auth/login', auth.login);
r.post('/api/auth/reset', auth.resetPassword);
r.post('/api/me/profile', auth.updateProfile);
r.post('/api/mail/read', auth.readMail);
r.post('/api/appearance/save', appearance.saveAppearance);
r.post('/api/appearance/palette', appearance.setPalette);
r.post('/api/appearance/title', appearance.setTitle);
r.post('/api/appearance/egg', appearance.unlockEgg);
r.post('/api/mods', api.createMod);
r.post('/api/mods/:id/files', api.addModFile);
r.post('/api/forum/posts/:id/edit', api.updatePost);
r.post('/api/forum/posts/:id/delete', api.deletePost);
r.post('/api/mods/:id/edit', api.updateMod);
r.post('/api/mods/:id/delete', api.deleteMod);
r.post('/api/skins', api.createSkin);
r.post('/api/external/import', api.importExternal);

r.get('/textures/:hash', api.compatTexture);
r.get('/raw/:id.png', api.compatRaw);
r.get('/skin/:name.png', api.compatSkin);
r.get('/cape/:name.png', api.compatCape);
r.get('/csl/:name.json', api.compatCsl);

r.get('/manage', guard(moderation.managePage, 'admin'));
r.get('/manage/:section', guard(moderation.managePage, 'admin'));
r.post('/api/reports', moderation.createReport);
r.post('/api/reports/:id/handle', moderation.handleReport);
r.post('/api/admin/notify-push', moderation.notifyPush);
r.get('/admin', guard(admin.adminPage, 'admin'));
r.get('/admin/:section', guard(admin.adminPage, 'admin'));
r.post('/admin/action/:name', admin.adminAction);

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const ctx = createCtx(req, env, url);
    try {
      await loadSession(ctx);
      ctx.database.configure(await ctx.database.controlMode());
      ctx.settings = await siteSettings(ctx);
      let res = await r.handle(ctx);
      if (res === null) res = ctx.url.pathname.startsWith('/api/')
        ? ctx.json({ ok: false, error: 'not_found' }, 404)
        : await pages.notFound(ctx);
      if (ctx.url.pathname.startsWith('/api/')) res = apiNormalize(ctx, res);
      if (typeof res === 'string') res = ctx.html(res, ctx.status || 200);
      return finalize(res, ctx);
    } catch (e) {
      const page = await pages.errorPage(ctx, e);
      return finalize(typeof page === 'string' ? ctx.html(page, 500) : page, ctx);
    }
  },
};

function apiNormalize(ctx, res) {
  if (typeof res === 'string') return ctx.json({ ok: false, error: 'forbidden' }, 403);
  const loc = res?.headers?.get?.('location') || '';
  if (loc.includes('/login')) return ctx.json({ ok: false, error: 'login_required' }, 401);
  const ct = res?.headers?.get?.('content-type') || '';
  if (!ct.includes('json')) return ctx.json({ ok: false, error: 'forbidden' }, 403);
  return res;
}
