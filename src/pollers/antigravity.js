import { execFile } from 'node:child_process';
import https from 'node:https';

/**
 * Antigravity: consulta GetUserStatus + RetrieveUserQuotaSummary en el language_server local
 * (HTTPS con cert autofirmado en 127.0.0.1 y token CSRF de la línea de comandos del proceso).
 * Extrae los límites exactos de "Models & Usage":
 *  - Gemini Models: Weekly Limit Remaining + Five Hour Limit Remaining
 *  - Claude and GPT models: Weekly Limit Remaining + Five Hour Limit Remaining
 *  - Plan Google AI Ultra + AI Credits
 */
const RPC_STATUS = '/exa.language_server_pb.LanguageServerService/GetUserStatus';
const RPC_QUOTA  = '/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary';

function ps(cmd) {
  return new Promise((resolve, reject) =>
    execFile('powershell', ['-NoProfile', '-NonInteractive', '-Command', cmd], { windowsHide: true, timeout: 15000 }, (err, out) =>
      err ? reject(err) : resolve(out.trim())));
}

function post(port, token, rpcPath, body) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = https.request(
      {
        host: '127.0.0.1',
        port,
        path: rpcPath,
        method: 'POST',
        rejectUnauthorized: false,
        timeout: 5000,
        headers: {
          'Content-Type': 'application/json',
          'Connect-Protocol-Version': '1',
          'X-Codeium-Csrf-Token': token,
          'Content-Length': Buffer.byteLength(data),
        },
      },
      (res) => {
        let b = '';
        res.on('data', (c) => (b += c));
        res.on('end', () => (res.statusCode === 200 ? resolve(JSON.parse(b)) : reject(new Error(`HTTP ${res.statusCode}`))));
      }
    );
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.end(data);
  });
}

function pctFromRem(rem) {
  const r = Number.isFinite(Number(rem)) ? Number(rem) : 1;
  const remainingPct = Math.round(r * 100);
  const usedPct = Math.max(0, Math.min(100, 100 - remainingPct));
  return { remaining_fraction: r, remaining_percent: remainingPct, used_percent: usedPct };
}

export class AntigravityPoller {
  constructor(store, onUpdate) {
    this.store = store;
    this.onUpdate = onUpdate;
    this.target = null; // { port, token }
    this.status = { ok: false, error: null, updated_at: null };
  }

  async discover() {
    const raw = await ps(`Get-CimInstance Win32_Process -Filter "Name='language_server.exe'" | ForEach-Object { $p=$_; $ports=(Get-NetTCPConnection -OwningProcess $p.ProcessId -State Listen -ErrorAction SilentlyContinue).LocalPort -join ','; [pscustomobject]@{ cl=$p.CommandLine; ports=$ports } } | ConvertTo-Json -Compress`);
    if (!raw) throw new Error('Antigravity no está abierto');
    const list = [].concat(JSON.parse(raw));
    for (const p of list) {
      const token = /--csrf_token[= ](\S+)/.exec(p.cl || '')?.[1];
      if (!token) continue;
      for (const port of String(p.ports || '').split(',').filter(Boolean)) {
        try {
          await post(Number(port), token, RPC_STATUS, this.body());
          return { port: Number(port), token };
        } catch { /* puerto no HTTPS o no es el RPC */ }
      }
    }
    throw new Error('No se encontró el servidor local de Antigravity');
  }

  body() {
    return { metadata: { ideName: 'antigravity', extensionName: 'antigravity', locale: 'es' } };
  }

  async poll() {
    try {
      this.target ??= await this.discover();
      let statusResp, quotaResp;
      try {
        [statusResp, quotaResp] = await Promise.all([
          post(this.target.port, this.target.token, RPC_STATUS, this.body()),
          post(this.target.port, this.target.token, RPC_QUOTA, this.body()).catch(() => null),
        ]);
      } catch {
        this.target = await this.discover();
        [statusResp, quotaResp] = await Promise.all([
          post(this.target.port, this.target.token, RPC_STATUS, this.body()),
          post(this.target.port, this.target.token, RPC_QUOTA, this.body()).catch(() => null),
        ]);
      }
      this.save(statusResp?.userStatus || {}, quotaResp?.response || {});
      this.status = { ok: true, error: null, updated_at: Date.now() };
    } catch (e) {
      this.target = null;
      this.status = { ...this.status, ok: false, error: e.message };
    }
  }

  save(u, qSummary) {
    const rawGroups = qSummary?.groups || [];
    const groups = rawGroups.map((g) => {
      const buckets = (g.buckets || []).map((b) => {
        const p = pctFromRem(b.remainingFraction);
        return {
          id: b.bucketId,
          name: b.displayName,
          window: b.window, // 'weekly' | '5h'
          description: b.description || null,
          ...p,
          resets_at: Date.parse(b.resetTime) || null,
        };
      });
      const weekly = buckets.find((b) => b.window === 'weekly') || buckets[0] || pctFromRem(1);
      const fiveHour = buckets.find((b) => b.window === '5h') || buckets[1] || pctFromRem(1);
      return {
        name: g.displayName,
        description: g.description || null,
        weekly,
        five_hour: fiveHour,
        remaining_percent: weekly.remaining_percent,
        used_percent: weekly.used_percent,
        resets_at: weekly.resets_at,
        buckets,
      };
    });

    const plan = u.planStatus || {};
    const info = plan.planInfo || {};
    const aiCred = (u.userTier?.availableCredits || [])[0] || {};
    const planName = u.userTier?.name || (info.teamsTier || '').replace(/^TEAMS_TIER_/, '') || 'Google AI Ultra';

    const data = {
      plan: planName,
      tier_id: u.userTier?.id || null,
      upgrade_text: u.userTier?.upgradeSubscriptionText || null,
      groups,
      credits: {
        ai_credit_type: aiCred.creditType || 'GOOGLE_ONE_AI',
        ai_credit_amount: Number(aiCred.creditAmount) || 0,
        ai_credit_min: Number(aiCred.minimumCreditAmountForUsage) || 50,
        prompt: plan.availablePromptCredits ?? null,
        flow: plan.availableFlowCredits ?? null,
      },
    };

    const now = Date.now();
    const prev = this.store.st.getQuota.get('antigravity');
    const changed = !prev || prev.data !== JSON.stringify(data);
    this.store.st.putQuota.run('antigravity', now, JSON.stringify(data));

    // Alimentar la tarjeta de Gemini con el grupo "Gemini Models" (Weekly 72% + 5h 100%)
    const geminiGroup = groups.find((g) => /gemini/i.test(g.name));
    if (geminiGroup) {
      const gData = {
        plan: planName,
        via: 'antigravity',
        weekly: geminiGroup.weekly,
        five_hour: geminiGroup.five_hour,
        buckets: geminiGroup.buckets.map((b) => ({
          id: b.id,
          name: b.window === 'weekly' ? 'Weekly Limit Remaining' : 'Five Hour Limit Remaining',
          window: b.window,
          remaining_percent: b.remaining_percent,
          used_percent: b.used_percent,
          resets_at: b.resets_at,
          description: b.description,
        })),
      };
      this.store.st.putQuota.run('gemini', now, JSON.stringify(gData));
    }

    if (changed) {
      for (const g of groups) {
        this.store.st.putQuotaHist.run('antigravity', g.name, now, g.used_percent);
      }
      this.onUpdate('antigravity');
    }
  }
}
