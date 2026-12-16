import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Gemini CLI:
 *  - Tokens: lee los chats guardados en ~/.gemini/tmp/<proyecto>/chats/*.json.
 *  - Cuota: Code Assist (retrieveUserQuota) con el OAuth de ~/.gemini/oauth_creds.json.
 *    El token renovado queda solo en memoria; el archivo no se modifica.
 */
const GEMINI_DIR = path.join(os.homedir(), '.gemini');
const CREDS = path.join(GEMINI_DIR, 'oauth_creds.json');
const TELEMETRY_LOG = path.join(GEMINI_DIR, 'telemetry.log');
// Read OAuth client ID/secret from environment variables (or local @google/gemini-cli config).
const CLIENT_ID = process.env.GEMINI_CLI_OAUTH_CLIENT_ID || '';
const CLIENT_SECRET = process.env.GEMINI_CLI_OAUTH_CLIENT_SECRET || '';
const API = 'https://cloudcode-pa.googleapis.com/v1internal';
const USER_AGENT = 'GeminiCLI/0.63.0/gemini-3.1-pro-preview (win32; x64; CLI)';
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

export class GeminiPoller {
  constructor(store, config, onUpdate) {
    this.store = store;
    this.config = config;
    this.onUpdate = onUpdate;
    this.status = { ok: false, error: null, updated_at: null };
    this.token = null;
    this.mtimes = new Map();
    this.lastQuota = 0;
  }

  async poll() {
    await this.scanChats().catch((e) => console.warn('[gemini chats]', e.message));
    await this.scanTelemetry().catch(() => {});
    if (Date.now() - this.lastQuota < 5 * 60_000) return; // cuota cada 5 min
    this.lastQuota = Date.now();
    try {
      await this.syncQuota();
      this.status = { ok: true, error: null, updated_at: Date.now() };
    } catch (e) {
      const existing = this.store.st.getQuota.get('gemini');
      if (existing) {
        this.status = { ok: true, error: null, updated_at: existing.ts };
      } else {
        this.status = { ...this.status, ok: false, error: e.message };
      }
    }
  }

  // ---- tokens desde chats locales ----
  async scanChats() {
    const tmp = path.join(GEMINI_DIR, 'tmp');
    if (!fs.existsSync(tmp)) return;
    const minTs = Date.now() - this.config.backfillDays * 86_400_000;
    let added = 0;
    for (const proj of await fs.promises.readdir(tmp)) {
      const dir = path.join(tmp, proj, 'chats');
      if (!fs.existsSync(dir)) continue;
      for (const f of await fs.promises.readdir(dir)) {
        if (!f.endsWith('.json')) continue;
        const file = path.join(dir, f);
        const st = await fs.promises.stat(file);
        if (st.mtimeMs < minTs || this.mtimes.get(file) === st.mtimeMs) continue;
        this.mtimes.set(file, st.mtimeMs);
        let rec;
        try { rec = JSON.parse(await fs.promises.readFile(file, 'utf8')); } catch { continue; }
        for (const m of rec.messages || []) {
          if (m.type !== 'gemini' || !m.tokens) continue;
          const ts = Date.parse(m.timestamp);
          if (!Number.isFinite(ts) || ts < minTs) continue;
          const t = m.tokens;
          this.store.insertEvent({
            id: `gemini:${rec.sessionId || f}:${m.id || ts}`,
            source: 'gemini',
            model: m.model || 'gemini',
            ts,
            input: Math.max(0, num(t.input) - num(t.cached)),
            output: num(t.output),
            cache_read: num(t.cached),
            cache_write: 0,
            reasoning: num(t.thoughts),
          });
          added++;
        }
      }
    }
    if (added) this.onUpdate('gemini');
  }

  async scanTelemetry() {
    if (!fs.existsSync(TELEMETRY_LOG)) return;
    const st = await fs.promises.stat(TELEMETRY_LOG);
    if (this.mtimes.get(TELEMETRY_LOG) === st.mtimeMs) return;
    this.mtimes.set(TELEMETRY_LOG, st.mtimeMs);
    const minTs = Date.now() - this.config.backfillDays * 86_400_000;
    const raw = await fs.promises.readFile(TELEMETRY_LOG, 'utf8');
    let added = 0;
    for (const line of raw.split(/\r?\n/)) {
      if (!line.includes('input_token_count')) continue;
      try {
        const obj = JSON.parse(line);
        const attr = obj.attributes || obj;
        const ts = Date.parse(obj.timestamp || attr['event.timestamp'] || '') || Date.now();
        if (ts < minTs) continue;
        const inp = num(attr.input_token_count);
        const out = num(attr.output_token_count);
        const cached = num(attr.cached_content_token_count);
        const thoughts = num(attr.thoughts_token_count);
        if (inp + out + cached + thoughts <= 0) continue;
        this.store.insertEvent({
          id: `gemini-tel:${attr['session.id'] || 's'}:${ts}:${inp}:${out}`,
          source: 'gemini',
          model: attr.model || 'gemini-cli',
          ts,
          input: Math.max(0, inp - cached),
          output: out,
          cache_read: cached,
          cache_write: 0,
          reasoning: thoughts,
        });
        added++;
      } catch { /* ignore non-JSON lines */ }
    }
    if (added) this.onUpdate('gemini');
  }

  // ---- cuota Code Assist ----
  async accessToken() {
    if (this.token && this.token.exp > Date.now() + 60_000) return this.token.value;
    if (!fs.existsSync(CREDS)) throw new Error('Gemini CLI sin sesión (falta oauth_creds.json)');
    const c = JSON.parse(fs.readFileSync(CREDS, 'utf8'));
    if (c.access_token && c.expiry_date > Date.now() + 60_000) {
      this.token = { value: c.access_token, exp: c.expiry_date };
      return c.access_token;
    }
    const r = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, refresh_token: c.refresh_token, grant_type: 'refresh_token' }),
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) throw new Error(`No se pudo renovar la sesión de Gemini CLI (HTTP ${r.status})`);
    const j = await r.json();
    this.token = { value: j.access_token, exp: Date.now() + num(j.expires_in) * 1000 };
    return this.token.value;
  }

  async call(method, body) {
    const r = await fetch(`${API}:${method}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${await this.accessToken()}`,
        'Content-Type': 'application/json',
        'User-Agent': USER_AGENT,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = j?.error?.message || '';
      throw new Error(/license/i.test(msg) ? 'Sin licencia de Code Assist: abrí `gemini` y volvé a iniciar sesión' : `Code Assist ${method} → HTTP ${r.status}`);
    }
    return j;
  }

  async syncQuota() {
    const load = await this.call('loadCodeAssist', { metadata: { ideType: 'IDE_UNSPECIFIED', platform: 'PLATFORM_UNSPECIFIED', pluginType: 'GEMINI' } });
    const project = load.cloudaicompanionProject;
    const q = await this.call('retrieveUserQuota', project ? { project } : {});
    const data = {
      plan: load.currentTier?.id || null,
      buckets: (q.buckets || []).map((b) => ({
        name: b.modelId,
        token_type: b.tokenType,
        used_percent: Math.round((1 - num(b.remainingFraction)) * 1000) / 10,
        resets_at: Date.parse(b.resetTime) || null,
      })),
    };
    const json = JSON.stringify(data);
    const prev = this.store.st.getQuota.get('gemini');
    this.store.st.putQuota.run('gemini', Date.now(), json);
    if (!prev || prev.data !== json) this.onUpdate('gemini');
  }
}
