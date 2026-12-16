import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { openDb } from './db.js';
import { Collector } from './collector.js';
import { createStats } from './stats.js';
import { CursorPoller } from './pollers/cursor.js';
import { AntigravityPoller } from './pollers/antigravity.js';
import { GeminiPoller } from './pollers/gemini.js';
import { ClaudePlanPoller } from './pollers/claude-plan.js';
import { GrokBotPoller } from './pollers/grokbot.js';
import { buildWidgetSnapshot, writeRainmeterVars } from './widget-feed.js';

const reset = process.argv.includes('--reset');
const store = openDb(config.dbPath, { reset });
const collector = new Collector(store, config);
const stats = createStats(store, config);

const notify = () => broadcast();
const pollers = {
  claude_app: new ClaudePlanPoller(store, notify),
  cursor: new CursorPoller(store, config, notify),
  antigravity: new AntigravityPoller(store, notify),
  gemini: new GeminiPoller(store, config, notify),
  grokbot: new GrokBotPoller(store, notify),
};
const pollerStatus = () => {
  const out = Object.fromEntries(Object.entries(pollers).map(([k, p]) => [k, p.status]));
  if (!out.gemini?.ok && pollers.antigravity.status.ok) {
    out.gemini = { ok: true, error: null, updated_at: pollers.antigravity.status.updated_at };
  }
  return out;
};

function startPoller(id) {
  const p = pollers[id];
  const every = config.sources[id].pollMs;
  const loop = async () => {
    const t = Date.now();
    await p.poll().catch((e) => (p.status = { ...p.status, ok: false, error: e.message }));
    if (!p.status.ok) console.warn(`[${id}] ${p.status.error}`);
    setTimeout(loop, Math.max(5_000, every - (Date.now() - t))).unref();
  };
  loop();
}

// ---- SSE: avisa a los widgets cuando hay datos nuevos (máx. 1 por segundo) ----
const clients = new Set();
let pending = null;
function broadcast() {
  if (pending) return;
  pending = setTimeout(() => {
    pending = null;
    writeRainmeterVars(config.root, buildWidgetSnapshot(stats.summary(pollerStatus())));
    const payload = `event: update\ndata: ${JSON.stringify({ t: Date.now() })}\n\n`;
    for (const res of clients) res.write(payload);
  }, 1000);
}
collector.on('update', broadcast);
setInterval(() => { for (const res of clients) res.write(': ping\n\n'); }, 20_000).unref();

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json' };

function json(res, body, code = 200) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
  res.end(JSON.stringify(body));
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (url.pathname === '/api/summary') return json(res, { ...stats.summary(pollerStatus()), collector: collector.status });
    if (url.pathname === '/api/refresh') {
      Promise.allSettled(Object.values(pollers).map((p) => p.poll())).then(() => broadcast());
      const snap = buildWidgetSnapshot(stats.summary(pollerStatus()));
      writeRainmeterVars(config.root, snap);
      return json(res, snap);
    }
    if (url.pathname === '/api/widgets') {
      const snap = buildWidgetSnapshot(stats.summary(pollerStatus()));
      writeRainmeterVars(config.root, snap);
      return json(res, snap);
    }
    if (url.pathname === '/api/history') return json(res, stats.history(url.searchParams.get('range') || '24h'));
    if (url.pathname === '/api/status') return json(res, collector.status);
    if (url.pathname === '/api/stream') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'Access-Control-Allow-Origin': '*' });
      res.write('retry: 3000\n\n');
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }

    // Archivos estáticos de /web
    const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
    const file = path.resolve(config.webDir, rel);
    if (!file.startsWith(config.webDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404);
      return res.end('not found');
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    console.error('[http]', e);
    json(res, { error: e.message }, 500);
  }
});

server.listen(config.port, config.host, () => {
  console.log(`\n  AI Usage Widgets → http://${config.host}:${config.port}\n`);
  console.log(`  Backfill: últimos ${config.backfillDays} días · DB: ${config.dbPath}`);
});

const t0 = Date.now();
collector
  .start()
  .then(() => console.log(`[scan] carga inicial lista en ${((Date.now() - t0) / 1000).toFixed(1)}s · ${collector.status.eventsAdded} eventos`))
  .then(broadcast)
  .catch((e) => console.error('[collector]', e));

for (const id of Object.keys(pollers)) startPoller(id);
