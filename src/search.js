import { jparse } from './core.js';
import { categories } from './db.js';
import { modrinthSearch, curseforgeSearch, modrinthTags, curseforgeCategories } from './external.js';

export async function modCategories(ctx) {
  const [local, tags, cf] = await Promise.all([
    categories(ctx, 'mod'), modrinthTags(ctx.env), curseforgeCategories(ctx.env),
  ]);
  const fallback = ['1.21.4', '1.21.1', '1.20.6', '1.20.4', '1.20.1', '1.19.4', '1.19.2', '1.18.2', '1.16.5', '1.12.2', '1.7.10'];
  return {
    local, modrinth: tags.categories || [], curseforge: cf || [],
    loaders: ['forge', 'fabric', 'quilt', 'neoforge', 'bukkit', 'spigot', 'paper'],
    versions: [...new Set([...(tags.versions || []).slice(0, 40), ...fallback])].slice(0, 50),
  };
}

function localItem(m) {
  return {
    source: 'local', id: m.id, slug: m.slug, title: m.title, summary: m.summary,
    icon: m.icon_url, downloads: m.downloads, categories: m.cat_name ? [m.cat_name] : [],
    versions: jparse(m.mc_versions, []), loaders: jparse(m.loaders, []),
    updated: m.updated_at, author: m.username, featured: m.featured,
  };
}

function fuzzyParts(q) {
  const s = String(q || '').trim();
  if (!s) return [];
  const out = new Set([s, s.replace(/\s+/g, '')]);
  const cjk = s.replace(/[^\u4e00-\u9fa5]/g, '');
  if (cjk.length >= 2) for (let i = 0; i < cjk.length - 1; i++) out.add(cjk.slice(i, i + 2));
  else if (cjk.length === 1) out.add(cjk);
  return [...out].filter(Boolean).slice(0, 8);
}

function cjkQuery(q) { return /[\u4e00-\u9fa5]/.test(String(q || '')); }

// 中文关键词映射到英文索引词，让 Modrinth/CurseForge 这类英文库也能被中文搜到
const ZH_TERMS = [
  ['探险', 'adventure'], ['冒险', 'adventure'], ['科技', 'tech'], ['工业', 'tech'],
  ['魔法', 'magic'], ['巫术', 'magic'], ['优化', 'optimization'], ['性能', 'performance'],
  ['家具', 'furniture'], ['装饰', 'decoration'], ['建筑', 'building'], ['地图', 'map'],
  ['小地图', 'minimap'], ['材质', 'resource pack'], ['资源包', 'resource pack'],
  ['光影', 'shader'], ['生存', 'survival'], ['生物', 'mob'], ['怪物', 'monster'],
  ['装备', 'equipment'], ['武器', 'weapon'], ['工具', 'tools'], ['地形', 'worldgen'],
  ['世界生成', 'worldgen'], ['农业', 'farming'], ['种植', 'farming'], ['红石', 'redstone'],
  ['存储', 'storage'], ['箱子', 'storage'], ['背包', 'inventory'], ['界面', 'ui'],
  ['客户端', 'client'], ['服务端', 'server'], ['服务器', 'server'], ['整合包', 'modpack'],
  ['任务', 'quest'], ['传送', 'teleport'], ['飞行', 'flight'], ['矿物', 'ores'],
  ['群系', 'biomes'], ['维度', 'dimension'], ['经济', 'economy'], ['物流', 'logistics'],
  ['自动化', 'automation'], ['食物', 'food'], ['村民', 'villager'], ['动物', 'animal'],
  ['坐骑', 'mount'], ['宠物', 'pet'], ['战斗', 'combat'], ['护甲', 'armor'],
  ['附魔', 'enchantment'], ['药水', 'potion'], ['粒子', 'particle'], ['音效', 'sound'],
  ['菜单', 'menu'], ['模组', 'mod'], ['光影包', 'shader'], ['联动', 'compat'],
];

function zhQuery(q) {
  const s = String(q || '').trim();
  if (!s) return '';
  const hit = [];
  for (const [zh, en] of ZH_TERMS) {
    if (s.includes(zh) && !hit.includes(en)) hit.push(en);
  }
  // 映射不到就保留原文，避免误把用户自定义词丢掉
  return hit.length ? hit.slice(0, 3).join(' ') : s;
}

export async function aggregateSearch(ctx, o = {}) {
  const size = Math.min(50, Math.max(1, Number(o.limit || 20)));
  const page = Math.max(1, Number(o.page || o.group || 1));
  const offset = (page - 1) * size;
  let src = o.source || 'local';
  // 中文模糊搜索默认扩展到聚合：本站结果在前，外部库用映射后的英文词补齐
  if (src === 'local' && cjkQuery(o.q)) src = 'all';
  const sortIndex = ({ hot: 'downloads', new: 'newest', mix: 'relevance' })[o.sort] || 'relevance';
  const effIndex = o.index && o.index !== 'relevance' ? o.index : sortIndex;
  const items = [];
  let total = 0;
  if (src === 'local' || src === 'all') {
    const w = ["m.status='approved'"], b = [];
    if (o.q) {
      const parts = fuzzyParts(o.q);
      w.push('(' + parts.map(() => '(m.title LIKE ? OR m.summary LIKE ? OR m.tags LIKE ?)').join(' OR ') + ')');
      for (const p of parts) { const q = `%${p}%`; b.push(q, q, q); }
    }
    if (o.category) { w.push('(c.slug=? OR c.name=?)'); b.push(o.category, o.category); }
    const safe = v => /^[A-Za-z0-9._+\- ]{1,40}$/.test(String(v || ''));
    if (o.loader && safe(o.loader)) { w.push('m.loaders LIKE ?'); b.push(`%"${o.loader}"%`); }
    if (o.version && safe(o.version)) { w.push('m.mc_versions LIKE ?'); b.push(`%"${o.version}"%`); }
    const where = w.join(' AND ');
    const order = { downloads: 'm.downloads DESC', newest: 'm.created_at DESC', updated: 'm.updated_at DESC', follows: 'm.downloads DESC', relevance: 'm.featured DESC, m.created_at DESC' }[effIndex] || 'm.featured DESC, m.created_at DESC';
    const c = await ctx.database.get(`SELECT COUNT(*) AS n FROM mods m LEFT JOIN categories c ON c.id=m.category_id WHERE ${where}`, b);
    const rows = await ctx.database.all(
      `SELECT m.*, c.name AS cat_name FROM mods m LEFT JOIN categories c ON c.id=m.category_id WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?`,
      [...b, size, offset]
    );
    total = Number(c?.n || 0);
    items.push(...rows.map(localItem));
  }
  const extOffset = src === 'all' ? Math.floor(offset / 2) : offset;
  const per = src === 'all' ? Math.max(4, Math.ceil(size / 2)) : size;
  const eo = { q: cjkQuery(o.q) ? zhQuery(o.q) : o.q, category: o.category, loader: o.loader, version: o.version, index: effIndex };
  let extTotal = 0;
  if (src === 'modrinth' || src === 'all') {
    const r = await modrinthSearch(ctx.env, { ...eo, limit: per, offset: extOffset });
    items.push(...r.items);
    extTotal += r.total;
  }
  if (src === 'curseforge' || src === 'all') {
    const r = await curseforgeSearch(ctx.env, { ...eo, limit: src === 'all' ? size - per : per, offset: extOffset });
    items.push(...r.items);
    extTotal += r.total;
  }
  if (src === 'all' && items.length < size && !ctx.env.CURSEFORGE_API_KEY) {
    const extra = await modrinthSearch(ctx.env, { ...eo, limit: size - items.length, offset: extOffset + per });
    items.push(...extra.items.filter(x => !items.some(y => y.source === x.source && y.id === x.id)));
  }
  if (src === 'all' && items.length > size) items.splice(size);
  if (src !== 'local') total = src === 'all' ? total + extTotal : extTotal;
  return { items, total, page, size, pages: Math.max(1, Math.ceil(total / size)) };
}

export async function skinSearch(ctx, o = {}) {
  const size = Math.min(50, Math.max(1, Number(o.limit || 24)));
  const page = Math.max(1, Number(o.page || 1));
  const offset = (page - 1) * size;
  const w = ["s.status='approved'"], b = [];
  if (o.q) {
    const parts = fuzzyParts(o.q);
    w.push('(' + parts.map(() => '(s.title LIKE ? OR s.description LIKE ?)').join(' OR ') + ')');
    for (const p of parts) { const q = `%${p}%`; b.push(q, q); }
  }
  if (o.category) { w.push('(c.slug=? OR c.name=?)'); b.push(o.category, o.category); }
  if (o.variant) { w.push('s.variant=?'); b.push(o.variant); }
  const where = w.join(' AND ');
  const c = await ctx.database.get(`SELECT COUNT(*) AS n FROM skins s LEFT JOIN categories c ON c.id=s.category_id WHERE ${where}`, b);
  const rows = await ctx.database.all(
    `SELECT s.*, c.name AS cat_name FROM skins s LEFT JOIN categories c ON c.id=s.category_id WHERE ${where} ORDER BY s.featured DESC, s.created_at DESC LIMIT ? OFFSET ?`,
    [...b, size, offset]
  );
  const total = Number(c?.n || 0);
  return { items: rows, total, page, size, pages: Math.max(1, Math.ceil(total / size)) };
}

export async function forumList(ctx, o = {}) {
  const size = Math.min(50, Math.max(1, Number(o.limit || 20)));
  const page = Math.max(1, Number(o.page || 1));
  const offset = (page - 1) * size;
  const w = ["p.status='published'"], b = [];
  if (o.q) {
    const parts = fuzzyParts(o.q);
    w.push('(' + parts.map(() => '(p.title LIKE ? OR p.content LIKE ?)').join(' OR ') + ')');
    for (const p of parts) { const q = `%${p}%`; b.push(q, q); }
  }
  if (o.category) { w.push('(c.slug=? OR c.name=?)'); b.push(o.category, o.category); }
  const where = w.join(' AND ');
  const c = await ctx.database.get(`SELECT COUNT(*) AS n FROM posts p LEFT JOIN categories c ON c.id=p.category_id WHERE ${where}`, b);
  const rows = await ctx.database.all(
    `SELECT p.*, c.name AS cat_name FROM posts p LEFT JOIN categories c ON c.id=p.category_id WHERE ${where} ORDER BY p.pinned DESC, p.created_at DESC LIMIT ? OFFSET ?`,
    [...b, size, offset]
  );
  const total = Number(c?.n || 0);
  return { items: rows, total, page, size, pages: Math.max(1, Math.ceil(total / size)) };
}
