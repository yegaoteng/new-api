import { db as d1Driver } from './db.js';
import { neonQuery, neonConfigured, neonHost, neonPing, isCapacityError } from './neon.js';

export const CONTENT_TABLES = new Set(['posts', 'comments', 'mods', 'mod_files', 'skins', 'categories', 'ls_items']);
export const CREDENTIAL_TABLES = new Set(['users', 'sessions', 'oauth_states', 'email_codes']);
export const RESERVE_RATIO = 0.05;
export const DEFAULT_CAPACITY = 500 * 1024 * 1024;

const RUNTIME = { content: 'd1', switchedAt: 0, lastSwitchReason: '', usedEst: 0, loaded: false, dirty: 0 };

export function mainTable(sql) {
  const s = String(sql || '').trim();
  const m = /(?:^|\s)(?:FROM|INTO|UPDATE)\s+["`]?([a-z_][a-z0-9_]*)/i.exec(s) || /(?:^|\s)DELETE\s+FROM\s+["`]?([a-z_][a-z0-9_]*)/i.exec(s);
  return m ? m[1].toLowerCase() : '';
}

function estimate(sql, bind) {
  let n = String(sql).length + 256;
  for (const v of bind || []) n += v === null || v === undefined ? 4 : typeof v === 'string' ? v.length * 2 : typeof v === 'number' ? 8 : String(v).length * 2;
  return n;
}

export function createDatabase(env) {
  const d1 = d1Driver(env);
  const cfg = () => neonConfigured(env);
  const capacity = () => Math.max(1024, Number(env.D1_CAPACITY_BYTES || DEFAULT_CAPACITY) || DEFAULT_CAPACITY);
  const limit = () => Math.floor(capacity() * (1 - RESERVE_RATIO));
  const state = { mode: 'auto', host: neonHost(env), lastError: '', lastSwitchReason: '', switchedAt: 0, autoSwitched: false };

  function contentBackend() {
    if (!cfg()) return 'd1';
    if (state.mode === 'd1') return 'd1';
    return 'neon';
  }

  function backendFor(sql) {
    const t = mainTable(sql);
    return CONTENT_TABLES.has(t) ? contentBackend() : 'd1';
  }

  function configure(mode) {
    state.mode = ['d1', 'neon', 'auto'].includes(mode) ? mode : 'auto';
    state.host = neonHost(env);
    const cb = contentBackend();
    if (cb === 'neon' && RUNTIME.content === 'd1' && RUNTIME.switchedAt) {
      state.autoSwitched = true;
      state.switchedAt = RUNTIME.switchedAt;
      state.lastSwitchReason = RUNTIME.lastSwitchReason;
    }
    RUNTIME.content = cb;
    return cb;
  }

  function setMode(mode) {
    const cb = configure(mode);
    d1.run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', ['db_backend', state.mode]).catch(() => {});
    return cb;
  }

  function switchToNeon(err) {
    RUNTIME.content = 'neon';
    RUNTIME.switchedAt = Math.floor(Date.now() / 1000);
    RUNTIME.lastSwitchReason = String(err?.message || err || '').slice(0, 240);
    state.autoSwitched = true;
    state.switchedAt = RUNTIME.switchedAt;
    state.lastSwitchReason = RUNTIME.lastSwitchReason;
    state.lastError = state.lastSwitchReason;
  }

  async function loadUsage() {
    if (RUNTIME.loaded) return;
    RUNTIME.loaded = true;
    try {
      const r = await d1.get('SELECT value FROM settings WHERE key=?', ['d1_used_est']);
      RUNTIME.usedEst = Math.max(0, Number(r?.value || 0));
    } catch { RUNTIME.usedEst = 0; }
  }

  function persistUsage() {
    if (RUNTIME.dirty < 65536) return;
    RUNTIME.dirty = 0;
    d1.run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', ['d1_used_est', String(Math.floor(RUNTIME.usedEst))]).catch(() => {});
  }

  async function viaNeon(op, args) {
    if (op === 'batch') {
      const out = [];
      for (const [sql, bind = []] of args[0] || []) {
        const r = await neonQuery(env, sql, bind);
        out.push({ success: true, meta: { last_row_id: r.lastRowId } });
      }
      return out;
    }
    const [sql, bind = []] = args;
    const r = await neonQuery(env, sql, bind);
    if (op === 'all') return r.rows;
    if (op === 'get') return r.rows[0] || null;
    return { success: true, meta: { last_row_id: r.lastRowId, changes: r.rowCount } };
  }

  async function viaD1(op, args) {
    if (op === 'batch') return await d1.batch(args[0]);
    return await d1[op](...args);
  }

  async function attachUsers(result, sql, many) {
    const t = mainTable(sql);
    if (!CONTENT_TABLES.has(t) || /\bJOIN\s+users\b/i.test(sql)) return result;
    const rows = many ? (result || []) : (result ? [result] : []);
    const ids = [...new Set(rows.map(r => Number(r?.user_id)).filter(Boolean))];
    if (!ids.length) return result;
    const us = await d1.all(`SELECT id,username,avatar,active_title,role FROM users WHERE id IN (${ids.map(() => '?').join(',')})`, ids);
    const map = new Map(us.map(u => [Number(u.id), u]));
    for (const r of rows) {
      const u = map.get(Number(r.user_id));
      if (!u) continue;
      r.username = u.username; r.avatar = u.avatar;
      r.active_title = u.active_title || (Number(u.id) === 1 || u.role === 'owner' ? 'owner' : u.role === 'admin' ? 'admin' : 'member');
      r.role = u.role; r.uid = Number(u.id);
    }
    return result;
  }

  async function exec(op, args) {
    const [sql, bind = []] = Array.isArray(args) && Array.isArray(args[0]) ? [args[0].map(x => x[0]).join(';'), []] : args;
    const table = mainTable(sql);
    let be = CONTENT_TABLES.has(table) ? contentBackend() : 'd1';

    if (op === 'batch') {
      const list = args[0] || [];
      const tables = list.map(x => mainTable(x[0]));
      be = tables.every(t => CONTENT_TABLES.has(t)) ? contentBackend() : 'd1';
      if (be === 'd1' && tables.some(t => CONTENT_TABLES.has(t))) await reserveCheck(list);
      try { return await (be === 'neon' ? viaNeon(op, args) : viaD1(op, args)); }
      catch (e) {
        if (be === 'd1' && cfg() && state.mode !== 'd1' && isCapacityError(e) && tables.every(t => CONTENT_TABLES.has(t))) {
          switchToNeon(e);
          return await viaNeon(op, args);
        }
        throw e;
      }
    }

    if (be === 'd1' && CONTENT_TABLES.has(table) && /^\s*(INSERT|UPDATE)\b/i.test(sql)) {
      const r = await reserveCheck([[sql, bind]]);
      if (r === 'neon') be = 'neon';
    }
    try {
      let out = await (be === 'neon' ? viaNeon(op, args) : viaD1(op, args));
      if (op === 'all' || op === 'get') out = await attachUsers(out, sql, op === 'all');
      if (be === 'd1' && op === 'run' && /^\s*INSERT|^\s*UPDATE/i.test(sql)) {
        RUNTIME.usedEst += estimate(sql, bind);
        RUNTIME.dirty += estimate(sql, bind);
        persistUsage();
      }
      return out;
    } catch (e) {
      state.lastError = String(e?.message || e || '').slice(0, 240);
      if (be === 'd1' && cfg() && state.mode !== 'd1' && isCapacityError(e) && CONTENT_TABLES.has(table)) {
        switchToNeon(e);
        return await viaNeon(op, args);
      }
      throw e;
    }
  }

  async function reserveCheck(list) {
    if (!cfg() || state.mode === 'd1') {
      await loadUsage();
      const add = list.reduce((n, [sql, bind = []]) => /^\s*INSERT|^\s*UPDATE/i.test(sql) ? n + estimate(sql, bind) : n, 0);
      if (add && RUNTIME.usedEst + add >= limit()) {
        const e = new Error('D1 内容空间已达 95%，剩余 5% 预留给登录凭据；请配置 NEON_DATABASE_URL 后再发布内容');
        state.lastError = e.message;
        throw e;
      }
      return 'd1';
    }
    return 'neon';
  }

  return {
    all: (sql, bind = []) => exec('all', [sql, bind]),
    get: (sql, bind = []) => exec('get', [sql, bind]),
    run: (sql, bind = []) => exec('run', [sql, bind]),
    batch: (list) => exec('batch', [list]),
    configure,
    setMode,
    pingNeon: () => neonPing(env),
    contentBackend,
    backendFor,
    async controlMode() {
      try {
        const r = await d1.get('SELECT value FROM settings WHERE key=?', ['db_backend']);
        return ['auto', 'd1', 'neon'].includes(r?.value) ? r.value : 'auto';
      } catch { return 'auto'; }
    },
    stats: () => ({
      backend: contentBackend(), contentBackend: contentBackend(), credentialBackend: 'd1',
      mode: state.mode, neonConfigured: cfg(), host: state.host,
      autoSwitched: state.autoSwitched, switchedAt: state.switchedAt || RUNTIME.switchedAt,
      lastError: state.lastError, lastSwitchReason: state.lastSwitchReason || RUNTIME.lastSwitchReason,
      reserveRatio: RESERVE_RATIO, capacityBytes: capacity(), contentLimitBytes: limit(),
      usedEstimate: Math.floor(RUNTIME.usedEst),
      credentialTables: [...CREDENTIAL_TABLES], contentTables: [...CONTENT_TABLES],
      logRetentionDays: 15,
    }),
  };
}

export function resetRuntime() {
  RUNTIME.content = 'd1';
  RUNTIME.switchedAt = 0;
  RUNTIME.lastSwitchReason = '';
  RUNTIME.usedEst = 0;
  RUNTIME.loaded = false;
  RUNTIME.dirty = 0;
}
