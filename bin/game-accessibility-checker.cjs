#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { analyzeSpec } = require('../src/core.cjs');

const HELP = `game-accessibility-checker — static game accessibility checks for CI

Usage:
  game-accessibility-checker check <spec.json> [--json] [--fail-on error|warning]
  game-accessibility-checker demo [--json]
  game-accessibility-checker --help

Checks: WCAG contrast, colorblind distinguishability of critical colors,
flashing/photosensitivity risk (WCAG 2.3.1), subtitle reading speed (CPS),
minimum text size, remappable-input audit, RTL/mirroring readiness.

Exit code: 0 = pass, 1 = findings at/above the fail level, 2 = usage/load error.
Static checks on a spec you describe — not certification.`;

const DEMO_SPEC = {
  resolution: { width: 1920, height: 1080 },
  elements: [
    { name: 'HUD health text', foreground: '#ffffff', background: '#1a1a2e', fontSizePx: 20, bold: true },
    { name: 'Quest hint', foreground: '#777777', background: '#888888', fontSizePx: 13 },
  ],
  criticalColors: [
    { name: 'enemy', color: '#b46432' }, { name: 'ally', color: '#6ebe14' },
    { name: 'objective', color: '#1976d2' },
  ],
  frames: { fps: 60, luminance: Array.from({ length: 60 }, (_, i) => (Math.floor(i / 4) % 2 ? 0.95 : 0.05)) },
  subtitles: [
    { text: 'We need to leave before the bridge collapses!', startMs: 0, endMs: 1400 },
    { text: 'Okay.', startMs: 2000, endMs: 4200 },
  ],
  inputMap: [
    { name: 'jump', bindings: ['Space', 'GamepadA'], remappable: true },
    { name: 'interact', bindings: ['E'], remappable: false },
  ],
  rtl: { supported: true, mirroring: true, physicalAlignments: 3, textExpansionPercent: 20 },
};

function main() {
  const argv = process.argv.slice(2);
  const json = argv.includes('--json');
  const failOnIdx = argv.indexOf('--fail-on');
  const failOn = failOnIdx >= 0 ? argv[failOnIdx + 1] : 'error';
  const positional = argv.filter((a, i) => !a.startsWith('--') && !(failOnIdx >= 0 && i === failOnIdx + 1));
  const cmd = positional[0];
  if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') { console.log(HELP); return 0; }
  if (!['error', 'warning'].includes(failOn)) { console.error('--fail-on must be error or warning'); return 2; }

  let spec, label;
  if (cmd === 'demo') { spec = DEMO_SPEC; label = 'demo spec (deliberately flawed)'; }
  else if (cmd === 'check') {
    const target = positional[1];
    if (!target) { console.error('Usage: game-accessibility-checker check <spec.json>'); return 2; }
    try { spec = JSON.parse(fs.readFileSync(path.resolve(target), 'utf8')); }
    catch (err) { console.error(`Could not read ${target}: ${err.message}`); return 2; }
    label = target;
  } else { console.error(`Unknown command "${cmd}"\n\n${HELP}`); return 2; }

  const result = analyzeSpec(spec, { failOn });
  if (json) console.log(JSON.stringify({ label, ...result }, null, 2));
  else {
    console.log(`${label}: ${result.summary.error} error(s), ${result.summary.warning} warning(s), ${result.summary.pass} pass`);
    const icon = { error: '✗', warning: '!', pass: '✓' };
    for (const f of result.findings) {
      console.log(`  ${icon[f.severity]} [${f.category}] ${f.message}`);
      if (f.recommendation && f.severity !== 'pass') console.log(`      → ${f.recommendation}`);
    }
    console.log(result.ok ? 'PASS' : 'FAIL');
  }
  return result.ok ? 0 : 1;
}

process.exitCode = main();
