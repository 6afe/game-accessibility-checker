# game-accessibility-checker

**Static game accessibility checks you can run in CI.**

Accessibility problems are usually found late — after the HUD colors, subtitle
timing, and input system are already locked. This tool checks a small JSON spec of
your UI and content, in milliseconds, on every commit:

- **WCAG contrast** for text/HUD elements (AA/AAA, large-text rules)
- **Colorblind distinguishability** of critical colors (enemy vs ally, rarity
  tiers, health vs poison) under protanopia, deuteranopia, and tritanopia
  simulation, measured as perceptual ΔE distance
- **Flashing / photosensitivity risk** from a frame-luminance series, screened
  against WCAG 2.3.1 (more than 3 flashes in any 1-second window fails;
  saturated-red flashes flagged separately)
- **Subtitle reading speed** in characters per second, plus minimum duration
  and line length
- **Minimum text size**, normalized across resolutions to a 1080p reference
- **Remappable-input audit** — non-remappable or unbound actions are errors,
  binding conflicts and single-binding actions are warnings
- **RTL / mirroring readiness** for Arabic, Hebrew, and other RTL locales:
  declared support, layout mirroring, physical left/right alignments,
  translation text-expansion headroom, fixed-width text containers

Zero dependencies. Node ≥ 18. ESM + CJS. CLI with CI-friendly exit codes.

## Quick start

```bash
npx game-accessibility-checker demo                       # a deliberately flawed spec
npx game-accessibility-checker check ./a11y-spec.json     # exit 1 on errors
npx game-accessibility-checker check ./a11y-spec.json --json --fail-on warning
```

```json
{
  "resolution": { "width": 1920, "height": 1080 },
  "elements": [
    { "name": "HUD health text", "foreground": "#ffffff", "background": "#1a1a2e", "fontSizePx": 20, "bold": true },
    { "name": "Quest hint", "foreground": "#777777", "background": "#888888", "fontSizePx": 13 }
  ],
  "criticalColors": [
    { "name": "enemy", "color": "#b46432" },
    { "name": "ally", "color": "#6ebe14" },
    { "name": "objective", "color": "#1976d2" }
  ],
  "frames": { "fps": 60, "luminance": [0.2, 0.21, 0.9, 0.1] },
  "subtitles": [
    { "text": "We need to leave before the bridge collapses!", "startMs": 0, "endMs": 1400 }
  ],
  "inputMap": [
    { "name": "jump", "bindings": ["Space", "GamepadA"], "remappable": true },
    { "name": "interact", "bindings": ["E"], "remappable": false }
  ],
  "rtl": { "supported": true, "mirroring": true, "physicalAlignments": 3, "textExpansionPercent": 20 }
}
```

Every section is optional — check only what you have. Generate the spec from your
engine's UI definitions, theme files, localization export, or input map; the
`frames.luminance` series can come from captured gameplay frames (mean relative
luminance per frame).

## Library API

```js
import { analyzeSpec, contrastRatio, simulateColorblind } from 'game-accessibility-checker';
// or: const { analyzeSpec } = require('game-accessibility-checker');

const { ok, summary, findings } = analyzeSpec(spec, { failOn: 'warning' });
for (const f of findings) console.log(f.severity, f.category, f.message);
```

Individual checks are exported too: `checkContrast`, `checkColorblind`,
`checkFlashing`, `checkSubtitles`, `checkTextSize`, `checkInputMap`, `checkRtl`,
plus color primitives `parseColor`, `relativeLuminance`, `contrastRatio`,
`wcagLevel`, `simulateColorblind`, `colorDistance`.

Findings look like:

```js
{ id: 'colorblind/distinguishability', category: 'colorblind', severity: 'error',
  message: 'enemy vs ally: ΔE 0.5 under protanopia …',
  details: { type: 'protanopia', deltaE: 0.5, simulatedA: '#…', simulatedB: '#…' },
  recommendation: 'Do not encode meaning by color alone: add icons, shapes, labels, or patterns.' }
```

## Honest scope

- This is a **static checker over a spec you describe**. It does not render your
  game, read screenshots, or certify anything. If the spec drifts from the real
  UI, the results drift with it — generate the spec from source data where you can.
- Color-vision simulation uses standard approximation matrices; ΔE thresholds are
  heuristics, not guarantees. The flashing screen implements a simplified
  WCAG 2.3.1 model over the luminance series you supply — for anything
  safety-critical, measure real captured frames and follow platform guidance.
- Passing these checks is a floor, not a finish line. Nothing here replaces
  playtesting with disabled players.

## License

MIT
