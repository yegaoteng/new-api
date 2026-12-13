const enc = new TextEncoder();

export function hex(buf) {
  const b = buf instanceof ArrayBuffer ? new Uint8Array(buf) : new Uint8Array(buf.buffer || buf);
  let s = '';
  for (const x of b) s += x.toString(16).padStart(2, '0');
  return s;
}

export function randomHex(n) {
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  return hex(a);
}

export function constantTimeEqual(a, b) {
  const x = String(a || ''), y = String(b || '');
  if (x.length !== y.length) return false;
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return d === 0;
}

export function b64(bytes) {
  let s = '';
  const u = new Uint8Array(bytes);
  for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
  return btoa(s);
}

export function unb64(s) {
  const raw = atob(s);
  const u = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) u[i] = raw.charCodeAt(i);
  return u;
}

export async function sha256Hex(data) {
  const buf = typeof data === 'string' ? enc.encode(data) : data;
  return hex(await crypto.subtle.digest('SHA-256', buf));
}

async function hmacRaw(key, msg) {
  const raw = typeof key === 'string' ? enc.encode(key) : key;
  const k = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return await crypto.subtle.sign('HMAC', k, enc.encode(msg));
}

export async function hmacHex(key, msg) {
  return hex(await hmacRaw(key, msg));
}

async function keyBytes(secret) {
  return await crypto.subtle.digest('SHA-256', enc.encode(String(secret)));
}

export async function signSession(obj, secret) {
  const body = btoa(unescape(encodeURIComponent(JSON.stringify(obj)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const mac = hex(await hmacRaw(await keyBytes(secret), body));
  return `${body}.${mac}`;
}

export async function verifySession(str, secret) {
  const [body, mac] = String(str || '').split('.');
  if (!body || !mac) return null;
  const want = hex(await hmacRaw(await keyBytes(secret), body));
  if (!constantTimeEqual(mac, want)) return null;
  try {
    const json = atob(body.replace(/-/g, '+').replace(/_/g, '/'));
    return JSON.parse(decodeURIComponent(escape(json)));
  } catch { return null; }
}

export async function encrypt(text, secret) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await crypto.subtle.importKey('raw', await keyBytes(secret), 'AES-GCM', false, ['encrypt']);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(String(text)));
  return `${b64(iv)}.${b64(data)}`;
}

export async function decrypt(payload, secret) {
  const [iv, data] = String(payload).split('.');
  const key = await crypto.subtle.importKey('raw', await keyBytes(secret), 'AES-GCM', false, ['decrypt']);
  const out = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, key, unb64(data));
  return new TextDecoder().decode(out);
}

function awsEncode(s, keepSlash) {
  const bytes = enc.encode(String(s));
  let out = '';
  for (const b of bytes) {
    const ch = String.fromCharCode(b);
    if ((b >= 65 && b <= 90) || (b >= 97 && b <= 122) || (b >= 48 && b <= 57) || [45, 46, 95, 126].includes(b)) out += ch;
    else if (b === 47 && keepSlash) out += '/';
    else out += `%${b.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return out;
}

function awsTime() {
  const amz = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
  return { amz, stamp: amz.slice(0, 8) };
}

async function signingKey(secret, stamp, region) {
  const kDate = await hmacRaw(`AWS4${secret}`, stamp);
  const kRegion = await hmacRaw(kDate, region);
  const kService = await hmacRaw(kRegion, 's3');
  return await hmacRaw(kService, 'aws4_request');
}

function s3Parts(cfg, key) {
  const u = new URL(cfg.endpoint);
  const basePath = u.pathname.replace(/\/$/, '');
  const force = cfg.forcePathStyle !== false;
  const host = force ? u.host : `${cfg.bucket}.${u.host}`;
  const uri = `${basePath}/${force ? `${cfg.bucket}/` : ''}${awsEncode(key, true)}`;
  return { u, host, uri };
}

export async function presignS3(cfg, opts = {}) {
  const { method = 'GET', key, expires = 3600, contentDisposition } = opts;
  const { amz, stamp } = awsTime();
  const region = cfg.region || 'auto';
  const scope = `${stamp}/${region}/s3/aws4_request`;
  const { u, host, uri } = s3Parts(cfg, key);
  const q = [
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', `${cfg.accessKeyId}/${scope}`],
    ['X-Amz-Date', amz],
    ['X-Amz-Expires', String(expires)],
    ['X-Amz-SignedHeaders', 'host'],
  ];
  if (contentDisposition) q.push(['response-content-disposition', contentDisposition]);
  q.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
  const canonicalQuery = q.map(([k, v]) => `${awsEncode(k, false)}=${awsEncode(v, false)}`).join('&');
  const canonicalRequest = [method, uri, canonicalQuery, `host:${host}\n`, 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const stringToSign = ['AWS4-HMAC-SHA256', amz, scope, await sha256Hex(canonicalRequest)].join('\n');
  const sig = hex(await hmacRaw(await signingKey(cfg.secretAccessKey, stamp, region), stringToSign));
  return `${u.protocol}//${host}${uri}?${canonicalQuery}&X-Amz-Signature=${sig}`;
}

export async function s3Request(cfg, opts = {}) {
  const { method = 'GET', key, body = null, headers = {} } = opts;
  const { amz, stamp } = awsTime();
  const region = cfg.region || 'auto';
  const scope = `${stamp}/${region}/s3/aws4_request`;
  const { u, host, uri } = s3Parts(cfg, key);
  const payload = body ? await sha256Hex(body) : await sha256Hex('');
  const h = { host, 'x-amz-date': amz, 'x-amz-content-sha256': payload };
  for (const [k, v] of Object.entries(headers || {})) h[k.toLowerCase()] = String(v).trim();
  const keys = Object.keys(h).sort();
  const canonicalHeaders = keys.map(k => `${k}:${h[k]}\n`).join('');
  const signedHeaders = keys.join(';');
  const canonicalRequest = [method, uri, '', canonicalHeaders, signedHeaders, payload].join('\n');
  const stringToSign = ['AWS4-HMAC-SHA256', amz, scope, await sha256Hex(canonicalRequest)].join('\n');
  const sig = hex(await hmacRaw(await signingKey(cfg.secretAccessKey, stamp, region), stringToSign));
  const out = new Headers();
  for (const k of keys) if (k !== 'host') out.set(k, h[k]);
  out.set('Authorization', `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${sig}`);
  return await fetch(`${u.protocol}//${host}${uri}`, { method, headers: out, body });
}
