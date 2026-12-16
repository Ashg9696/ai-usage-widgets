import path from 'node:path';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

/**
 * Cursor: toma el token de sesión que guarda el IDE (state.vscdb, solo lectura)
 * y consulta los endpoints del dashboard de cursor.com (no oficiales).
 */
const STATE_DB = path.join(process.env.APPDATA || '', 'Cursor', 'User', 'globalStorage', 'state.vscdb');
const DAY = 86_400_000;
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

function readAuth() {
  if (!fs.existsSync(STATE_DB)) throw new Error('No se encontró el estado del IDE de Cursor');
  const db = new DatabaseSync(STATE_DB, { readOnly: true });
  try {
    const get = (k) => db.prepare('SELECT value FROM ItemTable WHERE key = ?').get(k)?.value?.toString();
    const token = get('cursorAuth/accessToken');
    if (!token) throw new Error('Cursor no tiene sesión iniciada');
    const sub = String(JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).sub || '');
    const userId = sub.includes('|') ? sub.split('|')[1] : sub;
    return { cookie: `WorkosCursorSessionToken=${encodeURIComponent(`${userId}::${token}`)}`, membership: get('cursorAuth/stripeMembershipType') };
  } finally {
    db.close();
  }
}

export class CursorPoller {
  constructor(store, config, onUpdate) {
    this.store = store;
    this.config = config;
    this.onUpdate = onUpdate;
    this.status = { ok: false, error: null, updated_at: null };
    this.lastTs = store.db.prepare(`SELECT MAX(ts) AS ts FROM events WHERE source IN ('cursor', 'grokbot')`);
    // Separa cualquier evento grok-bot-* que haya quedado bajo 'cursor'
    store.db.exec(`UPDATE events SET source = 'grokbot' WHERE source = 'cursor' AND model LIKE 'grok-bot%'`);
  }

  async api(auth, url, body) {
    const r = await fetch(`https://cursor.com${url}`, {
      method: body ? 'POST' : 'GET',
      headers: { Cookie: auth.cookie, 'Content-Type': 'application/json', Origin: 'https://cursor.com', Referer: 'https://cursor.com/dashboard' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) throw new Error(`cursor.com ${url} → HTTP ${r.status}`);
    return r.json();
  }

  async poll() {
    try {
      const auth = readAuth();
      await this.syncSummary(auth);
      await this.syncEvents(auth);
      this.status = { ok: true, error: null, updated_at: Date.now() };
    } catch (e) {
      this.status = { ...this.status, ok: false, error: e.message };
    }
  }

  async syncSummary(auth) {
    const s = await this.api(auth, '/api/usage-summary');
    const p = s.individualUsage?.plan || {};
    const od = s.individualUsage?.onDemand || {};
    const data = {
      plan: s.membershipType || auth.membership || null,
      cycle_start: Date.parse(s.billingCycleStart) || null,
      resets_at: Date.parse(s.billingCycleEnd) || null,
      unlimited: !!s.isUnlimited,
      included: { used: num(p.used), limit: num(p.limit), remaining: num(p.remaining) },
      bonus: num(p.breakdown?.bonus),
      total_spend: num(p.breakdown?.total),
      percent: { total: num(p.totalPercentUsed), auto: num(p.autoPercentUsed), api: num(p.apiPercentUsed) },
      on_demand: { enabled: !!od.enabled, used: num(od.used), limit: od.limit == null ? null : num(od.limit) },
      message: s.autoModelSelectedDisplayMessage || null,
    };
    const prev = this.store.st.getQuota.get('cursor');
    const json = JSON.stringify(data);
    this.store.st.putQuota.run('cursor', Date.now(), json);
    if (!prev || prev.data !== json) {
      this.store.st.putQuotaHist.run('cursor', 'total', Date.now(), data.percent.total);
      this.onUpdate('cursor');
    }
  }

  async syncEvents(auth) {
    const now = Date.now();
    const last = this.lastTs.get().ts;
    const start = Math.max(now - this.config.backfillDays * DAY, last ? last - 15 * 60_000 : 0);
    const pageSize = 100;
    let added = 0;
    for (let page = 1; page <= 200; page++) {
      const r = await this.api(auth, '/api/dashboard/get-filtered-usage-events', {
        teamId: 0, startDate: String(start), endDate: String(now), page, pageSize,
      });
      const list = r.usageEventsDisplay || [];
      this.store.db.exec('BEGIN');
      try {
        for (const e of list) {
          const t = e.tokenUsage || {};
          const model = e.model || 'desconocido';
          const src = /^grok-bot/i.test(model) ? 'grokbot' : 'cursor';
          this.store.insertEvent({
            id: `${src}:${e.timestamp}:${model}:${e.conversationId || ''}`,
            source: src,
            model,
            ts: num(e.timestamp),
            input: num(t.inputTokens),
            output: num(t.outputTokens),
            cache_read: num(t.cacheReadTokens),
            cache_write: num(t.cacheWriteTokens),
            reasoning: 0,
            cost_cents: num(e.chargedCents ?? t.totalCents),
          });
        }
        this.store.db.exec('COMMIT');
      } catch (err) {
        this.store.db.exec('ROLLBACK');
        throw err;
      }
      added += list.length;
      if (list.length < pageSize || page * pageSize >= num(r.totalUsageEventsCount)) break;
    }
    if (added) this.onUpdate('cursor');
  }
}
