import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Claude (Suscripción Max 20x / App de escritorio Claude.exe), separado de Claude Code CLI:
 *  - Lee %APPDATA%\Claude\plan-usage-history.json (ventana 5h `fh`, límite 7d `sd`, extra usage `xu`).
 *  - Lee %APPDATA%\Claude\claude-code-sessions para ver sesiones y modelos de la app Desktop.
 *  - Si ~/.claude/.credentials.json tiene un accessToken OAuth vigente, consulta además
 *    https://api.anthropic.com/api/oauth/usage para obtener los timestamps exactos de reinicio.
 */
const CLAUDE_APPDATA = path.join(process.env.APPDATA || '', 'Claude');
const PLAN_HISTORY = path.join(CLAUDE_APPDATA, 'plan-usage-history.json');
const DESKTOP_SESSIONS = path.join(CLAUDE_APPDATA, 'claude-code-sessions');
const CREDS_FILE = path.join(os.homedir(), '.claude', '.credentials.json');
const CLAUDE_PROJECTS = path.join(os.homedir(), '.claude', 'projects');
const CHRONOS_CONSTRUCTORES = process.env.AGENT_PLANS_DIR || path.join(os.homedir(), '.claude', 'plans');
const STATUSLINE_FILE = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..', 'data', 'claude-statusline.json');
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

export class ClaudePlanPoller {
  constructor(store, onUpdate) {
    this.store = store;
    this.onUpdate = onUpdate;
    this.status = { ok: false, error: null, updated_at: null };
    this.setupWatchers();
  }

  setupWatchers() {
    let timer = null;
    const trigger = () => {
      clearTimeout(timer);
      timer = setTimeout(() => this.poll(), 400);
    };
    try {
      if (fs.existsSync(CLAUDE_APPDATA)) {
        fs.watch(CLAUDE_APPDATA, (_, fn) => {
          if (fn && fn.includes('plan-usage-history')) trigger();
        });
      }
      const dataDir = path.dirname(STATUSLINE_FILE);
      if (fs.existsSync(dataDir)) {
        fs.watch(dataDir, (_, fn) => {
          if (fn === 'claude-statusline.json') trigger();
        });
      }
    } catch { /* ignore */ }
  }

  async poll() {
    try {
      const credMeta = this.readCredMeta();
      const hist = this.readPlanHistory();
      const statusLine = this.readStatusLine();
      const streamRl = this.readLatestStreamRateLimit();
      const oauthLive = await this.tryOAuthUsage(credMeta.accessToken);
      const desktop = await this.readDesktopSessions();

      const latest = hist.latest || {};
      const slRl = statusLine?.rate_limits;
      // Prioridad por frescura real: 1) OAuth live si responde 200, 2) rate_limit_event de JSONL CLI si es más reciente que plan-usage-history, 3) statusline, 4) plan-usage-history
      const useStream = streamRl && streamRl.ts >= (hist.ts || 0);
      const fhPct = oauthLive?.five_hour?.utilization != null
        ? Math.round(num(oauthLive.five_hour.utilization))
        : useStream && streamRl.fhPct != null
          ? streamRl.fhPct
          : (slRl?.five_hour?.used_percentage != null && statusLine.ts > (hist.ts || 0))
            ? Math.round(num(slRl.five_hour.used_percentage))
            : num(latest.fh);
      const sdPct = oauthLive?.seven_day?.utilization != null
        ? Math.round(num(oauthLive.seven_day.utilization))
        : useStream && streamRl.sdPct != null
          ? streamRl.sdPct
          : (slRl?.seven_day?.used_percentage != null && statusLine.ts > (hist.ts || 0))
            ? Math.round(num(slRl.seven_day.used_percentage))
            : num(latest.sd);

      const fhReset = oauthLive?.five_hour?.resets_at
        ? Date.parse(oauthLive.five_hour.resets_at)
        : (useStream && streamRl.fhResetsAt ? streamRl.fhResetsAt : null);
      const sdReset = oauthLive?.seven_day?.resets_at
        ? Date.parse(oauthLive.seven_day.resets_at)
        : (useStream && streamRl.sdResetsAt ? streamRl.sdResetsAt : null);

      const sampleTs = Math.max(hist.ts || 0, statusLine?.ts || 0, streamRl?.ts || 0) || Date.now();
      const data = {
        plan: credMeta.tier || 'claude max 20x',
        five_hour: {
          used_percent: fhPct,
          resets_at: fhReset,
        },
        seven_day: {
          used_percent: sdPct,
          resets_at: sdReset,
        },
        extra_usd: latest.xu != null ? Math.round(num(latest.xu) * 100) / 100 : null,
        sample_ts: sampleTs,
        samples_24h: hist.samples24h || [],
        desktop,
        status_line: statusLine,
      };

      const now = Date.now();
      const json = JSON.stringify(data);
      const prev = this.store.st.getQuota.get('claude_app');
      this.store.st.putQuota.run('claude_app', now, json);
      if (!prev || prev.data !== json) {
        this.store.st.putQuotaHist.run('claude_app', 'seven_day', data.sample_ts, sdPct);
        this.store.st.putQuotaHist.run('claude_app', 'five_hour', data.sample_ts, fhPct);
        this.onUpdate('claude_app');
      }
      this.status = { ok: true, error: null, updated_at: data.sample_ts };
    } catch (e) {
      this.status = { ...this.status, ok: false, error: e.message };
    }
  }

  readStatusLine() {
    try {
      if (!fs.existsSync(STATUSLINE_FILE)) return null;
      return JSON.parse(fs.readFileSync(STATUSLINE_FILE, 'utf8'));
    } catch {
      return null;
    }
  }

  readLatestStreamRateLimit() {
    const candidates = [];
    const scanDir = (baseDir, depth = 0) => {
      if (!fs.existsSync(baseDir) || depth > 2) return;
      try {
        for (const entry of fs.readdirSync(baseDir, { withFileTypes: true })) {
          const full = path.join(baseDir, entry.name);
          if (entry.isDirectory()) {
            scanDir(full, depth + 1);
          } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
            try {
              const st = fs.statSync(full);
              candidates.push({ file: full, mtimeMs: st.mtimeMs });
            } catch {}
          }
        }
      } catch {}
    };
    scanDir(CLAUDE_PROJECTS, 0);
    scanDir(CHRONOS_CONSTRUCTORES, 0);
    candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const c of candidates.slice(0, 8)) {
      try {
        const lines = fs.readFileSync(c.file, 'utf8').split(/\r?\n/);
        for (let i = lines.length - 1; i >= 0; i--) {
          const line = lines[i];
          if (!line || !line.includes('"rate_limit_event"')) continue;
          const obj = JSON.parse(line);
          const uw = obj?.rate_limit_info?.unifiedWindows;
          if (uw && (uw.five_hour || uw.seven_day)) {
            const fhRaw = num(uw.five_hour?.utilization);
            const sdRaw = num(uw.seven_day?.utilization);
            const fhPct = Math.round(fhRaw <= 1 && fhRaw > 0 ? fhRaw * 100 : fhRaw);
            const sdPct = Math.round(sdRaw <= 1 && sdRaw > 0 ? sdRaw * 100 : sdRaw);
            const fhRes = num(uw.five_hour?.resetsAt);
            const sdRes = num(uw.seven_day?.resetsAt);
            return {
              ts: Math.round(c.mtimeMs),
              fhPct,
              sdPct,
              fhResetsAt: fhRes > 0 ? (fhRes < 1e11 ? fhRes * 1000 : fhRes) : null,
              sdResetsAt: sdRes > 0 ? (sdRes < 1e11 ? sdRes * 1000 : sdRes) : null,
            };
          }
        }
      } catch {}
    }
    return null;
  }

  readCredMeta() {
    try {
      const j = JSON.parse(fs.readFileSync(CREDS_FILE, 'utf8')).claudeAiOauth || {};
      const tier = j.rateLimitTier?.includes('20x')
        ? 'max 20x'
        : j.subscriptionType || 'pro/max';
      const validToken = j.accessToken && j.expiresAt > Date.now() + 30_000 ? j.accessToken : null;
      return { tier, accessToken: validToken };
    } catch {
      return { tier: 'max 20x', accessToken: null };
    }
  }

  readPlanHistory() {
    if (!fs.existsSync(PLAN_HISTORY)) throw new Error('No se encontró plan-usage-history.json en %APPDATA%\\Claude');
    const j = JSON.parse(fs.readFileSync(PLAN_HISTORY, 'utf8'));
    const samples = j.samples || [];
    const last = samples[samples.length - 1];
    const cutoff = Date.now() - 24 * 3_600_000;
    const samples24h = samples
      .filter((s) => s.t >= cutoff)
      .slice(-48)
      .map((s) => ({ t: s.t, fh: num(s.u?.fh), sd: num(s.u?.sd) }));
    return { ts: last?.t || null, latest: last?.u || {}, samples24h };
  }

  async tryOAuthUsage(token) {
    if (!token) return null;
    try {
      const r = await fetch('https://api.anthropic.com/api/oauth/usage', {
        headers: { Authorization: `Bearer ${token}`, 'anthropic-beta': 'oauth-2025-04-20' },
        signal: AbortSignal.timeout(6000),
      });
      return r.ok ? await r.json() : null;
    } catch {
      return null;
    }
  }

  async readDesktopSessions() {
    if (!fs.existsSync(DESKTOP_SESSIONS)) return { count: 0, recent: [] };
    try {
      const files = (await fs.promises.readdir(DESKTOP_SESSIONS, { recursive: true }))
        .filter((f) => f.endsWith('.json'))
        .map((f) => path.join(DESKTOP_SESSIONS, f));
      const sessions = [];
      for (const f of files) {
        try {
          const s = JSON.parse(await fs.promises.readFile(f, 'utf8'));
          if (s.sessionId) {
            sessions.push({
              title: s.title || path.basename(s.cwd || 'Sesión'),
              model: s.model || 'claude',
              effort: s.effort || null,
              lastActivityAt: Number(s.lastActivityAt || s.createdAt) || 0,
            });
          }
        } catch { /* ignore */ }
      }
      sessions.sort((a, b) => b.lastActivityAt - a.lastActivityAt);
      return { count: sessions.length, recent: sessions.slice(0, 4) };
    } catch {
      return { count: 0, recent: [] };
    }
  }
}
