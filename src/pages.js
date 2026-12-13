import { esc, md, timeAgo, fmtSize, jparse } from './core.js';
import { categories } from './db.js';
import { layout, badge, empty, sectionHead, pageNav, field, statCard } from './ui.js';
import { buckets } from './s3.js';
import { aggregateSearch, modCategories, skinSearch, forumList } from './search.js';
import { modrinthProject, modrinthVersions, curseforgeMod, curseforgeFiles, littleskinUrl } from './external.js';
import { loginErrorText } from './oauth.js';

function cut(s, n) {
  const t = String(s || '').replace(/\s+/g, ' ');
  return t.length > n ? `${t.slice(0, n)}…` : t;
}
function fmtNum(n) {
  const v = Number(n || 0);
  return v >= 10000 ? `${(v / 10000).toFixed(1)}万` : String(v);
}
function srcLabel(s) {
  return { local: '本站', modrinth: 'Modrinth', curseforge: 'CurseForge', littleskin: 'LittleSkin' }[s] || s;
}
function page(ctx, o) {
  return layout(ctx, { ...o, settings: ctx.settings || {} });
}

function modCard(x) {
  const href = x.source === 'local' ? `/mods/${encodeURIComponent(x.slug)}` : `/mods/external/${x.source}/${encodeURIComponent(x.id)}`;
  const tone = x.source === 'local' ? 'b' : x.source === 'modrinth' ? 'g' : 'c';
  const chips = (x.loaders || []).slice(0, 2).map(l => badge(l)).join('');
  return `<a class="card" href="${href}">${x.icon ? `<img class="thumb" src="${esc(x.icon)}" alt="" loading="lazy">` : '<div class="thumb"></div>'}<h3>${esc(cut(x.title, 40))}</h3><p>${esc(cut(x.summary, 88))}</p><div class="row">${badge(srcLabel(x.source), tone)}${chips}<span class="tiny muted">${fmtNum(x.downloads)} 下载</span></div></a>`;
}

function skinCard(x) {
  return `<a class="card" href="/skins/${encodeURIComponent(x.slug)}"><img class="skinthumb" src="/raw/${x.id}.png" alt="" loading="lazy"><h3>${esc(cut(x.title, 30))}</h3><div class="row">${badge(x.variant === 'slim' ? '纤细' : '经典', 'b')}${x.cat_name ? badge(x.cat_name) : ''}<span class="tiny muted">${fmtNum(x.downloads)} 下载</span></div></a>`;
}

function postItem(p) {
  return `<a class="item" href="/forum/${p.id}"><div class="body"><h3>${p.pinned ? '📌 ' : ''}${esc(p.title)}</h3><p>${esc(cut(p.content, 110))}</p></div><div style="text-align:right;min-width:110px"><div class="tiny muted">${esc(p.username || '匿名')}</div><div class="tiny muted">${timeAgo(p.created_at)}</div><div class="row" style="justify-content:flex-end;margin-top:5px">${p.cat_name ? badge(p.cat_name) : ''}</div></div></a>`;
}

export async function home(ctx) {
  const [posts, mods, skins, users] = await Promise.all([
    ctx.database.get('SELECT COUNT(*) AS n FROM posts'),
    ctx.database.get('SELECT COUNT(*) AS n FROM mods'),
    ctx.database.get('SELECT COUNT(*) AS n FROM skins'),
    ctx.database.get('SELECT COUNT(*) AS n FROM users'),
  ]);
  const hotMods = await ctx.database.all("SELECT * FROM mods WHERE status='approved' ORDER BY featured DESC, downloads DESC, created_at DESC LIMIT 6");
  const latest = await ctx.database.all("SELECT p.*,u.username,c.name AS cat_name FROM posts p LEFT JOIN users u ON u.id=p.user_id LEFT JOIN categories c ON c.id=p.category_id WHERE p.status='published' ORDER BY p.pinned DESC,p.created_at DESC LIMIT 6");
  const newSkins = await ctx.database.all("SELECT * FROM skins WHERE status='approved' ORDER BY featured DESC,created_at DESC LIMIT 4");
  const s = ctx.settings || {};
  const body = `
<div class="hero"><h1>欢迎来到 <span class="gradient-text">${esc(s.site_name || 'Prism MC')}</span></h1><p>${esc(s.site_tagline || '模组 · 皮肤 · 社区')} — 发帖交流、检索 Modrinth / CurseForge 模组、上传与下载皮肤，全部在一个 Worker 上。</p><div class="row"><a class="btn btn-primary" href="/mods">浏览模组</a><a class="btn" href="/skins">皮肤库</a><a class="btn btn-ghost" href="/forum">进入社区</a></div></div>
${s.announcement ? `<div class="notice">📢 ${esc(s.announcement)}</div>` : ''}
<div class="statgrid">${statCard('帖子', fmtNum(posts?.n), '社区讨论')}${statCard('模组', fmtNum(mods?.n), '本地与聚合')}${statCard('皮肤', fmtNum(skins?.n), '可直链下载')}${statCard('成员', fmtNum(users?.n), '统一登录')}</div>
${sectionHead('热门模组', '来自本站发布与聚合索引', '<a class="btn btn-sm" href="/mods">查看全部</a>')}
<div class="grid g3">${hotMods.length ? hotMods.map(m => modCard({ ...m, source: 'local', loaders: jparse(m.loaders, []), downloads: m.downloads, updated: m.updated_at })).join('') : empty('还没有模组，去发布第一个吧')}</div>
${sectionHead('最新帖子', '', '<a class="btn btn-sm" href="/forum/new">发帖</a>')}
<div class="list">${latest.length ? latest.map(postItem).join('') : empty('还没有帖子')}</div>
${sectionHead('最新皮肤', '', '<a class="btn btn-sm" href="/skins">全部皮肤</a>')}
<div class="grid g4">${newSkins.length ? newSkins.map(skinCard).join('') : empty('还没有皮肤')}</div>`;
  return await page(ctx, { title: `${s.site_name || 'Prism MC'} · ${s.site_tagline || '社区'}`, active: 'home', body });
}

export async function loginPage(ctx) {
  const err = loginErrorText(ctx.query.get('error'));
  const body = `<div class="panel" style="max-width:520px;margin:30px auto"><h2 style="margin-top:0">登录</h2><p class="muted small">一个账号通行所有项目，登录后即可发帖、发布模组与皮肤。</p>${err ? `<div class="notice">${err}</div>` : ''}<div class="list" style="margin-top:20px"><a class="btn btn-primary" href="/auth/login/authlogin?next=${encodeURIComponent(ctx.query.get('next') || '/')}">使用 Auth Login 登录</a><a class="btn btn-cyan" href="/auth/login/littleskin?next=${encodeURIComponent(ctx.query.get('next') || '/')}">使用 LittleSkin 登录</a></div><div class="hint" style="margin-top:18px">登录后角色由认证中心资料自动创建，管理员可在后台调整权限。</div></div>`;
  return await page(ctx, { title: '登录', body });
}

export async function mePage(ctx) {
  const u = ctx.user;
  const [posts, mods, skins] = await Promise.all([
    ctx.database.all('SELECT * FROM posts WHERE user_id=? ORDER BY created_at DESC LIMIT 10', [u.id]),
    ctx.database.all('SELECT * FROM mods WHERE user_id=? ORDER BY created_at DESC LIMIT 10', [u.id]),
    ctx.database.all('SELECT * FROM skins WHERE user_id=? ORDER BY created_at DESC LIMIT 10', [u.id]),
  ]);
  const body = `<div class="row" style="margin-bottom:22px"><span class="avatar" style="width:58px;height:58px;font-size:22px">${u.avatar ? `<img class="avatar" src="${esc(u.avatar)}" width="58" height="58" alt="">` : esc(String(u.username).slice(0, 1).toUpperCase())}</span><div><h2 style="margin:0">${esc(u.username)}</h2><div class="muted small">${esc(u.email || '')} · ${srcLabel(u.provider)} · ${esc(u.role === 'admin' ? '管理员' : '成员')} · 加入于 ${timeAgo(u.created_at)}</div></div></div>
<div class="row" style="margin-bottom:24px"><a class="btn btn-primary btn-sm" href="/forum/new">发帖</a><a class="btn btn-sm" href="/mods/publish">发布模组</a><a class="btn btn-sm" href="/skins/publish">发布皮肤</a>${u.role === 'admin' ? '<a class="btn btn-sm btn-ghost" href="/admin">后台</a>' : ''}</div>
${sectionHead('我的帖子')}<div class="list">${posts.length ? posts.map(p => `<a class="item" href="/forum/${p.id}"><div class="body"><h3>${esc(p.title)}</h3><p>${esc(cut(p.content, 90))}</p></div><span class="tiny muted">${timeAgo(p.created_at)}</span></a>`).join('') : empty('还没有发帖')}</div>
${sectionHead('我的模组')}<div class="list">${mods.length ? mods.map(m => `<a class="item" href="/mods/${encodeURIComponent(m.slug)}"><div class="body"><h3>${esc(m.title)}</h3><p>${esc(cut(m.summary, 90))}</p></div><span class="chip ${m.status === 'approved' ? 'g' : 'w'}">${esc(m.status)}</span></a>`).join('') : empty('还没有发布模组')}</div>
${sectionHead('我的皮肤')}<div class="list">${skins.length ? skins.map(x => `<a class="item" href="/skins/${encodeURIComponent(x.slug)}"><div class="body"><h3>${esc(x.title)}</h3><p>${esc(cut(x.description, 90))}</p></div><span class="chip ${x.status === 'approved' ? 'g' : 'w'}">${esc(x.status)}</span></a>`).join('') : empty('还没有发布皮肤')}</div>`;
  return await page(ctx, { title: '个人中心', body });
}

export async function forumIndex(ctx) {
  const cats = await categories(ctx, 'forum');
  const o = { q: ctx.query.get('q') || '', category: ctx.query.get('category') || '', page: ctx.query.get('page') || 1, limit: Number(ctx.settings?.page_size || 20) };
  const r = await forumList(ctx, o);
  const tabs = `<a href="/forum" class="${!o.category ? 'on' : ''}">全部</a>` + cats.map(c => `<a href="/forum?category=${encodeURIComponent(c.slug)}" class="${o.category === c.slug ? 'on' : ''}">${esc(c.name)}</a>`).join('');
  const body = `<div class="between" style="margin-bottom:18px"><div><h1 style="margin:0">社区论坛</h1><div class="muted small">${r.total} 个讨论</div></div><a class="btn btn-primary" href="/forum/new">发布帖子</a></div>
<div class="tabs">${tabs}</div>
<form class="filters" method="get" action="/forum" style="grid-template-columns:1fr auto"><input name="q" value="${esc(o.q)}" placeholder="搜索帖子…"><button class="btn" type="submit">搜索</button></form>
<div class="list">${r.items.length ? r.items.map(postItem).join('') : empty('没有找到帖子')}</div>${pageNav('/forum' + (o.q || o.category ? '?' + new URLSearchParams({ q: o.q, category: o.category }).toString() : ''), r)}`;
  return await page(ctx, { title: '社区', active: 'forum', body });
}

export async function forumNew(ctx) {
  const cats = await categories(ctx, 'forum');
  const body = `<div style="max-width:820px"><h1>发布帖子</h1><form class="panel" action="/api/forum/posts" data-json-form>
${field({ label: '标题', name: 'title', required: true, placeholder: '一句话说清主题' })}
${field({ label: '板块', name: 'category_id', options: [['', '未分类'], ...cats.map(c => [c.id, c.name])] })}
${field({ label: '正文（支持 Markdown）', name: 'content', textarea: true, required: true, placeholder: '支持标题、列表、粗体、链接与代码块' })}<button class="btn btn-primary" type="submit">发布</button></form></div>`;
  return await page(ctx, { title: '发帖', active: 'forum', body });
}

export async function forumDetail(ctx) {
  const id = Number(ctx.params.id);
  const p = await ctx.database.get('SELECT p.*,u.username,u.avatar,c.name AS cat_name FROM posts p LEFT JOIN users u ON u.id=p.user_id LEFT JOIN categories c ON c.id=p.category_id WHERE p.id=?', [id]);
  if (!p) return await notFound(ctx);
  await ctx.database.run('UPDATE posts SET views=views+1 WHERE id=?', [id]);
  const cs = await ctx.database.all('SELECT c.*,u.username,u.avatar FROM comments c LEFT JOIN users u ON u.id=c.user_id WHERE c.post_id=? AND c.status=? ORDER BY c.created_at ASC', [id, 'published']);
  const body = `<div class="split"><div>
<div class="panel"><div class="row" style="margin-bottom:12px">${p.cat_name ? badge(p.cat_name, 'b') : ''}<span class="tiny muted">${esc(p.username || '匿名')} · ${timeAgo(p.created_at)} · ${p.views} 浏览</span></div><h1 style="margin:0 0 18px">${esc(p.title)}</h1><div class="mdcontent">${md(p.content)}</div></div>
${sectionHead(`${cs.length} 条回复`)}
<div class="list">${cs.length ? cs.map(c => `<div class="item"><span class="avatar" style="width:34px;height:34px;font-size:13px">${esc(String(c.username || 'U').slice(0, 1).toUpperCase())}</span><div class="body"><div class="tiny muted">${esc(c.username || '匿名')} · ${timeAgo(c.created_at)}</div><div style="margin-top:5px">${md(c.content)}</div></div></div>`).join('') : empty('还没有回复')}</div>
${ctx.user && !p.locked ? `<form class="panel" style="margin-top:18px" action="/api/forum/comments" data-json-form><input type="hidden" name="post_id" value="${p.id}">${field({ label: '写下回复', name: 'content', textarea: true, required: true })}<button class="btn btn-primary" type="submit">回复</button></form>` : `<div class="notice" style="margin-top:18px">${p.locked ? '该帖已锁定' : '登录后即可回复'}</div>`}
</div><aside class="sidebox"><div class="muted small">帖子信息</div><div class="row" style="margin-top:10px">${badge(p.status === 'published' ? '正常' : p.status, p.status === 'published' ? 'g' : 'w')}${p.pinned ? badge('置顶', 'c') : ''}${p.locked ? badge('锁定', 'r') : ''}</div><div class="hint">发布于 ${new Date(p.created_at * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC</div><a class="btn btn-sm" style="margin-top:14px" href="/forum">返回列表</a></aside></div>`;
  return await page(ctx, { title: p.title, active: 'forum', body });
}

function opt(name, label, opts, cur) {
  return `<div><label>${esc(label)}</label><select name="${esc(name)}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(cur || '') ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>`;
}

function filterForm(o, meta, action) {
  const catOpts = [['', '全部分类'], ...meta.local.map(c => [c.slug, c.name])];
  const loaderOpts = [['', '全部加载器'], ...meta.loaders.map(x => [x, x])];
  const versionOpts = [['', '全部版本'], ...meta.versions.map(x => [x, x])];
  const sortOpts = [['relevance', '相关度'], ['downloads', '下载量'], ['follows', '关注数'], ['newest', '最新发布'], ['updated', '最近更新']];
  const active = [o.category, o.loader, o.version, o.source !== 'local' ? o.source : '', o.q].filter(Boolean).length;
  return `<form class="filters modfilters" method="get" action="${action}">
<div><label>关键词</label><input name="q" value="${esc(o.q || '')}" placeholder="搜索模组…"></div>
${opt('source', '来源', [['local', '本站'], ['modrinth', 'Modrinth'], ['curseforge', 'CurseForge'], ['all', '聚合全部']], o.source)}
${opt('category', '分类', catOpts, o.category)}
${opt('loader', '加载器', loaderOpts, o.loader)}
${opt('version', 'MC 版本', versionOpts, o.version)}
${opt('index', '排序', sortOpts, o.index)}
<button class="btn btn-primary" type="submit">筛选</button></form>
${active ? `<div class="row" style="margin:-8px 0 18px"><span class="tiny muted">已启用 ${active} 个条件</span><a class="btn btn-sm btn-ghost" href="${action}">清除筛选</a></div>` : ''}`;
}

export async function modsIndex(ctx) {
  const meta = await modCategories(ctx);
  const o = {
    q: ctx.query.get('q') || '', source: ctx.query.get('source') || 'local',
    category: ctx.query.get('category') || '', loader: ctx.query.get('loader') || '',
    version: ctx.query.get('version') || '', index: ctx.query.get('index') || 'relevance',
    page: ctx.query.get('page') || 1,
    limit: Number(ctx.settings?.page_size || 20),
  };
  const r = await aggregateSearch(ctx, o);
  const qs = new URLSearchParams(Object.entries(o).filter(([k]) => k !== 'page' && k !== 'limit'));
  const body = `<div class="between" style="margin-bottom:18px"><div><h1 style="margin:0">模组库</h1><div class="muted small">${r.total} 个结果 · 按版本、加载器、分类与排序筛选</div></div><a class="btn btn-primary" href="/mods/publish">发布模组</a></div>
${filterForm(o, meta, '/mods')}
<div class="grid g3">${r.items.length ? r.items.map(modCard).join('') : empty('没有找到模组，换个来源或关键词试试')}</div>${pageNav(`/mods?${qs}`, r)}`;
  return await page(ctx, { title: '模组库', active: 'mods', body });
}

async function bucketOptions(ctx, kind) {
  const list = await buckets(ctx, kind);
  return [list.map(b => [b.id, `${b.label}${b.is_default ? '（默认）' : ''}`]), list.length];
}

export async function modsPublish(ctx) {
  const cats = await categories(ctx, 'mod');
  const [bo, n] = await bucketOptions(ctx, 'mod');
  const body = `<div style="max-width:880px"><h1>发布模组</h1><p class="muted small">文件直传你配置的存储桶，不经过 Worker；发布后可获得详情页与下载直链。</p>
${n === 0 ? '<div class="notice">尚未配置存储桶，请联系管理员在后台添加。</div>' : ''}
<form class="panel" action="/api/mods" data-json-form>
<div class="grid g2"><div>${field({ label: '名称', name: 'title', required: true, placeholder: '模组显示名称' })}</div><div>${field({ label: '自定义路径（可选）', name: 'slug', placeholder: '留空自动生成' })}</div></div>
${field({ label: '简介', name: 'summary', placeholder: '一句话介绍' })}
${field({ label: '分类', name: 'category_id', options: [['', '未分类'], ...cats.map(c => [c.id, c.name])] })}
<div class="grid g3"><div>${field({ label: '版本标签', name: 'version_label', value: '1.0.0' })}</div><div>${field({ label: '加载器（逗号分隔）', name: 'loaders', placeholder: 'forge,fabric' })}</div><div>${field({ label: 'MC 版本（逗号分隔）', name: 'mc_versions', placeholder: '1.20.1,1.21' })}</div></div>
${field({ label: '详情（Markdown）', name: 'body', textarea: true, placeholder: '更新日志、使用说明、依赖…' })}
<div class="field" data-upload="mod"><label>模组文件（预签名直传）</label><div class="grid g2"><select name="bucket_id">${bo.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select><input type="file" accept=".jar,.zip,.mrpack"></div><div class="hint" data-upload-status>选择文件后自动上传</div><div class="progress"><i></i></div></div>
<input type="hidden" name="object_key"><input type="hidden" name="bucket_id_hidden"><input type="hidden" name="direct_url"><input type="hidden" name="file_name"><input type="hidden" name="file_size"><input type="hidden" name="sha512">
<button class="btn btn-primary" type="submit">提交发布</button></form></div>`;
  return await page(ctx, { title: '发布模组', active: 'mods', body });
}

export async function modsDetail(ctx) {
  const m = await ctx.database.get('SELECT m.*,u.username,c.name AS cat_name FROM mods m LEFT JOIN users u ON u.id=m.user_id LEFT JOIN categories c ON c.id=m.category_id WHERE m.slug=?', [ctx.params.slug]);
  if (!m) return await notFound(ctx);
  if (m.status !== 'approved' && ctx.user?.role !== 'admin' && ctx.user?.id !== m.user_id) return await notFound(ctx);
  const files = await ctx.database.all('SELECT * FROM mod_files WHERE mod_id=? ORDER BY id DESC', [m.id]);
  const loaders = jparse(m.loaders, []), versions = jparse(m.mc_versions, []);
  const body = `<div class="split"><div>
<div class="panel"><div class="row" style="margin-bottom:14px">${badge(srcLabel(m.source), m.source === 'upload' ? 'b' : 'c')}${m.cat_name ? badge(m.cat_name) : ''}${badge(m.status === 'approved' ? '已发布' : m.status, m.status === 'approved' ? 'g' : 'w')}</div>
<div class="row"><div style="width:86px;flex:none"><img class="thumb" style="aspect-ratio:1/1" src="${esc(m.icon_url || '')}" alt=""></div><div><h1 style="margin:0 0 6px">${esc(m.title)}</h1><div class="muted small">${esc(m.summary)}</div><div class="tiny muted" style="margin-top:6px">${esc(m.username || '')} · 更新于 ${timeAgo(m.updated_at)} · ${fmtNum(m.downloads)} 次下载</div></div></div>
<div class="row" style="margin-top:14px">${loaders.map(x => badge(x, 'b')).join('')}${versions.slice(0, 8).map(x => badge(x)).join('')}</div></div>
${sectionHead('版本与下载')}
<div class="list">${files.length ? files.map(f => `<div class="item"><div class="body"><h3>${esc(f.version_label)} · ${esc(f.file_name)}</h3><p>${fmtSize(f.size)} · ${new Date(f.created_at * 1000).toISOString().slice(0, 10)} · ${fmtNum(f.downloads)} 下载</p><div class="row" style="margin-top:8px">${(jparse(f.mc_versions, [])).slice(0, 5).map(x => badge(x)).join('')}${(jparse(f.loaders, [])).slice(0, 3).map(x => badge(x, 'b')).join('')}</div></div><div class="row"><button class="btn btn-sm" data-copy="${esc(f.direct_url || '')}">复制直链</button><a class="btn btn-sm btn-primary" href="/d/mod/${f.id}">下载</a></div></div>`).join('') : empty('暂无文件')}</div>
${m.body ? `${sectionHead('详情')}<div class="panel mdcontent">${md(m.body)}</div>` : ''}
</div><aside class="sidebox"><div class="muted small">发布信息</div><div class="hint" style="margin-top:8px">${esc(m.slug)}</div><div class="row" style="margin-top:12px">${badge(m.source === 'upload' ? '本地存储' : srcLabel(m.source), 'b')}</div><div class="hint">外部 ID：${esc(m.external_id || '—')}</div><a class="btn btn-sm" style="margin-top:14px" href="/mods">返回模组库</a></aside></div>`;
  return await page(ctx, { title: m.title, active: 'mods', body });
}

export async function externalDetail(ctx) {
  const { source, id } = ctx.params;
  const p = source === 'modrinth' ? await modrinthProject(ctx.env, id) : source === 'curseforge' ? await curseforgeMod(ctx.env, id) : null;
  if (!p) return await notFound(ctx);
  const files = source === 'modrinth' ? await modrinthVersions(ctx.env, id) : await curseforgeFiles(ctx.env, id);
  const body = `<div class="split"><div><div class="panel"><div class="row" style="margin-bottom:14px">${badge(srcLabel(source), source === 'modrinth' ? 'g' : 'c')}</div>
<div class="row"><div style="width:86px;flex:none"><img class="thumb" style="aspect-ratio:1/1" src="${esc(p.icon || '')}" alt=""></div><div><h1 style="margin:0 0 6px">${esc(p.title)}</h1><div class="muted small">${esc(cut(p.summary, 200))}</div><div class="tiny muted" style="margin-top:6px">${esc(p.author || '')} · ${fmtNum(p.downloads)} 下载</div></div></div>
<div class="row" style="margin-top:14px">${(p.categories || []).slice(0, 8).map(x => badge(x)).join('')}${(p.loaders || []).slice(0, 4).map(x => badge(x, 'b')).join('')}</div></div>
${sectionHead('版本文件')}<div class="list">${files.length ? files.slice(0, 40).map(f => `<div class="item"><div class="body"><h3>${esc(f.label)} · ${esc(f.file || '')}</h3><p>${fmtSize(f.size)} · ${(f.mc || []).slice(0, 4).join(', ')}</p></div>${f.url ? `<a class="btn btn-sm btn-primary" href="${esc(f.url)}" target="_blank" rel="noopener">下载</a>` : badge('无直链', 'w')}</div>`).join('') : empty('暂无文件')}</div>
</div><aside class="sidebox"><div class="muted small">导入到本站</div><div class="hint">把该项目元数据保存到本站，生成发布页与分类索引，文件仍走原平台直链。</div>
<form action="/api/external/import" data-json-form style="margin-top:12px"><input type="hidden" name="source" value="${esc(source)}"><input type="hidden" name="id" value="${esc(id)}"><button class="btn btn-primary btn-sm" type="submit">导入为发布页</button></form>
<a class="btn btn-sm" style="margin-top:10px" href="/mods?source=${esc(source)}">返回列表</a></aside></div>`;
  return await page(ctx, { title: p.title, active: 'mods', body });
}

export async function skinsIndex(ctx) {
  const cats = await categories(ctx, 'skin');
  const o = { q: ctx.query.get('q') || '', category: ctx.query.get('category') || '', variant: ctx.query.get('variant') || '', page: ctx.query.get('page') || 1, limit: 24 };
  const r = await skinSearch(ctx, o);
  const tabs = `<a href="/skins" class="${!o.category ? 'on' : ''}">全部</a>` + cats.map(c => `<a href="/skins?category=${encodeURIComponent(c.slug)}" class="${o.category === c.slug ? 'on' : ''}">${esc(c.name)}</a>`).join('');
  const qs = new URLSearchParams({ q: o.q, category: o.category, variant: o.variant });
  const body = `<div class="between" style="margin-bottom:18px"><div><h1 style="margin:0">皮肤库</h1><div class="muted small">${r.total} 个材质 · 支持直链与 LittleSkin 风格 API</div></div><a class="btn btn-primary" href="/skins/publish">发布皮肤</a></div>
<div class="tabs">${tabs}</div>
<form class="filters" method="get" action="/skins" style="grid-template-columns:2fr 1fr auto"><input name="q" value="${esc(o.q)}" placeholder="搜索皮肤…"><select name="variant"><option value="">全部模型</option><option value="classic" ${o.variant === 'classic' ? 'selected' : ''}>经典</option><option value="slim" ${o.variant === 'slim' ? 'selected' : ''}>纤细</option></select><button class="btn" type="submit">搜索</button></form>
<div class="grid g4">${r.items.length ? r.items.map(skinCard).join('') : empty('没有找到皮肤')}</div>${pageNav(`/skins?${qs}`, r)}`;
  return await page(ctx, { title: '皮肤库', active: 'skins', body });
}

export async function skinsPublish(ctx) {
  const cats = await categories(ctx, 'skin');
  const [bo, n] = await bucketOptions(ctx, 'skin');
  const body = `<div style="max-width:880px"><h1>发布皮肤</h1><p class="muted small">上传 PNG 到你的存储桶，生成发布页、直链与兼容 CustomSkinLoader 的接口地址。</p>
${n === 0 ? '<div class="notice">尚未配置存储桶，请联系管理员在后台添加。</div>' : ''}
<form class="panel" action="/api/skins" data-json-form>
<div class="grid g2"><div>${field({ label: '名称', name: 'title', required: true, placeholder: '皮肤名称' })}</div><div>${field({ label: '自定义路径（可选）', name: 'slug', placeholder: '留空自动生成' })}</div></div>
${field({ label: '描述', name: 'description' })}
<div class="grid g2"><div>${field({ label: '分类', name: 'category_id', options: [['', '未分类'], ...cats.map(c => [c.id, c.name])] })}</div><div>${field({ label: '模型', name: 'variant', options: [['classic', '经典'], ['slim', '纤细']] })}</div></div>
<div class="field" data-upload="skin"><label>皮肤 PNG（64×64 / 128×128）</label><div class="grid g2"><select name="bucket_id">${bo.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select><input type="file" accept="image/png,.png"></div><div class="hint" data-upload-status>选择文件后自动上传</div><div class="progress"><i></i></div></div>
<input type="hidden" name="object_key"><input type="hidden" name="bucket_id_hidden"><input type="hidden" name="direct_url"><input type="hidden" name="file_name"><input type="hidden" name="file_size"><input type="hidden" name="sha512"><input type="hidden" name="hash">
<button class="btn btn-primary" type="submit">提交发布</button></form>
<div class="panel" style="margin-top:20px"><h3 style="margin-top:0">从 LittleSkin 导入</h3><p class="muted small">填写玩家名或材质 ID，从 LittleSkin API 拉取皮肤并转存到你的存储桶。</p>
<form action="/api/skins/littleskin" data-json-form class="grid g3"><input name="name" placeholder="玩家名"><input name="id" placeholder="或材质 ID"><button class="btn btn-sm" type="submit">导入</button></form></div></div>`;
  return await page(ctx, { title: '发布皮肤', active: 'skins', body });
}

export async function skinsDetail(ctx) {
  const x = await ctx.database.get('SELECT s.*,u.username,c.name AS cat_name FROM skins s LEFT JOIN users u ON u.id=s.user_id LEFT JOIN categories c ON c.id=s.category_id WHERE s.slug=?', [ctx.params.slug]);
  if (!x) return await notFound(ctx);
  if (x.status !== 'approved' && ctx.user?.role !== 'admin' && ctx.user?.id !== x.user_id) return await notFound(ctx);
  const b = String(ctx.env.BASE_URL || '').replace(/\/$/, '');
  const api = [`${b}/skin/${x.slug}.png`, `${b}/textures/${x.hash || x.id}`, `${b}/csl/${x.slug}.json`, `${b}/raw/${x.id}.png`];
  const body = `<div class="split"><div><div class="panel"><div class="grid g2" style="align-items:center"><img class="skinthumb" style="max-width:280px;margin:0 auto" src="/raw/${x.id}.png" alt=""><div><div class="row">${badge(x.variant === 'slim' ? '纤细' : '经典', 'b')}${x.cat_name ? badge(x.cat_name) : ''}${badge(srcLabel(x.source), 'c')}</div><h1 style="margin:14px 0 6px">${esc(x.title)}</h1><div class="muted small">${esc(x.description || '暂无描述')}</div><div class="tiny muted" style="margin:10px 0">${esc(x.username || '')} · ${timeAgo(x.created_at)} · ${fmtNum(x.downloads)} 次下载</div><div class="row"><a class="btn btn-primary" href="/d/skin/${x.id}">下载 PNG</a><button class="btn" data-copy="${esc(x.direct_url || api[0])}">复制直链</button></div></div></div></div>
${sectionHead('API 地址')}<div class="list">${api.map(u => `<div class="item"><div class="body"><h3 class="mono small">${esc(u)}</h3><p>可直接用于启动器、皮肤 Mod 或插件</p></div><button class="btn btn-sm" data-copy="${esc(u)}">复制</button></div>`).join('')}</div></div>
<aside class="sidebox"><div class="muted small">材质信息</div><div class="hint mono" style="margin-top:8px;word-break:break-all">${esc(x.hash || '—')}</div><div class="hint">${esc(x.object_key || x.external_hash || '')}</div><a class="btn btn-sm" style="margin-top:14px" href="/skins">返回皮肤库</a></aside></div>`;
  return await page(ctx, { title: x.title, active: 'skins', body });
}

export async function notFound(ctx) {
  ctx.status = 404;
  return await page(ctx, { title: '未找到', body: `<div class="empty" style="padding:80px 16px"><h2>404 · 内容不存在</h2><p class="muted">换个入口继续探索</p><a class="btn btn-primary" href="/">返回首页</a></div>`, status: 404 });
}

export async function errorPage(ctx, e) {
  ctx.status = 500;
  return await page(ctx, { title: '出错了', body: `<div class="empty" style="padding:70px 16px"><h2>暂时无法完成请求</h2><p class="muted">${esc(e?.message || '服务异常')}</p><a class="btn" href="/">返回首页</a></div>`, status: 500 });
}
