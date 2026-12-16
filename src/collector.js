import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { readNewLines } from './tail.js';
import { parsers } from './parsers.js';

/**
 * Vigila los directorios de logs de cada fuente, procesa solo los bytes nuevos
 * y emite 'update' cuando entran tokens o cambia una cuota.
 */
export class Collector extends EventEmitter {
  constructor(store, config) {
    super();
    this.store = store;
    this.db = store.db;
    this.st = store.st;
    this.config = config;
    this.queue = new Map(); // path -> source
    this.running = false;
    this.ctx = new Map(); // path -> parser ctx
    this.status = { scanning: false, filesScanned: 0, filesTotal: 0, lastScan: null, eventsAdded: 0 };
  }

  async start() {
    await this.fullScan();
    for (const [source, def] of Object.entries(this.config.sources)) {
      for (const dir of def.dirs) this.watch(source, dir);
    }
    setInterval(() => this.fullScan().catch((e) => console.error('[scan]', e)), this.config.rescanIntervalMs).unref();
  }

  watch(source, dir) {
    if (!fs.existsSync(dir)) return;
    try {
      fs.watch(dir, { recursive: true }, (_evt, name) => {
        if (name && name.endsWith('.jsonl') && !name.endsWith('transcript_full.jsonl')) {
          this.enqueue(path.join(dir, name), source);
        }
      });
      console.log(`[watch] ${source}: ${dir}`);
    } catch (e) {
      console.warn(`[watch] no se pudo vigilar ${dir}: ${e.message} (queda el escaneo periódico)`);
    }
  }

  async listFiles(dir) {
    if (!fs.existsSync(dir)) return [];
    const names = await fs.promises.readdir(dir, { recursive: true });
    return names.filter((f) => f.endsWith('.jsonl') && !f.endsWith('transcript_full.jsonl')).map((f) => path.join(dir, f));
  }

  async fullScan() {
    if (this.status.scanning) return;
    this.status.scanning = true;
    const cutoff = Date.now() - this.config.backfillDays * 86_400_000;
    try {
      const jobs = [];
      for (const [source, def] of Object.entries(this.config.sources)) {
        for (const dir of def.dirs) for (const f of await this.listFiles(dir)) jobs.push([f, source]);
      }
      this.status.filesTotal = jobs.length;
      this.status.filesScanned = 0;
      for (const [file, source] of jobs) {
        await this.processFile(file, source, cutoff);
        this.status.filesScanned++;
      }
      this.status.lastScan = Date.now();
    } finally {
      this.status.scanning = false;
    }
  }

  enqueue(file, source) {
    this.queue.set(file, source);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.drain(), 250);
  }

  async drain() {
    if (this.running) return;
    this.running = true;
    try {
      while (this.queue.size) {
        const [file, source] = this.queue.entries().next().value;
        this.queue.delete(file);
        await this.processFile(file, source, 0);
      }
    } finally {
      this.running = false;
    }
  }

  async processFile(file, source, cutoff) {
    let stat;
    try { stat = await fs.promises.stat(file); } catch { return; }
    const row = this.st.getFile.get(file);

    // Archivo viejo nunca visto: se marca como leído sin importarlo (fuera del backfill).
    if (!row && stat.mtimeMs < cutoff) {
      this.st.putFile.run(file, stat.size, stat.size, stat.mtimeMs, null);
      return;
    }
    if (row && row.size === stat.size && row.offset === stat.size) return;

    let ctx = this.ctx.get(file);
    if (!ctx) {
      ctx = row?.meta ? JSON.parse(row.meta) : {};
      if (source === 'antigravity') {
        const m = /brain[\\/]([^\\/]+)/.exec(file);
        ctx.sessionKey ??= m ? m[1] : path.basename(file, '.jsonl');
        ctx.isCli ??= file.includes('antigravity-cli');
      } else {
        ctx.sessionKey ??= path.basename(file, '.jsonl');
      }
      this.ctx.set(file, ctx);
    }

    const parse = parsers[source];
    const minTs = Date.now() - this.config.backfillDays * 86_400_000;
    const events = [];
    let quota = null;
    let res;
    try {
      res = await readNewLines(file, row?.offset ?? 0, (line) => {
        const r = parse(line, ctx);
        if (!r) return;
        if (r.event && r.event.ts >= minTs) events.push(r.event);
        if (r.quota && (!quota || r.quota.ts >= quota.ts)) quota = r.quota;
      });
    } catch (e) {
      if (e.code !== 'ENOENT' && e.code !== 'EBUSY') console.warn(`[read] ${file}: ${e.message}`);
      return;
    }

    this.db.exec('BEGIN');
    try {
      for (const ev of events) this.store.insertEvent(ev);
      if (quota) this.saveQuota(quota);
      this.st.putFile.run(file, res.offset, res.size, res.mtime, JSON.stringify(ctx));
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }

    if (events.length || quota) {
      this.status.eventsAdded += events.length;
      this.emit('update', { source, events: events.length });
    }
  }

  saveQuota(q) {
    const cur = this.st.getQuota.get(q.source);
    if (!cur || q.ts >= cur.ts) this.st.putQuota.run(q.source, q.ts, JSON.stringify(q.data));
    for (const win of ['primary', 'secondary']) {
      const w = q.data?.[win];
      if (w && Number.isFinite(w.used_percent)) this.st.putQuotaHist.run(q.source, win, q.ts, w.used_percent);
    }
  }
}
