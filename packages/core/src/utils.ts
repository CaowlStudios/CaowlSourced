/**
 * Clean-room MIT math, interpolation, and DOM utilities (@caowlsourced/core).
 */

export function clamp(min: number, max: number): (value: number) => number;
export function clamp(min: number, max: number, value: number): number;
export function clamp(min: number, max: number, value?: number): number | ((v: number) => number) {
  const fn = (v: number) => (v < min ? min : v > max ? max : v);
  return value === undefined ? fn : fn(value);
}

export function wrap(min: number, max: number): (value: number) => number;
export function wrap(min: number, max: number, value: number): number;
export function wrap(min: number, max: number, value?: number): number | ((v: number) => number) {
  const range = max - min || 1;
  const fn = (v: number) => ((((v - min) % range) + range) % range) + min;
  return value === undefined ? fn : fn(value);
}

export function wrapYoyo(min: number, max: number): (value: number) => number;
export function wrapYoyo(min: number, max: number, value: number): number;
export function wrapYoyo(min: number, max: number, value?: number): number | ((v: number) => number) {
  const range = max - min || 1;
  const max2 = range * 2;
  const fn = (v: number) => {
    const r = (((v - min) % max2) + max2) % max2;
    return r > range ? min + (max2 - r) : min + r;
  };
  return value === undefined ? fn : fn(value);
}

export function normalize(min: number, max: number): (value: number) => number;
export function normalize(min: number, max: number, value: number): number;
export function normalize(min: number, max: number, value?: number): number | ((v: number) => number) {
  const range = max - min || 1;
  const fn = (v: number) => (v - min) / range;
  return value === undefined ? fn : fn(value);
}

export function mapRange(inMin: number, inMax: number, outMin: number, outMax: number): (value: number) => number;
export function mapRange(inMin: number, inMax: number, outMin: number, outMax: number, value: number): number;
export function mapRange(
  inMin: number,
  inMax: number,
  outMin: number,
  outMax: number,
  value?: number,
): number | ((v: number) => number) {
  const inRange = inMax - inMin || 1;
  const outRange = outMax - outMin;
  const fn = (v: number) => outMin + ((v - inMin) / inRange) * outRange;
  return value === undefined ? fn : fn(value);
}

export function getUnit(value: string | number): string {
  if (typeof value === 'number') return '';
  const m = String(value).trim().match(/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?([a-z%]*)$/i);
  return m?.[1] ?? '';
}

export function parseNum(value: unknown, fallback = 0): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : fallback;
  if (typeof value === 'string') {
    const n = Number.parseFloat(value);
    return Number.isFinite(n) ? n : fallback;
  }
  return fallback;
}

export function unitize(fn: (v: number) => number, unit?: string): (v: string | number) => string {
  return (v) => {
    const u = unit ?? getUnit(v);
    return `${fn(parseNum(v))}${u}`;
  };
}

export function pipe(...fns: Array<(v: unknown) => unknown>): (v: unknown) => unknown {
  return (v) => {
    let cur = v;
    for (const fn of fns) cur = fn(cur);
    return cur;
  };
}

export function shuffle<T>(arr: T[]): T[] {
  let i = arr.length;
  while (i > 0) {
    const j = Math.floor(Math.random() * i--);
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
  return arr;
}

export function snap(config: number | number[] | { values?: number[]; increment?: number; radius?: number }): (value: number) => number;
export function snap(
  config: number | number[] | { values?: number[]; increment?: number; radius?: number },
  value: number,
): number;
export function snap(
  config: number | number[] | { values?: number[]; increment?: number; radius?: number },
  value?: number,
): number | ((v: number) => number) {
  let fn: (v: number) => number;
  if (typeof config === 'number') {
    const inc = config || 1;
    fn = (v) => Math.round(v / inc) * inc;
  } else if (Array.isArray(config)) {
    fn = (v) => {
      if (config.length === 0) return v;
      let best = config[0]!;
      let bestDist = Math.abs(v - best);
      for (let i = 1; i < config.length; i++) {
        const d = Math.abs(v - config[i]!);
        if (d < bestDist) {
          bestDist = d;
          best = config[i]!;
        }
      }
      return best;
    };
  } else {
    const radius = config.radius ?? Infinity;
    if (Array.isArray(config.values) && config.values.length > 0) {
      const base = snap(config.values);
      fn = (v) => {
        const s = base(v);
        return Math.abs(s - v) <= radius ? s : v;
      };
    } else {
      const inc = config.increment ?? 1;
      fn = (v) => {
        const s = Math.round(v / inc) * inc;
        return Math.abs(s - v) <= radius ? s : v;
      };
    }
  }
  return value === undefined ? fn : fn(value);
}

export function random<T>(items: T[], returnFunction: true): () => T;
export function random<T>(items: T[]): T;
export function random(min: number, max: number, snapIncrement?: number, returnFunction?: false): number;
export function random(min: number, max: number, snapIncrement: number | undefined, returnFunction: true): () => number;
export function random(
  a: number | unknown[],
  b?: number | boolean,
  snapInc?: number,
  returnFunction?: boolean,
): unknown {
  if (Array.isArray(a)) {
    const pick = () => a[Math.floor(Math.random() * a.length)];
    return b === true ? pick : pick();
  }
  const min = a;
  const max = typeof b === 'number' ? b : 1;
  const gen = () => {
    const v = min + Math.random() * (max - min);
    return snapInc ? Math.round(v / snapInc) * snapInc : v;
  };
  return returnFunction ? gen : gen();
}

/** Parse CSS color strings (hex, rgb/rgba, hsl/hsla, and common named colors) into [r, g, b, a]. */
const NAMED_COLORS: Record<string, [number, number, number, number]> = {
  transparent: [0, 0, 0, 0],
  black: [0, 0, 0, 1],
  white: [255, 255, 255, 1],
  red: [255, 0, 0, 1],
  green: [0, 128, 0, 1],
  blue: [0, 0, 255, 1],
  yellow: [255, 255, 0, 1],
  cyan: [0, 255, 255, 1],
  magenta: [255, 0, 255, 1],
  gray: [128, 128, 128, 1],
  grey: [128, 128, 128, 1],
  orange: [255, 165, 0, 1],
  purple: [128, 0, 128, 1],
  pink: [255, 192, 203, 1],
};

export function splitColor(color: string): [number, number, number, number] {
  const s = String(color).trim().toLowerCase();
  if (s in NAMED_COLORS) return [...NAMED_COLORS[s]!] as [number, number, number, number];
  if (s.startsWith('#')) {
    const hex = s.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      const r = Number.parseInt(hex[0]! + hex[0]!, 16);
      const g = Number.parseInt(hex[1]! + hex[1]!, 16);
      const b = Number.parseInt(hex[2]! + hex[2]!, 16);
      const a = hex.length === 4 ? Number.parseInt(hex[3]! + hex[3]!, 16) / 255 : 1;
      return [r, g, b, a];
    }
    if (hex.length === 6 || hex.length === 8) {
      const r = Number.parseInt(hex.slice(0, 2), 16);
      const g = Number.parseInt(hex.slice(2, 4), 16);
      const b = Number.parseInt(hex.slice(4, 6), 16);
      const a = hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) / 255 : 1;
      return [r, g, b, a];
    }
  }
  const rgb = s.match(/^rgba?\(([^)]+)\)$/);
  if (rgb?.[1]) {
    const parts = rgb[1].split(/[\s,/]+/).filter(Boolean).map(Number.parseFloat);
    return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0, parts[3] ?? 1];
  }
  const hsl = s.match(/^hsla?\(([^)]+)\)$/);
  if (hsl?.[1]) {
    const parts = hsl[1].split(/[\s,/]+/).filter(Boolean);
    const h = (((Number.parseFloat(parts[0] ?? '0') % 360) + 360) % 360) / 360;
    const sat = Number.parseFloat(parts[1] ?? '0') / 100;
    const lig = Number.parseFloat(parts[2] ?? '0') / 100;
    const a = parts[3] !== undefined ? Number.parseFloat(parts[3]) : 1;
    const hue2rgb = (p: number, q: number, t: number) => {
      let u = t;
      if (u < 0) u += 1;
      if (u > 1) u -= 1;
      if (u < 1 / 6) return p + (q - p) * 6 * u;
      if (u < 1 / 2) return q;
      if (u < 2 / 3) return p + (q - p) * (2 / 3 - u) * 6;
      return p;
    };
    let r = lig, g = lig, b = lig;
    if (sat !== 0) {
      const q = lig < 0.5 ? lig * (1 + sat) : lig + sat - lig * sat;
      const p = 2 * lig - q;
      r = hue2rgb(p, q, h + 1 / 3);
      g = hue2rgb(p, q, h);
      b = hue2rgb(p, q, h - 1 / 3);
    }
    return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255), a];
  }
  return [0, 0, 0, 1];
}

export function isColorString(v: unknown): v is string {
  if (typeof v !== 'string') return false;
  const s = v.trim().toLowerCase();
  return s in NAMED_COLORS || /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(s) || /^(?:rgb|hsl)a?\(/.test(s);
}

export function formatColor(c: [number, number, number, number]): string {
  const r = Math.round(Math.max(0, Math.min(255, c[0])));
  const g = Math.round(Math.max(0, Math.min(255, c[1])));
  const b = Math.round(Math.max(0, Math.min(255, c[2])));
  const a = Math.max(0, Math.min(1, c[3]));
  return a >= 0.9999 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${Math.round(a * 1000) / 1000})`;
}

/** Interpolate numbers, colors, or numeric templates in strings (e.g. clip-path, filter, box-shadow). */
export function interpolate(start: unknown, end: unknown, progress?: number): unknown {
  const makeFn = (): ((p: number) => unknown) => {
    if (typeof start === 'number' && typeof end === 'number') {
      return (p) => start + (end - start) * p;
    }
    if (isColorString(start) && isColorString(end)) {
      const c1 = splitColor(start);
      const c2 = splitColor(end);
      return (p) =>
        formatColor([
          c1[0] + (c2[0] - c1[0]) * p,
          c1[1] + (c2[1] - c1[1]) * p,
          c1[2] + (c2[2] - c1[2]) * p,
          c1[3] + (c2[3] - c1[3]) * p,
        ]);
    }
    if (typeof start === 'string' && typeof end === 'string') {
      const numRe = /[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi;
      const aNums = start.match(numRe);
      const bNums = end.match(numRe);
      if (aNums && bNums && aNums.length === bNums.length) {
        const parts = end.split(numRe);
        const startVals = aNums.map(Number.parseFloat);
        const endVals = bNums.map(Number.parseFloat);
        return (p) => {
          let out = parts[0] ?? '';
          for (let i = 0; i < endVals.length; i++) {
            const v = startVals[i]! + (endVals[i]! - startVals[i]!) * p;
            out += `${Math.round(v * 10000) / 10000}${parts[i + 1] ?? ''}`;
          }
          return out;
        };
      }
      return (p) => (p < 0.5 ? start : end);
    }
    if (Array.isArray(start) && Array.isArray(end) && start.length === end.length) {
      const fns = start.map((s, i) => interpolate(s, end[i]) as (p: number) => unknown);
      return (p) => fns.map((f) => f(p));
    }
    return (p) => (p < 0.5 ? start : end);
  };

  const fn = makeFn();
  return progress === undefined ? fn : fn(progress);
}

export function toArray<T = Element>(target: unknown, scope?: ParentNode | null): T[] {
  if (!target) return [];
  if (typeof target === 'string') {
    const root = scope ?? (typeof document !== 'undefined' ? document : null);
    if (!root) return [];
    try {
      return Array.from(root.querySelectorAll(target)) as unknown as T[];
    } catch {
      return [];
    }
  }
  if (Array.isArray(target)) {
    const out: T[] = [];
    for (const item of target) {
      out.push(...toArray<T>(item, scope));
    }
    return out;
  }
  if (typeof target === 'object' && target !== null) {
    if (typeof Element !== 'undefined' && target instanceof Element) return [target as unknown as T];
    if (typeof (target as ArrayLike<unknown>).length === 'number') {
      return Array.from(target as ArrayLike<T>);
    }
  }
  return [target as T];
}

export function selector(scope: Element | Document | null): (query: string) => Element[] {
  return (query) => toArray<Element>(query, scope);
}

export function distribute(config: {
  base?: number;
  amount?: number;
  each?: number;
  from?: number | 'start' | 'end' | 'center' | 'edges' | 'random';
  grid?: [number, number] | 'auto';
  axis?: 'x' | 'y';
  ease?: (p: number) => number;
}): (index: number, target: unknown, targets: unknown[]) => number {
  const base = config.base ?? 0;
  const from = config.from ?? 'start';
  const ease = config.ease ?? ((p: number) => p);
  return (index, _target, targets) => {
    const l = targets.length;
    if (l <= 1) return base;
    let distances: number[];
    if (from === 'random') {
      distances = targets.map((_, i) => i / (l - 1));
    } else if (config.grid && config.grid !== 'auto') {
      const [rows, cols] = config.grid;
      const fromIdx =
        typeof from === 'number'
          ? from
          : from === 'center'
            ? ((rows - 1) / 2) * cols + (cols - 1) / 2
            : from === 'end'
              ? l - 1
              : 0;
      const fr = Math.floor(fromIdx / cols);
      const fc = fromIdx % cols;
      distances = targets.map((_, i) => {
        const r = Math.floor(i / cols);
        const c = i % cols;
        if (config.axis === 'x') return Math.abs(c - fc);
        if (config.axis === 'y') return Math.abs(r - fr);
        return Math.hypot(r - fr, c - fc);
      });
    } else {
      const origin =
        typeof from === 'number'
          ? from
          : from === 'end'
            ? l - 1
            : from === 'center'
              ? (l - 1) / 2
              : 0;
      distances = targets.map((_, i) => {
        if (from === 'edges') return Math.abs(i - (l - 1) / 2) * -1 + (l - 1) / 2;
        return Math.abs(i - origin);
      });
    }
    const maxD = Math.max(1e-6, ...distances);
    const total = config.amount !== undefined ? config.amount : (config.each ?? 0) * maxD;
    const norm = distances[index]! / maxD;
    return base + ease(norm) * total;
  };
}

export function checkPrefix(prop: string): string {
  return prop;
}

export const utils = {
  clamp,
  wrap,
  wrapYoyo,
  normalize,
  mapRange,
  getUnit,
  unitize,
  pipe,
  shuffle,
  snap,
  random,
  splitColor,
  interpolate,
  toArray,
  selector,
  distribute,
  checkPrefix,
};
