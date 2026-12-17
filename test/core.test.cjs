'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const lib = require('../src/index.cjs');
const { parseColor, contrastRatio, relativeLuminance, wcagLevel, simulateColorblind,
  colorDistance, checkContrast, checkColorblind, checkFlashing, checkSubtitles,
  checkTextSize, checkInputMap, checkRtl, analyzeSpec } = lib;

test('parseColor: hex forms, rgb(), named, object; rejects junk', () => {
  assert.deepEqual(parseColor('#f00'), { r: 255, g: 0, b: 0 });
  assert.deepEqual(parseColor('#1976d2'), { r: 25, g: 118, b: 210 });
  assert.deepEqual(parseColor('rgb(1, 2, 3)'), { r: 1, g: 2, b: 3 });
  assert.deepEqual(parseColor('white'), { r: 255, g: 255, b: 255 });
  assert.throws(() => parseColor('banana'), /Unrecognized/);
});
test('contrast: black/white is 21, identical colors are 1', () => {
  assert.ok(Math.abs(contrastRatio('#000', '#fff') - 21) < 0.01);
  assert.equal(contrastRatio('#123456', '#123456'), 1);
  assert.equal(relativeLuminance('#ffffff'), 1);
  assert.equal(relativeLuminance('#000000'), 0);
});
test('wcagLevel thresholds, large text relaxes', () => {
  assert.equal(wcagLevel(7), 'AAA'); assert.equal(wcagLevel(4.5), 'AA');
  assert.equal(wcagLevel(3), 'fail'); assert.equal(wcagLevel(3, { largeText: true }), 'AA');
});
test('checkContrast flags low contrast as error, AA-not-AAA as warning', () => {
  const [bad] = checkContrast([{ name: 'hint', foreground: '#777', background: '#888', fontSizePx: 14 }]);
  assert.equal(bad.severity, 'error');
  const [warn] = checkContrast([{ name: 'body', foreground: '#767676', background: '#fff', fontSizePx: 16 }]);
  assert.equal(warn.severity, 'warning');
  const [ok] = checkContrast([{ name: 'title', foreground: '#000', background: '#fff', fontSizePx: 32 }]);
  assert.equal(ok.severity, 'pass');
});
test('simulateColorblind returns hex and differs per type', () => {
  for (const t of ['protanopia', 'deuteranopia', 'tritanopia', 'protan', 'deutan', 'tritan']) {
    assert.match(simulateColorblind('#d32f2f', t), /^#[0-9a-f]{6}$/);
  }
  assert.notEqual(simulateColorblind('#d32f2f', 'protanopia'), simulateColorblind('#d32f2f', 'tritanopia'));
  assert.throws(() => simulateColorblind('#fff', 'nope'), /Unknown/);
});
test('colorDistance: 0 for same, large for black/white', () => {
  assert.equal(colorDistance('#abc', '#abc'), 0);
  assert.ok(colorDistance('#000', '#fff') > 90);
});
test('checkColorblind: burnt-orange vs green collapses under protanopia', () => {
  const findings = checkColorblind({ pairs: [{ name: 'enemy vs ally', a: '#b46432', b: '#6ebe14' }] });
  assert.ok(findings.some((f) => f.details.type === 'protanopia' && f.severity === 'error'),
    JSON.stringify(findings));
});
test('checkColorblind: blue vs red stays distinguishable; palette expands to pairs', () => {
  const findings = checkColorblind({ colors: [
    { name: 'enemy', color: '#d32f2f' }, { name: 'objective', color: '#1565c0' }] });
  assert.ok(findings.every((f) => f.severity === 'pass'), JSON.stringify(findings));
});
test('checkFlashing: strobe fails WCAG 2.3.1, gentle fade passes', () => {
  const strobe = Array.from({ length: 120 }, (_, i) => (Math.floor(i / 3) % 2 ? 0.95 : 0.05));
  assert.equal(checkFlashing(strobe, { fps: 60 })[0].severity, 'error');
  const gentle = Array.from({ length: 120 }, (_, i) => 0.4 + 0.05 * Math.sin(i / 10));
  assert.equal(checkFlashing(gentle, { fps: 60 })[0].severity, 'pass');
});
test('checkFlashing: timestamped frames and saturated red', () => {
  const frames = Array.from({ length: 40 }, (_, i) => ({
    luminance: i % 2 ? 0.9 : 0.1, timeMs: i * 50, red: true }));
  const findings = checkFlashing(frames);
  assert.ok(findings.some((f) => f.id === 'flashing/saturated-red'));
});
test('checkFlashing: small luminance steps are not flashes', () => {
  const frames = Array.from({ length: 120 }, (_, i) => (i % 2 ? 0.55 : 0.5));
  assert.equal(checkFlashing(frames)[0].severity, 'pass');
});
test('checkSubtitles: CPS error/warning/pass, min duration, line length', () => {
  const fast = checkSubtitles([{ text: 'x'.repeat(60), startMs: 0, endMs: 1000 }]);
  assert.ok(fast.some((f) => f.id === 'subtitles/cps' && f.severity === 'error'));
  const ok = checkSubtitles([{ text: 'Hello there.', durationMs: 2000 }]);
  assert.equal(ok[0].severity, 'pass');
  const short = checkSubtitles([{ text: 'Hi', durationMs: 300 }]);
  assert.ok(short.some((f) => f.id === 'subtitles/min-duration'));
  const long = checkSubtitles([{ text: 'y'.repeat(50), durationMs: 5000 }]);
  assert.ok(long.some((f) => f.id === 'subtitles/line-length'));
});
test('checkTextSize scales to 1080p reference', () => {
  const spec = { resolution: { width: 3840, height: 2160 } };
  assert.equal(checkTextSize([{ name: 'a', fontSizePx: 24 }], spec)[0].severity, 'error'); // 12px @1080p
  assert.equal(checkTextSize([{ name: 'a', fontSizePx: 48 }], spec)[0].severity, 'pass');
  assert.equal(checkTextSize([{ name: 'a', fontSizePx: 18 }], { resolution: { height: 1080 } })[0].severity, 'warning');
});
test('checkInputMap: non-remappable and unbound are errors, conflicts warned', () => {
  const findings = checkInputMap([
    { name: 'jump', bindings: ['Space', 'GamepadA'], remappable: true },
    { name: 'interact', bindings: ['E'], remappable: false },
    { name: 'dash', bindings: ['Space'], remappable: true },
    { name: 'taunt', bindings: [], remappable: true },
  ]);
  assert.ok(findings.some((f) => f.id === 'input/not-remappable' && f.severity === 'error'));
  assert.ok(findings.some((f) => f.id === 'input/unbound'));
  assert.ok(findings.some((f) => f.id === 'input/conflict'));
  assert.ok(findings.some((f) => f.id === 'input/single-binding'));
});
test('checkInputMap accepts object form', () => {
  const findings = checkInputMap({ jump: { bindings: ['Space', 'W'], remappable: true } });
  assert.equal(findings[0].severity, 'pass');
});
test('checkRtl: unsupported, no mirroring, physical alignment, expansion', () => {
  assert.equal(checkRtl({ rtl: { supported: false } })[0].severity, 'error');
  const f = checkRtl({ rtl: { supported: true, mirroring: false, physicalAlignments: 4, textExpansionPercent: 10 } });
  assert.ok(f.some((x) => x.id === 'rtl/no-mirroring' && x.severity === 'error'));
  assert.ok(f.some((x) => x.id === 'rtl/physical-alignment'));
  assert.ok(f.some((x) => x.id === 'rtl/text-expansion'));
  assert.equal(checkRtl({})[0].id, 'rtl/undeclared');
});
test('analyzeSpec aggregates and ok reflects errors', () => {
  const good = analyzeSpec({
    resolution: { height: 1080 },
    elements: [{ name: 'body', foreground: '#fff', background: '#111', fontSizePx: 22 }],
    subtitles: [{ text: 'Hello.', durationMs: 2000 }],
    inputMap: [{ name: 'jump', bindings: ['Space', 'GamepadA'], remappable: true }],
    rtl: { supported: true, mirroring: true, physicalAlignments: 0, textExpansionPercent: 40 },
  });
  assert.equal(good.ok, true, JSON.stringify(good.findings));
  assert.equal(good.summary.total, good.findings.length);
  const bad = analyzeSpec({ elements: [{ name: 'x', foreground: '#777', background: '#888', fontSizePx: 12 }] });
  assert.equal(bad.ok, false);
  assert.ok(bad.summary.error >= 2);
});
test('analyzeSpec failOn warning', () => {
  const spec = { elements: [{ name: 'body', foreground: '#767676', background: '#fff', fontSizePx: 22 }] };
  assert.equal(analyzeSpec(spec).ok, true);
  assert.equal(analyzeSpec(spec, { failOn: 'warning' }).ok, false);
});
test('analyzeSpec empty spec is a clean pass with no findings', () => {
  assert.deepEqual(analyzeSpec({}), { ok: true, summary: { pass: 0, warning: 0, error: 0, total: 0 }, findings: [] });
});
test('ESM entry exposes the same API', async () => {
  const esm = await import('../src/index.mjs');
  assert.equal(typeof esm.analyzeSpec, 'function');
  assert.equal(esm.default.contrastRatio, contrastRatio);
});
