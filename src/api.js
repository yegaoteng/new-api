import { readBody, nowSec } from './core.js';
import { audit } from './db.js';
import { checkCsrf } from './oauth.js';
import { randomHex, sha256Hex } from './crypto.js';
import { presignUpload, getBucket, publicUrl, putObject, objectKey } from './s3.js';
import { aggregateSearch, modCategories, skinSearch } from './search.js';
import {
  modrinthProject, modrinthVersions, curseforgeMod, curseforgeFiles,
  littleskinUrl, littleskinJson, littleskinTexture,
} from './external.js';

function fail(ctx, error, status = 400) {
  return ctx.json({ ok: false, error }, status);
}

async function gate(ctx, body) {
  if (!ctx.user) return fail(ctx, 'login_required', 401);
  if (!(await checkCsrf(ctx, body?._csrf || ctx.req.headers.get('x-csrf-token')))) return fail(ctx, 'csrf_invalid', 403);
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
  const g = await gate(ctx, b);
  if (g) return g;
  const kind = b.kind === 'skin' ? 'skin' : 'mod';
  const size = Number(b.size || 0);
  const max = Number(kind === 'skin' ? ctx.env.UPLOAD_MAX_SKIN || 5242880 : ctx.env.UPLOAD_MAX_MOD || 268435456);
  if (size > max) return fail(ctx, 'file_too_large');
  const r = await presignUpload(ctx, kind, b.bucket_id, b.filename, b.contentType);
  if (!r) return fail(ctx, 'bucket_missing');
  await audit(ctx, `presign:${kind}`, r.key);
  return ctx.json({ ok: true, uploadUrl: r.uploadUrl, key: r.key, directUrl: r.directUrl, bucketId: r.bucket.id, expires: 3600 });
}

export async function createPost(ctx) {
  const b = await readBody(ctx);
  const g = await gate(ctx, b);
  if (g) return g;
  const title = String(b.title || '').trim().slice(0, 120);
  const content = String(b.content || '').trim().slice(0, 20000);
  if (!title || !content) return fail(ctx, 'missing_fields');
  const r = await ctx.database.run('INSERT INTO posts(user_id,category_id,title,content,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?)', [ctx.user.id, Number(b.category_id) || null, title, content, 'published', nowSec(), nowSec()]);
  const id = r?.meta?.last_row_id;
  await audit(ctx, 'post:create', title);
  return ctx.json({ ok: true, url: `/forum/${id}` });
}

export async function createComment(ctx) {
  const b = await readBody(ctx);
  const g = await gate(ctx, b);
  if (g) return g;
  const content = String(b.content || '').trim().slice(0, 5000);
  const p = await ctx.database.get('SELECT * FROM posts WHERE id=?', [Number(b.post_id)]);
  if (!p || !content) return fail(ctx, 'missing_fields');
  if (p.locked || p.status !== 'published' || ctx.settings?.allow_comment === '0') return fail(ctx, 'closed', 403);
  await ctx.database.run('INSERT INTO comments(post_id,user_id,content,status,created_at) VALUES(?,?,?,?,?)', [p.id, ctx.user.id, content, 'published', nowSec()]);
  await ctx.database.run('UPDATE posts SET updated_at=? WHERE id=?', [nowSec(), p.id]);
  return ctx.json({ ok: true, url: `/forum/${p.id}` });
}

export async function createMod(ctx) {
  const b = await readBody(ctx);
  const g = await gate(ctx, b);
  if (g) return g;
  const title = String(b.title || '').trim().slice(0, 120);
  const key = String(b.object_key || '');
  if (!title || !key) return fail(ctx, 'missing_fields');
  if (!key.startsWith('mods/') || key.includes('..')) return fail(ctx, 'invalid_key');
  const bucket = await getBucket(ctx, Number(b.bucket_id_hidden || b.bucket_id || 0), 'mod');
  if (!bucket) return fail(ctx, 'bucket_missing');
  const status = ctx.settings?.mod_auto_approve === '1' || ctx.user.role === 'admin' ? 'approved' : 'pending';
  const slug = await uniqueSlug(ctx, 'mods', slugify(b.slug || title));
  const t = nowSec();
  const r = await ctx.database.run(
    'INSERT INTO mods(slug,title,summary,body,user_id,category_id,icon_url,source,external_id,loaders,mc_versions,tags,downloads,status,featured,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    [slug, title, String(b.summary || '').slice(0, 300), String(b.body || '').slice(0, 30000), ctx.user.id, Number(b.category_id) || null, '', 'upload', null, JSON.stringify(splitList(b.loaders)), JSON.stringify(splitList(b.mc_versions)), '[]', 0, status, 0, t, t]
  );
  const modId = r?.meta?.last_row_id;
  const direct = bucket.public_base_url ? await publicUrl(ctx, bucket, key) : '';
  await ctx.database.run(
    'INSERT INTO mod_files(mod_id,version_label,mc_versions,loaders,file_name,size,sha1,sha512,bucket_id,object_key,direct_url,external_url,downloads,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    [modId, String(b.version_label || '1.0.0').slice(0, 60), JSON.stringify(splitList(b.mc_versions)), JSON.stringify(splitList(b.loaders)), String(b.file_name || key.split('/').pop()).slice(0, 180), Number(b.file_size || 0), null, String(b.sha512 || '').slice(0, 128) || null, bucket.id, key, direct, null, 0, t]
  );
  await audit(ctx, 'mod:create', `${slug} ${key}`);
  return ctx.json({ ok: true, url: `/mods/${encodeURIComponent(slug)}`, status });
}

export async function addModFile(ctx) {
  const b = await readBody(ctx);
  const g = await gate(ctx, b);
  if (g) return g;
  const m = await ctx.database.get('SELECT * FROM mods WHERE id=?', [Number(ctx.params.id)]);
  if (!m) return fail(ctx, 'not_found', 404);
  if (m.user_id !== ctx.user.id && ctx.user.role !== 'admin') return fail(ctx, 'forbidden', 403);
  const key = String(b.object_key || '');
  if (!key) return fail(ctx, 'missing_fields');
  if (!key.startsWith('mods/') || key.includes('..')) return fail(ctx, 'invalid_key');
  const bucket = await getBucket(ctx, Number(b.bucket_id_hidden || b.bucket_id || 0), 'mod');
  if (!bucket) return fail(ctx, 'bucket_missing');
  const direct = bucket.public_base_url ? await publicUrl(ctx, bucket, key) : '';
  await ctx.database.run(
    'INSERT INTO mod_files(mod_id,version_label,mc_versions,loaders,file_name,size,sha512,bucket_id,object_key,direct_url,downloads,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
    [m.id, String(b.version_label || '1.0.0').slice(0, 60), JSON.stringify(splitList(b.mc_versions)), JSON.stringify(splitList(b.loaders)), String(b.file_name || key.split('/').pop()).slice(0, 180), Number(b.file_size || 0), String(b.sha512 || '') || null, bucket.id, key, direct, 0, nowSec()]
  );
  await ctx.database.run('UPDATE mods SET updated_at=? WHERE id=?', [nowSec(), m.id]);
  return ctx.json({ ok: true, url: `/mods/${encodeURIComponent(m.slug)}` });
}

export async function createSkin(ctx) {
  const b = await readBody(ctx);
  const g = await gate(ctx, b);
  if (g) return g;
  const title = String(b.title || '').trim().slice(0, 120);
  const key = String(b.object_key || '');
  if (!title || !key) return fail(ctx, 'missing_fields');
  if (!key.startsWith('skins/') || key.includes('..')) return fail(ctx, 'invalid_key');
  const bucket = await getBucket(ctx, Number(b.bucket_id_hidden || b.bucket_id || 0), 'skin');
  if (!bucket) return fail(ctx, 'bucket_missing');
  const status = ctx.settings?.skin_auto_approve === '1' || ctx.user.role === 'admin' ? 'approved' : 'pending';
  const slug = await uniqueSlug(ctx, 'skins', slugify(b.slug || title));
  const hash = String(b.hash || b.sha512 || '').slice(0, 40) || randomHex(16);
  const direct = bucket.public_base_url ? await publicUrl(ctx, bucket, key) : '';
  const r = await ctx.database.run(
    'INSERT INTO skins(slug,title,description,user_id,category_id,variant,hash,bucket_id,object_key,direct_url,external_hash,source,downloads,status,featured,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    [slug, title, String(b.description || '').slice(0, 500), ctx.user.id, Number(b.category_id) || null, b.variant === 'slim' ? 'slim' : 'classic', hash, bucket.id, key, direct, null, 'upload', 0, status, 0, nowSec()]
  );
  await audit(ctx, 'skin:create', `${slug} ${key}`);
  return ctx.json({ ok: true, url: `/skins/${encodeURIComponent(slug)}`, status });
}

export async function importLittleSkin(ctx) {
  const b = await readBody(ctx);
  const g = await gate(ctx, b);
  if (g) return g;
  const name = String(b.name || '').trim().slice(0, 64);
  const id = String(b.id || '').trim().slice(0, 64);
  if (!name && !id) return fail(ctx, 'missing_fields');
  const type = id ? 'raw' : 'skin';
  const res = await littleskinTexture(ctx.env, type, id || name);
  if (!res || !res.ok) return fail(ctx, 'littleskin_fetch_failed');
  const buf = await res.arrayBuffer();
  const magic = new Uint8Array(buf.slice(0, 8));
  if (magic[0] !== 137 || magic[1] !== 80 || magic[2] !== 78 || magic[3] !== 71) return fail(ctx, 'invalid_png');
  const bucket = await getBucket(ctx, Number(b.bucket_id_hidden || b.bucket_id || 0), 'skin');
  if (!bucket) return fail(ctx, 'bucket_missing');
  const hash = (await sha256Hex(buf)).slice(0, 32);
  const key = objectKey('skin', `${id || name}.png`, hash);
  await putObject(ctx, bucket, key, buf, 'image/png');
  const title = id ? `LittleSkin #${id}` : name;
  const slug = await uniqueSlug(ctx, 'skins', slugify(`ls-${id || name}`));
  const status = ctx.settings?.skin_auto_approve === '1' || ctx.user.role === 'admin' ? 'approved' : 'pending';
  const direct = bucket.public_base_url ? await publicUrl(ctx, bucket, key) : '';
  await ctx.database.run(
    'INSERT INTO skins(slug,title,description,user_id,category_id,variant,hash,bucket_id,object_key,direct_url,external_hash,source,downloads,status,featured,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    [slug, title, `由 LittleSkin API 导入（${type}）`, ctx.user.id, null, 'classic', hash, bucket.id, key, direct, id || name, 'littleskin', 0, status, 0, nowSec()]
  );
  await audit(ctx, 'skin:littleskin', `${slug} ${key}`);
  return ctx.json({ ok: true, url: `/skins/${encodeURIComponent(slug)}` });
}

export async function importExternal(ctx) {
  const b = await readBody(ctx);
  const g = await gate(ctx, b);
  if (g) return g;
  const source = b.source === 'curseforge' ? 'curseforge' : 'modrinth';
  const id = String(b.id || '').slice(0, 120);
  if (!id) return fail(ctx, 'missing_fields');
  const ex = await ctx.database.get('SELECT id,slug FROM mods WHERE source=? AND external_id=?', [source, id]);
  if (ex) return ctx.json({ ok: true, url: `/mods/${encodeURIComponent(ex.slug)}` });
  const p = source === 'modrinth' ? await modrinthProject(ctx.env, id) : await curseforgeMod(ctx.env, id);
  if (!p) return fail(ctx, 'external_not_found');
  const files = source === 'modrinth' ? await modrinthVersions(ctx.env, id) : await curseforgeFiles(ctx.env, id);
  const slug = await uniqueSlug(ctx, 'mods', slugify(p.slug || p.title));
  const status = ctx.settings?.mod_auto_approve === '1' || ctx.user.role === 'admin' ? 'approved' : 'pending';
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
  if (f.status !== 'approved' && ctx.user?.role !== 'admin' && ctx.user?.id !== f.user_id) return ctx.text('403', 403);
  let url = f.external_url || f.direct_url || await bucketUrl(ctx, f.bucket_id, 'mod', f.object_key);
  if (!url) return ctx.text('404', 404);
  await ctx.database.run('UPDATE mod_files SET downloads=downloads+1 WHERE id=?', [f.id]);
  await ctx.database.run('UPDATE mods SET downloads=downloads+1 WHERE id=?', [f.mod_id]);
  const res = ctx.redirect(url);
  res.headers.set('content-disposition', `attachment; filename="${String(f.file_name || 'mod.jar').replace(/[^A-Za-z0-9._-]/g, '_')}"`);
  return res;
}

export async function downloadSkin(ctx) {
  const x = await ctx.database.get('SELECT * FROM skins WHERE id=?', [Number(ctx.params.id)]);
  if (!x) return ctx.text('404', 404);
  if (x.status !== 'approved' && ctx.user?.role !== 'admin' && ctx.user?.id !== x.user_id) return ctx.text('403', 403);
  let url = x.direct_url || await bucketUrl(ctx, x.bucket_id, 'skin', x.object_key);
  if (!url && x.external_hash) url = littleskinUrl(ctx.env, x.source === 'littleskin' ? 'textures' : 'raw', x.external_hash);
  if (!url) return ctx.text('404', 404);
  await ctx.database.run('UPDATE skins SET downloads=downloads+1 WHERE id=?', [x.id]);
  return ctx.redirect(url);
}

export async function compatRaw(ctx) {
  const x = await ctx.database.get('SELECT * FROM skins WHERE id=?', [Number(ctx.params.id)]);
  if (!x) return ctx.text('404', 404);
  const url = x.direct_url || await bucketUrl(ctx, x.bucket_id, 'skin', x.object_key) || littleskinUrl(ctx.env, 'raw', x.external_hash || x.id);
  if (!url) return ctx.text('404', 404);
  return ctx.redirect(url);
}

export async function compatTexture(ctx) {
  const h = ctx.params.hash;
  const x = await ctx.database.get('SELECT * FROM skins WHERE hash=? OR external_hash=?', [h, h]);
  if (!x) return ctx.redirect(littleskinUrl(ctx.env, 'textures', h));
  const url = x.direct_url || await bucketUrl(ctx, x.bucket_id, 'skin', x.object_key) || littleskinUrl(ctx.env, 'textures', h);
  return ctx.redirect(url);
}

async function skinByName(ctx, name) {
  return await ctx.database.get('SELECT * FROM skins WHERE slug=? OR title=? ORDER BY featured DESC, id DESC', [name, name]) ||
    await ctx.database.get('SELECT s.* FROM skins s JOIN users u ON u.id=s.user_id WHERE u.username=? ORDER BY s.featured DESC,s.id DESC', [name]);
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
  return ctx.json({ serverName: ctx.settings?.site_name || 'Prism MC', apiRoot: `${b}/api/yggdrasil`, links: { homepage: b, register: `${b}/login` }, skinDomains: [new URL(b).hostname], meta: { serverName: ctx.settings?.site_name || 'Prism MC', implementationName: 'Prism', implementationVersion: '1.0' } });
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
