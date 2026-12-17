import { readBody, esc, timeAgo, fmtSize, nowSec } from './core.js';
import { writeSetting, audit } from './db.js';
import { adminLayout, badge, empty, statusChip, statCard, sectionHead } from './ui.js';
import { requireAdmin, checkCsrf, csrfToken, isOwner } from './oauth.js';
import { buckets, saveBucket, headObject } from './s3.js';
import { reportsView } from './moderation.js';
import { pushNotice } from './auth.js';

const SECTIONS = ['overview', 'database', 'reports', 'users', 'categories', 'posts', 'mods', 'skins', 'buckets', 'settings', 'logs'];
const REVIEW_SECTIONS = [['review', '待审审核']];

function form(csrf, name, section, inner, label = '保存', confirm = '') {
  return `<form method="post" action="/admin/action/${name}" class="row" style="gap:6px;flex-wrap:nowrap"><input type="hidden" name="_csrf" value="${esc(csrf)}"><input type="hidden" name="section" value="${esc(section)}">${inner}<button class="btn btn-sm ${confirm ? 'btn-danger' : ''}" type="submit" ${confirm ? `data-confirm="${esc(confirm)}"` : ''}>${esc(label)}</button></form>`;
}

function sel(name, opts, cur) {
  return `<select name="${name}" style="width:auto;min-width:88px;padding:6px 9px;font-size:12.5px">${opts.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(cur) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
}

function table(head, rows) {
  return `<div class="tablewrap"><table><thead><tr>${head.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows || ''}</tbody></table></div>`;
}

function fmtNum(n) {
  const v = Number(n || 0);
  return v >= 10000 ? `${(v / 10000).toFixed(1)}万` : String(v);
}

export async function review(ctx, csrf) {
  const [posts, mods, skins] = await Promise.all([
    ctx.database.all("SELECT p.* FROM posts p WHERE p.status='pending' ORDER BY p.created_at DESC LIMIT 100"),
    ctx.database.all("SELECT m.* FROM mods m WHERE m.status='pending' ORDER BY m.created_at DESC LIMIT 100"),
    ctx.database.all("SELECT s.* FROM skins s WHERE s.status='pending' ORDER BY s.created_at DESC LIMIT 100"),
  ]);
  const block = (title, kind, rows, label) => `<div class="panel" style="margin-bottom:18px">${sectionHead(`${title}（${rows.length}）`)}<div class="list">${rows.length ? rows.map(x => `<div class="item"><div class="body"><h3>${esc(x.title)}</h3><p>${esc(x.username || '')} · ${timeAgo(x.created_at)} · ${esc(cut(x.content || x.summary || x.description || '', 90))}</p></div><div class="row">${form(csrf, 'review-approve', 'review', `<input type="hidden" name="kind" value="${kind}"><input type="hidden" name="id" value="${x.id}">`, '通过')}${form(csrf, 'review-reject', 'review', `<input type="hidden" name="kind" value="${kind}"><input type="hidden" name="id" value="${x.id}">`, '拒绝', '确认拒绝？')}</div></div>`).join('') : empty('暂无待审内容')}</div></div>`;
  return `<h1 style="margin-top:0">待审审核</h1><p class="muted small">管理员仅可审核内容，站长与管理员发布的内容自动通过，不进入此列表。</p>
${block('帖子', 'post', posts)}${block('模组', 'mod', mods)}${block('皮肤', 'skin', skins)}`;
}

function cut(s, n) {
  const t = String(s || '').replace(/\s+/g, ' ');
  return t.length > n ? `${t.slice(0, n)}…` : t;
}

async function overview(ctx, csrf) {
  const [u, p, m, s, b, pend, logs] = await Promise.all([
    ctx.database.get('SELECT COUNT(*) AS n FROM users'),
    ctx.database.get('SELECT COUNT(*) AS n FROM posts'),
    ctx.database.get('SELECT COUNT(*) AS n FROM mods'),
    ctx.database.get('SELECT COUNT(*) AS n FROM skins'),
    ctx.database.get('SELECT COUNT(*) AS n FROM buckets'),
    ctx.database.get("SELECT COUNT(*) AS n FROM posts WHERE status='pending'"),
    ctx.database.all('SELECT l.*,u.username FROM audit_logs l LEFT JOIN users u ON u.id=l.user_id ORDER BY l.id DESC LIMIT 12'),
  ]);
  const waiting = await ctx.database.all("SELECT 'mod' AS kind,id,title,created_at FROM mods WHERE status='pending' UNION ALL SELECT 'skin',id,title,created_at FROM skins WHERE status='pending' UNION ALL SELECT 'post',id,title,created_at FROM posts WHERE status='pending' ORDER BY created_at DESC LIMIT 10");
  return `<h1 style="margin-top:0">概览 <span class="chip b">站长</span></h1><div class="statgrid">${statCard('用户', u?.n || 0)}${statCard('帖子', p?.n || 0)}${statCard('模组', m?.n || 0)}${statCard('皮肤', s?.n || 0)}${statCard('存储桶', b?.n || 0)}${statCard('待审核', pend?.n || 0)}</div>
<div class="grid g2"><div class="panel">${sectionHead('待审核内容')}<div class="list">${waiting.length ? waiting.map(x => `<div class="item"><div class="body"><h3>${esc(x.title)}</h3><p>${esc({ mod: '模组', skin: '皮肤', post: '帖子' }[x.kind])} · ${timeAgo(x.created_at)}</p></div><a class="btn btn-sm" href="/admin/review">去审核</a></div>`).join('') : empty('没有待审核内容')}</div></div>
<div class="panel">${sectionHead('最近操作')}<div class="list">${logs.length ? logs.map(l => `<div class="item"><div class="body"><h3>${esc(l.action)}</h3><p>${esc(l.detail)} · ${esc(l.username || '系统')} · ${timeAgo(l.created_at)}</p></div></div>`).join('') : empty('暂无记录')}</div></div></div>`;
}

const ROLE = [['user', '成员'], ['admin', '管理员']];
const STATUS = [['active', '正常'], ['banned', '封禁']];

async function users(ctx, csrf) {
  const [rows, allTitles, grants] = await Promise.all([
    ctx.database.all('SELECT * FROM users ORDER BY id DESC LIMIT 200'),
    ctx.database.all('SELECT slug,name FROM titles ORDER BY sort'),
    ctx.database.all('SELECT user_id,title_slug FROM user_titles'),
  ]);
  const own = new Map();
  for (const g of grants) { if (!own.has(g.user_id)) own.set(g.user_id, new Set()); own.get(g.user_id).add(g.title_slug); }
  const items = rows.map(x => {
    const owner = x.id === 1;
    const on = own.get(x.id) || new Set();
    const checks = allTitles.map(t => {
      const fixed = owner && ['owner', 'admin'].includes(t.slug);
      return `<label class="dlcheck" style="margin-right:10px"><input type="checkbox" name="t_${esc(t.slug)}" ${fixed || on.has(t.slug) ? 'checked' : ''} ${fixed ? 'disabled' : ''}>${esc(t.name)}</label>`;
    }).join('');
    const info = `<div class="grid g2" style="gap:8px;margin-bottom:12px">
<div><div class="tiny muted">用户名</div><div>${esc(x.username)}</div></div>
<div><div class="tiny muted">邮箱</div><div>${esc(x.email || '—')}</div></div>
<div><div class="tiny muted">最近 IP</div><div class="mono">${esc(x.last_ip || '—')}</div></div>
<div><div class="tiny muted">来源 / 角色</div><div>${esc(x.provider)} · ${owner ? '站长' : (x.role === 'admin' ? '管理员' : '成员')}</div></div>
<div><div class="tiny muted">当前头衔</div><div>${esc(x.active_title || 'member')}</div></div>
<div><div class="tiny muted">最近登录</div><div>${timeAgo(x.last_login)}</div></div></div>`;
    const push = `<div class="muted small" style="margin:10px 0 6px">推送站内邮件</div>${form(csrf, 'notify-push', 'users', `<input type="hidden" name="id" value="${x.id}"><input name="title" value="站点通知" style="width:110px;padding:6px 9px;font-size:12.5px"><input name="body" placeholder="通知内容" style="min-width:170px;padding:6px 9px;font-size:12.5px">`, '推送')}`;
    const titleForm = `<div class="muted small" style="margin-bottom:6px">头衔权限</div>${form(csrf, 'user-titles', 'users', `<input type="hidden" name="id" value="${x.id}"><div class="row" style="gap:4px">${checks}</div>`, '保存头衔')}`;
    const ops = owner ? `<span class="tiny muted">唯一站长，不可修改</span>${titleForm}${push}` :
      `<div class="row" style="margin-bottom:10px">${form(csrf, 'user-role', 'users', `<input type="hidden" name="id" value="${x.id}">${sel('role', ROLE, x.role)}`, '改角色')}${form(csrf, 'user-status', 'users', `<input type="hidden" name="id" value="${x.id}">${sel('status', STATUS, x.status)}`, '状态')}</div>
${titleForm}${push}`;
    return `<details class="fold userfold"><summary><span class="chip ${owner ? 'c' : ''}">#${x.id}</span><b>${esc(x.username)}</b><span class="tiny muted">${esc(x.email || '')}</span><span class="tiny muted" style="margin-left:auto">${timeAgo(x.last_login)}</span></summary><div class="foldbody">${info}${ops}</div></details>`;
  }).join('');
  return `<h1 style="margin-top:0">用户管理</h1><p class="muted small">点击用户展开详细信息、IP、角色与头衔权限；站长固定为 ID 1，唯一且不可更改。站长的彩蛋头衔可在此取消勾选。</p>
<div class="panel" style="margin-bottom:16px">${sectionHead('一键推送', '向全部用户推送站内邮件')}${form(csrf, 'notify-all', 'users', `<input name="title" value="站点通知" style="width:140px;padding:6px 9px;font-size:12.5px"><input name="body" placeholder="通知内容" style="min-width:220px;padding:6px 9px;font-size:12.5px">`, '全部推送')}</div>
${items || empty('暂无用户')}`;
}

async function cats(ctx, csrf) {
  const rows = await ctx.database.all('SELECT * FROM categories ORDER BY kind,sort,id');
  const body = rows.map(x => `<tr><td>${x.id}</td><td>${badge(x.kind, x.kind === 'forum' ? 'b' : x.kind === 'mod' ? 'g' : 'c')}</td><td>${esc(x.name)}</td><td class="mono small">${esc(x.slug)}</td><td>${x.sort}</td><td>${form(csrf, 'category-delete', 'categories', `<input type="hidden" name="id" value="${x.id}">`, '删除', '确认删除该分类？')}</td></tr>`).join('');
  const add = `<div class="panel" style="margin-top:20px"><h3 style="margin-top:0">新增分类</h3>${form(csrf, 'category-add', 'categories', `<select name="kind" style="width:auto"><option value="forum">论坛</option><option value="mod">模组</option><option value="skin">皮肤</option></select><input name="name" placeholder="名称" style="width:auto" required><input name="slug" placeholder="slug" style="width:auto" required><input name="sort" type="number" value="10" style="width:90px">`, '添加')}</div>`;
  return `<h1 style="margin-top:0">分类管理</h1><div class="panel">${table(['ID', '类型', '名称', 'Slug', '排序', '操作'], body)}</div>${add}`;
}

async function posts(ctx, csrf) {
  const rows = await ctx.database.all('SELECT p.* FROM posts p ORDER BY p.id DESC LIMIT 200');
  const body = rows.map(x => `<tr><td>${x.id}</td><td><a href="/forum/${x.id}">${esc(x.title)}</a></td><td>${esc(x.username || '')}</td><td>${statusChip(x.status)}</td><td>${x.pinned ? badge('置顶', 'c') : ''}${x.locked ? badge('锁定', 'w') : ''}</td><td><div class="row">${form(csrf, 'post-update', 'posts', `<input type="hidden" name="id" value="${x.id}">${sel('status', [['published', '显示'], ['hidden', '隐藏']], x.status)}${sel('pinned', [[0, '不置顶'], [1, '置顶']], x.pinned)}${sel('locked', [[0, '未锁'], [1, '锁定']], x.locked)}`, '更新')}${form(csrf, 'post-delete', 'posts', `<input type="hidden" name="id" value="${x.id}">`, '删除', '确认删除帖子？')}</div></td></tr>`).join('');
  return `<h1 style="margin-top:0">帖子管理</h1><div class="panel">${table(['ID', '标题', '作者', '状态', '标记', '操作'], body || '')}</div>`;
}

const APPROVE = [['pending', '待审核'], ['approved', '已发布'], ['rejected', '已拒绝']];

async function mods(ctx, csrf) {
  const rows = await ctx.database.all('SELECT m.* FROM mods m ORDER BY m.id DESC LIMIT 200');
  const body = rows.map(x => `<tr><td>${x.id}</td><td><a href="/mods/${encodeURIComponent(x.slug)}">${esc(x.title)}</a><div class="tiny muted mono">${esc(x.slug)}</div></td><td>${esc(x.username || '')}</td><td>${badge(x.source, x.source === 'upload' ? 'b' : 'c')}</td><td>${statusChip(x.status)}</td><td>${fmtNum(x.downloads)}</td><td><div class="row">${form(csrf, 'mod-update', 'mods', `<input type="hidden" name="id" value="${x.id}">${sel('status', APPROVE, x.status)}${sel('featured', [[0, '普通'], [1, '推荐']], x.featured)}`, '更新')}${form(csrf, 'mod-delete', 'mods', `<input type="hidden" name="id" value="${x.id}">`, '删除', '确认删除模组及其文件记录？')}</div></td></tr>`).join('');
  return `<h1 style="margin-top:0">模组管理</h1><div class="panel">${table(['ID', '名称', '发布者', '来源', '状态', '下载', '操作'], body || '')}</div>`;
}

async function skins(ctx, csrf) {
  const rows = await ctx.database.all('SELECT s.* FROM skins s ORDER BY s.id DESC LIMIT 200');
  const body = rows.map(x => `<tr><td>${x.id}</td><td><a href="/skins/${encodeURIComponent(x.slug)}">${esc(x.title)}</a><div class="tiny muted mono">${esc(x.slug)}</div></td><td>${esc(x.username || '')}</td><td>${badge(x.variant === 'slim' ? '纤细' : '经典')}</td><td>${statusChip(x.status)}</td><td>${fmtNum(x.downloads)}</td><td><div class="row">${form(csrf, 'skin-update', 'skins', `<input type="hidden" name="id" value="${x.id}">${sel('status', APPROVE, x.status)}${sel('featured', [[0, '普通'], [1, '推荐']], x.featured)}`, '更新')}${form(csrf, 'skin-delete', 'skins', `<input type="hidden" name="id" value="${x.id}">`, '删除', '确认删除皮肤记录？')}</div></td></tr>`).join('');
  return `<h1 style="margin-top:0">皮肤管理</h1><div class="panel">${table(['ID', '名称', '发布者', '模型', '状态', '下载', '操作'], body || '')}</div>`;
}

async function bucketsPage(ctx, csrf) {
  const rows = await ctx.database.all('SELECT * FROM buckets ORDER BY id DESC');
  const editing = ctx.query.get('edit');
  const cur = editing ? rows.find(x => String(x.id) === editing) : null;
  const body = rows.map(x => `<tr><td>${x.id}</td><td>${esc(x.label)}<div class="tiny muted mono">${esc(x.name)}</div></td><td class="mono small">${esc(x.endpoint)}</td><td>${badge(x.kind, 'b')}${x.force_path_style ? badge('path', 'c') : badge('vhost', 'w')}</td><td>${x.public_base_url ? `<span class="tiny mono">${esc(x.public_base_url)}</span>` : '<span class="tiny muted">预签名</span>'}</td><td>${x.is_default ? badge('默认', 'g') : ''}${statusChip(x.status)}</td><td><div class="row"><a class="btn btn-sm" href="/admin/buckets?edit=${x.id}">编辑</a>${form(csrf, 'bucket-test', 'buckets', `<input type="hidden" name="id" value="${x.id}">`, '测试')}${form(csrf, 'bucket-default', 'buckets', `<input type="hidden" name="id" value="${x.id}">`, '设默认')}${form(csrf, 'bucket-delete', 'buckets', `<input type="hidden" name="id" value="${x.id}">`, '删除', '确认删除存储桶配置？')}</div></td></tr>`).join('');
  const msg = ctx.query.get('msg');
  const f = `<div class="panel" style="margin-top:20px"><h3 style="margin-top:0">${cur ? `编辑存储桶 #${cur.id}` : '添加存储桶'}</h3>${msg ? `<div class="notice">${esc(msg)}</div>` : ''}
<form method="post" action="/admin/action/bucket-save" class="grid g2"><input type="hidden" name="_csrf" value="${esc(csrf)}"><input type="hidden" name="section" value="buckets"><input type="hidden" name="id" value="${cur ? cur.id : ''}">
<input name="label" placeholder="显示名称" value="${esc(cur?.label || '')}" required><input name="name" placeholder="桶名" value="${esc(cur?.name || '')}" required>
<input name="endpoint" placeholder="S3 端点 https://..." value="${esc(cur?.endpoint || '')}" required><input name="region" placeholder="区域 auto" value="${esc(cur?.region || 'auto')}">
<input name="access_key_id" placeholder="Access Key ID" value="${esc(cur?.access_key_id || '')}" required><input name="secret_access_key" type="password" placeholder="${cur ? '留空不修改' : 'Secret Access Key'}" ${cur ? '' : 'required'}>
<input name="public_base_url" placeholder="公开直链域名（可选）" value="${esc(cur?.public_base_url || '')}"><select name="kind"><option value="both" ${cur?.kind === 'both' ? 'selected' : ''}>模组与皮肤</option><option value="mod" ${cur?.kind === 'mod' ? 'selected' : ''}>仅模组</option><option value="skin" ${cur?.kind === 'skin' ? 'selected' : ''}>仅皮肤</option></select>
<select name="force_path_style"><option value="1" ${cur?.force_path_style !== 0 ? 'selected' : ''}>路径风格（推荐）</option><option value="0" ${cur?.force_path_style === 0 ? 'selected' : ''}>虚拟主机风格</option></select><select name="is_default"><option value="0" ${!cur?.is_default ? 'selected' : ''}>普通</option><option value="1" ${cur?.is_default ? 'selected' : ''}>默认桶</option></select>
<button class="btn btn-primary" type="submit">保存配置</button></form></div>`;
  return `<h1 style="margin-top:0">存储桶</h1><p class="muted small">密钥经 AES-GCM 加密后存放于 D1，支持多桶分别用于模组与皮肤。</p><div class="panel">${table(['ID', '名称', 'Endpoint', '类型', '直链', '状态', '操作'], body || '')}</div>${f}`;
}

async function databasePage(ctx, csrf) {
  const st = ctx.database.stats();
  const mb = n => `${(Number(n || 0) / 1048576).toFixed(1)} MB`;
  const items = [
    ['登录凭据后端', 'Cloudflare D1（固定，永不写入 Neon）'],
    ['内容后端', st.contentBackend === 'neon' ? 'Neon（帖子 / 评论 / 模组 / 模组文件 / 皮肤 / 分类）' : 'Cloudflare D1（Neon 未配置）'],
    ['运行模式', { auto: '自动（配置 Neon 后内容即刻走 Neon）', d1: '强制 D1（内容也留在 D1）', neon: '强制 Neon（仅内容）' }[st.mode] || st.mode],
    ['Neon 连接串', st.neonConfigured ? '已配置（Secret）' : '未配置，当前纯 D1 运行'],
    ['Neon 主机', st.host || '—'],
    ['D1 容量 / 内容上限', `${mb(st.capacityBytes)} / ${mb(st.contentLimitBytes)}（95%）`],
    ['凭据预留', `5%（${mb(st.capacityBytes - st.contentLimitBytes)}，仅供 users / sessions / oauth_states / email_codes）`],
    ['内容写入估算', mb(st.usedEstimate)],
    ['操作日志保留', '15 天，自动清理'],
    ['自动切换', st.autoSwitched ? `已触发 · ${st.switchedAt ? timeAgo(st.switchedAt) : '本次运行'}` : '未触发'],
    ['最近错误', st.lastError || '—'],
    ['D1 绑定', 'xfan-db · DB'],
  ];
  const rows = items.map(([k, v]) => `<div><div class="tiny muted">${esc(k)}</div><div>${esc(v)}</div></div>`).join('');
  return `<h1 style="margin-top:0">数据库</h1><p class="muted small">D1 预留 5% 空间专供登录凭据；Neon 只存帖子、评论、模组、模组文件、皮肤、分类。后台操作日志保留 15 天。不配置 Neon 也能完整运行。</p>
<div class="panel"><div class="grid g2" style="gap:12px">${rows}</div></div>
<div class="panel" style="margin-top:14px">${sectionHead('运行模式')}
<div class="row" style="flex-wrap:wrap;gap:10px">
${form(csrf, 'db-mode', 'database', '<input type="hidden" name="mode" value="auto">', '自动')}
${form(csrf, 'db-mode', 'database', '<input type="hidden" name="mode" value="d1">', '强制 D1')}
${form(csrf, 'db-mode', 'database', '<input type="hidden" name="mode" value="neon">', '强制 Neon')}
${form(csrf, 'db-test', 'database', '', '测试 Neon 连接')}
</div></div>
<div class="panel" style="margin-top:14px"><div class="muted small">首次启用 Neon 请在 Neon SQL Editor 执行一次 <code>schema_neon.sql</code>（只建内容表），连接串写入 <code>NEON_DATABASE_URL</code> Secret 即刻生效。切换不迁移已有数据；凭据始终留在 D1，切换后无需重新登录。</div></div>`;
}

async function settingsPage(ctx, csrf) {
  const s = ctx.settings || {};
  const keys = [
    ['site_name', '站点名称'], ['site_tagline', '副标题'], ['announcement', '首页公告'], ['footer', '页脚'],
    ['mod_auto_approve', '模组免审核 (1/0)'], ['skin_auto_approve', '皮肤免审核 (1/0)'],
    ['allow_comment', '允许评论 (1/0)'], ['page_size', '每页数量'], ['welcome_notices', '新用户加入通知 (每行一条，可配置多条)'],
  ];
  return `<h1 style="margin-top:0">站点设置</h1><form method="post" action="/admin/action/settings-save" class="panel"><input type="hidden" name="_csrf" value="${esc(csrf)}"><input type="hidden" name="section" value="settings"><div class="grid g2">${keys.map(([k, l]) => `<div class="field"><label>${esc(l)}</label>${k === 'welcome_notices' ? `<textarea name="${esc(k)}" rows="4" style="width:100%">${esc(s[k] || '')}</textarea>` : `<input name="${esc(k)}" value="${esc(s[k] || '')}">`}</div>`).join('')}</div><button class="btn btn-primary" type="submit">保存设置</button></form>`;
}

async function logsPage(ctx) {
  const rows = await ctx.database.all('SELECT l.*,u.username FROM audit_logs l LEFT JOIN users u ON u.id=l.user_id ORDER BY l.id DESC LIMIT 300');
  const body = rows.map(x => `<tr><td>${x.id}</td><td>${esc(x.action)}</td><td>${esc(x.username || '系统')}</td><td class="small">${esc(x.detail)}</td><td>${timeAgo(x.created_at)}</td></tr>`).join('');
  return `<h1 style="margin-top:0">审计日志</h1><div class="panel">${table(['ID', '操作', '用户', '详情', '时间'], body || '')}</div>`;
}

export async function adminPage(ctx) {
  const g = requireAdmin(ctx);
  if (g) return g;
  const owner = isOwner(ctx);
  const csrf = await csrfToken(ctx);
  if (!owner) {
    const body = await review(ctx, csrf);
    return await adminLayout(ctx, 'review', body, ctx.settings || {}, REVIEW_SECTIONS);
  }
  const map = {
    overview, users, categories: cats, posts, mods, skins, review, reports: reportsView, database: databasePage,
    buckets: bucketsPage, settings: settingsPage, logs: logsPage,
  };
  const section = map[ctx.params.section || ''] ? ctx.params.section : 'overview';
  const body = await map[section](ctx, csrf);
  return await adminLayout(ctx, section, body, ctx.settings || {}, adminLayoutSections());
}

function adminLayoutSections() {
  return [['overview', '概览'], ['database', '数据库'], ['review', '待审审核'], ['reports', '举报处理'], ['users', '用户'], ['categories', '分类'], ['posts', '帖子'], ['mods', '模组'], ['skins', '皮肤'], ['buckets', '存储桶'], ['settings', '站点设置'], ['logs', '审计日志']];
}

export async function adminAction(ctx) {
  const g = requireAdmin(ctx);
  if (g) return g;
  const b = await readBody(ctx);
  if (!(await checkCsrf(ctx, b._csrf))) return ctx.text('403', 403);
  const name = ctx.params.name;
  const owner = isOwner(ctx);
  if (!owner && !['review-approve', 'review-reject'].includes(name)) return ctx.text('403', 403);
  const back = !owner && (b.section === 'review' || !b.section) ? '/manage/review' : `/admin/${SECTIONS.includes(b.section) || b.section === 'review' ? b.section : (owner ? 'overview' : 'review')}`;
  const id = Number(b.id || 0);
  switch (name) {
    case 'review-approve':
    case 'review-reject': {
      const st = name === 'review-approve' ? 1 : 0;
      if (b.kind === 'post') await ctx.database.run('UPDATE posts SET status=?,updated_at=? WHERE id=?', [st ? 'published' : 'hidden', nowSec(), id]);
      else if (b.kind === 'mod') await ctx.database.run("UPDATE mods SET status=?,updated_at=? WHERE id=? AND status='pending'", [st ? 'approved' : 'rejected', nowSec(), id]);
      else if (b.kind === 'skin') await ctx.database.run("UPDATE skins SET status=? WHERE id=? AND status='pending'", [st ? 'approved' : 'rejected', id]);
      break;
    }
    case 'user-role':
      if (id === 1) break;
      await ctx.database.run('UPDATE users SET role=? WHERE id=?', [b.role === 'admin' ? 'admin' : 'user', id]);
      break;
    case 'db-mode':
      if (!owner) break;
      if (['auto', 'd1', 'neon'].includes(b.mode)) {
        await writeSetting(ctx, 'db_backend', b.mode);
        ctx.database.setMode(b.mode);
      }
      return ctx.redirect('/admin/database');
    case 'db-test': {
      if (!owner) break;
      let msg;
      try { msg = await ctx.database.pingNeon() ? 'Neon 连接正常' : 'Neon 未返回预期结果'; }
      catch (e) { msg = `Neon 连接失败：${String(e.message || e).slice(0, 160)}`; }
      return ctx.redirect('/admin/database?msg=' + encodeURIComponent(msg));
    }
    case 'notify-push':
    case 'notify-all': {
      if (!owner) break;
      const title = String(b.title || '站点通知').trim().slice(0, 120) || '站点通知';
      const text = String(b.body || '').trim().slice(0, 4000);
      if (!text) break;
      const rows = name === 'notify-push' && id
        ? await ctx.database.all('SELECT id FROM users WHERE id=?', [id])
        : await ctx.database.all('SELECT id FROM users');
      for (const u of rows) await pushNotice(ctx, u.id, title, text);
      await audit(ctx, 'notify:push', `${name} ${rows.length}`);
      return ctx.redirect('/admin/users?msg=' + encodeURIComponent(`已推送 ${rows.length} 位用户`));
    }
    case 'user-titles': {
      const list = await ctx.database.all('SELECT slug FROM titles');
      for (const t of list) {
        if (id === 1 && ['owner', 'admin'].includes(t.slug)) continue;
        if (String(b[`t_${t.slug}`] || '') === 'on') await ctx.database.run('INSERT OR IGNORE INTO user_titles(user_id,title_slug) VALUES(?,?)', [id, t.slug]);
        else await ctx.database.run('DELETE FROM user_titles WHERE user_id=? AND title_slug=?', [id, t.slug]);
      }
      break;
    }
    case 'user-status':
      if (id === 1) break;
      await ctx.database.run('UPDATE users SET status=? WHERE id=?', [b.status === 'banned' ? 'banned' : 'active', id]);
      if (b.status === 'banned') await ctx.database.run('DELETE FROM sessions WHERE user_id=?', [id]);
      break;
    case 'category-add':
      await ctx.database.run('INSERT OR IGNORE INTO categories(kind,slug,name,description,sort) VALUES(?,?,?,?,?)', [b.kind, slug(b.slug), String(b.name || '').slice(0, 60), '', Number(b.sort || 10)]);
      break;
    case 'category-delete':
      await ctx.database.run('DELETE FROM categories WHERE id=?', [id]);
      break;
    case 'post-update':
      await ctx.database.run('UPDATE posts SET status=?,pinned=?,locked=?,updated_at=? WHERE id=?', [b.status === 'hidden' ? 'hidden' : 'published', Number(b.pinned) ? 1 : 0, Number(b.locked) ? 1 : 0, nowSec(), id]);
      break;
    case 'post-delete':
      await ctx.database.run('DELETE FROM comments WHERE post_id=?', [id]);
      await ctx.database.run('DELETE FROM posts WHERE id=?', [id]);
      break;
    case 'mod-update':
      await ctx.database.run('UPDATE mods SET status=?,featured=?,updated_at=? WHERE id=?', [APPROVE.some(x => x[0] === b.status) ? b.status : 'pending', Number(b.featured) ? 1 : 0, nowSec(), id]);
      break;
    case 'mod-delete':
      await ctx.database.run('DELETE FROM mod_files WHERE mod_id=?', [id]);
      await ctx.database.run('DELETE FROM mods WHERE id=?', [id]);
      break;
    case 'skin-update':
      await ctx.database.run('UPDATE skins SET status=?,featured=? WHERE id=?', [APPROVE.some(x => x[0] === b.status) ? b.status : 'pending', Number(b.featured) ? 1 : 0, id]);
      break;
    case 'skin-delete':
      await ctx.database.run('DELETE FROM skins WHERE id=?', [id]);
      break;
    case 'bucket-save':
      if (b.label && b.name && b.endpoint) await saveBucket(ctx, b);
      break;
    case 'bucket-default':
      await ctx.database.run('UPDATE buckets SET is_default=0');
      await ctx.database.run('UPDATE buckets SET is_default=1 WHERE id=?', [id]);
      break;
    case 'bucket-delete':
      await ctx.database.run('DELETE FROM buckets WHERE id=?', [id]);
      break;
    case 'bucket-test': {
      const list = await buckets(ctx);
      const hit = list.find(x => x.id === id);
      if (hit) {
        try {
          const r = await headObject(ctx, hit, '');
          return ctx.redirect(`/admin/buckets?msg=${encodeURIComponent(`连通正常，HTTP ${r.status}`)}`);
        } catch (e) {
          return ctx.redirect(`/admin/buckets?msg=${encodeURIComponent(`连接失败：${e.message}`)}`);
        }
      }
      break;
    }
    case 'settings-save':
      for (const [k, v] of Object.entries(b)) {
        if (['_csrf', 'section'].includes(k)) continue;
        await writeSetting(ctx, k, String(v).slice(0, 2000));
      }
      break;
    default:
      return ctx.text('404', 404);
  }
  await audit(ctx, `admin:${name}`, `${id || b.kind || b.label || ''}`);
  return ctx.redirect(back);
}

function slug(s) {
  return String(s || '').toLowerCase().trim().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-').slice(0, 60) || 'new';
}
