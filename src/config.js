import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HOME = os.homedir();
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const config = {
  port: Number(process.env.AIU_PORT || 7420),
  host: process.env.AIU_HOST || '127.0.0.1',
  root: ROOT,
  webDir: path.join(ROOT, 'web'),
  dbPath: process.env.AIU_DB || path.join(ROOT, 'data', 'usage.db'),
  // Solo se importan archivos modificados en los últimos N días en la primera carga.
  backfillDays: Number(process.env.AIU_BACKFILL_DAYS || 5),
  rescanIntervalMs: 60_000,
  sources: {
    codex: {
      label: 'Codex (ChatGPT)',
      dirs: [path.join(HOME, '.codex', 'sessions'), path.join(HOME, '.codex', 'archived_sessions')],
    },
    claude_app: {
      label: 'Claude (Max 20x)',
      dirs: [],
      pollMs: 30_000,
    },
    claude: {
      label: 'Claude Code',
      dirs: [path.join(HOME, '.claude', 'projects')],
    },
    // Fuentes mixtas (logs locales + API de cuota):
    cursor: { label: 'Cursor', dirs: [], pollMs: 60_000 },
    antigravity: {
      label: 'Antigravity',
      dirs: [path.join(HOME, '.gemini', 'antigravity', 'brain'), path.join(HOME, '.gemini', 'antigravity-cli', 'brain')],
      pollMs: 30_000,
    },
    gemini: { label: 'Gemini CLI / Ultra', dirs: [], pollMs: 30_000 },
    grokbot: { label: 'Grok Bot', dirs: [], pollMs: 30_000 },
  },
};
