import { readBody, nowSec } from './core.js';
import { audit } from './db.js';
import { checkCsrf, isAdmin, isOwner, loadSession } from './oauth.js';
import { randomHex } from './crypto.js';
import { banGuard } from './moderation.js';
import { presignUpload, getBucket, publicUrl, putObject } from './s3.js';
import DEFAULT_SKIN from './defaultskin.js';
import { aggregateSearch, modCategories, skinSearch } from './search.js';
import {
  modrinthProject, modrinthVersions, curseforgeMod, curseforgeFiles, curseforgeDownloadUrl,
  littleskinUrl, littleskinJson, littleskinTexture,
} from './external.js';

function fail(ctx, error, status = 400) {
  return ctx.json({ ok: false, error }, status);
}

function safeUrl(v) {
  const s = String(v || '').trim();
  if (!/^https?:\/\//i.test(s) || s.length > 2000) return '';
  return s;
}

async function gate(ctx) {
  if (!ctx.user) await loadSession(ctx);
  if (!ctx.user) return fail(ctx, 'login_required', 401);
  return null;
}

function slugify(s) {
  const v = String(s || '').toLowerCase().trim().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return v || `item-${randomHex(4)}`;
}

async function uniqueSlug(ctx, table, base) {
  let s = base, i = 1;
  while (await ctx.database.get(`SELECT id FROM ${table} WHERE slug=?`, [s])) s = `${base}-${i++}`;
  return s;
}

function splitList(v) {
  return String(v || '').split(/[,，\s]+/).map(x => x.trim()).filter(Boolean).slice(0, 30);
}

function baseUrl(ctx) {
  return String(ctx.env.BASE_URL || '').replace(/\/$/, '');
}

export async function apiMe(ctx) {
  if (!ctx.user) return ctx.json({ ok: false, user: null }, 401);
  return ctx.json({ ok: true, user: { id: ctx.user.id, username: ctx.user.username, email: ctx.user.email, avatar: ctx.user.avatar, role: ctx.user.role, provider: ctx.user.provider } });
}

export async function apiBuckets(ctx) {
  if (!ctx.user) return fail(ctx, 'login_required', 401);
  const rows = await ctx.database.all("SELECT id,label,kind,is_default,public_base_url FROM buckets WHERE status='active' ORDER BY is_default DESC,id ASC");
  return ctx.json({ ok: true, items: rows });
}

export async function presign(ctx) {
  const b = await readBody(ctx);
  const g = await gate(ctx);
  if (g) return g;
  const kind = ['skin', 'mod', 'media', 'avatar'].includes(b.kind) ? b.kind : 'mod';
  const size = Number(b.size || 0);
  const max = Number(kind === 'avatar' ? ctx.env.UPLOAD_MAX_AVATAR || 3145728 : kind === 'skin' ? ctx.env.UPLOAD_MAX_SKIN || 5242880 : ctx.env.UPLOAD_MAX_MOD || 268435456);
  if (size > max) return fail(ctx, 'file_too_large');
  if (kind === 'avatar' && size <= 0) return fail(ctx, 'missing_fields');
  const r = await presignUpload(ctx, kind, b.bucket_id, b.filename, b.contentType);
  if (!r) return fail(ctx, 'bucket_missing');
  await audit(ctx, `presign:${kind}`, r.key);
  return ctx.json({ ok: true, uploadUrl: r.uploadUrl, key: r.key, directUrl: r.directUrl, bucketId: r.bucket.id, expires: 3600 });
}

export async function uploadPut(ctx) {
  const g = await gate(ctx);
  if (g) return g;
  const key = String(ctx.req.headers.get('x-prism-upload-key') || '');
  const bid = Number(ctx.req.headers.get('x-prism-upload-bucket') || 0);
  // 只允许本站预签名生成的 key，防止任意写入桶
  if (!/^(skins|mods|media|avatars)\/20\d{4}\/[A-Za-z0-9._\-\u4e00-\u9fa5]{1,160}$/.test(key)) return fail(ctx, 'invalid_key', 400);
  const skinish = key.startsWith('skins/');
  const max = skinish ? Number(ctx.env.UPLOAD_MAX_SKIN || 5242880) : key.startsWith('avatars/') ? Number(ctx.env.UPLOAD_MAX_AVATAR || 3145728) : Number(ctx.env.UPLOAD_MAX_MOD || 268435456);
  const bucket = await getBucket(ctx, bid, skinish ? 'skin' : 'mod');
  if (!bucket) return fail(ctx, 'bucket_missing');
  const buf = await ctx.req.arrayBuffer();
  if (!buf.byteLength) return fail(ctx, 'missing_fields');
  if (buf.byteLength > max) return fail(ctx, 'file_too_large');
  // 服务端用 SigV4 签名 PUT 到 S3 兼容端点，浏览器不直连桶
  const sha = await putObject(ctx, bucket, key, buf, ctx.req.headers.get('content-type') || 'application/octet-stream');
  // 自动解析 PNG 尺寸，用于识别披风（64x32 / 128x64 等 2:1）与常规皮肤
  let png = null;
  const u = new Uint8Array(buf);
  if (u.length >= 24 && u[0] === 137 && u[1] === 80 && u[2] === 78 && u[3] === 71) {
    const dv = new DataView(buf);
    png = { width: dv.getUint32(16), height: dv.getUint32(20) };
  }
  await audit(ctx, `upload:${skinish ? 'skin' : 'mod'}`, key);
  return ctx.json({ ok: true, sha512: sha, size: buf.byteLength, png });
}

export async function createPost(ctx) {
  const b = await readBody(ctx);
  const g = await gate(ctx);
  if (g) return g;
  const title = String(b.title || '').trim().slice(0, 120);
  const content = String(b.content || '').trim().slice(0, 20000);
  if (!title || !content) return fail(ctx, 'missing_fields');
  const bg = await banGuard(ctx, '发帖'); if (bg) return bg;
  const status = isAdmin(ctx) ? 'published' : 'pending';
  const r = await ctx.database.run('INSERT INTO posts(user_id,category_id,title,content,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?)', [ctx.user.id, Number(b.category_id) || null, title, content, status, nowSec(), nowSec()]);
  const id = r?.meta?.last_row_id;
  await audit(ctx, 'post:create', title);
  return ctx.json({ ok: true, url: `/forum/${id}`, status });
}

export async function createComment(ctx) {
  const b = await readBody(ctx);
  const g = await gate(ctx);
  if (g) return g;
  const content = String(b.content || '').trim().slice(0, 5000);
  const p = await ctx.database.get('SELECT * FROM posts WHERE id=?', [Number(b.post_id)]);
  if (!p || !content) return fail(ctx, 'missing_fields');
  if (p.locked || p.status !== 'published' || ctx.settings?.allow_comment === '0') return fail(ctx, 'closed', 403);
  const bg = await banGuard(ctx, '回复'); if (bg) return bg;
  await ctx.database.run('INSERT INTO comments(post_id,user_id,content,status,created_at) VALUES(?,?,?,?,?)', [p.id, ctx.user.id, content, 'published', nowSec()]);
  await ctx.database.run('UPDATE posts SET updated_at=? WHERE id=?', [nowSec(), p.id]);
  return ctx.json({ ok: true, url: `/forum/${p.id}` });
}

export async function createMod(ctx) {
  const b = await readBody(ctx);
  const g = await gate(ctx);
  if (g) return g;
  const title = String(b.title || '').trim().slice(0, 120);
  const key = String(b.object_key || '').trim();
  const ext = safeUrl(b.file_url || b.direct_file_url || b.direct_url || '');
  if (!title || (!key && !ext)) return fail(ctx, 'missing_fields');
  if (key && (!key.startsWith('mods/') || key.includes('..'))) return fail(ctx, 'invalid_key');
  let bucket = null;
  if (key) {
    bucket = await getBucket(ctx, Number(b.bucket_id_hidden || b.bucket_id || 0), 'mod');
    if (!bucket) return fail(ctx, 'bucket_missing');
  }
  const status = ctx.settings?.mod_auto_approve === '1' || isAdmin(ctx) ? 'approved' : 'pending';
  const slug = await uniqueSlug(ctx, 'mods', slugify(b.slug || title));
  const t = nowSec();
  const r = await ctx.database.run(
    'INSERT INTO mods(slug,title,summary,body,user_id,category_id,icon_url,source,external_id,loaders,mc_versions,tags,environment,downloads,status,featured,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    [slug, title, String(b.summary || '').slice(0, 300), String(b.body || '').slice(0, 30000), ctx.user.id, Number(b.category_id) || null, '', 'upload', null, JSON.stringify(splitList(b.loaders)), JSON.stringify(splitList(b.mc_versions)), '[]', ['both', 'client', 'server'].includes(b.environment) ? b.environment : 'both', 0, status, 0, t, t]
  );
  const modId = r?.meta?.last_row_id;
  const direct = key ? (bucket.public_base_url ? await publicUrl(ctx, bucket, key) : '') : ext;
  const fname = String(b.file_name || (key ? key.split('/').pop() : ext.split('/').pop().split('?')[0]) || 'mod.jar').slice(0, 180);
  await ctx.database.run(
    'INSERT INTO mod_files(mod_id,version_label,mc_versions,loaders,file_name,size,sha1,sha512,bucket_id,object_key,direct_url,external_url,downloads,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    [modId, String(b.version_label || '1.0.0').slice(0, 60), JSON.stringify(splitList(b.mc_versions)), JSON.stringify(splitList(b.loaders)), fname, Number(b.file_size || 0), null, String(b.sha512 || '').slice(0, 128) || null, bucket?.id ?? null, key || null, direct, key ? null : ext, 0, t]
  );
  await audit(ctx, 'mod:create', `${slug} ${key}`);
  return ctx.json({ ok: true, url: `/mods/${encodeURIComponent(slug)}`, status });
}

export async function addModFile(ctx) {
  const b = await readBody(ctx);
  const g = await gate(ctx);
  if (g) return g;
  const m = await ctx.database.get('SELECT * FROM mods WHERE id=?', [Number(ctx.params.id)]);
  if (!m) return fail(ctx, 'not_found', 404);
  if (m.user_id !== ctx.user.id && !isAdmin(ctx)) return fail(ctx, 'forbidden', 403);
  const key = String(b.object_key || '').trim();
  const ext = safeUrl(b.file_url || b.direct_file_url || b.direct_url || '');
  if (!key && !ext) return fail(ctx, 'missing_fields');
  if (key && (!key.startsWith('mods/') || key.includes('..'))) return fail(ctx, 'invalid_key');
  let bucket = null;
  if (key) {
    bucket = await getBucket(ctx, Number(b.bucket_id_hidden || b.bucket_id || 0), 'mod');
    if (!bucket) return fail(ctx, 'bucket_missing');
  }
  const direct = key ? (bucket.public_base_url ? await publicUrl(ctx, bucket, key) : '') : ext;
  await ctx.database.run(
    'INSERT INTO mod_files(mod_id,version_label,mc_versions,loaders,file_name,size,sha512,bucket_id,object_key,direct_url,external_url,downloads,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
    [m.id, String(b.version_label || '1.0.0').slice(0, 60), JSON.stringify(splitList(b.mc_versions)), JSON.stringify(splitList(b.loaders)), String(b.file_name || (key ? key.split('/').pop() : ext.split('/').pop().split('?')[0]) || 'mod.jar').slice(0, 180), Number(b.file_size || 0), String(b.sha512 || '') || null, bucket?.id ?? null, key || null, direct, key ? null : ext, 0, nowSec()]
  );
  await ctx.database.run('UPDATE mods SET updated_at=? WHERE id=?', [nowSec(), m.id]);
  return ctx.json({ ok: true, url: `/mods/${encodeURIComponent(m.slug)}` });
}

export async function createSkin(ctx) {
  const b = await readBody(ctx);
  const g = await gate(ctx);
  if (g) return g;
  const title = String(b.title || '').trim().slice(0, 120);
  const key = String(b.object_key || '');
  if (!title || !key) return fail(ctx, 'missing_fields');
  if (!key.startsWith('skins/') || key.includes('..')) return fail(ctx, 'invalid_key');
  const bucket = await getBucket(ctx, Number(b.bucket_id_hidden || b.bucket_id || 0), 'skin');
  if (!bucket) return fail(ctx, 'bucket_missing');
  const textureType = b.texture_type === 'cape' ? 'cape' : 'skin';
  const elytra = textureType === 'cape' && (b.elytra === '1' || b.elytra === 1 || b.elytra === true || b.elytra === 'on') ? 1 : 0;
  if (textureType === 'cape') {
    const w = Number(b.png_width || 0), h = Number(b.png_height || 0);
    if (!w || !h || Math.abs(w / h - 2) > 0.02) return fail(ctx, 'invalid_cape_png');
  }
  const status = ctx.settings?.skin_auto_approve === '1' || isAdmin(ctx) ? 'approved' : 'pending';
  const slug = await uniqueSlug(ctx, 'skins', slugify(b.slug || title));
  const hash = String(b.hash || b.sha512 || '').slice(0, 40) || randomHex(16);
  const direct = bucket.public_base_url ? await publicUrl(ctx, bucket, key) : '';
  const r = await ctx.database.run(
    'INSERT INTO skins(slug,title,description,user_id,category_id,variant,texture_type,elytra,hash,bucket_id,object_key,direct_url,external_hash,source,downloads,status,featured,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    [slug, title, String(b.description || '').slice(0, 500), ctx.user.id, Number(b.category_id) || null, b.variant === 'slim' ? 'slim' : 'classic', textureType, elytra, hash, bucket.id, key, direct, null, 'upload', 0, status, 0, nowSec()]
  );
  await audit(ctx, 'skin:create', `${slug} ${key}`);
  return ctx.json({ ok: true, url: `/skins/${encodeURIComponent(slug)}`, status });
}

export async function updateSkin(ctx) {
  const b = await readBody(ctx);
  const g = await gate(ctx);
  if (g) return g;
  const id = Number(ctx.params.id);
  const x = await ctx.database.get('SELECT * FROM skins WHERE id=?', [id]);
  if (!x) return fail(ctx, 'not_found', 404);
  if (x.user_id !== ctx.user.id && !isAdmin(ctx)) return fail(ctx, 'forbidden', 403);
  const title = String(b.title || '').trim().slice(0, 120);
  if (!title) return fail(ctx, 'missing_fields');
  const textureType = b.texture_type === 'cape' ? 'cape' : 'skin';
  const elytra = textureType === 'cape' && (b.elytra === '1' || b.elytra === 1 || b.elytra === true || b.elytra === 'on') ? 1 : 0;
  const sets = ['title=?', 'description=?', 'category_id=?', 'variant=?', 'texture_type=?', 'elytra=?'];
  const vals = [title, String(b.description || '').slice(0, 500), Number(b.category_id) || null, b.variant === 'slim' ? 'slim' : 'classic', textureType, elytra];
  const key = String(b.object_key || '');
  if (key) {
    if (!key.startsWith('skins/') || key.includes('..')) return fail(ctx, 'invalid_key');
    const bucket = await getBucket(ctx, Number(b.bucket_id_hidden || b.bucket_id || 0), 'skin');
    if (!bucket) return fail(ctx, 'bucket_missing');
    if (textureType === 'cape') {
      const w = Number(b.png_width || 0), h = Number(b.png_height || 0);
      if (!w || !h || Math.abs(w / h - 2) > 0.02) return fail(ctx, 'invalid_cape_png');
    }
    sets.push('bucket_id=?', 'object_key=?', 'direct_url=?', 'hash=?');
    vals.push(bucket.id, key, bucket.public_base_url ? await publicUrl(ctx, bucket, key) : '', String(b.hash || b.sha512 || '').slice(0, 40) || randomHex(16));
  }
  vals.push(id);
  await ctx.database.run(`UPDATE skins SET ${sets.join(',')} WHERE id=?`, vals);
  await audit(ctx, 'skin:edit', String(id));
  return ctx.json({ ok: true, url: `/skins/${encodeURIComponent(x.slug)}` });
}

export async function deleteSkin(ctx) {
  const b = await readBody(ctx);
  const g = await gate(ctx);
  if (g) return g;
  const id = Number(ctx.params.id);
  const x = await ctx.database.get('SELECT * FROM skins WHERE id=?', [id]);
  if (!x) return fail(ctx, 'not_found', 404);
  if (x.user_id !== ctx.user.id && !isAdmin(ctx)) return fail(ctx, 'forbidden', 403);
  await ctx.database.run('DELETE FROM skins WHERE id=?', [id]);
  await audit(ctx, 'skin:delete', String(id));
  return ctx.json({ ok: true, url: '/skins' });
}

export async function importExternal(ctx) {
  const b = await readBody(ctx);
  const g = await gate(ctx);
  if (g) return g;
  if (!isOwner(ctx)) return fail(ctx, 'owner_only', 403);
  const source = b.source === 'curseforge' ? 'curseforge' : 'modrinth';
  const id = String(b.id || '').slice(0, 120);
  if (!id) return fail(ctx, 'missing_fields');
  const ex = await ctx.database.get('SELECT id,slug FROM mods WHERE source=? AND external_id=?', [source, id]);
  if (ex) return ctx.json({ ok: true, url: `/mods/${encodeURIComponent(ex.slug)}` });
  const p = source === 'modrinth' ? await modrinthProject(ctx.env, id) : await curseforgeMod(ctx.env, id);
  if (!p) return fail(ctx, 'external_not_found');
  const files = source === 'modrinth' ? await modrinthVersions(ctx.env, id) : await curseforgeFiles(ctx.env, id);
  const slug = await uniqueSlug(ctx, 'mods', slugify(p.slug || p.title));
  const status = ctx.settings?.mod_auto_approve === '1' || isAdmin(ctx) ? 'approved' : 'pending';
  const t = nowSec();
  const r = await ctx.database.run(
    'INSERT INTO mods(slug,title,summary,body,user_id,category_id,icon_url,source,external_id,loaders,mc_versions,tags,downloads,status,featured,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    [slug, p.title, String(p.summary || '').slice(0, 300), '', ctx.user.id, null, p.icon || '', source, id, JSON.stringify(p.loaders || []), JSON.stringify((p.versions || []).slice(0, 40)), JSON.stringify(p.categories || []), 0, status, 0, t, t]
  );
  const modId = r?.meta?.last_row_id;
  for (const f of files.slice(0, 40)) {
    await ctx.database.run(
      'INSERT INTO mod_files(mod_id,version_label,mc_versions,loaders,file_name,size,sha512,external_url,downloads,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
      [modId, String(f.label || '').slice(0, 60), JSON.stringify(f.mc || []), JSON.stringify(f.loaders || []), String(f.file || '').slice(0, 180), Number(f.size || 0), f.sha512 || null, f.url || '', 0, t]
    );
  }
  await audit(ctx, 'mod:import', `${source}:${id}`);
  return ctx.json({ ok: true, url: `/mods/${encodeURIComponent(slug)}`, status });
}

export async function modSearchApi(ctx) {
  const q = ctx.query;
  const r = await aggregateSearch(ctx, {
    q: q.get('q') || '', source: q.get('source') || 'local', category: q.get('category') || '',
    loader: q.get('loader') || '', version: q.get('version') || '', page: q.get('page') || 1,
    limit: q.get('limit') || 20, index: q.get('index') || 'relevance',
  });
  return ctx.json({ ok: true, ...r });
}

export async function categoriesApi(ctx) {
  const r = await modCategories(ctx);
  return ctx.json({ ok: true, ...r });
}

export async function skinSearchApi(ctx) {
  const q = ctx.query;
  const r = await skinSearch(ctx, { q: q.get('q') || '', category: q.get('category') || '', variant: q.get('variant') || '', page: q.get('page') || 1, limit: q.get('limit') || 24 });
  return ctx.json({ ok: true, ...r, items: r.items.map(x => ({ ...x, url: `${baseUrl(ctx)}/skins/${encodeURIComponent(x.slug)}`, png: `${baseUrl(ctx)}/raw/${x.id}.png` })) });
}

export async function externalApi(ctx) {
  const { source, id } = ctx.params;
  const p = source === 'modrinth' ? await modrinthProject(ctx.env, id) : source === 'curseforge' ? await curseforgeMod(ctx.env, id) : null;
  if (!p) return fail(ctx, 'not_found', 404);
  const files = source === 'modrinth' ? await modrinthVersions(ctx.env, id) : await curseforgeFiles(ctx.env, id);
  return ctx.json({ ok: true, project: p, versions: files });
}

async function bucketUrl(ctx, bucketId, kind, key) {
  if (!key) return null;
  const bucket = await getBucket(ctx, bucketId, kind);
  if (!bucket) return null;
  return await publicUrl(ctx, bucket, key, 3600);
}

export async function downloadMod(ctx) {
  const f = await ctx.database.get('SELECT f.*,m.status,m.user_id,m.title FROM mod_files f JOIN mods m ON m.id=f.mod_id WHERE f.id=?', [Number(ctx.params.fileId)]);
  if (!f) return ctx.text('404', 404);
  if (f.status !== 'approved' && !isAdmin(ctx) && ctx.user?.id !== f.user_id) return ctx.text('403', 403);
  let url = f.external_url || (f.object_key ? await bucketUrl(ctx, f.bucket_id, 'mod', f.object_key) : null) || f.direct_url;
  if (!url) return ctx.text('404', 404);
  await ctx.database.run('UPDATE mod_files SET downloads=downloads+1 WHERE id=?', [f.id]);
  await ctx.database.run('UPDATE mods SET downloads=downloads+1 WHERE id=?', [f.mod_id]);
  return ctx.redirect(url);
}

export async function curseforgeDownload(ctx) {
  const { modId, fileId } = ctx.params;
  if (!/^\d+$/.test(modId) || !/^\d+$/.test(fileId)) return ctx.text('404', 404);
  const url = await curseforgeDownloadUrl(ctx.env, modId, fileId);
  if (!url) return ctx.text('404', 404);
  return ctx.redirect(url);
}

export async function downloadSkin(ctx) {
  const x = await ctx.database.get('SELECT * FROM skins WHERE id=?', [Number(ctx.params.id)]);
  if (!x) return ctx.text('404', 404);
  if (x.status !== 'approved' && !isAdmin(ctx) && ctx.user?.id !== x.user_id) return ctx.text('403', 403);
  let url = x.direct_url || await bucketUrl(ctx, x.bucket_id, 'skin', x.object_key);
  if (!url && x.external_hash) url = littleskinUrl(ctx.env, x.source === 'littleskin' ? 'textures' : 'raw', x.external_hash);
  if (!url) return ctx.text('404', 404);
  await ctx.database.run('UPDATE skins SET downloads=downloads+1 WHERE id=?', [x.id]);
  return redirectCached(ctx, url);
}

export async function compatRaw(ctx) {
  const x = await ctx.database.get('SELECT * FROM skins WHERE id=?', [Number(ctx.params.id)]);
  if (!x) return ctx.text('404', 404);
  const url = x.direct_url || await bucketUrl(ctx, x.bucket_id, 'skin', x.object_key) || littleskinUrl(ctx.env, 'raw', x.external_hash || x.id);
  if (!url) return ctx.text('404', 404);
  return redirectCached(ctx, url);
}

export async function compatTexture(ctx) {
  const h = ctx.params.hash;
  const x = await ctx.database.get('SELECT * FROM skins WHERE hash=? OR external_hash=?', [h, h]);
  if (!x) return redirectCached(ctx, littleskinUrl(ctx.env, 'textures', h));
  const url = x.direct_url || await bucketUrl(ctx, x.bucket_id, 'skin', x.object_key) || littleskinUrl(ctx.env, 'textures', h);
  return redirectCached(ctx, url);
}

async function skinByName(ctx, name) {
  const hit = await ctx.database.get('SELECT * FROM skins WHERE slug=? OR title=? ORDER BY featured DESC, id DESC', [name, name]);
  if (hit) return hit;
  const u = await ctx.database.get('SELECT id FROM users WHERE username=?', [name]);
  return u ? await ctx.database.get('SELECT * FROM skins WHERE user_id=? ORDER BY featured DESC, id DESC', [u.id]) : null;
}

export async function compatSkin(ctx) {
  const name = ctx.params.name;
  const x = await skinByName(ctx, name);
  if (!x) return ctx.redirect(littleskinUrl(ctx.env, 'skin', name));
  const url = x.direct_url || await bucketUrl(ctx, x.bucket_id, 'skin', x.object_key) || littleskinUrl(ctx.env, 'raw', x.id);
  return ctx.redirect(url);
}

export async function compatCape(ctx) {
  return ctx.redirect(littleskinUrl(ctx.env, 'cape', ctx.params.name));
}

export async function compatCsl(ctx) {
  const name = ctx.params.name;
  const x = await skinByName(ctx, name);
  if (!x) {
    const remote = await littleskinJson(ctx.env, 'csl', name);
    if (remote) return ctx.json(remote);
    return ctx.json({ username: name, skins: {}, cape: null });
  }
  const url = x.direct_url || await bucketUrl(ctx, x.bucket_id, 'skin', x.object_key) || `${baseUrl(ctx)}/raw/${x.id}.png`;
  const skins = x.variant === 'slim' ? { slim: url } : { default: url };
  return ctx.json({ username: name, skins, cape: null });
}

export async function yggdrasilMeta(ctx) {
  const b = baseUrl(ctx);
  return ctx.json({ serverName: ctx.settings?.site_name || 'xfan mc', apiRoot: `${b}/api/yggdrasil`, links: { homepage: b, register: `${b}/login` }, skinDomains: [new URL(b).hostname], meta: { serverName: ctx.settings?.site_name || 'xfan mc', implementationName: 'Prism', implementationVersion: '1.0' } });
}

function imgResponse(buf, ttl = 86400) {
  return new Response(buf, { headers: {
    'content-type': 'image/png',
    'cache-control': `public, max-age=${ttl}`,
    'cdn-cache-control': `public, max-age=${ttl}`,
    'cloudflare-cdn-cache-control': `public, max-age=${ttl}`,
    'access-control-allow-origin': '*',
  } });
}

async function cachedImage(ctx, produce, ttl = 86400) {
  try {
    const key = new Request(ctx.url.href);
    const hit = await caches.default.match(key);
    if (hit) return hit;
    const out = await produce();
    if (out && out.status === 200) {
      const h = new Headers(out.headers);
      h.set('cache-control', `public, max-age=${ttl}`);
      h.set('cdn-cache-control', `public, max-age=${ttl}`);
      h.set('cloudflare-cdn-cache-control', `public, max-age=${ttl}`);
      const wrapped = new Response(out.body, { status: 200, headers: h });
      await caches.default.put(key, wrapped.clone()).catch(() => {});
      return wrapped;
    }
    return out;
  } catch { return await produce(); }
}

function redirectCached(ctx, url, ttl = 3600) {
  const r = ctx.redirect(url);
  r.headers.set('cache-control', `public, max-age=${ttl}`);
  r.headers.set('cdn-cache-control', `public, max-age=${ttl}`);
  return r;
}

export async function textureProxy(ctx) {
  const { kind, ref } = ctx.params;
  return await cachedImage(ctx, async () => {
    if (kind === 'default') return imgResponse(Uint8Array.from(atob(DEFAULT_SKIN), c => c.charCodeAt(0)));
    let res = null;
    if (kind === 'steve') {
      // 官方史蒂夫模板：优先前端直连，CORS 受限时由本站代理并缓存
      res = await fetch('https://assets.mojang.com/SkinTemplates/steve.png', { headers: { 'user-agent': 'PrismMC/1.0' } }).catch(() => null);
      if (!res?.ok) return ctx.text('404', 404);
      const sb = await res.arrayBuffer();
      if (sb.byteLength < 8 || new Uint8Array(sb, 0, 4).join(',') !== '137,80,78,71') return ctx.text('404', 404);
      return imgResponse(sb);
    }
    if (kind === 'avatar') {
      const b = ctx.env.LITTLESKIN_API_BASE || 'https://littleskin.cn';
      res = await fetch(`${b}/avatar/${encodeURIComponent(ref)}?3d&size=512`, { headers: { 'user-agent': 'PrismMC/1.0' } }).catch(() => null);
    } else if (kind === 'local') {
      const x = await ctx.database.get('SELECT * FROM skins WHERE id=?', [Number(ref)]);
      if (!x) return ctx.text('404', 404);
      const url = x.direct_url || await bucketUrl(ctx, x.bucket_id, 'skin', x.object_key) || littleskinUrl(ctx.env, 'raw', x.external_hash || x.id);
      if (!url) return ctx.text('404', 404);
      res = await fetch(url, { headers: { 'user-agent': 'PrismMC/1.0' } }).catch(() => null);
    } else if (kind === 'cape') {
      const b = ctx.env.LITTLESKIN_API_BASE || 'https://littleskin.cn';
      const png = r => r?.ok && /image\/(png|jpeg|webp)/i.test(r.headers.get('content-type') || '');
      res = await fetch(`${b}/textures/${encodeURIComponent(ref)}`, { headers: { 'user-agent': 'PrismMC/1.0' } }).catch(() => null);
      if (!png(res)) res = await fetch(`${b}/cape/${encodeURIComponent(ref)}.png`, { headers: { 'user-agent': 'PrismMC/1.0' } }).catch(() => null);
      if (!png(res)) res = await fetch(`https://mcskin.littleservice.cn/textures/${encodeURIComponent(ref)}`, { headers: { 'user-agent': 'PrismMC/1.0' } }).catch(() => null);
      if (!png(res)) res = await littleskinTexture(ctx.env, 'raw', ref);
    } else if (kind === 'preview') {
      const b = ctx.env.LITTLESKIN_API_BASE || 'https://littleskin.cn';
      res = await fetch(`${b}/preview/${encodeURIComponent(ref)}.png`, { headers: { 'user-agent': 'PrismMC/1.0' } }).catch(() => null);
      if (!res?.ok) res = await littleskinTexture(ctx.env, 'raw', ref);
    } else {
      const png = r => r?.ok && /image\/(png|jpeg|webp)/i.test(r.headers.get('content-type') || '');
      res = await littleskinTexture(ctx.env, 'raw', ref);
      if (!png(res)) res = await fetch(`${(ctx.env.LITTLESKIN_API_BASE || 'https://littleskin.cn')}/textures/${encodeURIComponent(ref)}`, { headers: { 'user-agent': 'PrismMC/1.0' } }).catch(() => null);
      if (!png(res)) res = await littleskinTexture(ctx.env, 'skin', ref);
      if (!png(res)) res = await fetch(`${(ctx.env.LITTLESKIN_API_BASE || 'https://littleskin.cn')}/preview/${encodeURIComponent(ref)}.png`, { headers: { 'user-agent': 'PrismMC/1.0' } }).catch(() => null);
    }
    if (!res?.ok) return ctx.text('404', 404);
    const buf = await res.arrayBuffer();
    if (buf.byteLength < 8 || new Uint8Array(buf, 0, 4).join(',') !== '137,80,78,71') return ctx.text('404', 404);
    return imgResponse(buf);
  });
}

export async function littleskinApi(ctx) {
  const { type, value } = ctx.params;
  if (type === 'csl') {
    const d = await littleskinJson(ctx.env, 'csl', value);
    if (d) return ctx.json(d);
    return ctx.json({ username: value, skins: {} }, 404);
  }
  const url = littleskinUrl(ctx.env, type, value);
  if (!url) return ctx.text('404', 404);
  return ctx.redirect(url);
}

export async function updatePost(ctx) {
  const b = await readBody(ctx);
  const g = await gate(ctx);
  if (g) return g;
  const id = Number(ctx.params.id);
  const p = await ctx.database.get('SELECT * FROM posts WHERE id=?', [id]);
  if (!p) return fail(ctx, 'not_found', 404);
  if (p.user_id !== ctx.user.id && !isAdmin(ctx)) return fail(ctx, 'forbidden', 403);
  const title = String(b.title || '').trim().slice(0, 120);
  const content = String(b.content || '').trim().slice(0, 20000);
  if (!title || !content) return fail(ctx, 'missing_fields');
  await ctx.database.run('UPDATE posts SET title=?,content=?,category_id=?,updated_at=? WHERE id=?', [title, content, Number(b.category_id) || null, nowSec(), id]);
  await audit(ctx, 'post:edit', title);
  return ctx.json({ ok: true, url: `/forum/${id}` });
}

export async function deletePost(ctx) {
  const b = await readBody(ctx);
  const g = await gate(ctx);
  if (g) return g;
  const id = Number(ctx.params.id);
  const p = await ctx.database.get('SELECT * FROM posts WHERE id=?', [id]);
  if (!p) return fail(ctx, 'not_found', 404);
  if (p.user_id !== ctx.user.id && !isAdmin(ctx)) return fail(ctx, 'forbidden', 403);
  await ctx.database.batch([
    ['DELETE FROM comments WHERE post_id=?', [id]],
    ['DELETE FROM posts WHERE id=?', [id]],
  ]);
  await audit(ctx, 'post:delete', String(id));
  return ctx.json({ ok: true, url: '/' });
}

export async function updateMod(ctx) {
  const b = await readBody(ctx);
  const g = await gate(ctx);
  if (g) return g;
  const id = Number(ctx.params.id);
  const m = await ctx.database.get('SELECT * FROM mods WHERE id=?', [id]);
  if (!m) return fail(ctx, 'not_found', 404);
  if (m.user_id !== ctx.user.id && !isAdmin(ctx)) return fail(ctx, 'forbidden', 403);
  const title = String(b.title || '').trim().slice(0, 120);
  if (!title) return fail(ctx, 'missing_fields');
  await ctx.database.run('UPDATE mods SET title=?,summary=?,body=?,category_id=?,loaders=?,mc_versions=?,environment=?,updated_at=? WHERE id=?',
    [title, String(b.summary || '').slice(0, 300), String(b.body || '').slice(0, 30000), Number(b.category_id) || null,
      JSON.stringify(splitList(b.loaders)), JSON.stringify(splitList(b.mc_versions)),
      ['both', 'client', 'server'].includes(b.environment) ? b.environment : 'both', nowSec(), id]);
  await audit(ctx, 'mod:edit', m.slug);
  return ctx.json({ ok: true, url: `/mods/${encodeURIComponent(m.slug)}` });
}

export async function deleteMod(ctx) {
  const b = await readBody(ctx);
  const g = await gate(ctx);
  if (g) return g;
  const id = Number(ctx.params.id);
  const m = await ctx.database.get('SELECT * FROM mods WHERE id=?', [id]);
  if (!m) return fail(ctx, 'not_found', 404);
  if (m.user_id !== ctx.user.id && !isAdmin(ctx)) return fail(ctx, 'forbidden', 403);
  await ctx.database.batch([
    ['DELETE FROM mod_files WHERE mod_id=?', [id]],
    ['DELETE FROM mods WHERE id=?', [id]],
  ]);
  await audit(ctx, 'mod:delete', m.slug);
  return ctx.json({ ok: true, url: '/mods' });
}
