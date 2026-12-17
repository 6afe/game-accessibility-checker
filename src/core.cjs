'use strict';
/**
 * game-accessibility-checker — static accessibility checks for games, in CI.
 * Zero dependencies. Core is plain CommonJS; the ESM entry re-exports it.
 * Honest scope: this checks a spec you describe. It is not certification,
 * not a substitute for playtesting with disabled players.
 */

const NAMED = { black:'#000000', white:'#ffffff', red:'#ff0000', green:'#008000',
  blue:'#0000ff', yellow:'#ffff00', cyan:'#00ffff', magenta:'#ff00ff',
  gray:'#808080', grey:'#808080', orange:'#ffa500', purple:'#800080' };

/** Parse #rgb, #rrggbb, #rrggbbaa, rgb(r,g,b), a small named set, or {r,g,b}. -> {r,g,b} 0-255 */
function parseColor(input) {
  if (input && typeof input === 'object' && 'r' in input) {
    const { r, g, b } = input;
    if ([r, g, b].every((v) => Number.isFinite(v))) return { r: clamp255(r), g: clamp255(g), b: clamp255(b) };
    throw new TypeError(`Invalid color object: ${JSON.stringify(input)}`);
  }
  let s = String(input).trim().toLowerCase();
  if (NAMED[s]) s = NAMED[s];
  const rgb = s.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/);
  if (rgb) return { r: clamp255(+rgb[1]), g: clamp255(+rgb[2]), b: clamp255(+rgb[3]) };
  const hex = s.replace(/^#/, '');
  if (/^[0-9a-f]{3}$/.test(hex)) return { r: parseInt(hex[0] + hex[0], 16), g: parseInt(hex[1] + hex[1], 16), b: parseInt(hex[2] + hex[2], 16) };
  if (/^[0-9a-f]{6}([0-9a-f]{2})?$/.test(hex)) return { r: parseInt(hex.slice(0, 2), 16), g: parseInt(hex.slice(2, 4), 16), b: parseInt(hex.slice(4, 6), 16) };
  throw new TypeError(`Unrecognized color: ${input}`);
}
const clamp255 = (v) => Math.max(0, Math.min(255, Math.round(v)));
const toHex = ({ r, g, b }) => '#' + [r, g, b].map((v) => clamp255(v).toString(16).padStart(2, '0')).join('');

/** WCAG 2.x relative luminance (0..1). */
function relativeLuminance(color) {
  const { r, g, b } = parseColor(color);
  const f = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
/** WCAG contrast ratio, 1..21. */
function contrastRatio(a, b) {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
function wcagLevel(ratio, { largeText = false } = {}) {
  if (ratio >= (largeText ? 4.5 : 7)) return 'AAA';
  if (ratio >= (largeText ? 3 : 4.5)) return 'AA';
  return 'fail';
}

// Simulation matrices (Viénot/Brettel-style approximations, applied in sRGB space).
const CVD_MATRICES = {
  protanopia:   [0.567, 0.433, 0,     0.558, 0.442, 0,     0, 0.242, 0.758],
  deuteranopia: [0.625, 0.375, 0,     0.7,   0.3,   0,     0, 0.3,   0.7],
  tritanopia:   [0.95,  0.05,  0,     0,     0.433, 0.567, 0, 0.475, 0.525],
};
const CVD_ALIASES = { protan: 'protanopia', deutan: 'deuteranopia', tritan: 'tritanopia' };
/** Simulate how a color looks with protanopia / deuteranopia / tritanopia. Returns hex. */
function simulateColorblind(color, type = 'deuteranopia') {
  const m = CVD_MATRICES[CVD_ALIASES[type] || type];
  if (!m) throw new TypeError(`Unknown color-vision type "${type}". Use protanopia, deuteranopia, or tritanopia.`);
  const { r, g, b } = parseColor(color);
  return toHex({
    r: m[0] * r + m[1] * g + m[2] * b,
    g: m[3] * r + m[4] * g + m[5] * b,
    b: m[6] * r + m[7] * g + m[8] * b,
  });
}
function rgbToLab({ r, g, b }) {
  const f = (v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  const [R, G, B] = [f(r), f(g), f(b)];
  let x = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
  let y = (R * 0.2126 + G * 0.7152 + B * 0.0722) / 1.0;
  let z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const t = (v) => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116);
  [x, y, z] = [t(x), t(y), t(z)];
  return { l: 116 * y - 16, a: 500 * (x - y), b: 200 * (y - z) };
}
/** Perceptual color distance (CIE76 ΔE). ~2.3 is just-noticeable; <10 reads as "similar". */
function colorDistance(a, b) {
  const la = rgbToLab(parseColor(a)), lb = rgbToLab(parseColor(b));
  return Math.sqrt((la.l - lb.l) ** 2 + (la.a - lb.a) ** 2 + (la.b - lb.b) ** 2);
}

const finding = (id, category, severity, message, extra = {}) =>
  ({ id, category, severity, message, ...extra });

/** elements: [{name, foreground, background, fontSizePx?, bold?, largeText?}] */
function checkContrast(elements = [], opts = {}) {
  const out = [];
  for (const el of elements) {
    if (!el.foreground || !el.background) continue;
    let ratio;
    try { ratio = contrastRatio(el.foreground, el.background); }
    catch (e) { out.push(finding('contrast/parse', 'contrast', 'error', `${el.name || 'element'}: ${e.message}`)); continue; }
    const large = el.largeText ?? ((el.fontSizePx ?? 16) >= 24 || ((el.fontSizePx ?? 16) >= 18.66 && el.bold));
    const required = large ? (opts.largeRatio ?? 3) : (opts.ratio ?? 4.5);
    const name = el.name || `${el.foreground} on ${el.background}`;
    if (ratio < required) {
      out.push(finding('contrast/aa', 'contrast', 'error',
        `${name}: contrast ${ratio.toFixed(2)}:1 is below WCAG AA ${required}:1${large ? ' (large text)' : ''}`,
        { details: { ratio: +ratio.toFixed(2), required, foreground: el.foreground, background: el.background },
          recommendation: 'Darken/lighten one side, or add an outline/scrim behind HUD text over gameplay.' }));
    } else if (ratio < (large ? 4.5 : 7)) {
      out.push(finding('contrast/aaa', 'contrast', 'warning',
        `${name}: contrast ${ratio.toFixed(2)}:1 passes AA but not AAA (${large ? 4.5 : 7}:1)`,
        { details: { ratio: +ratio.toFixed(2) } }));
    } else {
      out.push(finding('contrast/ok', 'contrast', 'pass', `${name}: contrast ${ratio.toFixed(2)}:1 (AAA)`,
        { details: { ratio: +ratio.toFixed(2) } }));
    }
  }
  return out;
}

/**
 * Critical colors must stay distinguishable under color-vision deficiency —
 * e.g. enemy red vs ally green, rarity tiers, health vs poison.
 * pairs: [{name, a, b}] or colors: [{name, color}] (all pairs compared).
 */
function checkColorblind(spec = {}, opts = {}) {
  const minDelta = opts.minDelta ?? 12;
  const types = opts.types || ['protanopia', 'deuteranopia', 'tritanopia'];
  let pairs = spec.pairs || spec.criticalPairs || [];
  const colors = spec.colors || spec.criticalColors || [];
  if (!pairs.length && colors.length > 1) {
    for (let i = 0; i < colors.length; i++) for (let j = i + 1; j < colors.length; j++) {
      pairs.push({ name: `${colors[i].name || colors[i].color} vs ${colors[j].name || colors[j].color}`,
        a: colors[i].color || colors[i], b: colors[j].color || colors[j] });
    }
  }
  const out = [];
  for (const pair of pairs) {
    for (const type of types) {
      let delta, sa, sb;
      try {
        sa = simulateColorblind(pair.a, type); sb = simulateColorblind(pair.b, type);
        delta = colorDistance(sa, sb);
      } catch (e) { out.push(finding('colorblind/parse', 'colorblind', 'error', `${pair.name}: ${e.message}`)); continue; }
      if (delta < minDelta) {
        out.push(finding('colorblind/distinguishability', 'colorblind', delta < minDelta / 2 ? 'error' : 'warning',
          `${pair.name}: ΔE ${delta.toFixed(1)} under ${type} (simulated ${sa} vs ${sb}) — below ${minDelta}`,
          { details: { type, deltaE: +delta.toFixed(1), simulatedA: sa, simulatedB: sb },
            recommendation: 'Do not encode meaning by color alone: add icons, shapes, labels, or patterns.' }));
      } else {
        out.push(finding('colorblind/ok', 'colorblind', 'pass',
          `${pair.name}: ΔE ${delta.toFixed(1)} under ${type}`, { details: { type, deltaE: +delta.toFixed(1) } }));
      }
    }
  }
  return out;
}

/**
 * Photosensitivity screen (WCAG 2.3.1, simplified): a flash is a pair of
 * opposing luminance changes of >= 0.10 where the darker frame is < 0.80.
 * More than 3 flashes in any 1-second window fails. Saturated-red flashes
 * are flagged at a lower bar. frames: [0.2, 0.9, ...] (assumes fps) or
 * [{luminance, timeMs|timestampMs, red?, areaFraction?}].
 * This is a static approximation from the series you supply — measure real
 * captured frames for anything safety-critical.
 */
function checkFlashing(frames = [], opts = {}) {
  const fps = opts.fps ?? 60;
  const series = frames.map((f, i) => typeof f === 'number'
    ? { luminance: f, timeMs: (i * 1000) / fps }
    : { luminance: f.luminance ?? f.luma ?? 0, timeMs: f.timeMs ?? f.timestampMs ?? (i * 1000) / fps,
        red: Boolean(f.red ?? f.saturatedRed), areaFraction: f.areaFraction });
  const out = [];
  if (series.length < 3) return out;
  const flashTimes = [], redFlashTimes = [];
  let pendingDirection = 0, pendingTime = 0, pendingRed = false;
  for (let i = 1; i < series.length; i++) {
    const prev = series[i - 1], cur = series[i];
    const delta = cur.luminance - prev.luminance;
    const darker = Math.min(prev.luminance, cur.luminance);
    const isStep = Math.abs(delta) >= 0.10 && darker < 0.80;
    if (!isStep) continue;
    const dir = Math.sign(delta);
    if (pendingDirection && dir === -pendingDirection) {
      flashTimes.push(cur.timeMs);
      if (pendingRed || cur.red || prev.red) redFlashTimes.push(cur.timeMs);
      pendingDirection = 0; pendingRed = false;
    } else {
      pendingDirection = dir; pendingTime = cur.timeMs; pendingRed = Boolean(cur.red || prev.red);
    }
  }
  const maxInWindow = (times) => {
    let max = 0;
    for (let i = 0; i < times.length; i++) {
      let n = 0;
      for (let j = i; j < times.length && times[j] - times[i] < 1000; j++) n++;
      max = Math.max(max, n);
    }
    return max;
  };
  const worst = maxInWindow(flashTimes), worstRed = maxInWindow(redFlashTimes);
  const largeArea = series.some((f) => (f.areaFraction ?? 0) > 0.25);
  if (worst > 3) {
    out.push(finding('flashing/wcag-2.3.1', 'flashing', 'error',
      `${worst} flashes within 1 second (WCAG 2.3.1 allows at most 3)${largeArea ? ' over >25% of the screen' : ''}`,
      { details: { flashesPerSecond: worst, totalFlashes: flashTimes.length },
        recommendation: 'Reduce strobe frequency/amplitude, or add a photosensitivity warning and a reduce-flashing setting.' }));
  } else if (worst === 3) {
    out.push(finding('flashing/near-limit', 'flashing', 'warning',
      'Exactly 3 flashes in 1 second — at the WCAG 2.3.1 limit; small changes could exceed it',
      { details: { flashesPerSecond: worst } }));
  } else {
    out.push(finding('flashing/ok', 'flashing', 'pass',
      `At most ${worst} flash(es) in any 1-second window`, { details: { flashesPerSecond: worst } }));
  }
  if (worstRed > 3) {
    out.push(finding('flashing/saturated-red', 'flashing', 'error',
      `${worstRed} saturated-red flashes within 1 second`, { details: { redFlashesPerSecond: worstRed } }));
  }
  return out;
}

/** subtitles: [{text, startMs, endMs} | {text, durationMs}] — reading speed in chars/sec. */
function checkSubtitles(subtitles = [], opts = {}) {
  const warnCps = opts.warnCps ?? 17, maxCps = opts.maxCps ?? 21;
  const maxLine = opts.maxLineLength ?? 42, minDurationMs = opts.minDurationMs ?? 1000;
  const out = [];
  subtitles.forEach((sub, i) => {
    const text = String(sub.text ?? '');
    const durationMs = sub.durationMs ?? ((sub.endMs ?? 0) - (sub.startMs ?? 0));
    const label = `subtitle[${i}] "${text.slice(0, 32)}${text.length > 32 ? '…' : ''}"`;
    if (!text.trim()) { out.push(finding('subtitles/empty', 'subtitles', 'warning', `${label} is empty`)); return; }
    if (!(durationMs > 0)) { out.push(finding('subtitles/duration', 'subtitles', 'error', `${label} has no positive duration`)); return; }
    const cps = text.length / (durationMs / 1000);
    if (cps > maxCps) out.push(finding('subtitles/cps', 'subtitles', 'error',
      `${label}: ${cps.toFixed(1)} chars/sec exceeds ${maxCps} — too fast to read`,
      { details: { cps: +cps.toFixed(1), durationMs }, recommendation: 'Split the line or hold it longer.' }));
    else if (cps > warnCps) out.push(finding('subtitles/cps', 'subtitles', 'warning',
      `${label}: ${cps.toFixed(1)} chars/sec is above the comfortable ${warnCps}`, { details: { cps: +cps.toFixed(1) } }));
    else out.push(finding('subtitles/ok', 'subtitles', 'pass', `${label}: ${cps.toFixed(1)} chars/sec`, { details: { cps: +cps.toFixed(1) } }));
    if (durationMs < minDurationMs) out.push(finding('subtitles/min-duration', 'subtitles', 'warning',
      `${label} shows for only ${durationMs}ms (< ${minDurationMs}ms)`));
    for (const line of text.split('\n')) {
      if (line.length > maxLine) out.push(finding('subtitles/line-length', 'subtitles', 'warning',
        `${label} has a ${line.length}-char line (> ${maxLine})`));
    }
  });
  return out;
}

/** Minimum readable text size, normalized to a 1080p reference height. */
function checkTextSize(elements = [], spec = {}, opts = {}) {
  const height = spec.resolution?.height ?? spec.height ?? 1080;
  const minScaled = opts.minScaledPx ?? 16, warnScaled = opts.warnScaledPx ?? 20;
  const out = [];
  for (const el of elements) {
    const size = el.fontSizePx ?? el.sizePx;
    if (!Number.isFinite(size)) continue;
    const scaled = (size * 1080) / height;
    const name = el.name || 'text';
    if (scaled < minScaled) out.push(finding('text-size/minimum', 'text-size', 'error',
      `${name}: ${size}px at ${height}p scales to ${scaled.toFixed(1)}px @1080p — below ${minScaled}px minimum`,
      { details: { fontSizePx: size, scaledPx: +scaled.toFixed(1), resolutionHeight: height },
        recommendation: 'Increase base size and offer a UI/text scale setting (100–200%).' }));
    else if (scaled < warnScaled) out.push(finding('text-size/small', 'text-size', 'warning',
      `${name}: ${scaled.toFixed(1)}px @1080p is small for body text`, { details: { scaledPx: +scaled.toFixed(1) } }));
    else out.push(finding('text-size/ok', 'text-size', 'pass', `${name}: ${scaled.toFixed(1)}px @1080p`));
  }
  return out;
}

/**
 * Remappable-input audit. inputMap: [{name, bindings:['Space','GamepadA'],
 * remappable:true, required:true}] or { jump: {bindings:[...], remappable} }.
 */
function checkInputMap(inputMap, opts = {}) {
  const actions = Array.isArray(inputMap) ? inputMap
    : Object.entries(inputMap || {}).map(([name, v]) => ({ name, ...(Array.isArray(v) ? { bindings: v } : v) }));
  const out = [];
  const bindingOwners = new Map();
  for (const action of actions) {
    const bindings = action.bindings || (action.binding ? [action.binding] : []);
    const required = action.required !== false;
    if (required && bindings.length === 0) {
      out.push(finding('input/unbound', 'input', 'error', `Action "${action.name}" has no binding`));
    }
    if (required && action.remappable === false) {
      out.push(finding('input/not-remappable', 'input', 'error',
        `Action "${action.name}" cannot be remapped`,
        { recommendation: 'Allow rebinding every gameplay action, including mouse/gamepad.' }));
    } else if (action.remappable === undefined && required) {
      out.push(finding('input/remappable-unknown', 'input', 'warning',
        `Action "${action.name}" does not declare whether it is remappable`));
    } else if (required) {
      out.push(finding('input/ok', 'input', 'pass', `Action "${action.name}" is remappable (${bindings.join(', ') || 'unbound'})`));
    }
    if (required && bindings.length === 1 && !opts.allowSingleBinding) {
      out.push(finding('input/single-binding', 'input', 'warning',
        `Action "${action.name}" has a single binding (${bindings[0]}) and no alternative`));
    }
    for (const b of bindings) {
      if (!bindingOwners.has(b)) bindingOwners.set(b, []);
      bindingOwners.get(b).push(action.name);
    }
  }
  for (const [binding, owners] of bindingOwners) {
    if (owners.length > 1) out.push(finding('input/conflict', 'input', 'warning',
      `Binding "${binding}" is shared by: ${owners.join(', ')} — intentional context actions, or a conflict?`,
      { details: { binding, owners } }));
  }
  return out;
}

/**
 * RTL / mirroring readiness for Arabic/Hebrew/etc.
 * spec.rtl or spec.i18n: { supported, mirroring, physicalAlignments: n|[...],
 *   textExpansionPercent, fixedWidthText: bool, directionalIconsMirrored }
 */
function checkRtl(spec = {}) {
  const rtl = spec.rtl || spec.i18n || {};
  const out = [];
  if (rtl.supported === false || rtl.rtlSupported === false) {
    out.push(finding('rtl/unsupported', 'rtl', 'error', 'RTL languages are declared unsupported',
      { recommendation: 'Support RTL layout mirroring before shipping Arabic/Hebrew locales.' }));
    return out;
  }
  if (rtl.supported === undefined && rtl.rtlSupported === undefined) {
    out.push(finding('rtl/undeclared', 'rtl', 'warning', 'Spec does not declare RTL support either way'));
  } else {
    out.push(finding('rtl/supported', 'rtl', 'pass', 'RTL support declared'));
  }
  if (rtl.mirroring === false) out.push(finding('rtl/no-mirroring', 'rtl', 'error',
    'Layout does not mirror for RTL (menus/HUD stay LTR)'));
  const physical = Array.isArray(rtl.physicalAlignments) ? rtl.physicalAlignments.length : rtl.physicalAlignments;
  if (physical > 0) out.push(finding('rtl/physical-alignment', 'rtl', 'warning',
    `${physical} physical left/right alignment(s) — prefer logical start/end so mirroring works`,
    { details: { count: physical } }));
  if (rtl.textExpansionPercent !== undefined && rtl.textExpansionPercent < 30) {
    out.push(finding('rtl/text-expansion', 'rtl', 'warning',
      `Text containers allow only ${rtl.textExpansionPercent}% expansion (< 30% recommended for translation)`));
  }
  if (rtl.fixedWidthText) out.push(finding('rtl/fixed-width', 'rtl', 'warning',
    'Fixed-width text containers will clip translated/RTL strings'));
  if (rtl.directionalIconsMirrored === false) out.push(finding('rtl/icons', 'rtl', 'warning',
    'Directional icons (arrows, progress) are not mirrored in RTL'));
  return out;
}

/**
 * Analyze a full UI spec. Every section is optional:
 * { resolution:{width,height}, elements:[{name,foreground,background,fontSizePx,bold}],
 *   criticalColors:[{name,color}] | criticalPairs:[{name,a,b}],
 *   frames:[luminance...] | {fps, luminance:[...]},
 *   subtitles:[{text,startMs,endMs}], inputMap:[...]|{...}, rtl:{...} }
 * Returns { ok, summary:{pass,warning,error,total}, findings }.
 * ok = no errors (pass { failOn:'warning' } to also fail on warnings).
 */
function analyzeSpec(spec = {}, opts = {}) {
  const findings = [];
  const elements = spec.elements || spec.ui || spec.textElements || [];
  findings.push(...checkContrast(elements, opts.contrast));
  findings.push(...checkTextSize(elements, spec, opts.textSize));
  if (spec.criticalColors || spec.criticalPairs || spec.palette) {
    findings.push(...checkColorblind(
      { colors: spec.criticalColors || spec.palette, pairs: spec.criticalPairs }, opts.colorblind));
  }
  const frames = Array.isArray(spec.frames) ? spec.frames : spec.frames?.luminance || spec.luminanceSeries;
  if (frames) findings.push(...checkFlashing(frames, { fps: spec.frames?.fps ?? spec.fps, ...(opts.flashing || {}) }));
  if (spec.subtitles) findings.push(...checkSubtitles(spec.subtitles, opts.subtitles));
  if (spec.inputMap || spec.inputs) findings.push(...checkInputMap(spec.inputMap || spec.inputs, opts.input));
  if (spec.rtl || spec.i18n) findings.push(...checkRtl(spec));
  const summary = { pass: 0, warning: 0, error: 0, total: findings.length };
  for (const f of findings) summary[f.severity === 'pass' ? 'pass' : f.severity]++;
  const ok = summary.error === 0 && (opts.failOn !== 'warning' || summary.warning === 0);
  return { ok, summary, findings };
}

module.exports = {
  parseColor, toHex, relativeLuminance, contrastRatio, wcagLevel,
  simulateColorblind, colorDistance, checkContrast, checkColorblind,
  checkFlashing, checkSubtitles, checkTextSize, checkInputMap, checkRtl, analyzeSpec,
};
