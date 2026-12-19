import { readBody, esc, nowSec, timeAgo } from './core.js';
import { csrfToken, loadSession } from './oauth.js';
import { isOwner } from './oauth.js';
import { audit, writeSetting } from './db.js';
import { layout, badge, empty, sectionHead } from './ui.js';

function page(ctx, o) { return layout(ctx, { ...o, settings: ctx.settings || {} }); }

export const PALETTES = [
  { slug: 'ink', name: '墨蓝', desc: '深空蓝紫 · 默认', sw: 'linear-gradient(120deg,#8b7cff,#2ad4ee)' },
  { slug: 'sakura', name: '樱粉', desc: '淡红粒子 · 紫红粉渐变', sw: 'linear-gradient(120deg,#b06cff,#ff7ab8,#ffb3d1)' },
  { slug: 'stone', name: '石青', desc: '青碧薄雾 · 冷石渐变', sw: 'linear-gradient(120deg,#2f8f9d,#8fd8c8)' },
  { slug: 'peach', name: '桃红', desc: '暖桃光晕 · 珊瑚渐变', sw: 'linear-gradient(120deg,#ff6b8b,#ff9e7d)' },
];

export const TITLES = {
  member: { name: '普通用户' },
  explorer: { name: '社区探索者' },
  admin: { name: '管理员' },
  owner: { name: '站长' },
};

const TITLE_SVG = {
  member: '<circle cx="12" cy="8" r="4"/><path d="M4 20c0-4 4-6 8-6s8 2 8 6"/>',
  explorer: '<circle cx="12" cy="12" r="9"/><path d="M15 9l-2 5-4 2 2-5 4-2z"/>',
  admin: '<path d="M12 3l7 3v6c0 4-3 7-7 9-4-2-7-5-7-9V6l7-3z"/><path d="M9 12l2 2 4-4"/>',
  owner: '<path d="M3 7l4 4 5-7 5 7 4-4-2 11H5L3 7z"/>',
};

export function titleIcon(slug) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${TITLE_SVG[slug] || TITLE_SVG.member}</svg>`;
}

export function paletteOf(v) {
  return PALETTES.some(p => p.slug === v) ? v : 'ink';
}

export function titleOf(row) {
  const t = String(row?.active_title || '');
  if (t && TITLES[t]) return t;
  if (Number(row?.id) === 1 || row?.role === 'owner') return 'owner';
  if (row?.role === 'admin') return 'admin';
  return 'member';
}

export function titleHtml(row, uid) {
  if (!row) return '';
  const t = titleOf(row);
  return `<span class="utitle t-${t}" data-uid="${Number(uid ?? row.id ?? 0)}">${titleIcon(t)}${esc(TITLES[t].name)}</span>`;
}

export async function unlockedTitles(ctx, uid, role, isFirst = false) {
  const rows = await ctx.database.all('SELECT t.slug,t.name,t.sort FROM user_titles ut JOIN titles t ON t.slug=ut.title_slug WHERE ut.user_id=?', [uid]);
  const set = new Set(rows.map(x => x.slug));
  set.add('member');
  if (isFirst || Number(uid) === 1 || role === 'owner') { set.add('owner'); set.add('admin'); }
  if (role === 'admin') set.add('admin');
  return [...set].map(slug => ({ slug, ...TITLES[slug] })).filter(x => x.name).sort((a, b) => Object.keys(TITLES).indexOf(a.slug) - Object.keys(TITLES).indexOf(b.slug));
}

export async function appearancePage(ctx) {
  if (!ctx.user) return ctx.redirect('/login?next=/appearance');
  const u = ctx.user;
  const cur = paletteOf(u.palette);
  const titles = await unlockedTitles(ctx, u.id, u.role, Number(u.id) === 1);
  const active = titleOf(u);
  const cards = PALETTES.map(p => `<button class="palcard ${p.slug === cur ? 'on' : ''}" type="button" data-palette="${p.slug}" aria-pressed="${p.slug === cur}"><span class="palsw" style="background:${p.sw}"></span><b>${esc(p.name)}</b>${p.slug === cur ? '<span class="chip b">当前</span>' : ''}</button>`).join('');
  const tlist = titles.map(t => `<button class="tcard ${t.slug === active ? 'on' : ''}" type="button" data-title="${t.slug}" aria-pressed="${t.slug === active}">${titleHtml({ active_title: t.slug }, u.id)}${t.slug === active ? '<span class="chip b">使用中</span>' : ''}</button>`).join('');
  const body = `<form data-appearance-form><input type="hidden" name="_csrf" value="${esc(await csrfToken(ctx))}">
<h1 style="margin-top:0">个性化</h1>
${sectionHead('主题')}<div class="palgrid">${cards}</div>
${sectionHead('个性化头衔')}<div class="tgrid">${tlist}</div>
<div class="savebar"><span class="tiny muted" data-save-state>未修改</span><button class="btn btn-primary" type="button" data-appearance-save>保存设置</button></div>
</form>`;
  return await page(ctx, { title: '个性化', crumb: '个性化', activePath: '/appearance', body });
}

async function gate(ctx) {
  if (!ctx.user) await loadSession(ctx);
  if (!ctx.user) return ctx.json({ ok: false, error: 'login_required' }, 401);
  return null;
}

export async function saveAppearance(ctx) {
  const b = await readBody(ctx);
  const g = await gate(ctx);
  if (g) return g;
  const palette = paletteOf(b.palette);
  const list = await unlockedTitles(ctx, ctx.user.id, ctx.user.role, Number(ctx.user.id) === 1);
  const title = String(b.title || '');
  if (!list.some(t => t.slug === title)) return ctx.json({ ok: false, error: 'title_locked' }, 403);
  await ctx.database.run('UPDATE users SET palette=?, active_title=? WHERE id=?', [palette, title, ctx.user.id]);
  ctx.user.palette = palette;
  ctx.user.active_title = title;
  await audit(ctx, 'appearance:save', `${palette}/${title}`);
  return ctx.json({ ok: true, palette, title, name: TITLES[title].name, badge: titleHtml({ active_title: title }, ctx.user.id) });
}

export async function setPalette(ctx) {
  const b = await readBody(ctx);
  const g = await gate(ctx);
  if (g) return g;
  const v = paletteOf(b.palette);
  await ctx.database.run('UPDATE users SET palette=? WHERE id=?', [v, ctx.user.id]);
  return ctx.json({ ok: true, palette: v });
}

export async function setTitle(ctx) {
  const b = await readBody(ctx);
  const g = await gate(ctx);
  if (g) return g;
  const v = String(b.title || '');
  const list = await unlockedTitles(ctx, ctx.user.id, ctx.user.role, Number(ctx.user.id) === 1);
  if (!list.some(t => t.slug === v)) return ctx.json({ ok: false, error: 'title_locked' }, 403);
  await ctx.database.run('UPDATE users SET active_title=? WHERE id=?', [v, ctx.user.id]);
  ctx.user.active_title = v;
  await audit(ctx, 'title:switch', v);
  return ctx.json({ ok: true, title: v, name: TITLES[v].name });
}

export async function unlockEgg(ctx) {
  const g = await gate(ctx);
  if (g) return g;
  await ctx.database.run('DELETE FROM settings WHERE key=?', [`egg_clicks_${ctx.user.id}`]);
  await ctx.database.run('INSERT OR IGNORE INTO user_titles(user_id,title_slug) VALUES(?,?)', [ctx.user.id, 'explorer']);
  await audit(ctx, 'title:egg', 'explorer');
  return ctx.json({ ok: true, unlocked: true, title: 'explorer', name: TITLES.explorer.name });
}

export async function deleteMail(ctx) {
  const b = await readBody(ctx);
  const g = await gate(ctx);
  if (g) return g;
  const ids = Array.isArray(b.ids) ? b.ids.map(Number).filter(x => Number.isInteger(x) && x > 0).slice(0, 100) : [];
  if (b.all) {
    await ctx.database.run('DELETE FROM notifications WHERE user_id=?', [ctx.user.id]);
    await audit(ctx, 'mail:clear', 'all');
    return ctx.json({ ok: true, deleted: 'all' });
  }
  if (!ids.length) return ctx.json({ ok: false, error: 'missing_fields' }, 400);
  await ctx.database.run(`DELETE FROM notifications WHERE user_id=? AND id IN (${ids.map(() => '?').join(',')})`, [ctx.user.id, ...ids]);
  await audit(ctx, 'mail:delete', ids.join(','));
  return ctx.json({ ok: true, deleted: ids.length });
}

function whitelist(ctx) {
  const s = String(ctx.settings?.link_whitelist || '');
  const hosts = s.split(/[\s,]+/).map(x => x.trim().toLowerCase()).filter(Boolean);
  try { hosts.push(new URL(ctx.env.BASE_URL || 'https://localhost').hostname.toLowerCase()); } catch { }
  return hosts;
}

function allowed(host, hosts) {
  const h = String(host || '').toLowerCase();
  return hosts.some(w => h === w || h.endsWith(`.${w}`));
}

export function whitelistText(ctx) {
  return whitelist(ctx).join(',');
}

export async function goPage(ctx) {
  const u = String(ctx.query.get('u') || '');
  let host = '';
  try { host = new URL(u).hostname; } catch { return ctx.redirect('/'); }
  if (allowed(host, whitelist(ctx)) || ctx.query.get('confirm') === '1') return ctx.redirect(u, 302);
  const body = `<div class="panel" style="max-width:620px;margin:30px auto">
<h2 style="margin-top:0">站外链接提示</h2>
<p class="muted small">该链接非本站链接，请注意您的隐私安全，确认前往吗？</p>
<div class="notice mono" style="word-break:break-all">${esc(u)}</div>
<div class="row" style="margin-top:18px"><a class="btn" href="/">留在本站</a><button class="btn" data-copy="${esc(u)}">复制链接</button><a class="btn btn-primary" data-no-spa href="/go?u=${encodeURIComponent(u)}&confirm=1" rel="noopener">继续前往</a></div></div>`;
  return await page(ctx, { title: '站外链接提示', crumb: '跳转提示', body });
}

export async function mailPage(ctx) {
  if (!ctx.user) return ctx.redirect('/login?next=/mail');
  const rows = await ctx.database.all('SELECT * FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 100', [ctx.user.id]);
  const body = `<h1 style="margin-top:0">站内邮件</h1>
<div class="row mailtools" style="margin-bottom:14px;flex-wrap:wrap;gap:8px"><label class="btn btn-sm" style="cursor:pointer"><input type="checkbox" data-mail-check-all style="margin-right:6px;vertical-align:middle">全选</label><button class="btn btn-sm" type="button" data-mail-read data-id="0">全部标为已读</button><button class="btn btn-sm btn-danger" type="button" data-mail-del>删除选中</button><button class="btn btn-sm btn-danger" type="button" data-mail-clear>一键清除</button></div>
<div class="list" data-mail-list>${rows.length ? rows.map(n => `<div class="item mailitem ${n.read_at ? 'read' : ''}"><label class="mailcheck" style="display:flex;align-items:center;margin-right:10px;cursor:pointer"><input type="checkbox" data-mail-check value="${n.id}"></label><div class="body"><h3>${esc(n.title)}${n.read_at ? '' : '<span class="chip b">未读</span>'}</h3><p style="white-space:pre-wrap;white-space:normal;overflow:visible">${esc(n.body)}</p><div class="tiny muted" style="margin-top:6px">${timeAgo(n.created_at)}</div></div>${n.read_at ? '' : `<button class="btn btn-sm" type="button" data-mail-read data-id="${n.id}">已读</button>`}</div>`).join('') : empty('暂无邮件')}</div>`;
  return await page(ctx, { title: '站内邮件', crumb: '站内邮件', body });
}

export async function unreadCount(ctx, uid) {
  const r = await ctx.database.get('SELECT COUNT(*) AS n FROM notifications WHERE user_id=? AND read_at IS NULL', [uid]);
  return Number(r?.n || 0);
}
