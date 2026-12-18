export function db(env) {
  const d = env.DB;
  return {
    async all(sql, bind = []) {
      const r = await d.prepare(sql).bind(...bind).all();
      return r.results || [];
    },
    async get(sql, bind = []) {
      return await d.prepare(sql).bind(...bind).first() || null;
    },
    async run(sql, bind = []) {
      return await d.prepare(sql).bind(...bind).run();
    },
    async batch(list) {
      return await d.batch(list.map(([sql, bind = []]) => d.prepare(sql).bind(...bind)));
    },
  };
}

export async function siteSettings(ctx) {
  const rows = await ctx.database.all('SELECT key,value FROM settings');
  const o = {};
  for (const r of rows) o[r.key] = r.value;
  return o;
}

export async function writeSetting(ctx, key, value) {
  await ctx.database.run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', [key, String(value ?? '')]);
}

export async function audit(ctx, action, detail = '') {
  const t = Math.floor(Date.now() / 1000);
  if (!ctx.__logPurge) {
    ctx.__logPurge = 1;
    try {
      const r = await ctx.database.get("SELECT value FROM settings WHERE key='log_purge_at'");
      if (t - Number(r?.value || 0) > 3600) {
        await ctx.database.run('DELETE FROM audit_logs WHERE created_at < ?', [t - 15 * 86400]);
        await ctx.database.run("INSERT INTO settings(key,value) VALUES('log_purge_at',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", [String(t)]);
      }
    } catch { }
  }
  try {
    await ctx.database.run('INSERT INTO audit_logs(user_id,action,detail,created_at) VALUES(?,?,?,?)', [ctx.user?.id || null, action, String(detail).slice(0, 500), Math.floor(Date.now() / 1000)]);
  } catch (e) { console.error('[prism:audit]', e?.message || e); }
}

export async function categories(ctx, kind) {
  return await ctx.database.all('SELECT * FROM categories WHERE kind=? ORDER BY sort ASC, id ASC', [kind]);
}
