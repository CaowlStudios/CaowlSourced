/**
 * Clean-room MIT easing engine (@caowlsourced/core).
 * Exact analytical curves derived from standard polynomial, trigonometric,
 * exponential, circular, overshoot, damped-harmonic, and piecewise-bounce equations.
 */

export type EaseFn = (p: number) => number;

const registry = new Map<string, EaseFn>();

const HALF_PI = Math.PI / 2;
const TWO_PI = Math.PI * 2;
const DEFAULT_OVERSHOOT = 1.70158;

// --- Polynomial power eases (standard naming: power1=quad, power2=cubic, power3=quart, power4=quint) ---
function powerIn(exp: number): EaseFn {
  return (p) => Math.pow(p, exp);
}
function powerOut(exp: number): EaseFn {
  return (p) => 1 - Math.pow(1 - p, exp);
}
function powerInOut(exp: number): EaseFn {
  return (p) => (p < 0.5 ? Math.pow(p * 2, exp) / 2 : 1 - Math.pow((1 - p) * 2, exp) / 2);
}

// --- Sine ---
const sineIn: EaseFn = (p) => (p === 1 ? 1 : -Math.cos(p * HALF_PI) + 1);
const sineOut: EaseFn = (p) => Math.sin(p * HALF_PI);
const sineInOut: EaseFn = (p) => -0.5 * (Math.cos(Math.PI * p) - 1);

// --- Expo ---
const expoIn: EaseFn = (p) => (p ? Math.pow(2, 10 * (p - 1)) : 0);
const expoOut: EaseFn = (p) => (p === 1 ? 1 : 1 - Math.pow(2, -10 * p));
const expoInOut: EaseFn = (p) => {
  if (p === 0 || p === 1) return p;
  return (p *= 2) < 1 ? 0.5 * Math.pow(2, 10 * (p - 1)) : 0.5 * (2 - Math.pow(2, -10 * (p - 1)));
};

// --- Circ ---
const circIn: EaseFn = (p) => -(Math.sqrt(Math.max(0, 1 - p * p)) - 1);
const circOut: EaseFn = (p) => {
  const t = 1 - p;
  return Math.sqrt(Math.max(0, 1 - t * t));
};
const circInOut: EaseFn = (p) =>
  (p *= 2) < 1
    ? -0.5 * (Math.sqrt(Math.max(0, 1 - p * p)) - 1)
    : 0.5 * (Math.sqrt(Math.max(0, 1 - (p -= 2) * p)) + 1);

// --- Back ---
function makeBackIn(overshoot = DEFAULT_OVERSHOOT): EaseFn {
  return (p) => (p ? p * p * ((overshoot + 1) * p - overshoot) : 0);
}
function makeBackOut(overshoot = DEFAULT_OVERSHOOT): EaseFn {
  return (p) => {
    if (p === 0) return 0;
    const t = p - 1;
    return t * t * ((overshoot + 1) * t + overshoot) + 1;
  };
}
function makeBackInOut(overshoot = DEFAULT_OVERSHOOT): EaseFn {
  const s = overshoot * 1.525;
  return (p) =>
    (p *= 2) < 1
      ? 0.5 * p * p * ((s + 1) * p - s)
      : 0.5 * ((p -= 2) * p * ((s + 1) * p + s) + 2);
}

// --- Elastic ---
function makeElasticIn(amplitude = 1, period = 0.3): EaseFn {
  const a = Math.max(1, amplitude);
  const p = period;
  const s = (p / TWO_PI) * Math.asin(1 / a);
  return (t) => {
    if (t === 0 || t === 1) return t;
    const u = t - 1;
    return -(a * Math.pow(2, 10 * u) * Math.sin(((u - s) * TWO_PI) / p));
  };
}
function makeElasticOut(amplitude = 1, period = 0.3): EaseFn {
  const a = Math.max(1, amplitude);
  const p = period;
  const s = (p / TWO_PI) * Math.asin(1 / a);
  return (t) => {
    if (t === 0 || t === 1) return t;
    return a * Math.pow(2, -10 * t) * Math.sin(((t - s) * TWO_PI) / p) + 1;
  };
}
function makeElasticInOut(amplitude = 1, period = 0.45): EaseFn {
  const a = Math.max(1, amplitude);
  const p = period;
  const s = (p / TWO_PI) * Math.asin(1 / a);
  return (t) => {
    if (t === 0 || t === 1) return t;
    let u = t * 2 - 1;
    if (u < 0) return -0.5 * (a * Math.pow(2, 10 * u) * Math.sin(((u - s) * TWO_PI) / p));
    return a * Math.pow(2, -10 * u) * Math.sin(((u - s) * TWO_PI) / p) * 0.5 + 1;
  };
}

// --- Bounce ---
const bounceOut: EaseFn = (p) => {
  const b1 = 4 / 11;
  const b2 = 6 / 11;
  const b3 = 8 / 11;
  const b4 = 3 / 4;
  const b5 = 9 / 11;
  const b6 = 10 / 11;
  const b7 = 15 / 16;
  const b8 = 21 / 22;
  const b9 = 63 / 64;
  const b0 = 1 / b1 / b1;
  if (p < b1) return b0 * p * p;
  if (p < b3) return b0 * (p -= b2) * p + b4;
  if (p < b6) return b0 * (p -= b5) * p + b7;
  return b0 * (p -= b8) * p + b9;
};
const bounceIn: EaseFn = (p) => 1 - bounceOut(1 - p);
const bounceInOut: EaseFn = (p) =>
  p < 0.5 ? (1 - bounceOut(1 - p * 2)) / 2 : (1 + bounceOut(p * 2 - 1)) / 2;

// --- Steps ---
function makeSteps(n: number): EaseFn {
  const steps = Math.max(1, Math.round(n));
  return (p) => {
    if (p >= 1) return 1;
    if (p <= 0) return 0;
    return Math.floor(p * steps) / steps;
  };
}

// --- SlowMo (EasePack) ---
function makeSlowMo(linearRatio = 0.7, power = 0.7, yoyoMode = false): EaseFn {
  const r = Math.min(1, linearRatio);
  const p = r === 1 ? 0 : power;
  const p1 = (1 - r) / 2;
  const p3 = p1 + r;
  return (t) => {
    const r2 = t + (0.5 - t) * p;
    if (t < p1) {
      const u = 1 - t / p1;
      return yoyoMode ? 1 - u * u * u * u : r2 - u * u * u * u * r2;
    }
    if (t > p3) {
      const u = (t - p3) / p1;
      return yoyoMode
        ? t === 1
          ? 0
          : 1 - u * u * u * u
        : r2 + (t - r2) * u * u * u * u;
    }
    return yoyoMode ? 1 : r2;
  };
}

// --- ExpoScaleEase (EasePack) ---
export function createExpoScaleEase(start = 1, end = 2, ease?: string | EaseFn): EaseFn {
  const base = parseEase(ease ?? 'none');
  const a = Math.max(1e-6, start);
  const b = Math.max(1e-6, end);
  const ratio = Math.log(b / a);
  const diff = b - a;
  return (p) => {
    const v = a * Math.exp(ratio * base(p));
    return (v - a) / diff;
  };
}

// --- RoughEase (EasePack) ---
export function createRoughEase(config: {
  strength?: number;
  points?: number;
  clamp?: boolean;
  randomize?: boolean;
  taper?: 'none' | 'in' | 'out' | 'both';
  template?: string | EaseFn;
} = {}): EaseFn {
  const strength = config.strength ?? 1;
  const pointsCount = Math.max(2, config.points ?? 20);
  const clamp = config.clamp ?? false;
  const randomize = config.randomize ?? true;
  const taper = config.taper ?? 'none';
  const template = parseEase(config.template ?? 'none');

  const pts: Array<{ x: number; y: number }> = [{ x: 0, y: 0 }];
  for (let i = 1; i < pointsCount - 1; i++) {
    const baseX = i / (pointsCount - 1);
    const x = randomize ? Math.max(0.001, Math.min(0.999, baseX + (Math.random() - 0.5) * (0.6 / pointsCount))) : baseX;
    let taperFactor = 1;
    if (taper === 'out') taperFactor = 1 - x;
    else if (taper === 'in') taperFactor = x;
    else if (taper === 'both') taperFactor = Math.sin(x * Math.PI);
    const jitter = randomize ? (Math.random() - 0.5) * 2 : i % 2 === 0 ? 1 : -1;
    let y = template(x) + jitter * 0.25 * strength * taperFactor;
    if (clamp) y = Math.max(0, Math.min(1, y));
    pts.push({ x, y });
  }
  pts.push({ x: 1, y: 1 });
  pts.sort((a, b) => a.x - b.x);

  return (p) => {
    if (p <= 0) return 0;
    if (p >= 1) return 1;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i]!;
      const b = pts[i + 1]!;
      if (p >= a.x && p <= b.x) {
        const span = b.x - a.x || 1;
        return a.y + ((p - a.x) / span) * (b.y - a.y);
      }
    }
    return p;
  };
}

// Register canonical eases
const linear: EaseFn = (p) => p;

function registerBuiltins(): void {
  registry.set('none', linear);
  registry.set('linear', linear);

  const powers: Array<[string, number]> = [
    ['power0', 1],
    ['power1', 2],
    ['quad', 2],
    ['power2', 3],
    ['cubic', 3],
    ['power3', 4],
    ['quart', 4],
    ['power4', 5],
    ['quint', 5],
    ['strong', 5],
  ];
  for (const [name, exp] of powers) {
    registry.set(name, powerOut(exp));
    registry.set(`${name}.out`, powerOut(exp));
    registry.set(`${name}.in`, powerIn(exp));
    registry.set(`${name}.inOut`, powerInOut(exp));
  }

  registry.set('sine', sineOut);
  registry.set('sine.out', sineOut);
  registry.set('sine.in', sineIn);
  registry.set('sine.inOut', sineInOut);

  registry.set('expo', expoOut);
  registry.set('expo.out', expoOut);
  registry.set('expo.in', expoIn);
  registry.set('expo.inOut', expoInOut);

  registry.set('circ', circOut);
  registry.set('circ.out', circOut);
  registry.set('circ.in', circIn);
  registry.set('circ.inOut', circInOut);

  registry.set('back', makeBackOut());
  registry.set('back.out', makeBackOut());
  registry.set('back.in', makeBackIn());
  registry.set('back.inOut', makeBackInOut());

  registry.set('elastic', makeElasticOut());
  registry.set('elastic.out', makeElasticOut());
  registry.set('elastic.in', makeElasticIn());
  registry.set('elastic.inOut', makeElasticInOut());

  registry.set('bounce', bounceOut);
  registry.set('bounce.out', bounceOut);
  registry.set('bounce.in', bounceIn);
  registry.set('bounce.inOut', bounceInOut);

  registry.set('slow', makeSlowMo());
  registry.set('slowmo', makeSlowMo());
}

registerBuiltins();

export function registerEase(name: string, fn: EaseFn): EaseFn {
  registry.set(name, fn);
  registry.set(name.toLowerCase(), fn);
  return fn;
}

export function getEase(name: string): EaseFn | undefined {
  return registry.get(name) ?? registry.get(name.toLowerCase());
}

/**
 * Parse any ease string, function, or parameterized ease expression
 * (e.g. "power3.out", "back.out(2.2)", "elastic.out(1, 0.3)", "steps(6)", "expoScale(1, 4)").
 */
export function parseEase(ease?: string | EaseFn | null): EaseFn {
  if (!ease) return powerOut(2); // GSAP default ease is power1.out (quadratic)
  if (typeof ease === 'function') return ease;
  const trimmed = ease.trim();

  // Direct lookup (handles CustomEase names as well)
  const direct = getEase(trimmed);
  if (direct) return direct;

  // Case-normalized legacy names like "Power3.easeOut" -> "power3.out"
  const norm = trimmed
    .replace(/\.easeInOut$/i, '.inOut')
    .replace(/\.easeOut$/i, '.out')
    .replace(/\.easeIn$/i, '.in')
    .replace(/\.easeNone$/i, '');
  const normDirect = getEase(norm) ?? getEase(norm.toLowerCase());
  if (normDirect) return normDirect;

  // Parameterized eases: name(arg1, arg2, ...)
  const m = norm.match(/^([a-zA-Z0-9_.]+)\(([^)]*)\)$/);
  if (m && m[1]) {
    const baseName = m[1].toLowerCase();
    const rawArgs = (m[2] ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const nums = rawArgs.map((s) => Number.parseFloat(s));

    if (baseName === 'steps' || baseName === 'steppedease.config') {
      return makeSteps(nums[0] ?? 10);
    }
    if (baseName === 'back' || baseName === 'back.out') return makeBackOut(nums[0] ?? DEFAULT_OVERSHOOT);
    if (baseName === 'back.in') return makeBackIn(nums[0] ?? DEFAULT_OVERSHOOT);
    if (baseName === 'back.inout') return makeBackInOut(nums[0] ?? DEFAULT_OVERSHOOT);
    if (baseName === 'elastic' || baseName === 'elastic.out') return makeElasticOut(nums[0] ?? 1, nums[1] ?? 0.3);
    if (baseName === 'elastic.in') return makeElasticIn(nums[0] ?? 1, nums[1] ?? 0.3);
    if (baseName === 'elastic.inout') return makeElasticInOut(nums[0] ?? 1, nums[1] ?? 0.45);
    if (baseName === 'slow' || baseName === 'slowmo') {
      return makeSlowMo(nums[0] ?? 0.7, nums[1] ?? 0.7, rawArgs[2] === 'true');
    }
    if (baseName === 'exposcale') {
      return createExpoScaleEase(nums[0] ?? 1, nums[1] ?? 2, rawArgs[2]);
    }
    if (baseName === 'rough') {
      return createRoughEase({});
    }
  }

  // Raw SVG cubic-bezier path passed directly? Use piecewise solver fallback if needed
  return powerOut(2);
}

export const eases = {
  linear,
  none: linear,
  sineIn,
  sineOut,
  sineInOut,
  expoIn,
  expoOut,
  expoInOut,
  circIn,
  circOut,
  circInOut,
  bounceIn,
  bounceOut,
  bounceInOut,
  powerIn,
  powerOut,
  powerInOut,
  makeBackIn,
  makeBackOut,
  makeBackInOut,
  makeElasticIn,
  makeElasticOut,
  makeElasticInOut,
  makeSteps,
  makeSlowMo,
  createExpoScaleEase,
  createRoughEase,
};
