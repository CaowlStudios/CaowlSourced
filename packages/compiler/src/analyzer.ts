/**
 * Static feature & plugin analyzer for GSAP components (@caowlsourced/compiler).
 */

export type ComplexityTier = 'T1' | 'T2' | 'T3';

export interface ComponentAnalysis {
  plugins: string[];
  coreApis: string[];
  utilsApis: string[];
  tier: ComplexityTier;
  usesCustomEase: boolean;
  usesScrollTrigger: boolean;
  usesSplitText: boolean;
  usesFlip: boolean;
  usesDraggable: boolean;
  usesObserver: boolean;
  externalLibs: string[];
  hasFromCall: boolean;
  hasDomContentLoaded: boolean;
}

const KNOWN_PLUGINS = [
  'ScrollTrigger',
  'CustomEase',
  'CustomBounce',
  'CustomWiggle',
  'SplitText',
  'Flip',
  'Draggable',
  'InertiaPlugin',
  'Observer',
  'TextPlugin',
  'ScrambleTextPlugin',
  'DrawSVGPlugin',
  'MorphSVGPlugin',
  'MotionPathPlugin',
  'Physics2DPlugin',
  'PhysicsPropsPlugin',
  'ScrollToPlugin',
  'ExpoScaleEase',
  'RoughEase',
  'SlowMo',
];

const EXTERNAL_LIB_CHECKS: Array<[string, RegExp]> = [
  ['Lenis', /\bLenis\b/],
  ['Barba', /\bbarba\b/i],
  ['Swiper', /\bSwiper\b/],
  ['Three.js', /\bTHREE\b/],
  ['Matter.js', /\bMatter\b/],
  ['Lottie', /\blottie\b/i],
];

export function analyzeGsapSource(js: string, html = ''): ComponentAnalysis {
  const plugins: string[] = [];
  for (const p of KNOWN_PLUGINS) {
    if (new RegExp(`\\b${p}\\b`).test(js)) plugins.push(p);
  }

  const coreApiSet = new Set<string>();
  for (const m of js.matchAll(/\bgsap\.([a-zA-Z0-9_]+)/g)) {
    if (m[1]) coreApiSet.add(m[1]);
  }
  const utilsApiSet = new Set<string>();
  for (const m of js.matchAll(/\bgsap\.utils\.([a-zA-Z0-9_]+)/g)) {
    if (m[1]) utilsApiSet.add(m[1]);
  }

  const externalLibs: string[] = [];
  const combined = `${html}\n${js}`;
  for (const [name, re] of EXTERNAL_LIB_CHECKS) {
    if (re.test(combined)) externalLibs.push(name);
  }

  const usesCustomEase = plugins.includes('CustomEase') || plugins.includes('CustomBounce') || plugins.includes('CustomWiggle');
  const usesScrollTrigger = plugins.includes('ScrollTrigger');
  const usesSplitText = plugins.includes('SplitText');
  const usesFlip = plugins.includes('Flip');
  const usesDraggable = plugins.includes('Draggable') || plugins.includes('InertiaPlugin');
  const usesObserver = plugins.includes('Observer');

  const isT3 =
    usesFlip ||
    usesDraggable ||
    usesObserver ||
    plugins.includes('MorphSVGPlugin') ||
    plugins.includes('MotionPathPlugin') ||
    plugins.includes('Physics2DPlugin') ||
    plugins.includes('ScrambleTextPlugin') ||
    plugins.includes('DrawSVGPlugin');

  const isT2 =
    !isT3 &&
    (usesCustomEase ||
      usesSplitText ||
      usesScrollTrigger ||
      plugins.includes('TextPlugin') ||
      coreApiSet.has('timeline') ||
      coreApiSet.has('quickTo') ||
      coreApiSet.has('quickSetter') ||
      coreApiSet.has('matchMedia') ||
      coreApiSet.has('context'));

  const tier: ComplexityTier = isT3 ? 'T3' : isT2 ? 'T2' : 'T1';

  return {
    plugins,
    coreApis: Array.from(coreApiSet).sort(),
    utilsApis: Array.from(utilsApiSet).sort(),
    tier,
    usesCustomEase,
    usesScrollTrigger,
    usesSplitText,
    usesFlip,
    usesDraggable,
    usesObserver,
    externalLibs,
    hasFromCall: /\bgsap\.from\s*\(/.test(js),
    hasDomContentLoaded: /DOMContentLoaded/.test(js),
  };
}
