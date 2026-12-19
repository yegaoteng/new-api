async function cached(url, init, ttl) {
  let hit = null;
  try {
    const key = new Request(`https://prism-cache.invalid/${encodeURIComponent(url)}`);
    const cache = caches.default;
    hit = await cache.match(key);
    const stamp = Math.floor(Date.now() / 1000);
    if (hit && Number(hit.headers.get('x-prism-at')) > stamp - ttl) return await hit.json();
  } catch (e) { hit = null; }
  let res;
  try { res = await fetch(url, init); } catch (e) {
    if (hit) return await hit.json().catch(() => ({ _status: 0 }));
    return { _status: 0, _error: String(e?.message || e) };
  }
  const text = await res.text().catch(() => '');
  let data;
  try { data = JSON.parse(text); } catch { data = { error: res.status, message: text.slice(0, 300) }; }
  if (res.ok) {
    try {
      const key = new Request(`https://prism-cache.invalid/${encodeURIComponent(url)}`);
      await caches.default.put(key, new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json', 'x-prism-at': String(Math.floor(Date.now() / 1000)) } }));
    } catch { }
  } else if (hit) return await hit.json().catch(() => data);
  if (Array.isArray(data)) { data._status = res.status; return data; }
  return { ...data, _status: res.status };
}

function ttl(env) {
  return Number(env.CACHE_TTL || 600);
}

export async function modrinth(env, path) {
  return await cached(`${env.MODRINTH_API_BASE || 'https://api.modrinth.com/v2'}${path}`, {
    headers: { 'user-agent': 'PrismMC/1.0 (community)', accept: 'application/json' },
  }, ttl(env));
}

export async function curseforge(env, path) {
  const key = env.CURSEFORGE_API_KEY;
  if (!key) return { error: 'missing_api_key', message: 'CURSEFORGE_API_KEY 未配置', data: [] };
  return await cached(`${env.CURSEFORGE_API_BASE || 'https://api.curseforge.com/v1'}${path}`, {
    headers: { 'x-api-key': key, accept: 'application/json' },
  }, ttl(env));
}

export async function modrinthSearch(env, o) {
  const facets = [['project_type:mod']];
  if (o.category) facets.push([`categories:${o.category}`]);
  if (o.loader) facets.push([`categories:${o.loader}`]);
  if (o.version) facets.push([`versions:${o.version}`]);
  const p = new URLSearchParams({
    query: o.q || '',
    facets: JSON.stringify(facets),
    index: o.index || 'relevance',
    limit: String(o.limit || 20),
    offset: String(o.offset || 0),
  });
  const d = await modrinth(env, `/search?${p}`);
  return {
    total: d.total_hits || 0,
    items: (d.hits || []).map(h => ({
      source: 'modrinth', id: h.project_id, slug: h.project_id, title: h.title,
      summary: h.description, icon: h.icon_url, downloads: h.downloads, follows: h.follows,
      categories: h.display_categories || h.categories || [], versions: h.versions || [],
      loaders: h.categories || [], updated: h.date_modified, author: h.author,
    })),
  };
}

export async function modrinthProject(env, id) {
  const d = await modrinth(env, `/project/${encodeURIComponent(id)}`);
  if (d.error || !d.id) return null;
  return {
    source: 'modrinth', id: d.id, slug: d.slug, title: d.title, summary: d.description,
    body: d.body || '', icon: d.icon_url, downloads: d.downloads, follows: d.followers,
    categories: d.categories || [], loaders: d.loaders || [], versions: d.game_versions || [],
    author: null, updated: d.updated,
  };
}

export async function modrinthVersions(env, id) {
  const d = await modrinth(env, `/project/${encodeURIComponent(id)}/version`);
  if (!Array.isArray(d)) return [];
  return d.map(v => {
    const f = (v.files || []).find(x => x.primary) || (v.files || [])[0] || {};
    return {
      id: v.id, label: v.version_number, mc: v.game_versions || [], loaders: v.loaders || [],
      file: f.filename, size: f.size, sha1: f.hashes?.sha1, sha512: f.hashes?.sha512,
      url: f.url, date: v.date_published,
    };
  });
}

export async function modrinthTags(env) {
  const [c, l, v] = await Promise.all([
    modrinth(env, '/tag/category'), modrinth(env, '/tag/loader'), modrinth(env, '/tag/game_version'),
  ]);
  return {
    categories: (Array.isArray(c) ? c : []).map(x => ({ id: x.name, name: x.name, icon: x.icon })),
    loaders: (Array.isArray(l) ? l : []).map(x => x.name),
    versions: (Array.isArray(v) ? v : []).map(x => x.version).slice(0, 60),
  };
}

const CF_LOADERS = { forge: 1, fabric: 4, quilt: 5, neoforge: 6 };

export async function curseforgeSearch(env, o) {
  const p = new URLSearchParams({
    gameId: env.CURSEFORGE_GAME_ID || '432',
    classId: env.CURSEFORGE_CLASS_ID || '6',
    pageSize: String(o.limit || 20),
    index: String(o.offset || 0),
    sortOrder: 'desc',
    sortField: ({ downloads: '6', newest: '11', updated: '3', follows: '2' })[o.index] || (o.q ? '1' : '2'),
  });
  if (o.q) p.set('searchFilter', o.q);
  if (o.version) p.set('gameVersion', o.version);
  if (o.loader && CF_LOADERS[o.loader] && o.version) p.set('modLoaderType', String(CF_LOADERS[o.loader]));
  if (o.category && /^\d+$/.test(o.category)) p.set('categoryId', o.category);
  const d = await curseforge(env, `/mods/search?${p}`);
  return {
    total: d.pagination?.totalCount || 0,
    items: (d.data || []).map(m => ({
      source: 'curseforge', id: String(m.id), slug: m.slug, title: m.name,
      summary: m.summary, icon: m.logo?.url, downloads: m.downloadCount,
      categories: (m.categories || []).map(c => c.name),
      versions: (m.latestFilesIndexes || []).map(x => x.gameVersion).filter(v => /^\d+\.\d+/.test(v)),
      loaders: [], updated: m.dateModified, author: (m.authors || [])[0]?.name,
    })),
  };
}

export async function curseforgeMod(env, id) {
  const d = await curseforge(env, `/mods/${encodeURIComponent(id)}`);
  if (!d?.data?.id) return null;
  const m = d.data;
  return {
    source: 'curseforge', id: String(m.id), slug: m.slug, title: m.name,
    summary: m.summary, icon: m.logo?.url, downloads: m.downloadCount,
    categories: (m.categories || []).map(c => c.name), loaders: [],
    versions: (m.latestFilesIndexes || []).map(x => x.gameVersion),
    author: (m.authors || [])[0]?.name, updated: m.dateModified,
  };
}

export function cfCdnUrl(f) {
  if (f.downloadUrl) return f.downloadUrl;
  const n = Number(f.id), name = String(f.fileName || '');
  if (!n || !name) return null;
  return `https://edge.forgecdn.net/files/${Math.floor(n / 1000)}/${n % 1000}/${encodeURIComponent(name)}`;
}

export async function curseforgeFiles(env, id) {
  const d = await curseforge(env, `/mods/${encodeURIComponent(id)}/files`);
  return (d.data || []).map(f => ({
    id: String(f.id), label: f.displayName || f.fileName, mc: f.gameVersions || [],
    loaders: [], file: f.fileName, size: f.fileLength,
    url: cfCdnUrl(f), date: f.fileDate,
  }));
}

export async function curseforgeDownloadUrl(env, modId, fileId) {
  const d = await curseforge(env, `/mods/${encodeURIComponent(modId)}/files/${encodeURIComponent(fileId)}/download-url`);
  return typeof d?.data === 'string' && d.data.startsWith('http') ? d.data : null;
}

export async function curseforgeCategories(env) {
  const d = await curseforge(env, `/categories?gameId=${env.CURSEFORGE_GAME_ID || 432}&classId=${env.CURSEFORGE_CLASS_ID || 6}`);
  return (d.data || []).map(c => ({ id: String(c.id), name: c.name, icon: c.iconUrl }));
}

export function littleskinUrl(env, type, value) {
  const b = env.LITTLESKIN_API_BASE || 'https://littleskin.cn';
  const v = encodeURIComponent(String(value));
  if (type === 'skin') return `${b}/skin/${v}.png`;
  if (type === 'cape') return `${b}/cape/${v}.png`;
  if (type === 'raw') return `${b}/raw/${v}.png`;
  if (type === 'preview') return `${b}/preview/${v}.png`;
  if (type === 'textures') return `${b}/textures/${v}`;
  if (type === 'csl') return `${b}/csl/${v}.json`;
  return null;
}

export async function littleskinJson(env, type, value) {
  const url = littleskinUrl(env, type, value);
  if (!url) return null;
  const res = await fetch(url, { headers: { 'user-agent': 'PrismMC/1.0' } });
  if (!res.ok) return null;
  return await res.json().catch(() => null);
}

export async function littleskinTexture(env, type, value) {
  const url = littleskinUrl(env, type, value);
  if (!url) return null;
  return await fetch(url, { headers: { 'user-agent': 'PrismMC/1.0' } });
}

export function littleskinAvatar3d(env, tid, size = 256) {
  const b = env.LITTLESKIN_API_BASE || 'https://littleskin.cn';
  return `${b}/avatar/${encodeURIComponent(String(tid))}?3d&size=${size}`;
}

function lsRows(d) {
  if (Array.isArray(d)) return d;
  if (!d || typeof d !== 'object') return [];
  for (const k of ['data', 'items', 'skins', 'textures', 'list', 'records', 'results']) {
    const v = d[k];
    if (Array.isArray(v)) return v;
    if (v && typeof v === 'object') {
      const inner = lsRows(v);
      if (inner.length) return inner;
    }
  }
  if (d.result) return lsRows(d.result);
  return [];
}

function lsParse(d, filter) {
  const out = [];
  for (const x of lsRows(d)) {
    if (!x || typeof x !== 'object') continue;
    const tid = String(x.tid ?? x.id ?? x.texture_id ?? '');
    if (!/^\d+$/.test(tid)) continue;
    out.push({
      tid, name: String(x.name ?? x.title ?? ''), likes: Number(x.likes ?? x.like ?? 0),
      type: String(x.type || filter), elytra: !!(x.elytra || /elytra|鞘翅/i.test(String(x.name || ''))),
    });
  }
  if (out.length) return out;
  // 兼容非标准/HTML 响应：提取 tid、详情页链接、preview 文件名
  const text = typeof d === 'string' ? d : JSON.stringify(d || '');
  const ids = new Set();
  for (const re of [/"?tid'?\s*[:=]\s*"?(\d+)/g, /skinlib\/show\/(\d+)/g, /preview\/(\d+)\.png/g, /raw\/(\d+)\.png/g]) {
    for (const m of text.matchAll(re)) ids.add(m[1]);
  }
  return [...ids].map(tid => ({ tid, name: '', likes: 0, type: filter, elytra: false }));
}

export async function littleskinFeatured(env, limit = 20, page = 1, filter = 'skin') {
  const b = env.LITTLESKIN_API_BASE || 'https://littleskin.cn';
  const f = filter === 'cape' ? 'cape' : 'skin';
  const qs = p => new URLSearchParams({ filter: f, uploader: '0', sort: 'likes', keyword: '', page: String(p) });
  const urls = [
    `${b}/skinlib/list?${qs(page)}`,
    `${b}/skinlib/data?${qs(page)}`,
    `${b}/skinlib/list?${new URLSearchParams({ filter: f, sort: 'likes', page: String(page) })}`,
    `${b}/skinlib/data?${new URLSearchParams({ filter: f, sort: 'likes', page: String(page) })}`,
    `https://mcskin.littleservice.cn/skinlib/list?${qs(page)}`,
    `https://mcskin.littleservice.cn/skinlib/data?${qs(page)}`,
  ];
  let list = [];
  for (const url of urls) {
    let d;
    try { d = await cached(url, { headers: { 'user-agent': 'PrismMC/1.0', accept: 'application/json', 'x-requested-with': 'XMLHttpRequest' } }, ttl(env) * 6); }
    catch { continue; }
    const got = lsParse(d, f);
    if (got.length) { list = got; break; }
  }
  return list.slice(0, Math.max(1, Math.min(50, Number(limit) || 20))).map(x => ({
    tid: x.tid, name: x.name || `推荐${f === 'cape' ? '披风' : '皮肤'} #${x.tid}`,
    likes: x.likes, type: x.type || f, elytra: !!x.elytra, avatar3d: littleskinAvatar3d(env, x.tid),
  }));
}
