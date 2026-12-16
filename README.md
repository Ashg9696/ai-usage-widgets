# AI Usage Widgets

Real-time local collector daemon, web dashboard, native Windows floating desktop widget, Rainmeter skin, and Claude Code statusline for monitoring token consumption, rate limits, and session telemetry across **Claude Code**, **OpenAI Codex**, **Cursor**, **Gemini CLI**, and **Antigravity**.

## Features
- **Zero-Cloud Privacy**: All SQLite storage (`data/usage.db`) and log polling stay 100% on `127.0.0.1`.
- **Multi-Surface Widgets**: Includes a local web dashboard (`web/`), a borderless PowerShell desktop widget (`widgets/floating-widget.ps1`), a Rainmeter skin (`rainmeter/AIUsage`), and a statusline integration for Claude Code (`src/claude-statusline.js`).
- **Modular Pollers**: Dedicated parsers under `src/pollers/` for each local AI coding tool.

## Quick Start
```powershell
npm install
powershell -ExecutionPolicy Bypass -File .\start.ps1
```
