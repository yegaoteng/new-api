const ID_TABLES = new Set([
  'users', 'categories', 'posts', 'comments', 'mods', 'mod_files', 'skins', 'buckets',
  'audit_logs', 'email_codes', 'notifications', 'reports',
]);

const NUMERIC_TYPES = new Set([20, 21, 23, 26, 1700]);
const NUMERIC_HINT = /(^id$|_id$|_at$|_until$|^n$|^count$|^views$|^downloads$|^size$|^sort$|^pinned$|^locked$|^featured$|^is_default$|^attempts$|^status$)/;

export function neonConfigured(env) {
  return !!String(env?.NEON_DATABASE_URL || '').trim();
}

export function neonHost(env) {
  const s = String(env?.NEON_DATABASE_URL || '').trim();
  try {
    const u = new URL(s);
    if (u.protocol !== 'postgres:' && u.protocol !== 'postgresql:') return '';
    return u.host;
  } catch { return ''; }
}

export function isCapacityError(e) {
  const s = String(e?.message || e || '');
  return /sql[ite_]*full|database (or disk )?is full|storage (limit|quota|full)|quota (exceeded|limit)|too big|too large|size limit|exceed(ed|s)? (the )?(limit|quota|storage)|10181|7500|out of (disk|space)|max(imum)? (database|storage|size)/i.test(s);
}

function placeholders(sql, n) {
  let out = '', i = 0, quote = null;
  for (let k = 0; k < sql.length; k++) {
    const c = sql[k], next = sql[k + 1];
    if (quote) {
      out += c;
      if (c === quote) { if (next === quote) { out += next; k++; } else quote = null; }
      continue;
    }
    if (c === "'" || c === '"') { quote = c; out += c; continue; }
    if (c === '?' && i < n) { out += `$${++i}`; continue; }
    out += c;
  }
  return out;
}

function toPg(sql, params) {
  let q = placeholders(String(sql).trim(), params.length);
  if (/^INSERT\s+OR\s+IGNORE\s+INTO\s+/i.test(q)) {
    q = q.replace(/^INSERT\s+OR\s+IGNORE\s+INTO\s+/i, 'INSERT INTO ');
    if (!/\bON\s+CONFLICT\b/i.test(q)) q += ' ON CONFLICT DO NOTHING';
  } else if (/^INSERT\s+OR\s+REPLACE\s+INTO\s+/i.test(q)) {
    q = q.replace(/^INSERT\s+OR\s+REPLACE\s+INTO\s+/i, 'INSERT INTO ');
  }
  const m = /^INSERT\s+INTO\s+([a-z_][a-z0-9_]*)/i.exec(q);
  const wantsId = m && ID_TABLES.has(m[1].toLowerCase()) && !/\bRETURNING\b/i.test(q);
  if (wantsId) q += ' RETURNING id';
  return { query: q, wantsId };
}

function coerce(rows, fields) {
  const types = {};
  for (const f of fields || []) types[f.name] = f.dataTypeID;
  return (rows || []).map(r => {
    const o = {};
    for (const [k, v] of Object.entries(r || {})) {
      if (v === null || v === undefined) { o[k] = v; continue; }
      const numeric = NUMERIC_TYPES.has(Number(types[k])) || (typeof v === 'string' && NUMERIC_HINT.test(k));
      o[k] = numeric && typeof v === 'string' && /^-?\d+$/.test(v) ? Number(v) : v;
    }
    return o;
  });
}

export async function neonQuery(env, sql, bind = []) {
  const conn = String(env.NEON_DATABASE_URL || '').trim();
  const host = neonHost(env);
  if (!conn || !host) throw new Error('NEON_NOT_CONFIGURED');
  const params = (bind || []).map(v => {
    if (v === undefined) return null;
    if (typeof v === 'boolean') return v ? 1 : 0;
    return v;
  });
  const { query, wantsId } = toPg(sql, params);
  const res = await fetch(`https://${host}/sql`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      'Neon-Connection-String': conn,
    },
    body: JSON.stringify({ query, params }),
  });
  const raw = await res.text();
  let data;
  try { data = JSON.parse(raw); } catch { throw new Error(`NEON_BAD_RESPONSE:${res.status}`); }
  if (!res.ok || data?.error || data?.message && data?.code) {
    throw new Error(`NEON_${res.status}:${String(data?.message || data?.error || raw).slice(0, 240)}`);
  }
  const rows = coerce(data.rows || [], data.fields || []);
  const lastRowId = wantsId && rows.length ? Number(rows[0].id) || 0 : 0;
  return { rows, lastRowId, command: data.command || '', rowCount: Number(data.rowCount ?? rows.length) };
}

export async function neonPing(env) {
  const r = await neonQuery(env, 'SELECT 1 AS n');
  if (!r.rows.length) return false;
  try { await neonQuery(env, 'SELECT COUNT(*) AS n FROM posts'); }
  catch { throw new Error('NEON_SCHEMA_MISSING: 请先在 Neon SQL Editor 执行 schema_neon.sql（仅内容表）'); }
  return true;
}
