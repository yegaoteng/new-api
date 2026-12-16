import { readBody, esc, nowSec, timeAgo } from './core.js';
import { checkCsrf, csrfToken, isAdmin, isOwner, requireAdmin } from './oauth.js';
import { audit } from './db.js';
import { adminLayout, layout, badge, empty, sectionHead } from './ui.js';
import { pushNotice } from './auth.js';

const UNITS = {
  second: { label: '秒', sec: 1 }, minute: { label: '分钟', sec: 60 }, hour: { label: '小时', sec: 3600 },
  day: { label: '天', sec: 86400 }, week: { label: '周', sec: 604800 }, month: { label: '月', sec: 2592000 },
};

function fail(ctx, error, status = 400) {
  return ctx.json({ ok: false, error }, status);
}

function gate(ctx, body) {
  if (!ctx.user) return fail(ctx, 'login_required', 401);
  return checkCsrf(ctx, body?._csrf || ctx.req.headers.get('x-csrf-token'));
}

function banLeft(row) {
  return Math.max(0, Number(row?.post_ban_until || 0) - nowSec());
}

export async function banGuard(ctx, action = '发帖') {
  if (!ctx.user) return null;
  const left = banLeft(ctx.user);
  if (left > 0) return fail(ctx, `post_banned:${left}`, 403, { left, action });
  return null;
}

export function banHint(ctx) {
  const left = banLeft(ctx.user);
  if (!left) return '';
  return `<div class="notice">发帖限制中，剩余 ${humanLeft(left)}</div>`;
}

function humanLeft(sec) {
  const s = Number(sec || 0);
  if (s >= 2592000) return `${Math.ceil(s / 2592000)} 个月`;
  if (s >= 86400) return `${Math.ceil(s / 86400)} 天`;
  if (s >= 3600) return `${Math.ceil(s / 3600)} 小时`;
  if (s >= 60) return `${Math.ceil(s / 60)} 分钟`;
  return `${s} 秒`;
}

export async function createReport(ctx) {
  const b = await readBody(ctx);
  if (!ctx.user) return fail(ctx, 'login_required', 401);
  if (!(await gate(ctx, b))) return fail(ctx, 'csrf_invalid', 403);
  const kind = b.kind === 'mod' ? 'mod' : 'post';
  const id = Number(b.target_id || 0);
  const reason = String(b.reason || '').trim().slice(0, 500);
  if (!id || reason.length < 4) return fail(ctx, 'missing_fields');
  let target, title, username;
  if (kind === 'post') {
    target = await ctx.database.get('SELECT p.* FROM posts p WHERE p.id=? AND p.status=?', [id, 'published']);
  } else {
    target = await ctx.database.get('SELECT m.* FROM mods m WHERE m.id=? AND m.status=? AND m.source=?', [id, 'approved', 'upload']);
  }
  if (!target) return fail(ctx, 'target_not_found', 404);
  title = target.title || '';
  username = target.username || '匿名';
  const dup = await ctx.database.get("SELECT id FROM reports WHERE kind=? AND target_id=? AND reporter_id=? AND status='pending'", [kind, id, ctx.user.id]);
  if (dup) return fail(ctx, 'already_reported', 409);
  await ctx.database.run(
    'INSERT INTO reports(kind,target_id,reporter_id,target_username,target_title,reason,status,created_at) VALUES(?,?,?,?,?,?,?,?)',
    [kind, id, ctx.user.id, username, title, reason, 'pending', nowSec()]
  );
  await audit(ctx, `report:${kind}`, String(id));
  await pushNotice(ctx, ctx.user.id, '举报成功', `您好，您举报的${username}帖子信息成功，正在等待审核，我们会在24小时内快速受理的，最迟48小时，请耐心等待。谢谢!\n`);
  return ctx.json({ ok: true });
}

const ACTIONS = [
  ['delete_warn', '删除帖子并加以警告'],
  ['delete_ban', '删除帖子并限制发帖时长'],
  ['delete_only', '仅删除帖子'],
  ['reject', '驳回'],
];

function resultText(action, username, value, unit) {
  const u = esc(username);
  switch (action) {
    case 'delete_warn': return `您好，您举报的${u}已被受理，对于该帖，我们删除了该帖和警告了该用户，感谢您的监督!`;
    case 'delete_ban': return `您好，您举报的${u}已被受理，对于该帖，我们删除该帖并限制了其发帖时长${Number(value)}${UNITS[unit]?.label || unit || '秒'}，感谢您的监督!`;
    case 'delete_only': return `您好，您举报的${u}已被受理，对于该帖，我们仅删除了对方的帖子，感谢您的监督!`;
    default: return `您好，您举报的${u}已被受理，对于该帖，您的举报已被驳回，对方未存在言语违规!`;
  }
}

export async function handleReport(ctx) {
  const b = await readBody(ctx);
  const g = requireAdmin(ctx);
  if (g) return g;
  if (!(await gate(ctx, b))) return fail(ctx, 'csrf_invalid', 403);
  const id = Number(ctx.params.id || b.id || 0);
  const action = ACTIONS.some(a => a[0] === b.action) ? b.action : '';
  if (!id || !action) return fail(ctx, 'missing_fields');
  const r = await ctx.database.get('SELECT * FROM reports WHERE id=?', [id]);
  if (!r) return fail(ctx, 'not_found', 404);
  if (r.status !== 'pending') return fail(ctx, 'already_handled', 409);
  let value = 0, unit = null;
  if (action === 'delete_ban') {
    unit = UNITS[b.unit] ? b.unit : 'day';
    value = Math.min(9999, Math.max(1, Number(b.value || 0)));
    if (!value) return fail(ctx, 'missing_ban', 400);
  }
  const label = ACTIONS.find(a => a[0] === action)[1] + (action === 'delete_ban' ? ` ${value}${UNITS[unit].label}` : '');
  const text = resultText(action, r.target_username, value, unit);
  const uid = await targetUserId(ctx, r);
  if (action !== 'reject') {
    if (r.kind === 'post') {
      await ctx.database.run('DELETE FROM comments WHERE post_id=?', [r.target_id]);
      await ctx.database.run('DELETE FROM posts WHERE id=?', [r.target_id]);
    } else {
      await ctx.database.run('DELETE FROM mod_files WHERE mod_id=?', [r.target_id]);
      await ctx.database.run('DELETE FROM mods WHERE id=?', [r.target_id]);
    }
  }
  if (uid) {
    if (action === 'delete_warn') await pushNotice(ctx, uid, '警告', `您好，您发布的「${r.target_title}」因举报被删除并给予警告，请遵守社区规范。`);
    if (action === 'delete_ban') await ctx.database.run('UPDATE users SET post_ban_until=? WHERE id=?', [nowSec() + value * UNITS[unit].sec, uid]);
  }
  await ctx.database.run(
    "UPDATE reports SET status='handled',handler_id=?,handler_name=?,action=?,action_label=?,ban_value=?,ban_unit=?,result=?,handled_at=? WHERE id=?",
    [ctx.user.id, ctx.user.username, action, label, value, unit, text, nowSec(), id]
  );
  await audit(ctx, 'report:handle', `#${id} ${action}`);
  await pushNotice(ctx, r.reporter_id, '举报受理结果', `${text}\n`);
  return ctx.json({ ok: true, label, result: text, url: isOwner(ctx) ? '/admin/reports' : '/manage/reports' });
}

async function targetUserId(ctx, r) {
  const t = r.kind === 'post'
    ? await ctx.database.get('SELECT user_id FROM posts WHERE id=?', [r.target_id])
    : await ctx.database.get('SELECT user_id FROM mods WHERE id=?', [r.target_id]);
  return t?.user_id || null;
}

function reportCard(x, csrf, selfHandler) {
  const done = x.status === 'handled';
  const reason = `<span class="rreason ${done ? 'struck' : ''}">${esc(x.reason)}</span>`;
  const meta = `<div class="tiny muted">${esc(x.kind === 'post' ? '帖子' : '模组')} · ${esc(x.target_username)} · 「${esc(x.target_title)}」 · ${timeAgo(x.created_at)}</div>`;
  if (done) {
    return `<details class="fold repdone"><summary><span class="chip">已处理</span><b class="rtitle">#${x.id}</b>${reason}<span class="tiny muted" style="margin-left:auto">${esc(x.handler_name || '管理')}</span></summary><div class="foldbody">${meta}<div class="hint" style="margin-top:8px">${esc(x.action_label || '')}</div><div class="hint">${esc(x.result || '')}</div></div></details>`;
  }
  const opts = Object.entries(UNITS).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('');
  const forms = ACTIONS.map(([a, l]) => {
    const extra = a === 'delete_ban'
      ? `<input type="number" name="value" value="1" min="1" max="9999" style="width:64px;padding:5px 7px"><select name="unit" style="width:auto;padding:5px 7px">${opts}</select>`
      : '';
    return `<form action="/api/reports/${x.id}/handle" data-json-form class="row" style="gap:6px"><input type="hidden" name="_csrf" value="${esc(csrf)}">${extra}<button class="btn btn-sm ${a === 'reject' ? '' : 'btn-danger'}" type="submit" ${a === 'reject' ? '' : 'data-confirm="确定处理该举报？"'}>${l}</button></form>`;
  }).join('');
  return `<details class="fold repcard" open><summary><span class="chip w">待处理</span><b class="rtitle">#${x.id}</b>${reason}<span class="tiny muted" style="margin-left:auto">${timeAgo(x.created_at)}</span></summary><div class="foldbody">${meta}<div class="row" style="flex-wrap:wrap;gap:8px;margin-top:12px">${forms}</div></div></details>`;
}

export async function reportsView(ctx, csrf) {
  const rows = await ctx.database.all('SELECT * FROM reports ORDER BY CASE WHEN status=\'pending\' THEN 0 ELSE 1 END, id DESC LIMIT 200');
  const pending = rows.filter(r => r.status === 'pending').length;
  return `<h1 style="margin-top:0">举报处理 <span class="chip w">${pending} 待处理</span></h1>
<p class="muted small">处理按钮对全部管理可见；任一管理（含站长）处理后，其他管理看到已处理并折叠成灰色一行。</p>
<div class="list">${rows.length ? rows.map(r => reportCard(r, csrf, r.handler_id === ctx.user.id)).join('') : empty('暂无举报')}</div>`;
}

export async function manageUsers(ctx) {
  const rows = await ctx.database.all('SELECT id,username,email,last_ip,role,status,created_at,last_login FROM users ORDER BY id DESC LIMIT 200');
  const body = rows.map(x => `<details class="fold userfold"><summary><span class="chip ${x.id === 1 ? 'c' : ''}">#${x.id}</span><b>${esc(x.username)}</b><span class="tiny muted">${esc(x.email || '')}</span></summary><div class="foldbody"><div class="grid g2" style="gap:8px"><div><div class="tiny muted">用户名</div><div>${esc(x.username)}</div></div><div><div class="tiny muted">邮箱</div><div>${esc(x.email || '—')}</div></div><div><div class="tiny muted">IP</div><div class="mono">${esc(x.last_ip || '—')}</div></div><div><div class="tiny muted">角色</div><div>${x.id === 1 ? '站长' : x.role === 'admin' ? '管理员' : '成员'}</div></div></div></div></details>`).join('');
  return `<h1 style="margin-top:0">用户查看</h1><p class="muted small">仅可查看 IP、用户名、邮箱，不能封禁或删除用户。</p>${body || empty('暂无用户')}`;
}

const MANAGE_SECTIONS = [['review', '待审审核'], ['reports', '举报处理'], ['users', '用户查看']];

export async function managePage(ctx) {
  const g = requireAdmin(ctx);
  if (g) return g;
  const csrf = await csrfToken(ctx);
  const section = MANAGE_SECTIONS.some(s => s[0] === ctx.params.section) ? ctx.params.section : 'review';
  let body;
  if (section === 'reports') body = await reportsView(ctx, csrf);
  else if (section === 'users') body = await manageUsers(ctx);
  else {
    const { review } = await import('./admin.js');
    body = await review(ctx, csrf);
  }
  return await layout(ctx, {
    title: `管理权 · ${ctx.settings?.site_name || 'xfan mc'}`, crumb: '管理权',
    activePath: '/manage', settings: ctx.settings || {},
    body: `<div class="admin"><aside class="subnav">${MANAGE_SECTIONS.map(([k, t]) => `<a href="/manage/${k}" class="${section === k ? 'on' : ''}">${t}</a>`).join('')}</aside><div>${body}</div></div>`,
  });
}

export async function notifyPush(ctx) {
  const g = requireAdmin(ctx);
  if (g) return g;
  const b = await readBody(ctx);
  if (!(await gate(ctx, b))) return fail(ctx, 'csrf_invalid', 403);
  if (!isOwner(ctx)) return fail(ctx, 'owner_only', 403);
  const title = String(b.title || '站点通知').trim().slice(0, 120);
  const text = String(b.body || '').trim().slice(0, 4000);
  if (!text) return fail(ctx, 'missing_fields');
  const id = Number(b.id || 0);
  const rows = id
    ? await ctx.database.all('SELECT id FROM users WHERE id=?', [id])
    : await ctx.database.all('SELECT id FROM users');
  for (const r of rows) await pushNotice(ctx, r.id, title, text);
  await audit(ctx, 'notify:push', `${id ? `user:${id}` : 'all'} ${rows.length}`);
  return ctx.json({ ok: true, count: rows.length });
}
