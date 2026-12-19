import { presignS3, s3Request, sha256Hex, randomHex, encrypt, decrypt } from './crypto.js';

function cfg(b) {
  return {
    endpoint: b.endpoint,
    region: b.region || 'auto',
    bucket: b.name,
    accessKeyId: b.access_key_id,
    secretAccessKey: b.secretAccessKey,
    forcePathStyle: b.force_path_style !== 0,
  };
}

function master(ctx) {
  return ctx.env.MASTER_KEY || ctx.env.SESSION_SECRET || 'prism-local';
}

export async function buckets(ctx, kind) {
  const rows = await ctx.database.all("SELECT * FROM buckets WHERE status='active' ORDER BY is_default DESC, id ASC");
  const out = [];
  for (const r of rows) {
    if (kind && r.kind !== 'both' && r.kind !== kind) continue;
    let sk = '';
    try { sk = await decrypt(r.secret_enc, master(ctx)); } catch { }
    out.push({ ...r, secretAccessKey: sk, forcePathStyle: r.force_path_style !== 0 });
  }
  return out;
}

export async function getBucket(ctx, id, kind) {
  const list = await buckets(ctx, kind);
  if (id) {
    const hit = list.find(b => b.id === Number(id));
    if (hit) return hit;
  }
  return list.find(b => b.is_default) || list[0] || null;
}

export async function saveBucket(ctx, data) {
  let enc;
  if (data.id && !data.secret_access_key) {
    const old = await ctx.database.get('SELECT secret_enc FROM buckets WHERE id=?', [Number(data.id)]);
    enc = old?.secret_enc || await encrypt('', master(ctx));
  } else {
    enc = await encrypt(data.secret_access_key || '', master(ctx));
  }
  if (Number(data.is_default)) await ctx.database.run('UPDATE buckets SET is_default=0');
  if (data.id) {
    await ctx.database.run(
      'UPDATE buckets SET label=?,name=?,endpoint=?,region=?,access_key_id=?,secret_enc=?,force_path_style=?,public_base_url=?,url_style=?,kind=?,is_default=?,status=? WHERE id=?',
      [data.label, data.name, data.endpoint, data.region || 'auto', data.access_key_id, enc, Number(data.force_path_style) ? 1 : 0, data.public_base_url || '', ['path','filename'].includes(data.url_style) ? data.url_style : 'path', data.kind || 'both', Number(data.is_default) ? 1 : 0, data.status || 'active', Number(data.id)]
    );
    return Number(data.id);
  }
  const r = await ctx.database.run(
    'INSERT INTO buckets(label,name,endpoint,region,access_key_id,secret_enc,force_path_style,public_base_url,url_style,kind,is_default,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
    [data.label, data.name, data.endpoint, data.region || 'auto', data.access_key_id, enc, Number(data.force_path_style) ? 1 : 0, data.public_base_url || '', ['path','filename'].includes(data.url_style) ? data.url_style : 'path', data.kind || 'both', Number(data.is_default) ? 1 : 0, 'active', Math.floor(Date.now() / 1000)]
  );
  return r?.meta?.last_row_id;
}

export async function publicUrl(ctx, bucket, key, expires = 3600) {
  if (bucket?.public_base_url) {
    const base = bucket.public_base_url.replace(/\/$/, '');
    // filename：部分 CDN 只认「域名/文件名」，不带 skins/202612/ 前缀
    if (bucket.url_style === 'filename') return `${base}/${encodeURIComponent(key.split('/').pop())}`;
    return `${base}/${key.split('/').map(encodeURIComponent).join('/')}`;
  }
  if (!bucket) return null;
  return await presignS3(cfg(bucket), { method: 'GET', key, expires });
}

export function safeName(name) {
  return String(name || 'file').replace(/[^A-Za-z0-9._\-\u4e00-\u9fa5]/g, '_').slice(0, 120);
}

export function objectKey(kind, name, hash) {
  const d = new Date();
  const p = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  const prefix = kind === 'skin' ? 'skins' : kind === 'media' ? 'media' : kind === 'avatar' ? 'avatars' : 'mods';
  return `${prefix}/${p}/${(hash || randomHex(8)).slice(0, 12)}-${safeName(name)}`;
}

export async function presignUpload(ctx, kind, bucketId, filename, contentType) {
  const bucket = await getBucket(ctx, bucketId, kind === 'media' || kind === 'avatar' ? 'mod' : kind);
  if (!bucket) return null;
  const key = objectKey(kind, filename);
  const url = await presignS3(cfg(bucket), { method: 'PUT', key, expires: 3600 });
  const direct = await publicUrl(ctx, bucket, key);
  return { bucket, key, uploadUrl: url, directUrl: direct, contentType: contentType || 'application/octet-stream' };
}

export async function putObject(ctx, bucket, key, body, contentType) {
  const res = await s3Request(cfg(bucket), {
    method: 'PUT', key, body,
    headers: { 'content-type': contentType || 'application/octet-stream' },
  });
  if (!res.ok) throw new Error(`s3_${res.status}`);
  return await sha256Hex(body);
}

export async function getObject(ctx, bucket, key) {
  return await s3Request(cfg(bucket), { method: 'GET', key });
}

export async function headObject(ctx, bucket, key) {
  return await s3Request(cfg(bucket), { method: 'HEAD', key });
}
