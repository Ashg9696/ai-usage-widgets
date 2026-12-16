const HOUR = 3_600_000;
const DAY = 86_400_000;
const CLAUDE_BLOCK = 5 * HOUR;

function localMidnight(now = Date.now()) {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function createStats({ db }, config) {
  const q = {
    agg: db.prepare(`SELECT COUNT(*) AS requests,
        COALESCE(SUM(input),0) AS input, COALESCE(SUM(output),0) AS output,
        COALESCE(SUM(cache_read),0) AS cache_read, COALESCE(SUM(cache_write),0) AS cache_write,
        COALESCE(SUM(reasoning),0) AS reasoning, COALESCE(SUM(cost_cents),0) AS cost_cents, MAX(ts) AS last_ts
      FROM events WHERE source = ? AND ts >= ?`),
    byModel: db.prepare(`SELECT model, COUNT(*) AS requests,
        SUM(input) AS input, SUM(output) AS output, SUM(cache_read) AS cache_read, SUM(cache_write) AS cache_write
      FROM events WHERE source = ? AND ts >= ? GROUP BY model ORDER BY SUM(input + output) DESC`),
    lastTs: db.prepare(`SELECT MAX(ts) AS ts FROM events WHERE source = ?`),
    recent: db.prepare(`SELECT ts, input, output, cache_read, cache_write FROM events
      WHERE source = ? AND ts >= ? ORDER BY ts`),
    buckets: db.prepare(`SELECT source, CAST((ts - :start) / :size AS INTEGER) AS b,
        SUM(input + output) AS io, SUM(cache_read + cache_write) AS cache, COUNT(*) AS requests
      FROM events WHERE ts >= :start GROUP BY source, b`),
    quota: db.prepare(`SELECT ts, data FROM quota WHERE source = ?`),
    aggGemini: db.prepare(`SELECT COUNT(*) AS requests,
        COALESCE(SUM(input),0) AS input, COALESCE(SUM(output),0) AS output,
        COALESCE(SUM(cache_read),0) AS cache_read, COALESCE(SUM(cache_write),0) AS cache_write,
        COALESCE(SUM(reasoning),0) AS reasoning, COALESCE(SUM(cost_cents),0) AS cost_cents, MAX(ts) AS last_ts
      FROM events WHERE (source = 'gemini' OR (source = 'antigravity' AND model LIKE 'Gemini%')) AND ts >= ?`),
    byModelGemini: db.prepare(`SELECT model, COUNT(*) AS requests,
        SUM(input) AS input, SUM(output) AS output, SUM(cache_read) AS cache_read, SUM(cache_write) AS cache_write
      FROM events WHERE (source = 'gemini' OR (source = 'antigravity' AND model LIKE 'Gemini%')) AND ts >= ? GROUP BY model ORDER BY SUM(input + output) DESC`),
    lastTsGemini: db.prepare(`SELECT MAX(ts) AS ts FROM events WHERE source = 'gemini' OR (source = 'antigravity' AND model LIKE 'Gemini%')`),
  };

  /** Ventana de 5 h de Claude estimada como hace ccusage: arranca en la hora redonda del primer mensaje. */
  function claudeBlock(now) {
    const rows = q.recent.all('claude', now - 48 * HOUR);
    let block = null;
    for (const r of rows) {
      if (!block || r.ts >= block.start + CLAUDE_BLOCK) {
        block = { start: Math.floor(r.ts / HOUR) * HOUR, input: 0, output: 0, cache: 0, requests: 0 };
      }
      block.input += r.input;
      block.output += r.output;
      block.cache += r.cache_read + r.cache_write;
      block.requests++;
    }
    if (!block || now >= block.start + CLAUDE_BLOCK) return { active: false };
    const end = block.start + CLAUDE_BLOCK;
    return {
      active: true,
      estimated: true,
      start: block.start,
      resets_at: end,
      elapsed_percent: Math.round(((now - block.start) / CLAUDE_BLOCK) * 100),
      tokens: { input: block.input, output: block.output, cache: block.cache },
      requests: block.requests,
    };
  }

  function codexQuota(now) {
    const row = q.quota.get('codex');
    if (!row) return null;
    const d = JSON.parse(row.data);
    const win = (w, key) =>
      w && {
        key,
        used_percent: w.used_percent,
        window_minutes: w.window_minutes,
        resets_at: w.resets_at ? w.resets_at * 1000 : null,
        expired: w.resets_at ? w.resets_at * 1000 < now : false,
      };
    return {
      updated_at: row.ts,
      plan: d.plan_type || null,
      windows: [win(d.primary, 'primary'), win(d.secondary, 'secondary')].filter(Boolean),
      credits: d.credits || null,
      limit_reached: d.rate_limit_reached_type || null,
    };
  }

  function storedQuota(id) {
    const row = q.quota.get(id);
    return row ? { updated_at: row.ts, ...JSON.parse(row.data) } : {};
  }

  function source(id, now) {
    const today = localMidnight(now);
    if (id === 'gemini') {
      return {
        id,
        label: config.sources[id].label,
        last_activity: q.lastTsGemini.get().ts,
        today: q.aggGemini.get(today),
        last_hour: q.aggGemini.get(now - HOUR),
        week: q.aggGemini.get(now - 7 * DAY),
        models_today: q.byModelGemini.all(today),
      };
    }
    return {
      id,
      label: config.sources[id].label,
      last_activity: q.lastTs.get(id).ts,
      today: q.agg.get(id, today),
      last_hour: q.agg.get(id, now - HOUR),
      week: q.agg.get(id, now - 7 * DAY),
      models_today: q.byModel.all(id, today),
    };
  }

  return {
    /** pollers: { cursor: {ok,error,updated_at}, ... } */
    summary(pollers = {}) {
      const now = Date.now();
      const out = {};
      for (const id of Object.keys(config.sources)) {
        const s = source(id, now);
        if (id === 'claude') s.quota = { kind: 'claude-block', block: claudeBlock(now) };
        else if (id === 'codex') s.quota = { kind: 'codex', ...codexQuota(now) };
        else s.quota = { kind: id, ...storedQuota(id) };
        if (pollers[id]) s.poller = pollers[id];
        out[id] = s;
      }
      return { now, sources: out };
    },

    /** range: '24h' (por hora) | '7d' | '30d' (por día) */
    history(range = '24h') {
      const now = Date.now();
      let size, count, start;
      if (range === '24h') {
        size = HOUR;
        count = 24;
        start = Math.floor(now / HOUR) * HOUR - (count - 1) * HOUR;
      } else {
        size = DAY;
        count = range === '30d' ? 30 : 7;
        start = localMidnight(now) - (count - 1) * DAY;
      }
      const series = {};
      for (const id of Object.keys(config.sources)) {
        series[id] = Array.from({ length: count }, (_, i) => ({ t: start + i * size, io: 0, cache: 0, requests: 0 }));
      }
      for (const r of q.buckets.all({ start, size })) {
        const s = series[r.source]?.[r.b];
        if (s) Object.assign(s, { io: r.io, cache: r.cache, requests: r.requests });
      }
      return { range, size, start, series };
    },
  };
}
