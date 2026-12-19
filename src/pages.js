import { esc, md, timeAgo, fmtSize, jparse } from './core.js';
import { categories } from './db.js';
import { layout, badge, empty, sectionHead, pageNav, groupNav, sortBar, field, statCard } from './ui.js';
import { buckets } from './s3.js';
import { aggregateSearch, modCategories, skinSearch, forumList } from './search.js';
import { modrinthProject, modrinthVersions, curseforgeMod, curseforgeFiles, littleskinUrl, littleskinFeatured } from './external.js';
import { lsStore, lsFallback, lsSeed } from './lsmeta.js';
import { loginErrorText, isAdmin, isOwner } from './oauth.js';
import { titleHtml } from './appearance.js';
import { authForms } from './auth.js';
import { banHint } from './moderation.js';
import { csrfToken } from './oauth.js';

function cut(s, n) {
  const t = String(s || '').replace(/\s+/g, ' ');
  return t.length > n ? `${t.slice(0, n)}…` : t;
}
function fmtNum(n) {
  const v = Number(n || 0);
  return v >= 10000 ? `${(v / 10000).toFixed(1)}万` : String(v);
}
function srcLabel(s) {
  return { local: '本站', upload: '本站', modrinth: 'Modrinth', curseforge: 'CurseForge', littleskin: 'LittleSkin' }[s] || s;
}
function page(ctx, o) {
  return layout(ctx, { ...o, settings: ctx.settings || {} });
}

const SORTS = [['mix', '综合'], ['hot', '热度'], ['new', '最新']];

function modRow(x) {
  const href = x.source === 'local' || x.source === 'upload' ? `/mods/${encodeURIComponent(x.slug)}` : `/mods/external/${x.source}/${encodeURIComponent(x.id)}`;
  const tone = x.source === 'local' || x.source === 'upload' ? 'b' : x.source === 'modrinth' ? 'g' : 'c';
  return `<a class="modrow" href="${href}">${x.icon ? `<img class="mi" src="${esc(x.icon)}" alt="" loading="lazy">` : '<div class="mi"></div>'}<div class="mt"><b>${esc(cut(x.title, 46))}</b><span>${esc(cut(x.summary, 90))}</span></div><div class="mr">${badge(srcLabel(x.source), tone)}<span class="tiny muted">${fmtNum(x.downloads)}</span></div></a>`;
}

function excerpt(s, n) {
  const vid = /\.(mp4|webm|mov|m4v|ogv)(\?|#|$)/i, aud = /\.(mp3|ogg|wav|m4a|aac|flac|opus)(\?|#|$)/i, img = /\.(png|jpe?g|gif|webp|avif|bmp|svg)(\?|#|$)/i;
  const t = String(s || '')
    .replace(/```[\s\S]*?```/g, ' [代码] ')
    .replace(/<\s*(video|audio|img)\b[^>]*>/gi, (_, tag) => tag.toLowerCase() === 'video' ? ' [视频] ' : tag.toLowerCase() === 'audio' ? ' [音频] ' : ' [图片] ')
    .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, a, u) => vid.test(u) ? ' [视频] ' : aud.test(u) ? ' [音频] ' : ' [图片] ')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, a, u) => vid.test(u) ? ` [视频] ${a}` : aud.test(u) ? ` [音频] ${a}` : a)
    .replace(/https?:\/\/[^\s)]+/g, m => vid.test(m) ? ' [视频] ' : aud.test(m) ? ' [音频] ' : img.test(m) ? ' [图片] ' : ' [链接] ')
    .replace(/[#>*`_~()]/g, ' ')
    .replace(/\s+/g, ' ').trim();
  return cut(t || '[媒体]', n);
}

function avatarHtml(p, size = 26) {
  const name = String(p?.username || 'U').slice(0, 1).toUpperCase();
  return `<span class="avatar" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.42)}px">${p?.avatar ? `<img class="avatar" src="${esc(p.avatar)}" width="${size}" height="${size}" alt="">` : esc(name)}</span>`;
}

async function reportBox(ctx, kind, targetId) {
  if (!ctx.user) return '';
  const reasons = ['侮辱他人', '侵权', '垃圾广告', '恶意引战', '色情低俗', '诈骗或虚假信息', '其他'];
  const chips = reasons.map((r, i) => `<button class="btn btn-sm rreasonchip ${i === 0 ? 'on' : ''}" type="button" data-report-reason="${esc(r)}" aria-pressed="${i === 0}"><i class="rcheck"></i>${esc(r)}</button>`).join('');
  return `<details class="fold reportfold"><summary>举报</summary><div class="foldbody"><form method="post" action="/api/reports" data-json-form data-json-stay><input type="hidden" name="_csrf" value="${esc(await csrfToken(ctx))}">
<input type="hidden" name="kind" value="${kind}"><input type="hidden" name="target_id" value="${Number(targetId)}">
<input type="hidden" name="reason" value="${esc(reasons[0])}">
<div class="row" style="flex-wrap:wrap;gap:6px;margin-bottom:10px">${chips}</div>
<textarea name="other_reason" data-report-other hidden minlength="4" maxlength="500" placeholder="填写理由" style="width:100%;min-height:80px"></textarea>
<button class="btn btn-sm btn-danger" type="submit">提交举报</button></form></div></details>`;
}

function roleTag(p) {
  return titleHtml({ ...p, id: p.uid }, p.uid);
}

function postCard(p) {
  return `<a class="postcard" href="/forum/${p.id}"><h3>${p.pinned ? '置顶 · ' : ''}${esc(cut(p.title, 42))}</h3><p>${esc(excerpt(p.content, 76))}</p><div class="row">${avatarHtml(p)}<span class="tiny muted">${esc(p.username || '匿名')}</span>${roleTag(p)}${p.cat_name ? badge(p.cat_name) : ''}<span class="tiny muted posttime">${timeAgo(p.created_at)} · ${p.views || 0} 浏览</span></div></a>`;
}

function postItem(p) {
  return `<a class="item" href="/forum/${p.id}"><div class="body"><h3>${p.pinned ? '置顶 · ' : ''}${esc(p.title)}</h3><p>${esc(excerpt(p.content, 110))}</p></div><div style="text-align:right;min-width:110px"><div class="tiny muted">${esc(p.username || '匿名')} ${roleTag(p)}</div><div class="tiny muted">${timeAgo(p.created_at)}</div><div class="row" style="justify-content:flex-end;margin-top:5px">${p.cat_name ? badge(p.cat_name) : ''}</div></div></a>`;
}

function skinSources(x, env) {
  const ls = env.LITTLESKIN_API_BASE || 'https://littleskin.cn';
  if (x.local && x.texture_type === 'cape') return [`/tex/local/${x.id}`, x.direct_url].filter(Boolean);
  if (x.local) return [`/tex/local/${x.id}`, x.direct_url, `/raw/${x.id}.png`].filter(Boolean);
  const t = x.tid || x.name;
  if (x.skinKind === 'cape') return [`/tex/cape/${encodeURIComponent(t)}`, `${ls}/textures/${t}`, `${ls}/cape/${t}`, `https://mcskin.littleservice.cn/textures/${t}`];
  return [`/tex/ls/${encodeURIComponent(t)}`, `${ls}/raw/${t}.png`, `${ls}/textures/${t}`, `https://mcskin.littleservice.cn/raw/${t}.png`];
}

function skinStill(x, env) {
  if (x.local && x.texture_type === 'cape') return '';
  if (x.local) return x.direct_url || `/tex/local/${x.id}`;
  const t = x.tid || x.name;
  return `/tex/preview/${encodeURIComponent(t)}`;
}

function skinCard(x, env) {
  const href = `/skins/${encodeURIComponent(x.slug)}`;
  const dl = `/d/skin/${x.id}`;
  const direct = x.direct_url || '';
  const srcs = skinSources(x, env);
  const cape = x.texture_type === 'cape';
  const kind = cape ? 'cape' : 'skin';
  const back = cape && x.elytra ? 'elytra' : 'cape';
  const still = cape ? '' : `<img class="skin3dimg" src="${esc(skinStill(x, env))}" alt="3D 预览" loading="lazy">`;
  const msg = cape ? '<span class="skin3dmsg">3D 加载中…</span>' : '';
  const tag = cape ? (x.elytra ? '鞘翅披风' : '披风') : (x.variant === 'slim' ? '纤细' : '经典');
  return `<div class="card skincard"><a href="${href}" class="skin3d" data-skin-kind="${kind}" data-back-equipment="${back}" data-srcs="${esc(JSON.stringify(srcs))}">${still}${msg}<span class="skin3dbadge">3D</span></a><h3>${esc(cut(x.title, 22))}</h3><div class="row">${badge(tag, 'b')}${x.cat_name ? badge(x.cat_name) : ''}</div><div class="row" style="margin-top:11px"><a class="btn btn-sm btn-primary" data-no-spa href="${esc(dl)}">下载</a><button class="btn btn-sm" data-copy="${esc(direct)}">直链</button></div></div>`;
}

export async function home(ctx) {
  const sort = ['mix', 'hot', 'new'].includes(ctx.query.get('sort')) ? ctx.query.get('sort') : 'mix';
  const cat = ctx.query.get('category') || '';
  const q = ctx.query.get('q') || '';
  const cats = await categories(ctx, 'forum');
  const w = ["p.status='published'"], b = [];
  if (q) { w.push('(p.title LIKE ? OR p.content LIKE ?)'); b.push(`%${q}%`, `%${q}%`); }
  if (cat) { w.push('(c.slug=? OR c.name=?)'); b.push(cat, cat); }
  const where = w.join(' AND ');
  const c = await ctx.database.get(`SELECT COUNT(*) AS n FROM posts p LEFT JOIN categories c ON c.id=p.category_id WHERE ${where}`, b);
  const total = Number(c?.n || 0);
  const size = 30;
  const nGroups = Math.max(1, Math.ceil(total / size));
  const group = Math.min(nGroups, Math.max(1, Number(ctx.query.get('group') || 1)));
  const order = { hot: 'p.views DESC, p.created_at DESC', new: 'p.created_at DESC', mix: 'p.pinned DESC, (p.views * 2 + p.id) DESC' }[sort];
  const rows = await ctx.database.all(
    `SELECT p.*,c.name AS cat_name FROM posts p LEFT JOIN categories c ON c.id=p.category_id WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?`,
    [...b, size, (group - 1) * size]
  );
  const s = ctx.settings || {};
  const base = `/?${new URLSearchParams({ sort, ...(cat ? { category: cat } : {}), ...(q ? { q } : {}) }).toString()}`;
  const tabs = `<a href="/" class="${!cat ? 'on' : ''}">全部</a>` + cats.map(x => `<a href="/?category=${encodeURIComponent(x.slug)}" class="${cat === x.slug ? 'on' : ''}">${esc(x.name)}</a>`).join('');
  const body = `<div class="between" style="margin-bottom:14px"><div><h1 style="margin:0;font-size:23px">${esc(s.site_name || 'xfan mc')}</h1><div class="muted small">${esc(s.site_tagline || '')} · 共 ${total} 篇帖子</div></div><a class="btn btn-primary btn-sm" href="/forum/new">发帖</a></div>
${s.announcement ? `<div class="notice">${esc(s.announcement)}</div>` : ''}
${searchBar('/', q, '搜索帖子…', { sort, category: cat })}
<div class="tabs">${tabs}</div>
${sortBar(base, sort, SORTS)}
<div class="grid g4">${rows.length ? rows.map(postCard).join('') : empty('还没有帖子，去发第一篇吧')}</div>
${groupNav(base, group, nGroups)}`;
  return await page(ctx, { title: `${s.site_name || 'xfan mc'} · 帖子`, crumb: '帖子', activePath: '/', body });
}

export async function loginPage(ctx) {
  const err = loginErrorText(ctx.query.get('error'));
  const next = encodeURIComponent(ctx.query.get('next') || '/');
  const body = `<div class="panel" style="max-width:520px;margin:20px auto"><h2 style="margin-top:0">登录</h2>${err ? `<div class="notice">${err}</div>` : ''}${authForms(ctx, 'login')}<div class="row" style="margin-top:10px;justify-content:flex-end"><a class="btn btn-sm btn-ghost" href="/forgot">忘记密码</a></div><div style="margin-top:14px"><a class="btn oauthbtn oauth-a" data-no-spa href="/auth/login/authlogin?next=${next}">Auth Login</a><a class="btn oauthbtn oauth-l" data-no-spa href="/auth/login/littleskin?next=${next}">LittleSkin</a></div></div>`;
  return await page(ctx, { title: '登录', crumb: '登录', body });
}

export async function registerPage(ctx) {
  const body = `<div class="panel" style="max-width:520px;margin:20px auto"><h2 style="margin-top:0">注册</h2>${authForms(ctx, 'register')}</div>`;
  return await page(ctx, { title: '注册', crumb: '注册', body });
}

export async function forgotPage(ctx) {
  const body = `<div class="panel" style="max-width:520px;margin:20px auto"><h2 style="margin-top:0">忘记密码</h2><form method="post" class="authform" action="/api/auth/reset" data-json-form><input type="hidden" name="_csrf" value="${esc(await csrfToken(ctx))}">
<input type="hidden" name="_csrf" value="${esc(await csrfToken(ctx))}">
${field({ label: '用户名或邮箱', name: 'account', required: true })}
<div class="field"><label>邮箱验证码</label><div class="row" style="gap:8px;flex-wrap:nowrap"><input name="code" required inputmode="numeric" maxlength="6" style="flex:1;min-width:0"><button class="btn btn-sm" type="button" data-send-code="reset">获取验证码</button></div></div>
${field({ label: '新密码', name: 'password', type: 'password', required: true })}
${field({ label: '确认密码', name: 'confirm', type: 'password', required: true })}
<button class="btn btn-primary" type="submit" style="width:100%;margin-top:6px">重置密码</button></form></div>`;
  return await page(ctx, { title: '忘记密码', crumb: '忘记密码', body });
}

export async function mePage(ctx) {
  const u = ctx.user;
  const [posts, mods, skins] = await Promise.all([
    ctx.database.all('SELECT * FROM posts WHERE user_id=? ORDER BY created_at DESC LIMIT 10', [u.id]),
    ctx.database.all('SELECT * FROM mods WHERE user_id=? ORDER BY created_at DESC LIMIT 10', [u.id]),
    ctx.database.all('SELECT * FROM skins WHERE user_id=? ORDER BY created_at DESC LIMIT 10', [u.id]),
  ]);
  const role = isOwner(ctx) ? '站长' : u.role === 'admin' ? '管理员' : '成员';
  const body = `<div class="row" style="margin-bottom:22px"><span class="avatar" style="width:58px;height:58px;font-size:22px">${u.avatar ? `<img class="avatar" src="${esc(u.avatar)}" width="58" height="58" alt="">` : esc(String(u.username).slice(0, 1).toUpperCase())}</span><div><h2 style="margin:0">${esc(u.username)} ${titleHtml(u, u.id)}</h2><div class="muted small">${esc(u.email || '')} · ${srcLabel(u.provider)} · ${esc(role)} · 加入于 ${timeAgo(u.created_at)}</div></div></div>
<div class="row" style="margin-bottom:20px">${isOwner(ctx) ? '<a class="btn btn-sm btn-ghost" href="/admin">后台</a>' : ''}<form method="post" action="/auth/logout" style="margin:0"><button class="btn btn-sm btn-ghost" data-no-spa type="submit">退出登录</button></form></div>
<details class="fold avatarfold"><summary>更换头像</summary><div class="foldbody"><div class="field" data-upload="avatar"><label>头像图片（最大 3MB）</label><div class="grid g2"><select name="bucket_id">${(await bucketOptions(ctx, 'mod'))[0].map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select><input type="file" accept="image/png,image/jpeg,image/webp,image/gif"></div><div class="hint" data-upload-status></div><div class="progress"><i></i></div></div></div></details>
<details class="fold profilefold"><summary>修改个人资料</summary><div class="foldbody"><form method="post" action="/api/me/profile" data-json-form><input type="hidden" name="_csrf" value="${esc(await csrfToken(ctx))}">
<div class="field"><label>用户名</label><input name="username" value="${esc(u.username)}" ${u.provider !== 'local' ? 'disabled' : ''}></div>
${u.provider === 'local' ? `<div class="grid g2"><div class="field"><label>当前密码</label><input type="password" name="current_password" autocomplete="current-password"></div><div class="field"><label>新密码</label><input type="password" name="password" autocomplete="new-password"></div><div class="field"><label>确认密码</label><input type="password" name="confirm" autocomplete="new-password"></div></div>` : ''}
<div class="field"><label>新邮箱</label><div class="row" style="gap:8px;flex-wrap:nowrap"><input type="email" name="email" value="${esc(u.email || '')}" style="flex:1;min-width:0"><button class="btn btn-sm" type="button" data-send-code="email">获取验证码</button></div></div>
<div class="field"><label>邮箱验证码</label><input name="code" inputmode="numeric" maxlength="6"></div>
<button class="btn btn-primary btn-sm" type="submit">保存</button></form></div></details>
${sectionHead('我的帖子')}<div class="list">${posts.length ? posts.map(p => `<a class="item" href="/forum/${p.id}"><div class="body"><h3>${esc(p.title)}</h3><p>${esc(excerpt(p.content, 90))}</p></div><span class="tiny muted">${timeAgo(p.created_at)}</span></a>`).join('') : empty('还没有发帖')}</div>
${sectionHead('我的模组')}<div class="list">${mods.length ? mods.map(m => `<a class="item" href="/mods/${encodeURIComponent(m.slug)}"><div class="body"><h3>${esc(m.title)}</h3><p>${esc(cut(m.summary, 90))}</p></div><span class="chip ${m.status === 'approved' ? 'g' : 'w'}">${esc(m.status)}</span></a>`).join('') : empty('还没有发布模组')}</div>
${sectionHead('我的皮肤')}<div class="list">${skins.length ? skins.map(x => `<a class="item" href="/skins/${encodeURIComponent(x.slug)}"><div class="body"><h3>${esc(x.title)}</h3><p>${esc(cut(x.description, 90))}</p></div><span class="chip ${x.status === 'approved' ? 'g' : 'w'}">${esc(x.status)}</span></a>`).join('') : empty('还没有发布皮肤')}</div>`;
  return await page(ctx, { title: '个人中心', crumb: '个人中心', activePath: '/me', body });
}

export async function forumIndex(ctx) {
  const cats = await categories(ctx, 'forum');
  const o = { q: ctx.query.get('q') || '', category: ctx.query.get('category') || '', page: ctx.query.get('page') || 1, limit: 20 };
  const r = await forumList(ctx, o);
  const tabs = `<a href="/forum" class="${!o.category ? 'on' : ''}">全部</a>` + cats.map(c => `<a href="/forum?category=${encodeURIComponent(c.slug)}" class="${o.category === c.slug ? 'on' : ''}">${esc(c.name)}</a>`).join('');
  const body = `<div class="between" style="margin-bottom:16px"><div><h1 style="margin:0">社区论坛</h1><div class="muted small">${r.total} 个讨论</div></div><a class="btn btn-primary" href="/forum/new">发布帖子</a></div>
<div class="tabs">${tabs}</div>
<form class="filters" method="get" action="/forum" style="grid-template-columns:1fr auto" data-spa-form><input name="q" value="${esc(o.q)}" placeholder="搜索帖子…"><button class="btn" type="submit">搜索</button></form>
<div class="list">${r.items.length ? r.items.map(postItem).join('') : empty('没有找到帖子')}</div>${pageNav('/forum' + (o.q || o.category ? '?' + new URLSearchParams({ q: o.q, category: o.category }).toString() : ''), r)}`;
  return await page(ctx, { title: '帖子', crumb: '帖子', activePath: '/forum', body });
}

export async function forumNew(ctx) {
  const cats = await categories(ctx, 'forum');
  const body = `<div style="max-width:820px"><h1>发布帖子</h1>${banHint(ctx)}<form method="post" class="panel" action="/api/forum/posts" data-json-form><input type="hidden" name="_csrf" value="${esc(await csrfToken(ctx))}">
${field({ label: '标题', name: 'title', required: true, placeholder: '一句话说清主题' })}
${field({ label: '板块', name: 'category_id', options: [['', '未分类'], ...cats.map(c => [c.id, c.name])] })}
${field({ label: '正文', name: 'content', textarea: true, required: true })}
<details class="fold mediabox"><summary>插入</summary><div class="foldbody" data-media-box>
<div class="row" style="margin-bottom:10px;gap:8px;flex-wrap:nowrap"><input class="mediaurl" data-media-url placeholder="直链" style="flex:1;min-width:0"><input class="mediaattrs" data-media-attrs placeholder="属性" style="flex:1;min-width:0"></div>
<div class="row" style="flex-wrap:wrap;gap:6px"><button class="btn btn-sm" type="button" data-media-insert="image">图片</button><button class="btn btn-sm" type="button" data-media-insert="video">视频</button><button class="btn btn-sm" type="button" data-media-insert="audio">音频</button><button class="btn btn-sm" type="button" data-media-insert="code">代码</button></div>
</div></details>
<button class="btn btn-primary" type="submit">发布</button></form></div>`;
  return await page(ctx, { title: '发帖', crumb: '帖子', activePath: '/forum', body });
}

export async function forumDetail(ctx) {
  const id = Number(ctx.params.id);
  const p = await ctx.database.get('SELECT p.*,c.name AS cat_name FROM posts p LEFT JOIN categories c ON c.id=p.category_id WHERE p.id=?', [id]);
  if (!p) return await notFound(ctx);
  if (p.status === 'pending' && !isAdmin(ctx) && ctx.user?.id !== p.user_id) return await notFound(ctx);
  await ctx.database.run('UPDATE posts SET views=views+1 WHERE id=?', [id]);
  const cs = await ctx.database.all('SELECT c.* FROM comments c WHERE c.post_id=? AND c.status=? ORDER BY c.created_at ASC', [id, 'published']);
  const mine = !!ctx.user && (ctx.user.id === p.user_id || isAdmin(ctx));
  const replyBtn = ctx.user && !p.locked ? `<button class="btn btn-sm btn-primary" type="button" data-reply-open>写下回复</button>` : '';
  const replyForm = ctx.user && !p.locked ? `<div class="replybox" data-reply-box hidden><form method="post" class="panel" action="/api/forum/comments" data-json-form><input type="hidden" name="_csrf" value="${esc(await csrfToken(ctx))}"><input type="hidden" name="post_id" value="${p.id}">${field({ label: '写下回复', name: 'content', textarea: true, required: true })}<button class="btn btn-primary btn-sm" type="submit">回复</button></form></div>` : '';
  const ownerActions = mine ? `<div class="row" style="margin-top:14px"><a class="btn btn-sm" href="/forum/${p.id}/edit">编辑帖子</a><form method="post" action="/api/forum/posts/${p.id}/delete" data-json-form data-confirm="确定删除这篇帖子？"><input type="hidden" name="_csrf" value="${esc(await csrfToken(ctx))}"><button class="btn btn-sm btn-danger" type="submit">删除帖子</button></form></div>` : '';
  const reportHtml = await reportBox(ctx, 'post', p.id);
  const body = `<div class="split"><div>
<div class="panel"><div class="between" style="margin-bottom:12px"><div class="row">${p.cat_name ? badge(p.cat_name, 'b') : ''}${avatarHtml(p, 28)}<span class="tiny muted">${esc(p.username || '匿名')}</span>${roleTag(p)}</div><span class="tiny muted">${timeAgo(p.created_at)} · ${p.views} 浏览</span></div><h1 style="margin:0 0 18px">${esc(p.title)}</h1><div class="mdcontent">${md(p.content)}</div></div>
${sectionHead(`${cs.length} 条回复`, '', replyBtn)}
<div class="list">${cs.length ? cs.map(c => `<div class="item">${avatarHtml(c, 34)}<div class="body"><div class="tiny muted row">${esc(c.username || '匿名')} ${roleTag(c)} <span style="margin-left:auto">${timeAgo(c.created_at)}</span></div><div style="margin-top:5px">${md(c.content)}</div></div></div>`).join('') : empty('还没有回复')}</div>
${banHint(ctx)}${replyForm}${p.locked ? '<div class="notice" style="margin-top:18px">该帖已锁定</div>' : ''}</div><aside class="sidebox">${reportHtml}<div class="muted small">帖子信息</div><div class="row" style="margin-top:10px">${badge(p.status === 'published' ? '正常' : p.status, p.status === 'published' ? 'g' : 'w')}${p.pinned ? badge('置顶', 'c') : ''}${p.locked ? badge('锁定', 'r') : ''}</div><div class="hint mono">${new Date(p.created_at * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC</div><div class="row" style="margin-top:14px"><a class="btn btn-sm" href="/forum">返回列表</a></div>${ownerActions}</aside></div>`;
  return await page(ctx, { title: p.title, crumb: '帖子', activePath: '/forum', body });
}

export async function forumEdit(ctx) {
  const id = Number(ctx.params.id);
  const p = await ctx.database.get('SELECT * FROM posts WHERE id=?', [id]);
  if (!p) return await notFound(ctx);
  if (p.user_id !== ctx.user?.id && !isAdmin(ctx)) return await notFound(ctx);
  const cats = await categories(ctx, 'forum');
  const body = `<div style="max-width:820px"><h1>编辑帖子</h1><form method="post" class="panel" action="/api/forum/posts/${p.id}/edit" data-json-form><input type="hidden" name="_csrf" value="${esc(await csrfToken(ctx))}">
${field({ label: '标题', name: 'title', required: true, value: p.title })}
${field({ label: '板块', name: 'category_id', options: [['', '未分类'], ...cats.map(c => [c.id, c.name])], value: p.category_id || '' })}
${field({ label: '正文（支持 Markdown）', name: 'content', textarea: true, required: true, value: p.content })}
<div class="row"><button class="btn btn-primary" type="submit">保存修改</button><a class="btn btn-sm" href="/forum/${p.id}">取消</a></div></form></div>`;
  return await page(ctx, { title: '编辑帖子', crumb: '帖子', activePath: '/forum', body });
}

export async function modEdit(ctx) {
  const m = await ctx.database.get('SELECT * FROM mods WHERE slug=?', [ctx.params.slug]);
  if (!m) return await notFound(ctx);
  if (m.user_id !== ctx.user?.id && !isAdmin(ctx)) return await notFound(ctx);
  const cats = await categories(ctx, 'mod');
  const body = `<div style="max-width:880px"><h1>编辑模组</h1><form method="post" class="panel" action="/api/mods/${m.id}/edit" data-json-form><input type="hidden" name="_csrf" value="${esc(await csrfToken(ctx))}">
${field({ label: '名称', name: 'title', required: true, value: m.title })}
${field({ label: '简介', name: 'summary', value: m.summary })}
<div class="grid g2"><div>${field({ label: '分类', name: 'category_id', options: [['', '未分类'], ...cats.map(c => [c.id, c.name])], value: m.category_id || '' })}</div><div>${field({ label: '运行环境', name: 'environment', options: [['both', '客户端/服务器需装'], ['client', '客户端需装'], ['server', '服务器需装']], value: m.environment || 'both' })}</div></div>
<div class="grid g2"><div>${field({ label: '加载器（逗号分隔）', name: 'loaders', value: jparse(m.loaders, []).join(', ') })}</div><div>${field({ label: 'MC 版本（逗号分隔）', name: 'mc_versions', value: jparse(m.mc_versions, []).join(', ') })}</div></div>
${field({ label: '详情（Markdown）', name: 'body', textarea: true, value: m.body })}
<div class="row"><button class="btn btn-primary" type="submit">保存修改</button><a class="btn btn-sm" href="/mods/${encodeURIComponent(m.slug)}">取消</a></div></form></div>`;
  return await page(ctx, { title: '编辑模组', crumb: '模组', activePath: '/mods', body });
}

function opt(name, label, opts, cur) {
  return `<div><label>${esc(label)}</label><select name="${esc(name)}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(cur || '') ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>`;
}

function filterForm(o, meta, action, forceOpen = false) {
  const catOpts = [['', '全部分类'], ...meta.local.map(c => [c.slug, c.name])];
  const loaderOpts = [['', '全部加载器'], ...meta.loaders.map(x => [x, x])];
  const versionOpts = [['', '全部版本'], ...meta.versions.map(x => [x, x])];
  const sortOpts = [['relevance', '相关度'], ['downloads', '下载量'], ['follows', '关注数'], ['newest', '最新发布'], ['updated', '最近更新']];
  const active = ['category', 'loader', 'version'].filter(k => o[k]).length + (o.index && o.index !== 'relevance' ? 1 : 0);
  return `<details class="filterfold" ${active || forceOpen ? 'open' : ''}><summary><span class="row" style="gap:8px">筛选${active ? badge(`${active} 项条件`, 'b') : ''}</span><span class="tiny muted">${active ? '收起' : '展开设置条件'}</span></summary>
<form class="filters modfilters" method="get" action="${action}" data-spa-form><input type="hidden" name="sort" value="${esc(o.sort || 'mix')}"><input type="hidden" name="q" value="${esc(o.q || '')}">
${opt('source', '来源', [['local', '本站'], ['modrinth', 'Modrinth'], ['curseforge', 'CurseForge'], ['all', '聚合全部']], o.source)}
${opt('category', '分类', catOpts, o.category)}
${opt('loader', '加载器', loaderOpts, o.loader)}
${opt('version', 'MC 版本', versionOpts, o.version)}
${opt('index', '排序', sortOpts, o.index)}
<div><label>操作</label><button class="btn btn-primary" type="submit">筛选</button></div></form></details>`;
}

function searchBar(action, q, placeholder, hidden = {}) {
  const hs = Object.entries(hidden).filter(([, v]) => v).map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join('');
  return `<form class="searchbar" method="get" action="${esc(action)}" data-spa-form>${hs}<input name="q" value="${esc(q)}" placeholder="${esc(placeholder)}"><button class="btn btn-primary btn-sm" type="submit">搜索</button></form>`;
}

export async function modsIndex(ctx) {
  const meta = await modCategories(ctx);
  const sort = ['mix', 'hot', 'new'].includes(ctx.query.get('sort')) ? ctx.query.get('sort') : 'mix';
  const group = Math.max(1, Number(ctx.query.get('group') || 1));
  const o = {
    q: ctx.query.get('q') || '', source: ctx.query.get('source') || 'local',
    category: ctx.query.get('category') || '', loader: ctx.query.get('loader') || '',
    version: ctx.query.get('version') || '', index: ctx.query.get('index') || 'relevance',
    sort, group, limit: 50,
  };
  let auto = false;
  if (o.source === 'local' && !o.q && !o.category && !o.loader && !o.version) {
    const c = await ctx.database.get("SELECT COUNT(*) AS n FROM mods WHERE status='approved'");
    if (!Number(c?.n || 0)) { o.source = 'all'; auto = true; }
  }
  const r = await aggregateSearch(ctx, o);
  const qs = new URLSearchParams(Object.entries(o).filter(([k]) => !['page', 'limit', 'group'].includes(k)));
  const sub = auto ? `${r.total} 个结果 · 本站暂无上传，已自动展示聚合推荐` : `${r.total} 个结果 · 默认展示推荐模组`;
  const body = `<div class="between" style="margin-bottom:14px"><div><h1 style="margin:0">模组库</h1><div class="muted small">${sub}</div></div><a class="btn btn-primary btn-sm" href="/mods/publish">发布模组</a></div>
${searchBar('/mods', o.q, '搜索模组…', { sort, source: o.source, category: o.category, loader: o.loader, version: o.version, index: o.index })}
${filterForm(o, meta, '/mods', ['source', 'q', 'category', 'loader', 'version', 'index'].some(k => ctx.query.has(k)))}
${sortBar(`/mods?${qs}`, sort, SORTS)}
<div class="list">${r.items.length ? r.items.map(modRow).join('') : empty('没有找到模组，换个来源或关键词试试')}</div>${groupNav(`/mods?${qs}`, group, Math.max(1, Math.ceil(r.total / 50)))}`;
  return await page(ctx, { title: '模组', crumb: '模组', activePath: '/mods', body });
}

async function bucketOptions(ctx, kind) {
  const list = await buckets(ctx, kind);
  return [list.map(b => [b.id, `${b.label}${b.is_default ? '（默认）' : ''}`]), list.length];
}

export async function modsPublish(ctx) {
  const cats = await categories(ctx, 'mod');
  const [bo, n] = await bucketOptions(ctx, 'mod');
  const body = `<div style="max-width:880px"><div class="row" style="margin-bottom:6px">${titleHtml(ctx.user, ctx.user.id)}</div><h1>发布模组</h1>${n === 0 ? '<div class="notice">尚未配置存储桶，请联系管理员在后台添加。</div>' : ''}
<form method="post" class="panel" action="/api/mods" data-json-form><input type="hidden" name="_csrf" value="${esc(await csrfToken(ctx))}">
<div class="grid g2"><div>${field({ label: '名称', name: 'title', required: true, placeholder: '模组显示名称' })}</div><div>${field({ label: '自定义路径（可选）', name: 'slug', placeholder: '留空自动生成' })}</div></div>
${field({ label: '简介', name: 'summary', placeholder: '一句话介绍' })}
<div class="grid g2"><div>${field({ label: '分类', name: 'category_id', options: [['', '未分类'], ...cats.map(c => [c.id, c.name])] })}</div><div>${field({ label: '运行环境', name: 'environment', options: [['both', '客户端/服务器需装'], ['client', '客户端需装'], ['server', '服务器需装']] })}</div></div>
<div class="grid g3"><div>${field({ label: '版本标签', name: 'version_label', value: '1.0.0' })}</div><div>${field({ label: '加载器（逗号分隔）', name: 'loaders', placeholder: 'forge,fabric' })}</div><div>${field({ label: 'MC 版本（逗号分隔）', name: 'mc_versions', placeholder: '1.20.1,1.21' })}</div></div>
${field({ label: '详情（Markdown）', name: 'body', textarea: true, placeholder: '更新日志、使用说明、依赖…' })}
<div class="field" data-upload="mod"><label>模组文件（预签名直传）</label><div class="grid g2"><select name="bucket_id">${bo.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select><input type="file" accept=".jar,.zip,.mrpack"></div><div class="hint" data-upload-status></div><div class="progress"><i></i></div></div>
${field({ label: '或直接填写文件直链', name: 'file_url', placeholder: 'https://example.com/mod.jar', hint: '填写后无需上传文件，下载按钮将直连该地址' })}
<input type="hidden" name="object_key"><input type="hidden" name="bucket_id_hidden"><input type="hidden" name="direct_url"><input type="hidden" name="file_name"><input type="hidden" name="file_size"><input type="hidden" name="sha512">
<button class="btn btn-primary" type="submit">提交发布</button></form></div>`;
  return await page(ctx, { title: '发布模组', crumb: '模组', activePath: '/mods', body });
}

const ENV_LABEL = { both: '客户端/服务器需装', client: '客户端需装', server: '服务器需装' };

function cmpVer(a, b) {
  const x = String(a).split(/[.\-+]/).map(v => /^\d+$/.test(v) ? Number(v) : v);
  const y = String(b).split(/[.\-+]/).map(v => /^\d+$/.test(v) ? Number(v) : v);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if (x[i] === undefined) return -1;
    if (y[i] === undefined) return 1;
    if (x[i] !== y[i]) return typeof x[i] === 'number' && typeof y[i] === 'number' ? y[i] - x[i] : String(y[i]).localeCompare(String(x[i]));
  }
  return 0;
}

function normalizeFiles(rows, source, modId, projectEnv = 'both') {
  return (rows || []).map((f, i) => {
    const local = source === 'local';
    const mc = local ? jparse(f.mc_versions, []) : (f.mc || []);
    const ld = local ? jparse(f.loaders, []) : (f.loaders || []);
    const ts = local ? Number(f.created_at || 0) * 1000 : (Date.parse(f.date || '') || 0);
    let url = null, direct = '';
    if (local) { url = `/d/mod/${f.id}`; direct = f.direct_url || f.external_url || ''; }
    else if (source === 'curseforge') { url = f.url || `/d/cf/${modId}/${f.id}`; direct = f.url || ''; }
    else { url = f.url || null; direct = f.url || ''; }
    const name = local ? (f.version_label || '1.0.0') : (f.label || '');
    return {
      id: String(f.id ?? i), label: name, file: local ? (f.file_name || '') : (f.file || ''),
      size: Number(f.size || 0), downloads: Number(f.downloads || 0), ts, mc, loaders: ld,
      env: projectEnv, ver: mc.filter(x => /^\d/.test(String(x))).join(' '),
      url, direct, stable: /beta|alpha|rc\d|snapshot|test|pre-?release/i.test(name) ? '测试版' : '正式版',
    };
  });
}

function verHtml(s) {
  return esc(s).replace(/(\[\d[^\]]*\]|\d+(?:\.\d+)+(?:[-+][A-Za-z0-9._+-]+)?|build\.[\w.+%-]+)/g, '<span class="vver">$1</span>');
}

function versionFolds(files) {
  const groups = new Map();
  for (const f of files) {
    const nums = f.mc.filter(x => /^\d/.test(String(x)));
    const mcs = (nums.length ? nums : (f.mc.length ? f.mc : ['全版本'])).slice(0, 12);
    const lds = (f.loaders.length ? f.loaders : ['通用']).slice(0, 6);
    for (const mc of mcs) for (const ld of lds) {
      const key = `${mc}||${ld}`;
      if (!groups.has(key)) groups.set(key, { mc, ld, files: [] });
      const g = groups.get(key);
      if (!g.files.includes(f)) g.files.push(f);
    }
  }
  const arr = [...groups.values()].sort((a, b) => cmpVer(b.mc, a.mc) || String(a.ld).localeCompare(String(b.ld)));
  if (!arr.length) return empty('暂无文件');
  arr.forEach(g => g.files.sort((a, b) => cmpVer(b.ver || b.label, a.ver || a.label) || b.ts - a.ts || String(b.id).localeCompare(String(a.id))));
  const vers = [...new Set(files.flatMap(f => f.mc).filter(x => /^\d/.test(String(x))))].sort(cmpVer);
  const lds = [...new Set(files.flatMap(f => f.loaders))].filter(Boolean);
  const envs = [...new Set(files.map(f => f.env))].filter(Boolean);
  const envLabel = ENV_LABEL;
  const sel = (k, label, list, labels) => `<select data-dl-${k}><option value="">${label}</option>${list.map(v => `<option value="${esc(v)}">${esc(labels?.[v] || v)}</option>`).join('')}</select>`;
  const envPick = `<select data-dl-env><option value="">客户端/服务端</option><option value="client">客户端</option><option value="server">服务器</option></select>`;
  return `<div class="dlarea"><div class="dltools"><label class="dlcheck"><input type="checkbox" data-dl-official> 仅展示 MC 正式版</label><div class="dlselects">${sel('version', '全部版本', vers)}${sel('loader', '全部加载器', lds)}${envPick}</div></div><div class="vfoldlist">${arr.map((g) => `<details class="fold vfold">
<summary><span class="vfmc">${esc(g.mc)}</span><span class="vfloader">${badge(g.ld, 'b')}</span><span class="tiny muted">${g.files.length} 个文件</span><span class="tiny muted">${g.files[0].ts ? timeAgo(Math.floor(g.files[0].ts / 1000)) : ''}</span></summary>
<div class="foldbody"><div class="list">${g.files.map(f => `<div class="item vfile" data-ver="${esc(f.ver)}" data-loader="${esc(f.loaders.join(' '))}" data-env="${esc(f.env)}"><div class="body"><h3 class="vname">${verHtml(`[${g.mc}] ${f.label}${f.file ? ` · ${f.file}` : ''}`)}</h3><p>${fmtNum(f.downloads)} 下载 · ${f.ts ? timeAgo(Math.floor(f.ts / 1000)) : '—'} · ${f.stable} · ${fmtSize(f.size)}</p></div><div class="vfileacts">${f.direct ? `<button class="btn btn-sm" data-copy="${esc(f.direct)}">直链</button>` : ''}${f.url ? `<a class="btn btn-sm btn-primary" data-no-spa download href="${esc(f.url)}"${/^https?:/.test(f.url) ? ' target="_blank" rel="noopener"' : ''}>下载</a>` : badge('无直链', 'w')}</div></div>`).join('')}</div></div>
</details>`).join('')}</div></div>`;
}

export async function modsDetail(ctx) {
  const m = await ctx.database.get('SELECT m.*,c.name AS cat_name FROM mods m LEFT JOIN categories c ON c.id=m.category_id WHERE m.slug=?', [ctx.params.slug]);
  if (!m) return await notFound(ctx);
  if (m.status !== 'approved' && !isAdmin(ctx) && ctx.user?.id !== m.user_id) return await notFound(ctx);
  const files = await ctx.database.all('SELECT * FROM mod_files WHERE mod_id=? ORDER BY id DESC', [m.id]);
  const loaders = jparse(m.loaders, []), versions = jparse(m.mc_versions, []);
  const env = ENV_LABEL[m.environment || 'both'];
  const body = `<div class="split"><div>
<div class="panel"><div class="row"><div style="width:76px;flex:none"><img class="thumb" style="aspect-ratio:1/1" src="${esc(m.icon_url || '')}" alt=""></div><div><div class="row" style="margin-bottom:6px">${badge(srcLabel(m.source), m.source === 'upload' ? 'b' : 'c')}${m.cat_name ? badge(m.cat_name) : ''}${badge(m.status === 'approved' ? '已发布' : m.status, m.status === 'approved' ? 'g' : 'w')}</div><h1 style="margin:0 0 6px;font-size:22px">${esc(m.title)}</h1><div class="muted small">${esc(m.summary)}</div><div class="tiny muted" style="margin-top:6px">${esc(m.username || '')} · 更新于 ${timeAgo(m.updated_at)} · ${fmtNum(m.downloads)} 次下载</div></div></div></div>
<div class="panel" style="margin-top:14px"><h3 style="margin:0 0 12px">项目信息</h3><div class="grid g2">
<div><div class="tiny muted">支持的 MC 版本</div><div class="row" style="margin-top:7px">${versions.length ? versions.slice(0, 14).map(x => badge(x, 'c')).join('') : badge('未标注', 'w')}</div></div>
<div><div class="tiny muted">需安装端</div><div class="row" style="margin-top:7px">${badge(env, 'g')}</div></div>
<div><div class="tiny muted">加载器</div><div class="row" style="margin-top:7px">${loaders.length ? loaders.map(x => badge(x, 'b')).join('') : badge('通用', 'w')}</div></div>
<div><div class="tiny muted">核心类型</div><div class="row" style="margin-top:7px">${badge(m.source === 'upload' ? '本地上传' : srcLabel(m.source), 'b')}${badge(m.cat_name || '未分类')}</div></div>
</div></div>
${sectionHead('下载')}${versionFolds(normalizeFiles(files, 'local', m.id, m.environment || 'both'))}
${m.body ? `${sectionHead('详情')}<div class="panel mdcontent">${md(m.body)}</div>` : ''}
</div><aside class="sidebox"><div class="muted small">简介</div><p class="muted small" style="margin:8px 0 0">${esc(cut(m.summary || m.body || '暂无项目简介', 220))}</p><div class="muted small" style="margin-top:18px">相关链接</div><div class="hint mono" style="margin-top:8px;word-break:break-all">${esc(m.slug)}</div><div class="hint">外部 ID：${esc(m.external_id || '—')}</div><div class="row" style="margin-top:14px"><a class="btn btn-sm" href="/mods">返回模组库</a>${ctx.user?.id === m.user_id || isAdmin(ctx) ? `<a class="btn btn-sm" href="/mods/${encodeURIComponent(m.slug)}/edit">编辑模组</a><form method="post" action="/api/mods/${m.id}/delete" data-json-form data-confirm="确定删除这个模组？"><input type="hidden" name="_csrf" value="${esc(await csrfToken(ctx))}"><button class="btn btn-sm btn-danger" type="submit">删除模组</button></form>` : ''}</div>${m.source === 'upload' ? await reportBox(ctx, 'mod', m.id) : ''}</aside></div>`;
  return await page(ctx, { title: m.title, crumb: '模组', activePath: '/mods', body });
}

export async function externalDetail(ctx) {
  const { source, id } = ctx.params;
  const p = source === 'modrinth' ? await modrinthProject(ctx.env, id) : source === 'curseforge' ? await curseforgeMod(ctx.env, id) : null;
  if (!p) return await notFound(ctx);
  const files = source === 'modrinth' ? await modrinthVersions(ctx.env, id) : await curseforgeFiles(ctx.env, id);
  const body = `<div class="split"><div><div class="panel"><div class="row"><div style="width:76px;flex:none"><img class="thumb" style="aspect-ratio:1/1" src="${esc(p.icon || '')}" alt=""></div><div><div class="row">${badge(srcLabel(source), source === 'modrinth' ? 'g' : 'c')}</div><h1 style="margin:8px 0 6px;font-size:22px">${esc(p.title)}</h1><div class="muted small">${esc(cut(p.summary, 200))}</div><div class="tiny muted" style="margin-top:6px">${esc(p.author || '')} · ${fmtNum(p.downloads)} 下载</div></div></div></div>
<div class="panel" style="margin-top:14px"><h3 style="margin:0 0 12px">项目信息</h3><div class="grid g2"><div><div class="tiny muted">支持的 MC 版本</div><div class="row" style="margin-top:7px">${(p.versions || []).slice(0, 14).map(x => badge(x, 'c')).join('') || badge('见版本列表', 'w')}</div></div><div><div class="tiny muted">加载器 / 核心类型</div><div class="row" style="margin-top:7px">${(p.loaders || []).slice(0, 6).map(x => badge(x, 'b')).join('')}${badge(srcLabel(source), 'b')}</div></div></div></div>
${sectionHead('下载 / 版本文件')}${versionFolds(normalizeFiles(files, source, id))}
</div><aside class="sidebox"><div class="muted small">简介</div><p class="muted small" style="margin:8px 0 0">${esc(cut(p.summary, 240))}</p><div class="muted small" style="margin-top:18px">相关链接</div><a class="hint mono" style="display:block;margin-top:8px;word-break:break-all" data-no-spa href="${esc(source === 'modrinth' ? `https://modrinth.com/mod/${encodeURIComponent(p.slug || id)}` : `https://www.curseforge.com/minecraft/mc-mods/${encodeURIComponent(p.slug || id)}`)}" target="_blank" rel="noopener">项目地址 ↗</a>${isOwner(ctx) ? `<div class="muted small" style="margin-top:18px">导入到本站</div><form method="post" action="/api/external/import" data-json-form style="margin-top:12px"><input type="hidden" name="_csrf" value="${esc(await csrfToken(ctx))}"><input type="hidden" name="source" value="${esc(source)}"><input type="hidden" name="id" value="${esc(id)}"><button class="btn btn-primary btn-sm" type="submit">导入为发布页</button></form>` : ''}
<a class="btn btn-sm" style="margin-top:10px" href="/mods?source=${esc(source)}">返回列表</a></aside></div>`;
  return await page(ctx, { title: p.title, crumb: '模组', activePath: '/mods', body });
}

async function skinItems(ctx) {
  const cat0 = ctx.query.get('category') || '';
  const capeCat = cat0 === 'cape' || cat0 === '披风';
  const local = await skinSearch(ctx, { limit: 50, category: capeCat ? '' : cat0, q: ctx.query.get('q') || '' });
  // 只展示本站用户上传；cape 分类按 texture_type 过滤
  const rows = capeCat ? local.items.filter(x => x.texture_type === 'cape') : local.items;
  return rows.map(x => ({ ...x, local: true }));
}

export async function skinsIndex(ctx) {
  const items = await skinItems(ctx);
  const cats = await categories(ctx, 'skin');
  const cat = ctx.query.get('category') || '', q = ctx.query.get('q') || '';
  const capeOn = cat === 'cape' || cat === '披风';
  const hasCapeCat = cats.some(c => c.slug === 'cape' || c.name === '披风');
  const catTabs = cats.map(c => `<a href="/skins?category=${encodeURIComponent(c.slug)}" class="${cat === c.slug || cat === c.name || (capeOn && (c.slug === 'cape' || c.name === '披风')) ? 'on' : ''}">${esc(c.name)}</a>`).join('');
  const tabs = `<a href="/skins" class="${!cat ? 'on' : ''}">全部</a>` + catTabs + (hasCapeCat ? '' : `<a href="/skins?category=cape" class="${capeOn ? 'on' : ''}">披风</a>`);
  const catOpts = cats.filter(c => c.slug !== 'cape' && c.name !== '披风')
    .map(c => `<option value="${esc(c.slug)}" ${cat === c.slug || cat === c.name ? 'selected' : ''}>${esc(c.name)}</option>`).join('')
    + `<option value="cape" ${capeOn ? 'selected' : ''}>披风</option>`;
  const active = (cat ? 1 : 0) + (q ? 1 : 0);
  const fold = `<details class="filterfold" ${active || ['category', 'q'].some(k => ctx.query.has(k)) ? 'open' : ''}><summary><span>筛选${active ? badge(`${active} 项条件`, 'b') : ''}</span><span class="tiny muted">${active ? '收起' : '展开设置条件'}</span></summary>
<form class="filters skinfilters" method="get" action="/skins" data-spa-form><input type="hidden" name="q" value="${esc(q)}">
<div><label>分类</label><select name="category"><option value="">全部分类</option>${catOpts}</select></div>
<div><label>操作</label><button class="btn btn-primary" type="submit">筛选</button></div></form></details>`;
  const body = `<div class="between" style="margin-bottom:12px"><div><h1 style="margin:0">皮肤库</h1><div class="muted small">${items.length} 个材质</div></div><a class="btn btn-primary btn-sm" href="/skins/publish">发布皮肤</a></div>
${searchBar('/skins', q, '搜索皮肤…', { category: cat })}${fold}<div class="tabs">${tabs}</div>
<div class="grid skingrid">${items.length ? items.map(x => skinCard(x, ctx.env)).join('') : empty('暂无皮肤，来发布第一个吧')}</div>`;
  return await page(ctx, { title: '皮肤', crumb: '皮肤', activePath: '/skins', body });
}

export async function skinsPublish(ctx) {
  const cats = await categories(ctx, 'skin');
  const [bo, n] = await bucketOptions(ctx, 'skin');
  const body = `<div style="max-width:880px"><h1>发布皮肤</h1>${n === 0 ? '<div class="notice">尚未配置存储桶，请联系管理员在后台添加。</div>' : ''}
<form method="post" class="panel" action="/api/skins" data-json-form><input type="hidden" name="_csrf" value="${esc(await csrfToken(ctx))}">
<div class="grid g2"><div>${field({ label: '名称', name: 'title', required: true, placeholder: '皮肤名称' })}</div><div>${field({ label: '自定义路径（可选）', name: 'slug', placeholder: '留空自动生成' })}</div></div>
${field({ label: '描述', name: 'description' })}
<div class="grid g2"><div>${field({ label: '分类', name: 'category_id', options: [['', '未分类'], ...cats.map(c => [c.id, c.name])] })}</div><div>${field({ label: '模型', name: 'variant', options: [['classic', '经典'], ['slim', '纤细']] })}</div></div>
<div class="grid g2"><div class="field"><label>材质类型</label><select name="texture_type" data-skin-type><option value="skin">皮肤</option><option value="cape">披风</option></select></div><div class="field" data-elytra-box hidden><label>鞘翅皮肤</label><label class="dlcheck" style="height:42px;display:flex;align-items:center"><input type="checkbox" name="elytra" value="1"> 有鞘翅披风</label></div></div>
<div class="field" data-upload="skin"><label data-skin-upload-label>皮肤 PNG（64×64 / 128×128）</label><div class="grid g2"><select name="bucket_id">${bo.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select><input type="file" accept="image/png,.png"></div><div class="hint" data-upload-status></div><div class="progress"><i></i></div></div>
<input type="hidden" name="object_key"><input type="hidden" name="bucket_id_hidden"><input type="hidden" name="direct_url"><input type="hidden" name="file_name"><input type="hidden" name="file_size"><input type="hidden" name="sha512"><input type="hidden" name="hash"><input type="hidden" name="png_width"><input type="hidden" name="png_height">
<button class="btn btn-primary" type="submit">提交发布</button></form></div>`;
  return await page(ctx, { title: '发布皮肤', crumb: '皮肤', activePath: '/skins', body });
}

export async function skinsEdit(ctx) {
  const x = await ctx.database.get('SELECT * FROM skins WHERE slug=?', [ctx.params.slug]);
  if (!x) return await notFound(ctx);
  if (x.user_id !== ctx.user?.id && !isAdmin(ctx)) return await notFound(ctx);
  const cats = await categories(ctx, 'skin');
  const [bo] = await bucketOptions(ctx, 'skin');
  const cape = x.texture_type === 'cape';
  const body = `<div style="max-width:880px"><h1>编辑皮肤</h1>
<form method="post" class="panel" action="/api/skins/${x.id}/edit" data-json-form><input type="hidden" name="_csrf" value="${esc(await csrfToken(ctx))}">
<div class="grid g2"><div>${field({ label: '名称', name: 'title', required: true, value: x.title })}</div><div>${field({ label: '当前路径', name: 'slug', value: x.slug })}</div></div>
${field({ label: '描述', name: 'description', value: x.description || '' })}
<div class="grid g2"><div>${field({ label: '分类', name: 'category_id', options: [['', '未分类'], ...cats.map(c => [c.id, c.name])], value: x.category_id || '' })}</div><div>${field({ label: '模型', name: 'variant', options: [['classic', '经典'], ['slim', '纤细']], value: x.variant || 'classic' })}</div></div>
<div class="grid g2"><div class="field"><label>材质类型</label><select name="texture_type" data-skin-type><option value="skin" ${cape ? '' : 'selected'}>皮肤</option><option value="cape" ${cape ? 'selected' : ''}>披风</option></select></div><div class="field" data-elytra-box ${cape ? '' : 'hidden'}><label>鞘翅皮肤</label><label class="dlcheck" style="height:42px;display:flex;align-items:center"><input type="checkbox" name="elytra" value="1" ${x.elytra ? 'checked' : ''}> 有鞘翅披风</label></div></div>
<div class="field" data-upload="skin"><label data-skin-upload-label>${cape ? '披风 PNG（64×32 / 128×64，留空不更换）' : '皮肤 PNG（留空不更换）'}</label><div class="grid g2"><select name="bucket_id">${bo.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select><input type="file" accept="image/png,.png"></div><div class="hint" data-upload-status></div><div class="progress"><i></i></div></div>
<input type="hidden" name="object_key"><input type="hidden" name="bucket_id_hidden"><input type="hidden" name="direct_url"><input type="hidden" name="file_name"><input type="hidden" name="file_size"><input type="hidden" name="sha512"><input type="hidden" name="hash"><input type="hidden" name="png_width"><input type="hidden" name="png_height">
<div class="row"><button class="btn btn-primary" type="submit">保存修改</button><a class="btn btn-sm" href="/skins/${encodeURIComponent(x.slug)}">取消</a></div></form></div>`;
  return await page(ctx, { title: '编辑皮肤', crumb: '皮肤', activePath: '/skins', body });
}

export async function skinsDetail(ctx) {
  const x = await ctx.database.get('SELECT s.*,c.name AS cat_name FROM skins s LEFT JOIN categories c ON c.id=s.category_id WHERE s.slug=?', [ctx.params.slug]);
  if (!x) return await notFound(ctx);
  if (x.status !== 'approved' && !isAdmin(ctx) && ctx.user?.id !== x.user_id) return await notFound(ctx);
  const b = String(ctx.env.BASE_URL || '').replace(/\/$/, '');
  const api = `${b}/skin/${encodeURIComponent(x.slug)}.png`;
  const desc = /实时拉取|本站不转存/.test(String(x.description || '')) ? '' : String(x.description || '');
  const dl = x.source === 'littleskin' ? `/api/littleskin/raw/${encodeURIComponent(x.external_hash || x.slug)}` : `/d/skin/${x.id}`;
  const ref = x.external_hash || x.slug;
  const cape = x.texture_type === 'cape';
  const srcObj = x.source === 'littleskin' ? { tid: ref, name: ref } : { local: true, id: x.id, direct_url: x.direct_url, texture_type: x.texture_type };
  const srcs = skinSources(srcObj, ctx.env);
  const still = cape ? '<span class="skin3dmsg">3D 加载中…</span>' : `<img class="skin3dimg" src="${esc(skinStill(srcObj, ctx.env))}" alt="3D 预览">`;
  const tag = cape ? (x.elytra ? '鞘翅披风' : '披风') : (x.variant === 'slim' ? '纤细' : '经典');
  const body = `<div class="split"><div><div class="panel"><div class="grid g2" style="align-items:center"><div class="skin3d skin3dlg" data-skin-kind="${cape ? 'cape' : 'skin'}" data-back-equipment="${x.elytra ? 'elytra' : 'cape'}" data-base-skin="${cape ? 'https://assets.mojang.com/SkinTemplates/steve.png' : ''}" data-srcs="${esc(JSON.stringify(srcs))}" >${still}<span class="skin3dbadge">3D</span></div><div><div class="row">${badge(tag, 'b')}${x.cat_name ? badge(x.cat_name) : ''}${badge(srcLabel(x.source), 'c')}</div><h1 style="margin:14px 0 6px;font-size:22px">${esc(x.title)}</h1>${desc ? `<div class="muted small">${esc(desc)}</div>` : ''}<div class="tiny muted" style="margin:10px 0">${esc(x.username || '')} · ${timeAgo(x.created_at)} · ${fmtNum(x.downloads)} 次下载</div><div class="row" style="flex-wrap:wrap;gap:8px"><a class="btn btn-primary" data-no-spa href="${dl}">下载 PNG</a><button class="btn" data-copy="${esc(x.direct_url || api)}">复制直链</button>${cape ? `<button class="btn btn-sm backtog ${x.elytra ? '' : 'on'}" data-3d-back="cape" aria-pressed="${x.elytra ? 'false' : 'true'}">披风</button><button class="btn btn-sm backtog ${x.elytra ? 'on' : ''}" data-3d-back="elytra" aria-pressed="${x.elytra ? 'true' : 'false'}">鞘翅</button>` : ''}</div></div></div></div>
${sectionHead('API 地址')}<div class="list"><div class="item"><div class="body"><h3 class="mono small">${esc(api)}</h3></div><button class="btn btn-sm" data-copy="${esc(api)}">复制</button></div></div></div>
<aside class="sidebox"><div class="muted small">材质信息</div><div class="hint mono" style="margin-top:8px;word-break:break-all">${esc(x.hash || '—')}</div><div class="hint">${esc(x.object_key || x.external_hash || '实时拉取')}</div><div class="row" style="margin-top:14px;flex-wrap:wrap"><a class="btn btn-sm" href="/skins">返回皮肤库</a>${ctx.user?.id === x.user_id || isAdmin(ctx) ? `<a class="btn btn-sm" href="/skins/${encodeURIComponent(x.slug)}/edit">编辑皮肤</a><form method="post" action="/api/skins/${x.id}/delete" data-json-form data-confirm="确定删除这个皮肤？"><input type="hidden" name="_csrf" value="${esc(await csrfToken(ctx))}"><button class="btn btn-sm btn-danger" type="submit">删除皮肤</button></form>` : ''}</div></aside></div>`;
  return await page(ctx, { title: x.title, crumb: '皮肤', activePath: '/skins', body });
}

export async function littleSkinDetail(ctx) {
  const name = ctx.params.name;
  const isTid = /^\d+$/.test(name);
  const b = String(ctx.env.BASE_URL || '').replace(/\/$/, '');
  const capeMode = ctx.query.get('type') === 'cape';
  const elytra = ctx.query.get('elytra') === '1';
  const srcs = skinSources({ tid: name, name, skinKind: capeMode ? 'cape' : 'skin' }, ctx.env);
  const still = capeMode ? `/tex/cape/${encodeURIComponent(name)}` : `/tex/preview/${encodeURIComponent(name)}`;
  const dl = littleskinUrl(ctx.env, 'raw', name);
  const direct = littleskinUrl(ctx.env, 'raw', name);
  const label = isTid ? `推荐${capeMode ? (elytra ? '鞘翅披风' : '披风') : '皮肤'} #${name}` : name;
  const body = `<div class="split"><div><div class="panel"><div class="grid g2" style="align-items:center"><div class="skin3d skin3dlg" data-skin-kind="${capeMode ? 'cape' : 'skin'}" data-back-equipment="${elytra ? 'elytra' : 'cape'}" data-base-skin="${capeMode ? 'https://assets.mojang.com/SkinTemplates/steve.png' : ''}" data-srcs="${esc(JSON.stringify(srcs))}" ><img class="skin3dimg" src="${esc(still)}" alt="3D 预览"><span class="skin3dbadge">3D</span></div><div><div class="row">${badge('LittleSkin', 'c')}${badge('实时拉取', 'g')}${isTid ? badge('推荐', 'b') : ''}</div><h1 style="margin:14px 0 6px;font-size:22px">${esc(label)}</h1><div class="row" style="margin-top:14px"><a class="btn btn-primary" data-no-spa download href="${esc(dl)}" target="_blank" rel="noopener">下载 PNG</a><button class="btn" data-copy="${esc(direct)}">复制直链</button></div></div></div></div>
${sectionHead('API 地址')}<div class="list"><div class="item"><div class="body"><h3 class="mono small">${esc(`${b}/skin/${encodeURIComponent(name)}.png`)}</h3><p>可直接用于启动器、皮肤 Mod 或插件</p></div><button class="btn btn-sm" data-copy="${esc(`${b}/skin/${encodeURIComponent(name)}.png`)}">复制</button></div></div></div>
<aside class="sidebox"><div class="muted small">数据源</div><a class="btn btn-sm" style="margin-top:14px" href="/skins">返回皮肤库</a></aside></div>`;
  return await page(ctx, { title: label, crumb: '皮肤', activePath: '/skins', body });
}

export async function notFound(ctx) {
  ctx.status = 404;
  return await page(ctx, { title: '未找到', crumb: '未找到', body: `<div class="empty" style="padding:80px 16px"><h2>404 · 内容不存在</h2><p class="muted">换个入口继续探索</p><a class="btn btn-primary" href="/">返回首页</a></div>` });
}

export async function errorPage(ctx, e) {
  ctx.status = 500;
  return await page(ctx, { title: '出错了', crumb: '出错了', body: `<div class="empty" style="padding:70px 16px"><h2>暂时无法完成请求</h2><p class="muted">${esc(e?.message || '服务异常')}</p><a class="btn" href="/">返回首页</a></div>` });
}
