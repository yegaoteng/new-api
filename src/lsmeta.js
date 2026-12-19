// LittleSkin 推荐只落「元数据」，纹理文件仍由 LittleSkin 实时提供，本站不转存。
export const LS_SEED = [
  { tid: '712979', name: '冰火元素', likes: 0, type: 'skin', elytra: false },
  { tid: '218950', name: '苦力怕', likes: 0, type: 'skin', elytra: false },
  { tid: '713006', name: '冰火元素配套披风', likes: 0, type: 'cape', elytra: false },
];

export async function lsStore(ctx, list) {
  if (!list?.length) return;
  try {
    const t = Math.floor(Date.now() / 1000);
    for (const x of list) {
      await ctx.database.run(
        'INSERT OR IGNORE INTO ls_items(tid,name,likes,type,elytra,updated_at) VALUES(?,?,?,?,?,?)',
        [String(x.tid), String(x.name || ''), Number(x.likes || 0), String(x.type || 'skin'), x.elytra ? 1 : 0, t]
      );
      await ctx.database.run('UPDATE ls_items SET name=?,likes=?,type=?,elytra=?,updated_at=? WHERE tid=?',
        [String(x.name || ''), Number(x.likes || 0), String(x.type || 'skin'), x.elytra ? 1 : 0, t, String(x.tid)]);
    }
  } catch (e) { console.error('[prism:ls] store failed', e?.message || e); }
}

export async function lsFallback(ctx, filter, limit = 20) {
  try {
    const rows = await ctx.database.all(
      'SELECT tid,name,likes,type,elytra FROM ls_items WHERE type=? ORDER BY likes DESC, tid DESC LIMIT ?',
      [filter, limit]
    );
    return (rows || []).map(x => ({
      tid: String(x.tid), name: String(x.name || ''), likes: Number(x.likes || 0),
      type: String(x.type || filter), elytra: !!x.elytra,
    }));
  } catch { return []; }
}

export async function lsSeed(ctx) {
  try {
    const r = await ctx.database.get('SELECT COUNT(*) AS n FROM ls_items');
    if (Number(r?.n || 0) === 0) await lsStore(ctx, LS_SEED);
  } catch { }
}
