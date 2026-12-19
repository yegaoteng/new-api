import { createDatabase } from './database.js';

export function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

export function jparse(v, fallback) {
  try { return JSON.parse(v || ''); } catch { return fallback; }
}

export function nowSec() {
  return Math.floor(Date.now() / 1000);
}

export function fmtSize(n) {
  const v = Number(n || 0);
  if (v >= 1073741824) return `${(v / 1073741824).toFixed(2)} GB`;
  if (v >= 1048576) return `${(v / 1048576).toFixed(1)} MB`;
  if (v >= 1024) return `${(v / 1024).toFixed(1)} KB`;
  return `${v} B`;
}

export function timeAgo(ts) {
  const d = nowSec() - Number(ts || 0);
  if (d < 60) return '刚刚';
  if (d < 3600) return `${Math.floor(d / 60)} 分钟前`;
  if (d < 86400) return `${Math.floor(d / 3600)} 小时前`;
  if (d < 2592000) return `${Math.floor(d / 86400)} 天前`;
  return new Date(Number(ts) * 1000).toISOString().slice(0, 10);
}

export function dateStr(ts) {
  return new Date(Number(ts || 0) * 1000).toISOString().slice(0, 16).replace('T', ' ');
}

export function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.get('cookie') || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

const VIDEO_EXT = /\.(mp4|webm|mov|m4v|ogv)(\?|#|$)/i;
const AUDIO_EXT = /\.(mp3|ogg|wav|m4a|aac|flac|opus)(\?|#|$)/i;
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|avif|bmp|svg)(\?|#|$)/i;

function safeMediaUrl(u) {
  const s = String(u || '');
  return /^(https?:\/\/|\/)/i.test(s) ? s : '';
}

function mediaTag(url, alt = '') {
  const u = safeMediaUrl(url);
  if (!u) return '';
  if (VIDEO_EXT.test(u)) return `<video class="mdvideo" data-zoom controls preload="metadata" playsinline src="${u}"></video>`;
  if (AUDIO_EXT.test(u)) return `<audio class="mdaudio" controls preload="none" src="${u}"></audio>`;
  if (IMAGE_EXT.test(u) || alt) return `<img class="mdimg" data-zoom loading="lazy" src="${u}" alt="${alt}">`;
  return '';
}

const MEDIA_ATTRS = new Set(['src', 'controls', 'loop', 'autoplay', 'muted', 'playsinline', 'poster', 'preload', 'width', 'height', 'crossorigin', 'controlslist', 'disablepictureinpicture', 'class', 'title']);
const BOOL_ATTRS = new Set(['controls', 'loop', 'autoplay', 'muted', 'playsinline', 'disablepictureinpicture']);
const ATTR_RE = /([a-zA-Z][\w:-]*)(?:\s*=\s*(?:&quot;([\s\S]*?)&quot;|&#39;([\s\S]*?)&#39;|([^\s&]+)))?/g;

function unesc(v) {
  return String(v || '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}

export function mediaHtmlTag(tag, attrsRaw) {
  const t = tag === 'video' || tag === 'audio' ? tag : '';
  if (!t) return '';
  const out = [], seen = new Set();
  let src = '';
  for (const m of String(attrsRaw || '').matchAll(ATTR_RE)) {
    const k = m[1].toLowerCase();
    if (!MEDIA_ATTRS.has(k) || seen.has(k)) continue;
    seen.add(k);
    const raw = m[2] ?? m[3] ?? m[4] ?? '';
    const v = unesc(raw);
    if (k === 'src') { src = safeMediaUrl(v); continue; }
    if (BOOL_ATTRS.has(k)) { out.push(k); continue; }
    if (/^(javascript:|data:|vbscript:)/i.test(v) || /[<>]/.test(v)) continue;
    out.push(`${k}="${esc(v.slice(0, 300))}"`);
  }
  if (!src) return '';
  if (!seen.has('controls')) out.unshift('controls');
  if (t === 'video' && !seen.has('playsinline')) out.push('playsinline');
  if (t === 'audio' && !seen.has('preload')) out.push('preload="none"');
  return `<${t} class="md${t}" data-zoom src="${esc(src)}" ${out.join(' ')}></${t}>`;
}

export function md(src) {
  const e = esc(String(src || '').replace(/\r/g, ''));
  const codes = [], media = [];
  let t = e.replace(/```([\s\S]*?)```/g, (_, c) => {
    codes.push(c.replace(/^\n|\n$/g, ''));
    return `\n@@CODE${codes.length - 1}@@\n`;
  });
  t = t.replace(/&lt;(video|audio)\b([\s\S]*?)&gt;(?:[\s\S]*?&lt;\/\1&gt;)?/gi, (m, tag, attrs) => {
    const h = mediaHtmlTag(String(tag).toLowerCase(), attrs);
    if (!h) return m;
    media.push(h);
    return `\n@@MEDIA${media.length - 1}@@\n`;
  });
  t = t.replace(/!\[([^\]]*)\]\(([^\s)]+)\)/g, (_, alt, url) => {
    const tag = mediaTag(url, alt);
    if (!tag) return _;
    media.push(tag);
    return `\n@@MEDIA${media.length - 1}@@\n`;
  });
  t = t.replace(/\[([^\]]*)\]\(([^\s)]+)\)/g, (_, label, url) => {
    const tag = mediaTag(url, label);
    if (tag && (VIDEO_EXT.test(url) || AUDIO_EXT.test(url))) {
      media.push(tag);
      return `\n@@MEDIA${media.length - 1}@@\n`;
    }
    return _;
  });
  const out = [];
  let list = null;
  const flush = () => { if (list) { out.push(`<ul>${list.join('')}</ul>`); list = null; } };
  const inline = s => s
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|\/[^\s)]*)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
    .replace(/(https?:\/\/[^\s<]+|\/[^\s<]+)\.(mp4|webm|mov|m4v|ogv)/gi, (m) => { media.push(mediaTag(m)); return `@@MEDIA${media.length - 1}@@`; })
    .replace(/(https?:\/\/[^\s<]+|\/[^\s<]+)\.(mp3|ogg|wav|m4a|aac|flac|opus)/gi, (m) => { media.push(mediaTag(m)); return `@@MEDIA${media.length - 1}@@`; })
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>')
    .replace(/@@MEDIA(\d+)@@/g, (_, i) => media[Number(i)] || '');
  for (const raw of t.split('\n')) {
    const line = raw.trim();
    const cm = line.match(/^@@CODE(\d+)@@$/);
    if (cm) { flush(); out.push(`<pre><code>${codes[Number(cm[1])]}</code></pre>`); continue; }
    const mm = line.match(/^@@MEDIA(\d+)@@$/);
    if (mm) { flush(); out.push(media[Number(mm[1])] || ''); continue; }
    if (/^[-*]\s+/.test(line)) { if (!list) list = []; list.push(`<li>${inline(line.replace(/^[-*]\s+/, ''))}</li>`); continue; }
    flush();
    if (!line) continue;
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) { const n = Math.min(4, h[1].length + 1); out.push(`<h${n}>${inline(h[2])}</h${n}>`); continue; }
    if (/^&gt;\s?/.test(line)) { out.push(`<blockquote>${inline(line.replace(/^&gt;\s?/, ''))}</blockquote>`); continue; }
    out.push(`<p>${inline(line)}</p>`);
  }
  flush();
  return out.join('\n');
}

export class Router {
  constructor() { this.routes = []; }
  add(method, path, fn) {
    const keys = [];
    let pattern = '';
    for (const p of path.split(/(:[A-Za-z_][A-Za-z0-9_]*)/g)) {
      if (p.startsWith(':')) { keys.push(p.slice(1)); pattern += '([^/]+)'; }
      else pattern += p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
    this.routes.push({ method, keys, re: new RegExp(`^${pattern}/?$`), fn });
  }
  get(p, fn) { this.add('GET', p, fn); }
  post(p, fn) { this.add('POST', p, fn); }
  async handle(ctx) {
    for (const r of this.routes) {
      if (r.method !== ctx.req.method) continue;
      const m = r.re.exec(ctx.url.pathname);
      if (!m) continue;
      ctx.params = {};
      r.keys.forEach((k, i) => { ctx.params[k] = decodeURIComponent(m[i + 1]); });
      return await r.fn(ctx);
    }
    return null;
  }
}

export function createCtx(req, env, url) {
  const cookieJar = [];
  const ctx = {
    req, env, url, params: {}, query: url.searchParams,
    frag: req.headers.get('x-prism-frag') === '1' || url.searchParams.get('frag') === '1',
    headers: new Headers(), cookieJar, database: createDatabase(env),
    user: null, sid: null,
    setCookie(name, value, opts = {}) {
      let s = `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=${opts.sameSite || 'Lax'}; Max-Age=${opts.maxAge ?? 0}`;
      if (opts.secure !== false) s += '; Secure';
      cookieJar.push(s);
    },
    clearCookie(name) {
      cookieJar.push(`${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure`);
    },
    json(data, status = 200) {
      return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
    },
    html(body, status = 200) {
      return new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
    },
    text(body, status = 200) {
      return new Response(String(body), { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
    },
    redirect(loc, status = 302) {
      return new Response(null, { status, headers: { location: loc, 'cache-control': 'no-store' } });
    },
  };
  return ctx;
}

export function finalize(res, ctx) {
  const out = new Response(res.body, res);
  if ((out.headers.get('content-type') || '').includes('text/html')) {
    out.headers.set('cache-control', 'private, no-store, no-cache, must-revalidate');
    out.headers.set('cdn-cache-control', 'no-store');
    out.headers.set('cloudflare-cdn-cache-control', 'no-store');
    const v = out.headers.get('vary') || '';
    if (!v.toLowerCase().includes('cookie')) out.headers.set('vary', v ? v + ', Cookie' : 'Cookie');
  }
  for (const c of ctx.cookieJar) out.headers.append('set-cookie', c);
  ctx.headers.forEach((v, k) => out.headers.set(k, v));
  return out;
}

export async function readBody(ctx) {
  if (ctx.nativeBody) return ctx.nativeBody;
  const ct = ctx.req.headers.get('content-type') || '';
  if (ct.includes('application/json')) return await ctx.req.json().catch(() => ({}));
  if (ct.includes('multipart/form-data') || ct.includes('application/x-www-form-urlencoded')) {
    const fd = await ctx.req.formData().catch(() => null);
    const o = {};
    if (fd) for (const [k, v] of fd) o[k] = String(v);
    return o;
  }
  return {};
}

export function pageInfo(query, total, size) {
  const page = Math.max(1, Number(query.get('page') || 1));
  return { page, size, total, pages: Math.max(1, Math.ceil(total / size)), offset: (page - 1) * size };
}
