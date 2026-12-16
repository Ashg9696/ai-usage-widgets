/**
 * Parsers de líneas JSONL. Cada parser recibe (line, ctx) y devuelve
 * { event?, quota? } o null. `ctx` es estado por archivo que se persiste.
 */

const n = (v) => (Number.isFinite(v) ? v : 0);

/** Claude Code: ~/.claude/projects/<proj>/<session>.jsonl */
export function parseClaude(line) {
  if (!line.includes('"usage"')) return null;
  let o;
  try { o = JSON.parse(line); } catch { return null; }
  const m = o?.message;
  if (o?.type !== 'assistant' || !m?.usage || !m.model || m.model === '<synthetic>') return null;
  const ts = Date.parse(o.timestamp);
  if (!Number.isFinite(ts)) return null;
  const u = m.usage;
  return {
    event: {
      // Un mismo mensaje se escribe en varias líneas (un bloque por línea): se deduplica por id.
      id: `claude:${m.id || o.uuid}:${o.requestId || ''}`,
      source: 'claude',
      model: m.model,
      ts,
      input: n(u.input_tokens),
      output: n(u.output_tokens),
      cache_read: n(u.cache_read_input_tokens),
      cache_write: n(u.cache_creation_input_tokens),
      reasoning: n(u.output_tokens_details?.thinking_tokens),
    },
  };
}

/** Codex CLI/Desktop: ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl */
export function parseCodex(line, ctx) {
  if (line.includes('"turn_context"')) {
    try {
      const o = JSON.parse(line);
      if (o?.type === 'turn_context' && o.payload?.model) ctx.model = o.payload.model;
    } catch { /* ignore */ }
    return null;
  }
  if (!line.includes('"token_count"')) return null;
  let o;
  try { o = JSON.parse(line); } catch { return null; }
  const p = o?.payload;
  if (p?.type !== 'token_count') return null;
  const ts = Date.parse(o.timestamp);
  if (!Number.isFinite(ts)) return null;

  const out = {};
  if (p.rate_limits) out.quota = { source: 'codex', ts, data: p.rate_limits };

  const info = p.info;
  const total = info?.total_token_usage?.total_tokens;
  const last = info?.last_token_usage;
  // Codex repite token_count sin cambios; solo cuenta cuando el total acumulado avanza.
  if (last && Number.isFinite(total) && total !== ctx.lastTotal) {
    ctx.lastTotal = total;
    const cached = n(last.cached_input_tokens);
    out.event = {
      id: `codex:${ctx.sessionKey}:${total}`,
      source: 'codex',
      model: ctx.model || 'desconocido',
      ts,
      input: Math.max(0, n(last.input_tokens) - cached), // input_tokens incluye el caché
      output: n(last.output_tokens),
      cache_read: cached,
      cache_write: n(last.cache_write_input_tokens),
      reasoning: n(last.reasoning_output_tokens),
    };
  }
  return out.event || out.quota ? out : null;
}

/** Antigravity IDE & agy CLI: ~/.gemini/antigravity(-cli)/brain/<id>/.system_generated/logs/transcript.jsonl */
export function parseAntigravity(line, ctx) {
  if (line.includes('Model Selection')) {
    const m = /Model Selection`? from [^\n]+? to ([^\n<]+?)(?:\.\s|$|\\n|<)/.exec(line);
    if (m) ctx.model = m[1].trim();
  }
  if (!line.includes('"input_tokens"') && !line.includes('"output_tokens"')) return null;
  let o;
  try { o = JSON.parse(line); } catch { return null; }
  if (o?.type !== 'PLANNER_RESPONSE') return null;
  const ts = Date.parse(o.created_at);
  if (!Number.isFinite(ts)) return null;
  const inp = n(o.input_tokens);
  const out = n(o.output_tokens);
  const cache = n(o.cache_read_tokens);
  if (!inp && !out && !cache) return null;
  const defaultModel = ctx.isCli ? 'Gemini 4 Argon (High)' : 'Gemini 4 Argon';
  return {
    event: {
      id: `agy:${ctx.sessionKey}:${o.step_index ?? ts}`,
      source: 'antigravity',
      model: o.model || ctx.model || defaultModel,
      ts,
      input: inp,
      output: out,
      cache_read: cache,
      cache_write: 0,
      reasoning: 0,
    },
  };
}

export const parsers = { claude: parseClaude, codex: parseCodex, antigravity: parseAntigravity };
