import fs from 'node:fs';
import path from 'node:path';

const dur = (ms) => {
  if (!ms || ms <= 0) return 'ahora';
  const m = Math.floor(ms / 60000), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${mm}m`;
  return `${mm}m`;
};
const fmt = (v) => {
  v = Number(v) || 0;
  if (v >= 1e9) return (v / 1e9).toFixed(2) + 'B';
  if (v >= 1e6) return (v / 1e6).toFixed(1) + 'M';
  if (v >= 1e3) return (v / 1e3).toFixed(1) + 'K';
  return String(Math.round(v));
};
const io = (a) => (a?.input || 0) + (a?.output || 0);

/**
 * Calcula un objeto plano con métricas listas para Rainmeter, el widget flotante
 * y el ícono de la bandeja del sistema.
 */
export function buildWidgetSnapshot(summary) {
  const s = summary.sources;
  const now = summary.now || Date.now();

  // Codex
  const cw = s.codex?.quota?.windows?.[0];
  const cw5h = s.codex?.quota?.windows?.[1];
  const codexPct = cw && !cw.expired ? Math.round(cw.used_percent) : 0;
  const codex5hPct = cw5h && !cw5h.expired ? Math.round(cw5h.used_percent) : 0;
  const codexReset = cw?.resets_at ? dur(cw.resets_at - now) : '—';

  // Claude Plan (Max 20x / Desktop)
  const cp = s.claude_app?.quota;
  const cpSd = Math.round(cp?.seven_day?.used_percent ?? 0);
  const cpFh = Math.round(cp?.five_hour?.used_percent ?? 0);
  const cpExtra = cp?.extra_usd != null ? `$${cp.extra_usd.toFixed(2)}` : '—';
  const cpReset = cp?.seven_day?.resets_at ? dur(cp.seven_day.resets_at - now) : '—';

  // Claude Code CLI (usa las ventanas reales 5h/7d de claude_app si están activas, no el reloj elapsed_percent)
  const cb = s.claude?.quota?.block;
  const hasRealClaudeQuota = cp?.five_hour?.used_percent != null || cp?.seven_day?.used_percent != null;
  const claudePct = hasRealClaudeQuota ? cpFh : (cb?.active ? Math.round(cb.elapsed_percent) : 0);
  const claude7dPct = hasRealClaudeQuota ? cpSd : claudePct;
  const claudeReset = cp?.five_hour?.resets_at
    ? dur(cp.five_hour.resets_at - now)
    : (cb?.active ? dur(cb.resets_at - now) : 'inactiva');

  // Cursor
  const cu = s.cursor?.quota;
  const cursorPct = Math.round(cu?.percent?.total ?? 0);
  const cursorReset = cu?.resets_at ? dur(cu.resets_at - now) : '—';
  const cursorUsd = cu?.included ? `$${(cu.included.used / 100).toFixed(0)}/$${(cu.included.limit / 100).toFixed(0)}` : '—';

  // Antigravity (Claude & GPT models + Gemini Models, Weekly + 5h)
  const agGroups = s.antigravity?.quota?.groups || [];
  const agClaude = agGroups.find((g) => /claude|gpt/i.test(g.name)) || agGroups[0];
  const agGemini = agGroups.find((g) => /gemini/i.test(g.name)) || agGroups[1];
  const agPct = Math.round(agClaude?.weekly?.used_percent ?? agClaude?.used_percent ?? 0);
  const agRem = agClaude?.weekly?.remaining_percent ?? (100 - agPct);
  const ag5hPct = Math.round(agClaude?.five_hour?.used_percent ?? 0);
  const ag5hRem = agClaude?.five_hour?.remaining_percent ?? (100 - ag5hPct);
  const agReset = (agClaude?.weekly?.resets_at || agClaude?.resets_at) ? dur((agClaude?.weekly?.resets_at || agClaude?.resets_at) - now) : '—';

  // Gemini (Gemini Models Weekly + 5h)
  const gmW = s.gemini?.quota?.weekly || s.gemini?.quota?.buckets?.[0] || agGemini?.weekly || agGemini;
  const gm5 = s.gemini?.quota?.five_hour || s.gemini?.quota?.buckets?.[1] || agGemini?.five_hour;
  const geminiPct = Math.round(gmW?.used_percent ?? 0);
  const geminiRem = gmW?.remaining_percent ?? (100 - geminiPct);
  const gemini5hPct = Math.round(gm5?.used_percent ?? 0);
  const gemini5hRem = gm5?.remaining_percent ?? (100 - gemini5hPct);
  const geminiReset = gmW?.resets_at ? dur(gmW.resets_at - now) : '—';

  // Grok Bot
  const gbQuota = s.grokbot?.quota || {};
  const gbPct = Math.min(100, Math.round(((s.grokbot?.today?.requests || 0) / Math.max(1, (s.grokbot?.week?.requests || 1) / 5)) * 100));

  const items = [
    {
      id: 'codex',
      provider: 'openai',
      name: 'Codex · ChatGPT',
      planBadge: 'ChatGPT / Codex CLI',
      color: '#10a37f',
      pct: codexPct,
      pctLabel: `${codexPct}% usado`,
      sub: `Reinicia en ${codexReset}`,
      window7dPct: codexPct,
      window7dLabel: `Semanal: ${100 - codexPct}% libre (${codexPct}% usado)`,
      window5hPct: codex5hPct,
      window5hLabel: cw5h ? `Ventana 5h: ${100 - codex5hPct}% libre` : `Reinicia en ${codexReset}`,
      todayTokens: fmt(io(s.codex?.today)),
      weekTokens: fmt(io(s.codex?.week)),
      todayReq: s.codex?.today?.requests || 0,
      topModel: s.codex?.models_today?.[0]?.model || 'gpt-6-astra',
    },
    {
      id: 'claude_app',
      provider: 'claude',
      name: 'Claude · Max 20x',
      planBadge: 'Max 20x · claude.ai',
      color: '#e6956b',
      pct: cpSd,
      pctLabel: `7d: ${cpSd}% · 5h: ${cpFh}%`,
      sub: `Extra ${cpExtra} · Reinicia en ${cpReset}`,
      window7dPct: cpSd,
      window7dLabel: `Semanal: ${100 - cpSd}% libre (${cpSd}% usado)`,
      window5hPct: cpFh,
      window5hLabel: `Ventana 5h: ${100 - cpFh}% libre (${cpFh}% usado)`,
      todayTokens: `${100 - cpSd}% libre`,
      weekTokens: `5h: ${100 - cpFh}% libre`,
      todayReq: cp?.desktop?.count || 0,
      topModel: cp?.desktop?.recent?.[0]?.model || 'claude-opus-5-5',
    },
    {
      id: 'claude',
      provider: 'claude',
      name: 'Claude Code · CLI',
      planBadge: 'CLI Local',
      color: '#d97757',
      pct: claudePct,
      pctLabel: hasRealClaudeQuota ? `5h: ${100 - claudePct}% libre · 7d: ${100 - claude7dPct}% libre` : (cb?.active ? `${claudePct}% ventana 5h` : 'Ventana libre'),
      sub: cb?.active || hasRealClaudeQuota ? `Reinicia en ${claudeReset}` : `7d: ${fmt(io(s.claude?.week))} tok`,
      window7dPct: claude7dPct,
      window7dLabel: hasRealClaudeQuota ? `Semanal: ${100 - claude7dPct}% libre (${claude7dPct}% usado)` : (cb?.active ? `Ventana 5h: ${claudePct}% transcurrido` : 'Ventana 5h disponible'),
      window5hPct: claudePct,
      window5hLabel: hasRealClaudeQuota ? `Ventana 5h: ${100 - claudePct}% libre (${claudePct}% usado)` : `7d: ${fmt(io(s.claude?.week))} tok · Hoy: ${fmt(io(s.claude?.today))}`,
      todayTokens: fmt(io(s.claude?.today)),
      weekTokens: fmt(io(s.claude?.week)),
      todayReq: s.claude?.today?.requests || 0,
      topModel: s.claude?.models_today?.[0]?.model || 'claude-opus-5-5',
    },
    {
      id: 'cursor',
      provider: 'cursor',
      name: 'Cursor Pro+',
      planBadge: cu?.plan || 'Cursor Pro+',
      color: '#9b8cff',
      pct: cursorPct,
      pctLabel: `${cursorPct}% plan (${cursorUsd})`,
      sub: `Bonus $${((cu?.bonus || 0) / 100).toFixed(0)} · ${cursorReset}`,
      window7dPct: cursorPct,
      window7dLabel: `Plan: ${cursorUsd} (${cursorPct}% usado)`,
      window5hPct: Math.min(100, Math.round(cu?.percent?.api ?? 0)),
      window5hLabel: `Bonus $${((cu?.bonus || 0) / 100).toFixed(0)} · Reinicia en ${cursorReset}`,
      todayTokens: fmt(io(s.cursor?.today)),
      weekTokens: fmt(io(s.cursor?.week)),
      todayReq: s.cursor?.today?.requests || 0,
      topModel: s.cursor?.models_today?.[0]?.model || 'auto',
    },
    {
      id: 'antigravity',
      provider: 'claude',
      name: 'Antigravity (Claude/GPT)',
      planBadge: s.antigravity?.quota?.plan?.planName || 'Google AI Ultra',
      color: '#4f8cff',
      pct: agPct,
      pctLabel: `7d: ${agRem}% libre · 5h: ${ag5hRem}%`,
      sub: `${agPct}% usado · Reinicia en ${agReset}`,
      window7dPct: agPct,
      window7dLabel: `Semanal: ${agRem}% libre (${agPct}% usado)`,
      window5hPct: ag5hPct,
      window5hLabel: `Ventana 5h: ${ag5hRem}% libre`,
      todayTokens: fmt(io(s.antigravity?.today)),
      weekTokens: fmt(io(s.antigravity?.week)),
      todayReq: s.antigravity?.today?.requests || 0,
      topModel: s.antigravity?.models_today?.[0]?.model || 'Claude Opus 5.5',
    },
    {
      id: 'gemini',
      provider: 'gemini',
      name: 'Gemini 4 Argon · Ultra',
      planBadge: 'Google AI Ultra',
      color: '#c58af9',
      pct: geminiPct,
      pctLabel: `7d: ${geminiRem}% libre · 5h: ${gemini5hRem}%`,
      sub: `${geminiPct}% usado · Reinicia en ${geminiReset}`,
      window7dPct: geminiPct,
      window7dLabel: `Semanal: ${geminiRem}% libre (${geminiPct}% usado)`,
      window5hPct: gemini5hPct,
      window5hLabel: `Ventana 5h: ${gemini5hRem}% libre`,
      todayTokens: fmt(io(s.gemini?.today)),
      weekTokens: fmt(io(s.gemini?.week)),
      todayReq: s.gemini?.today?.requests || 0,
      topModel: s.gemini?.models_today?.[0]?.model || 'Gemini 4 Argon',
    },
    {
      id: 'grokbot',
      provider: 'xai',
      name: 'Grok Bot',
      planBadge: `${gbQuota.total_agents || 89} agentes · 6 div`,
      color: '#ff6b4a',
      pct: gbPct,
      pctLabel: `${s.grokbot?.today?.requests || 0} req hoy ($${((s.grokbot?.today?.cost_cents || 0) / 100).toFixed(2)})`,
      sub: `${gbQuota.total_agents || 89} agentes · 7d: ${s.grokbot?.week?.requests || 0} req ($${((s.grokbot?.week?.cost_cents || 0) / 100).toFixed(0)})`,
      window7dPct: gbPct,
      window7dLabel: `Flota activa: ${gbQuota.active_agents || 89}/${gbQuota.total_agents || 89} agentes`,
      window5hPct: gbPct,
      window5hLabel: `7d: ${s.grokbot?.week?.requests || 0} req ($${((s.grokbot?.week?.cost_cents || 0) / 100).toFixed(0)})`,
      todayTokens: fmt(io(s.grokbot?.today)),
      weekTokens: fmt(io(s.grokbot?.week)),
      todayReq: s.grokbot?.today?.requests || 0,
      topModel: s.grokbot?.models_today?.[0]?.model || 'grok-bot-automation',
    },
  ];

  const totalToday = ['codex', 'claude', 'cursor', 'antigravity', 'grokbot'].reduce((a, k) => a + io(s[k]?.today), 0);
  const totalHour = ['codex', 'claude', 'cursor', 'antigravity', 'grokbot'].reduce((a, k) => a + io(s[k]?.last_hour), 0);

  return {
    updatedAt: new Date(now).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    totalToday: fmt(totalToday),
    totalHour: fmt(totalHour),
    items,
  };
}

/** Escribe el archivo variables.inc de Rainmeter cada vez que cambian los datos. */
export function writeRainmeterVars(rootDir, snap) {
  try {
    const dir = path.join(rootDir, 'rainmeter', 'AIUsage');
    fs.mkdirSync(dir, { recursive: true });
    const lines = [
      '[Variables]',
      `UpdatedAt=${snap.updatedAt}`,
      `TotalToday=${snap.totalToday}`,
      `TotalHour=${snap.totalHour}`,
    ];
    snap.items.forEach((it, idx) => {
      const i = idx + 1;
      lines.push(
        `S${i}Name=${it.name}`,
        `S${i}Pct=${it.pct}`,
        `S${i}PctFloat=${(it.pct / 100).toFixed(3)}`,
        `S${i}Label=${it.pctLabel}`,
        `S${i}Sub=${it.sub}`,
        `S${i}Today=${it.todayTokens}`,
        `S${i}Week=${it.weekTokens}`,
        `S${i}Model=${it.topModel}`
      );
    });
    fs.writeFileSync(path.join(dir, 'variables.inc'), lines.join('\r\n') + '\r\n', 'utf8');
  } catch { /* ignore */ }
}
