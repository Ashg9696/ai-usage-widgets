#!/usr/bin/env node
/**
 * Hook de statusLine para Claude Code CLI (~/.claude/settings.json).
 * Recibe por stdin el JSON de estado de la sesión actual de Claude Code,
 * lo guarda en data/claude-statusline.json para los widgets en vivo,
 * e imprime una línea compacta en la terminal de Claude Code.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_FILE = path.join(ROOT, 'data', 'claude-statusline.json');
const PLAN_HISTORY = path.join(os.homedir(), 'AppData', 'Roaming', 'Claude', 'plan-usage-history.json');

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => { raw += chunk; });
process.stdin.on('end', () => {
  try {
    const data = raw.trim() ? JSON.parse(raw) : {};
    const record = {
      ts: Date.now(),
      session_id: data.session_id || null,
      model: data.model?.display_name || data.model?.id || 'Claude',
      model_id: data.model?.id || null,
      cost_usd: Number(data.cost?.total_cost_usd) || 0,
      duration_ms: Number(data.cost?.total_duration_ms) || 0,
      context_used_pct: Number(data.context_window?.used_percentage) || 0,
      context_input: Number(data.context_window?.total_input_tokens) || 0,
      context_output: Number(data.context_window?.total_output_tokens) || 0,
      rate_limits: data.rate_limits || null,
    };
    fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
    fs.writeFileSync(OUT_FILE, JSON.stringify(record, null, 2), 'utf8');

    // Leer último % de plan-usage-history.json si existe para mostrarlo en la barra de Claude Code
    let planTag = '';
    if (record.rate_limits?.seven_day?.used_percentage != null) {
      planTag = ` · 7d ${Math.round(record.rate_limits.seven_day.used_percentage)}%`;
    } else if (fs.existsSync(PLAN_HISTORY)) {
      try {
        const hist = JSON.parse(fs.readFileSync(PLAN_HISTORY, 'utf8'));
        const samples = hist?.samples || (Array.isArray(hist) ? hist : []);
        const last = samples.length ? samples[samples.length - 1] : null;
        if (last?.u) planTag = ` · 7d ${last.u.sd ?? 0}% | 5h ${last.u.fh ?? 0}%`;
      } catch {}
    }

    const ctxTag = record.context_used_pct ? ` · ctx ${Math.round(record.context_used_pct)}%` : '';
    const costTag = record.cost_usd ? ` · $${record.cost_usd.toFixed(2)}` : '';
    process.stdout.write(`${record.model}${ctxTag}${costTag}${planTag}\n`);
  } catch {
    process.stdout.write('Claude Code · AI Usage Live\n');
  }
});
