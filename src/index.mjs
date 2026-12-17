import core from './core.cjs';
export default core;
export const {
  parseColor,
  toHex,
  relativeLuminance,
  contrastRatio,
  wcagLevel,
  simulateColorblind,
  colorDistance,
  checkContrast,
  checkColorblind,
  checkFlashing,
  checkSubtitles,
  checkTextSize,
  checkInputMap,
  checkRtl,
  analyzeSpec
} = core;
