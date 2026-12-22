// @certificados/page-planner
// Pure page planning for the PDF split tool (docs/ferramentas-pdf/design.md
// §5 and §8). No PDF library here: the browser preview and the API share
// this code, so what the screen shows is exactly what the API produces.

export * from './types.js';
export { compactPages, parseRanges, rangeToPages, resolvePageRef } from './pages.js';
export { planSplit, resolveRoles, rolesToRules, rulesForPreset } from './plan.js';
export { DETECTORS, detectCertisignTail, hasDetections, normalizeForSearch, resolveDetections } from './detect.js';
export type { Detection } from './detect.js';
export { baseNameOf, dedupeNames, nameFiles, sanitizeFileName, singleOutputName } from './naming.js';
export type { NamedFile, NamingOptions, Recognized } from './naming.js';
export { BUILTIN_PRESETS, DEFAULT_SPLIT_CONFIG, certisignPreset, parseSplitConfig } from './config.js';
export type { BuiltinPreset } from './config.js';
export { buildTemplateRegex, extractNameCourse, templateRecognizer } from './recognize.js';
