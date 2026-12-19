/**
 * @caowlsourced/compiler — Hybrid GSAP → Open-Source Component Converter.
 */
import { analyzeGsapSource, type ComponentAnalysis } from './analyzer.js';
import {
  emitMotionTier1,
  emitQuillSection,
  emitReactTailwind,
  emitVanillaEsm,
  type EmittedArtifact,
  type OutputTarget,
} from './emitters.js';
import { lowerGsapToOpenMotion } from './lower.js';

export * from './analyzer.js';
export * from './lower.js';
export * from './emitters.js';

export interface ConvertInput {
  id: string;
  title?: string;
  html: string;
  css: string;
  js: string;
}

export interface ConvertOptions {
  target?: OutputTarget;
}

export interface ConvertResult {
  analysis: ComponentAnalysis;
  artifact: EmittedArtifact;
}

export function convertComponent(input: ConvertInput, options: ConvertOptions = {}): ConvertResult {
  const target: OutputTarget = options.target ?? 'react-tailwind';
  const analysis = analyzeGsapSource(input.js, input.html);
  const lowered = lowerGsapToOpenMotion(input.js, { unwrapDomReady: true });

  const emitterInput = {
    id: input.id,
    title: input.title,
    html: input.html,
    css: input.css,
    lowered,
    analysis,
    rawJs: input.js,
  };

  let artifact: EmittedArtifact;
  switch (target) {
    case 'quill-section':
      artifact = emitQuillSection(emitterInput);
      break;
    case 'vanilla-esm':
      artifact = emitVanillaEsm(emitterInput);
      break;
    case 'motion-tier1':
      artifact = emitMotionTier1(emitterInput);
      break;
    case 'react-tailwind':
    default:
      artifact = emitReactTailwind(emitterInput);
      break;
  }

  return { analysis, artifact };
}

export const COMPILER_VERSION = '0.1.0';
