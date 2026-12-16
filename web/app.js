const $ = (s, el = document) => el.querySelector(s);
const params = new URLSearchParams(location.search);
if (params.has('compact')) document.body.classList.add('compact');

const SOURCES = {
  codex: { label: 'Codex · ChatGPT', short: 'C', color: 'var(--codex)', hex: '#10a37f', tokens: true, inTotal: true },
  claude_app: { label: 'Claude · Max 20x', short: 'Cl', color: 'var(--claude-app)', hex: '#e6956b', tokens: false, inTotal: false },
  claude: { label: 'Claude Code · CLI', short: 'CC', color: 'var(--claude)', hex: '#d97757', tokens: true, inTotal: true },
  cursor: { label: 'Cursor', short: 'Cu', color: 'var(--cursor)', hex: '#9b8cff', tokens: true, inTotal: true },
  antigravity: { label: 'Antigravity', short: 'Ag', color: 'var(--antigravity)', hex: '#4f8cff', tokens: true, inTotal: true },
  gemini: { label: 'Gemini CLI · Ultra', short: 'G', color: 'var(--gemini)', hex: '#c58af9', tokens: true, inTotal: false },
  grokbot: { label: 'Grok Bot', short: 'Gb', color: 'var(--grokbot)', hex: '#ff6b4a', tokens: true, inTotal: true },
};
// ?only=codex,cursor → muestra solo esas tarjetas (útil para widgets)
const ONLY = params.get('only')?.split(',').filter((s) => SOURCES[s]);

let state = { summary: null, hist24: null, histMain: null, range: '24h' };

// ---------- formato ----------
const fmt = (v) => {
  v = Number(v) || 0;
  if (v >= 1e9) return (v / 1e9).toFixed(2) + 'B';
  if (v >= 1e6) return (v / 1e6).toFixed(v >= 1e8 ? 0 : 1) + 'M';
  if (v >= 1e3) return (v / 1e3).toFixed(v >= 1e5 ? 0 : 1) + 'K';
  return String(Math.round(v));
};
const usd = (cents) => '$' + ((Number(cents) || 0) / 100).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
function dur(ms) {
  if (ms <= 0) return 'ahora';
  const m = Math.floor(ms / 60000), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${String(mm).padStart(2, '0')}m`;
  return `${mm}m`;
}
const ago = (ts) => (ts ? `hace ${dur(Date.now() - ts)}` : 'sin actividad');
const hhmm = (ts) => new Date(ts).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
const winLabel = (min) => ({ 300: 'Ventana 5 h', 10080: 'Límite semanal', 1440: 'Límite diario' })[min] || `Ventana ${dur(min * 60000)}`;
const level = (p) => (p >= 90 ? 'var(--bad)' : p >= 70 ? 'var(--warn)' : null);
const io = (a) => (a?.input || 0) + (a?.output || 0);
const cache = (a) => (a?.cache_read || 0) + (a?.cache_write || 0);
const row = (k, v, style = '') => `<div class="row"${style ? ` style="${style}"` : ''}><span>${k}</span><b>${v}</b></div>`;

// ---------- componentes ----------
function ring(pct, color, center, sub) {
  const r = 42, c = 2 * Math.PI * r, p = Math.max(0, Math.min(100, pct || 0));
  return `<div class="ring">
    <svg viewBox="0 0 96 96" width="96" height="96">
      <circle cx="48" cy="48" r="${r}" fill="none" stroke="var(--panel-2)" stroke-width="8"/>
      <circle cx="48" cy="48" r="${r}" fill="none" stroke="${color}" stroke-width="8" stroke-linecap="round"
        stroke-dasharray="${(c * p) / 100} ${c}" opacity="${p > 0 ? 1 : 0}" style="transition: stroke-dasharray .6s"/>
    </svg>
    <div class="val"><div><b>${center}</b><span>${sub}</span></div></div>
  </div>`;
}

function spark(series, color) {
  if (!series?.length) return '';
  const W = 300, H = 46, max = Math.max(1, ...series.map((s) => s.io));
  const bw = W / series.length;
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${series.map((s, i) => {
    const h = s.io ? Math.max(2, (s.io / max) * (H - 4)) : 0;
    return `<rect x="${i * bw + 1}" y="${H - h}" width="${bw - 2}" height="${h}" rx="2" fill="${color}" opacity="${0.35 + 0.65 * (i / series.length)}"><title>${new Date(s.t).getHours()}h · ${fmt(s.io)}</title></rect>`;
  }).join('')}</svg>`;
}

/** Barras de cuota (Antigravity / Gemini): una fila por grupo o modelo. */
function quotaBars(list) {
  return `<div class="qbars">${list.map((g) => {
    const p = Math.max(0, Math.min(100, g.used_percent));
    return `<div class="qbar" title="${esc((g.models || []).join(', '))}">
      <div class="qbar-top"><span>${esc(g.name)}</span><b>${Math.round(100 - p)}% libre</b></div>
      <div class="bar"><i style="width:${p}%;background:${level(p) || 'var(--accent)'}"></i></div>
      <div class="qbar-sub">${p.toFixed(1)}% usado · reinicia ${g.resets_at ? `en ${dur(g.resets_at - Date.now())} (${hhmm(g.resets_at)})` : '—'}</div>
    </div>`;
  }).join('')}</div>`;
}

function errorBox(msg) {
  return `<div class="errbox">${esc(msg)}</div>`;
}

function quotaBlock(src) {
  const q = src.quota || {};
  const meta = SOURCES[src.id];

  if (q.kind === 'codex') {
    const w = q.windows?.[0];
    if (!w) return `<div class="quota"><p class="muted">Todavía no hay datos de cuota. Aparecen con el próximo mensaje en Codex.</p></div>`;
    const pct = w.expired ? 0 : w.used_percent;
    return `<div class="quota">
      ${ring(pct, level(pct) || meta.color, `${Math.round(pct)}%`, 'usado')}
      <div class="quota-info">
        <div class="title">${winLabel(w.window_minutes)}</div>
        ${row('Reinicia en', w.resets_at ? dur(w.resets_at - Date.now()) : '—')}
        ${row('Disponible', `${Math.max(0, 100 - Math.round(pct))}%`)}
        ${q.windows.slice(1).map((x) => row(winLabel(x.window_minutes), `${Math.round(x.used_percent)}%`)).join('')}
        ${q.credits && !q.credits.unlimited && q.credits.balance != null ? row('Créditos', fmt(Number(q.credits.balance))) : ''}
        ${q.limit_reached ? row('Límite alcanzado', esc(q.limit_reached), 'color:var(--bad)') : ''}
      </div>
    </div>`;
  }

  if (q.kind === 'claude-block') {
    const b = q.block;
    if (!b?.active) return `<div class="quota">${ring(0, meta.color, '—', 'sin ventana')}
      <div class="quota-info"><div class="title">Ventana 5 h <span class="tag-est">estimada</span></div>
      <div class="row"><span>No hay ventana activa. Arranca con el próximo mensaje.</span></div></div></div>`;
    return `<div class="quota">
      ${ring(b.elapsed_percent, meta.color, dur(b.resets_at - Date.now()), 'restante')}
      <div class="quota-info">
        <div class="title">Ventana 5 h <span class="tag-est">estimada</span></div>
        ${row('Tokens en la ventana', fmt(b.tokens.input + b.tokens.output))}
        ${row('Caché en la ventana', fmt(b.tokens.cache))}
        ${row('Mensajes', b.requests)}
        ${row('Reinicia', hhmm(b.resets_at))}
      </div>
    </div>`;
  }

  if (q.kind === 'cursor') {
    if (!q.included) return src.poller?.error ? errorBox(src.poller.error) : '<p class="muted">Consultando cursor.com…</p>';
    const pct = q.percent?.total ?? 0;
    const over = pct >= 100;
    return `<div class="quota">
      ${ring(pct, level(pct) || meta.color, `${Math.round(pct)}%`, 'incluido')}
      <div class="quota-info">
        <div class="title">Ciclo de facturación</div>
        ${row('Incluido', `${usd(q.included.used)} / ${usd(q.included.limit)}`)}
        ${q.bonus ? row('Bonus usado', usd(q.bonus)) : ''}
        ${row('On-demand', q.on_demand?.enabled ? `${usd(q.on_demand.used)}${q.on_demand.limit != null ? ' / ' + usd(q.on_demand.limit) : ''}` : 'desactivado')}
        ${row('Reinicia en', q.resets_at ? dur(q.resets_at - Date.now()) : '—')}
        ${over && q.message ? `<div class="row" style="color:var(--warn)">${esc(q.message)}</div>` : ''}
      </div>
    </div>`;
  }

  if (q.kind === 'antigravity') {
    if (!q.groups?.length) return src.poller?.error ? errorBox(`${src.poller.error}. Abrí Antigravity para leer la cuota.`) : '<p class="muted">Buscando Antigravity…</p>';
    const claudeGrp = q.groups.find((g) => /claude|gpt/i.test(g.name)) || q.groups[0];
    const geminiGrp = q.groups.find((g) => /gemini/i.test(g.name)) || q.groups[1];
    const cW = claudeGrp?.weekly || claudeGrp || { remaining_percent: 100, used_percent: 0 };
    const c5 = claudeGrp?.five_hour || { remaining_percent: 100, used_percent: 0 };
    const gW = geminiGrp?.weekly || geminiGrp || { remaining_percent: 100, used_percent: 0 };
    const g5 = geminiGrp?.five_hour || { remaining_percent: 100, used_percent: 0 };
    const bars = [];
    if (claudeGrp) {
      bars.push({
        name: 'Claude & GPT · Weekly Limit Remaining',
        used_percent: cW.used_percent,
        resets_at: cW.resets_at,
        models: ['Claude Opus 5.5', 'Claude Sonnet 5.5', 'GPT-OSS 120B', `5h Limit Remaining: ${c5.remaining_percent ?? 100}%`],
      });
      bars.push({
        name: 'Claude & GPT · Five Hour Limit Remaining',
        used_percent: c5.used_percent,
        resets_at: c5.resets_at,
      });
    }
    if (geminiGrp) {
      bars.push({
        name: 'Gemini Models · Weekly Limit Remaining',
        used_percent: gW.used_percent,
        resets_at: gW.resets_at,
        models: ['Gemini 4 Argon', 'Gemini 3.8 Flash', `5h Limit Remaining: ${g5.remaining_percent ?? 100}%`],
      });
    }
    return `<div class="quota">
      ${ring(cW.used_percent, level(cW.used_percent) || meta.color, `${cW.remaining_percent ?? Math.round(100 - cW.used_percent)}%`, 'semanal')}
      <div class="quota-info">
        <div class="title">Models & Usage · ${esc(q.plan || 'Google AI Ultra')}</div>
        ${claudeGrp ? row('Claude & GPT (Semanal / 5h)', `${cW.remaining_percent}% libre (${dur(cW.resets_at - Date.now())}) · 5h: ${c5.remaining_percent}%`) : ''}
        ${geminiGrp ? row('Gemini Models (Semanal / 5h)', `${gW.remaining_percent}% libre (${dur(gW.resets_at - Date.now())}) · 5h: ${g5.remaining_percent}%`) : ''}
      </div>
    </div>
    ${quotaBars(bars)}`;
  }

  if (q.kind === 'gemini') {
    if (q.weekly || q.buckets?.length) {
      const w = q.weekly || q.buckets?.[0] || { remaining_percent: 100, used_percent: 0 };
      const fh = q.five_hour || q.buckets?.[1] || { remaining_percent: 100, used_percent: 0 };
      const remW = w.remaining_percent ?? Math.round(100 - (w.used_percent || 0));
      const rem5 = fh.remaining_percent ?? Math.round(100 - (fh.used_percent || 0));
      return `<div class="quota">
        ${ring(w.used_percent || 0, level(w.used_percent || 0) || meta.color, `${remW}%`, 'semanal')}
        <div class="quota-info">
          <div class="title">Gemini Models · ${esc(q.plan || 'Google AI Ultra')}</div>
          ${row('Weekly Limit Remaining', `${remW}% libre · reinicia en ${w.resets_at ? dur(w.resets_at - Date.now()) : '—'}`)}
          ${row('Five Hour Limit Remaining', `${rem5}% libre · reinicia en ${fh.resets_at ? dur(fh.resets_at - Date.now()) : '—'}`)}
        </div>
      </div>
      ${quotaBars([
        { name: 'Weekly Limit Remaining (Gemini)', used_percent: w.used_percent || 0, resets_at: w.resets_at },
        { name: 'Five Hour Limit Remaining (5h)', used_percent: fh.used_percent || 0, resets_at: fh.resets_at },
      ])}`;
    }
    if (src.poller?.error) return errorBox(src.poller.error);
    return '<p class="muted">Consultando la cuota de Gemini Models…</p>';
  }

  if (q.kind === 'claude_app') {
    if (!q.seven_day) return src.poller?.error ? errorBox(src.poller.error) : '<p class="muted">Leyendo cuota de Claude…</p>';
    const sd = q.seven_day.used_percent ?? 0;
    const fh = q.five_hour?.used_percent ?? 0;
    const d = q.desktop || { count: 0, recent: [] };
    const recentRows = (d.recent || []).slice(0, 3).map((s) =>
      `<div class="model"><span class="name" title="${esc(s.title)}">${esc(s.title)}</span><span class="bar"><i style="width:100%"></i></span><span class="num">${esc(s.model)}</span></div>`
    ).join('');
    const samples = (q.samples_24h || []).map((x) => ({ t: x.t, io: Math.max(1, x.sd) }));
    return `<div class="quota">
      ${ring(sd, level(sd) || meta.color, `${Math.round(sd)}%`, '7 días')}
      <div class="quota-info">
        <div class="title">Suscripción Claude Max 20x</div>
        ${row('Límite 7 días', `${Math.round(sd)}% usado (${100 - Math.round(sd)}% libre)`)}
        ${row('Ventana 5 horas', `${Math.round(fh)}% usado (${100 - Math.round(fh)}% libre)`)}
        ${q.extra_usd != null ? row('Uso extra (Extra Usage)', usd(q.extra_usd * 100)) : ''}
        ${row('Sesiones Claude Desktop', d.count)}
      </div>
    </div>
    ${quotaBars([
      { name: 'Límite semanal (7 días)', used_percent: sd, resets_at: q.seven_day.resets_at },
      { name: 'Ventana activa (5 horas)', used_percent: fh, resets_at: q.five_hour?.resets_at },
    ])}
    ${recentRows ? `<div class="models">${recentRows}</div>` : ''}
    ${samples.length ? `<div class="spark">${spark(samples, meta.hex)}</div>` : ''}`;
  }

  if (q.kind === 'grokbot') {
    const avgDaily = Math.max(1, Math.round((src.week?.requests || 0) / 5));
    const pct = Math.min(100, Math.round(((src.today?.requests || 0) / avgDaily) * 100));
    const agents = (q.recent_agents || []).slice(0, 4).map((a) => `${a.name}${a.unread ? ` (${a.unread})` : ''}`).join(' · ');
    return `<div class="quota">
      ${ring(pct, meta.color, fmt(src.today?.requests || 0), 'req hoy')}
      <div class="quota-info">
        <div class="title">Flota de agentes <span class="muted small">(${q.total_agents || 89} en roster)</span></div>
        ${row('Agentes activos (24h)', `${q.active_24h || 0} / ${q.total_agents || 89} · ${q.unread_total || 0} sin leer`)}
        ${row('Réplicas de hilos', fmt(q.replicas || 0))}
        ${row('Costo hoy / 7 días', `${usd(src.today?.cost_cents || 0)} / ${usd(src.week?.cost_cents || 0)}`)}
        ${row('Requests 7 días', `${fmt(src.week?.requests || 0)} (${fmt(io(src.week))} tok)`)}
        ${agents ? `<div class="row"><span title="${esc(agents)}" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:240px">Últimos: ${esc(agents)}</span></div>` : ''}
      </div>
    </div>`;
  }
  return '';
}

function tokenSection(src, meta) {
  const models = src.models_today || [];
  const maxM = Math.max(1, ...models.map(io));
  const modelRows = models.length
    ? models.slice(0, 5).map((m) => `<div class="model"><span class="name" title="${esc(m.model)}">${esc(m.model)}</span>
        <span class="bar"><i style="width:${(io(m) / maxM) * 100}%"></i></span><span class="num">${fmt(io(m))}</span></div>`).join('')
    : '<div class="muted small">Sin uso hoy</div>';
  const third = src.id === 'cursor' || src.id === 'grokbot'
    ? `<div class="kpi"><div class="k">Costo hoy</div><div class="v">${usd(src.today.cost_cents)}</div></div>`
    : `<div class="kpi"><div class="k">Última hora</div><div class="v">${fmt(io(src.last_hour))}</div></div>`;
  return `
    <div class="kpis">
      <div class="kpi"><div class="k">Hoy in+out</div><div class="v">${fmt(io(src.today))}</div></div>
      <div class="kpi"><div class="k">Respuestas hoy</div><div class="v">${fmt(src.today.requests)}</div></div>
      ${third}
      <div class="kpi"><div class="k">Caché hoy</div><div class="v">${fmt(cache(src.today))}</div></div>
    </div>
    <div class="models">${modelRows}</div>
    <div class="spark">${spark(state.hist24?.series?.[src.id], meta.hex)}</div>`;
}

function card(src) {
  const meta = SOURCES[src.id];
  const live = src.last_activity && Date.now() - src.last_activity < 120_000;
  const plan = src.quota?.plan ? `<span class="badge">${esc(src.quota.plan.replace(/_/g, ' '))}</span>` : '<span class="badge">CLI</span>';
  const p = src.poller;
  const footRight = meta.tokens ? `${ago(src.last_activity)} · 7d: ${fmt(io(src.week))}` : '';
  const footLeft = p
    ? (p.ok ? `Actualizado ${ago(p.updated_at)}` : p.updated_at ? `<span style="color:var(--warn)">Sin conexión · último dato ${ago(p.updated_at)}</span>` : '')
    : 'Últimas 24 h';
  return `<article class="card" style="--accent:${meta.color}">
    <div class="card-head"><span class="logo">${meta.short}</span><h3>${meta.label}</h3>
      ${live ? '<span class="live"><span class="pulse on"></span>activo</span>' : ''}${plan}</div>
    ${quotaBlock(src)}
    ${meta.tokens && (src.week.requests || src.id !== 'gemini') ? tokenSection(src, meta) : ''}
    <div class="foot"><span>${footLeft}</span><span>${footRight}</span></div>
  </article>`;
}

function totals(s) {
  const all = Object.values(s.sources).filter((x) => SOURCES[x.id]?.inTotal);
  const sum = (f) => all.reduce((a, x) => a + f(x), 0);
  const by = all.filter((x) => io(x.today)).map((x) => `${SOURCES[x.id].label.split(' ')[0]} ${fmt(io(x.today))}`).join(' · ') || 'sin uso hoy';
  const items = [
    ['Tokens hoy (in+out)', fmt(sum((x) => io(x.today))), by],
    ['Última hora', fmt(sum((x) => io(x.last_hour))), `${sum((x) => x.last_hour.requests)} respuestas`],
    ['Respuestas hoy', fmt(sum((x) => x.today.requests)), 'mensajes del modelo'],
    ['Caché leído hoy', fmt(sum((x) => cache(x.today))), 'tokens reutilizados'],
  ];
  return items.map(([k, v, sub]) => `<div class="stat"><div class="k">${k}</div><div class="v">${v}</div><div class="s">${esc(sub)}</div></div>`).join('');
}

function chart(h) {
  if (!h) return '';
  const ids = Object.keys(SOURCES).filter((id) => SOURCES[id].tokens && h.series[id]?.some((x) => x.io));
  if (!ids.length) return '<p class="muted">Sin datos en el período.</p>';
  const n = h.series[ids[0]].length;
  const stack = Array.from({ length: n }, (_, i) => ids.map((id) => h.series[id][i].io));
  const max = Math.max(1, ...stack.map((a) => a.reduce((x, y) => x + y, 0)));
  const W = 1000, H = 200, padL = 44, padB = 20, cw = W - padL, ch = H - padB, bw = cw / n;
  let out = [0, 0.5, 1].map((f) => `<line class="grid-line" x1="${padL}" x2="${W}" y1="${ch - f * ch}" y2="${ch - f * ch}"/>
    <text class="axis" x="${padL - 6}" y="${ch - f * ch + 3}" text-anchor="end">${fmt(max * f)}</text>`).join('');
  stack.forEach((vals, i) => {
    let y = ch;
    vals.forEach((v, k) => {
      if (!v) return;
      const hh = (v / max) * ch;
      y -= hh;
      out += `<rect class="bar" x="${padL + i * bw + 2}" y="${y}" width="${Math.max(1, bw - 4)}" height="${hh}" rx="3" fill="${SOURCES[ids[k]].hex}"><title>${SOURCES[ids[k]].label}: ${fmt(v)}</title></rect>`;
    });
    const t = new Date(h.series[ids[0]][i].t);
    if (i % (h.range === '24h' ? 3 : 1) === 0) {
      const lbl = h.range === '24h' ? `${t.getHours()}h` : t.toLocaleDateString('es-AR', { weekday: 'short', day: 'numeric' });
      out += `<text class="axis" x="${padL + i * bw + bw / 2}" y="${H - 4}" text-anchor="middle">${lbl}</text>`;
    }
  });
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${out}</svg>`;
}

// ---------- render + datos ----------
function render() {
  const s = state.summary;
  if (!s) return;
  if (!document.body.classList.contains('compact')) {
    $('#totals').innerHTML = totals(s);
    $('#chart').innerHTML = chart(state.histMain);
    $('#legend').innerHTML = Object.values(SOURCES).filter((m) => m.tokens).map((m) => `<span><i style="background:${m.hex}"></i>${m.label}</span>`).join('');
  }
  const list = Object.values(s.sources).filter((x) => SOURCES[x.id] && (!ONLY || ONLY.includes(x.id)));
  $('#cards').innerHTML = list.map(card).join('');
  const c = s.collector;
  $('#scan-status').textContent = c?.scanning ? `Importando logs… ${c.filesScanned}/${c.filesTotal}` : '';
}

async function load() {
  const [summary, hist24] = await Promise.all([
    fetch('/api/summary').then((r) => r.json()),
    fetch('/api/history?range=24h').then((r) => r.json()),
  ]);
  const histMain = state.range === '24h' ? hist24 : await fetch(`/api/history?range=${state.range}`).then((r) => r.json());
  state = { ...state, summary, hist24, histMain };
  render();
}

let loading = null;
const refresh = () => (loading ??= load().catch(console.error).finally(() => (loading = null)));

function connect() {
  const es = new EventSource('/api/stream');
  es.onopen = () => $('#live-dot').classList.add('on');
  es.onerror = () => $('#live-dot').classList.remove('on');
  es.addEventListener('update', refresh);
}

$('#range-seg').addEventListener('click', (e) => {
  const r = e.target.dataset?.range;
  if (!r) return;
  state.range = r;
  for (const b of $('#range-seg').children) b.classList.toggle('on', b.dataset.range === r);
  refresh();
});

if (!params.has('static')) {
  setInterval(() => ($('#clock').textContent = new Date().toLocaleTimeString('es-AR')), 1000);
  setInterval(render, 5_000); // cuentas regresivas
  setInterval(refresh, 30_000); // respaldo por si se corta el SSE
  connect();
}
refresh();
