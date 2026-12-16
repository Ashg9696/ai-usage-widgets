/**
 * Configura de forma segura las integraciones locales opcionales:
 * 1) Claude Code CLI (~/.claude/settings.json): agrega statusLine hacia src/claude-statusline.js
 * 2) Gemini CLI (~/.gemini/settings.json): activa telemetría local en ~/.gemini/telemetry.log (sin prompts)
 * Guarda copia de seguridad (.bak) antes de tocar cualquier archivo si no existe aún.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STATUSLINE_SCRIPT = path.join(ROOT, 'src', 'claude-statusline.js').replace(/\\/g, '/');

function setupClaudeStatusLine() {
  const file = path.join(os.homedir(), '.claude', 'settings.json');
  if (!fs.existsSync(file)) return { skipped: true, reason: 'no ~/.claude/settings.json' };
  const raw = fs.readFileSync(file, 'utf8');
  const bak = `${file}.ai-usage.bak`;
  if (!fs.existsSync(bak)) fs.writeFileSync(bak, raw, 'utf8');
  const cfg = JSON.parse(raw);
  cfg.statusLine = {
    type: 'command',
    command: `node "${STATUSLINE_SCRIPT}"`,
    padding: 0,
  };
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
  return { ok: true, file, backup: bak };
}

function setupGeminiTelemetry() {
  const file = path.join(os.homedir(), '.gemini', 'settings.json');
  if (!fs.existsSync(file)) return { skipped: true, reason: 'no ~/.gemini/settings.json' };
  const raw = fs.readFileSync(file, 'utf8');
  const bak = `${file}.ai-usage.bak`;
  if (!fs.existsSync(bak)) fs.writeFileSync(bak, raw, 'utf8');
  const cfg = JSON.parse(raw);
  const outfile = path.join(os.homedir(), '.gemini', 'telemetry.log').replace(/\\/g, '/');
  cfg.telemetry = {
    ...(cfg.telemetry || {}),
    enabled: true,
    target: 'local',
    outfile,
    logPrompts: false,
  };
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
  return { ok: true, file, backup: bak, outfile };
}

console.log('Claude statusLine:', setupClaudeStatusLine());
console.log('Gemini telemetry:', setupGeminiTelemetry());
