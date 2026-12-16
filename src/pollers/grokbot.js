import fs from 'node:fs';
import path from 'node:path';

/**
 * Grok Bot (App de escritorio + ecosistema completo de agentes):
 *  - Decodifica %APPDATA%\Grok Bot\sand-client-persistence (claves en Base32)
 *    para leer el roster completo de agentes (Vigía webapp, Capataz webapp,
 *    Constructores, Adversarios, QA, etc.), su actividad reciente y sus
 *    réplicas de conversación (transcript.replicas.*).
 */
const PERSIST_DIR = path.join(process.env.APPDATA || '', 'Grok Bot', 'sand-client-persistence');
const B32 = 'abcdefghijklmnopqrstuvwxyz234567';

function decodeBase32(str) {
  let bits = '';
  const out = [];
  for (const c of str.toLowerCase()) {
    const v = B32.indexOf(c);
    if (v >= 0) bits += v.toString(2).padStart(5, '0');
  }
  for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(out).toString('utf8');
}

export class GrokBotPoller {
  constructor(store, onUpdate) {
    this.store = store;
    this.onUpdate = onUpdate;
    this.status = { ok: false, error: null, updated_at: null };
    this.setupWatcher();
  }

  setupWatcher() {
    let timer = null;
    try {
      if (fs.existsSync(PERSIST_DIR)) {
        fs.watch(PERSIST_DIR, () => {
          clearTimeout(timer);
          timer = setTimeout(() => this.poll(), 500);
        });
      }
    } catch { /* ignore */ }
  }

  async poll() {
    try {
      if (!fs.existsSync(PERSIST_DIR)) throw new Error('No se encontró %APPDATA%\\Grok Bot');
      const files = await fs.promises.readdir(PERSIST_DIR);
      let rosterFile = null;
      let replicas = 0;

      for (const f of files) {
        if (!f.endsWith('.blob')) continue;
        const key = decodeBase32(f.slice(0, -5));
        if (key.includes('.roster.last-roster')) rosterFile = path.join(PERSIST_DIR, f);
        else if (key.includes('.transcript.replicas.')) replicas++;
      }

      let totalAgents = 0;
      let active24h = 0;
      let unreadTotal = 0;
      let recentAgents = [];
      const dayAgo = Date.now() - 86_400_000;

      if (rosterFile) {
        const j = JSON.parse(await fs.promises.readFile(rosterFile, 'utf8'));
        const rows = j?.value?.rows || [];
        totalAgents = rows.length;
        for (const r of rows) {
          const last = Number(r.lastActivityAt) || 0;
          if (last >= dayAgo) active24h++;
          unreadTotal += Number(r.unreadCount) || 0;
        }
        recentAgents = rows
          .filter((r) => r.lastActivityAt)
          .sort((a, b) => Number(b.lastActivityAt) - Number(a.lastActivityAt))
          .slice(0, 6)
          .map((r) => ({
            name: r.name,
            last_ts: Number(r.lastActivityAt),
            unread: Number(r.unreadCount) || 0,
            harness: r.harness || null,
          }));
      }

      const data = {
        plan: `${totalAgents} agentes`,
        total_agents: totalAgents,
        active_24h: active24h,
        unread_total: unreadTotal,
        replicas,
        recent_agents: recentAgents,
      };

      const now = Date.now();
      const json = JSON.stringify(data);
      const prev = this.store.st.getQuota.get('grokbot');
      this.store.st.putQuota.run('grokbot', now, json);
      if (!prev || prev.data !== json) this.onUpdate('grokbot');
      this.status = { ok: true, error: null, updated_at: now };
    } catch (e) {
      this.status = { ...this.status, ok: false, error: e.message };
    }
  }
}
