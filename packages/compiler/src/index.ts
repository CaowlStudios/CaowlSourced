/**
 * @caowlsourced/compiler — Static AST analyzer + deterministic lowering + target emitters (Phase 1).
 * Targets: React 19 + TS + Tailwind v4, Quill 2.0 Section Format, Vanilla ESM.
 */
export type OutputTarget = 'react-tailwind' | 'quill-section' | 'vanilla-esm' | 'motion-tier1';

export const COMPILER_VERSION = '0.1.0';
