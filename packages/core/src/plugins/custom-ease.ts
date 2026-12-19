/**
 * Clean-room MIT Piecewise Cubic-Bezier SVG Path Easing Solver (@caowlsourced/core).
 * Parses SVG path strings ("M0,0 C0.12,0 0.39,0 0.5,1 ...") and evaluates exact f(t)
 * via Newton-Raphson + bisection fallback (< 1e-5 error).
 * Also provides CustomBounce and CustomWiggle curve generators.
 */
import { registerEase, type EaseFn } from '../eases.js';

interface BezierSeg {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  x3: number;
  y3: number;
}

function sampleCubic(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const mt = 1 - t;
  return mt * mt * mt * p0 + 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t * p3;
}

function sampleCubicDeriv(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const mt = 1 - t;
  return 3 * mt * mt * (p1 - p0) + 6 * mt * t * (p2 - p1) + 3 * t * t * (p3 - p2);
}

/** Parse SVG path string (or CSS cubic-bezier 4-number string) into normalized Bezier segments. */
function parsePathSegments(rawData: string): BezierSeg[] {
  const data = rawData.trim();

  // Support shorthand "0.25, 0.1, 0.25, 1"
  const four = data.match(/^([+-]?[\d.]+)[,\s]+([+-]?[\d.]+)[,\s]+([+-]?[\d.]+)[,\s]+([+-]?[\d.]+)$/);
  if (four) {
    return [
      {
        x0: 0,
        y0: 0,
        x1: Number.parseFloat(four[1]!),
        y1: Number.parseFloat(four[2]!),
        x2: Number.parseFloat(four[3]!),
        y2: Number.parseFloat(four[4]!),
        x3: 1,
        y3: 1,
      },
    ];
  }

  const tokens = data.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? [];
  const segs: BezierSeg[] = [];
  let i = 0;
  let cmd = '';
  let cx = 0;
  let cy = 0;
  let lastC2x = 0;
  let lastC2y = 0;

  const nextNum = () => Number.parseFloat(tokens[i++] ?? '0');

  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i]!)) {
      cmd = tokens[i++]!;
    }
    const isRel = cmd === cmd.toLowerCase();
    const upper = cmd.toUpperCase();

    if (upper === 'M') {
      const x = nextNum() + (isRel ? cx : 0);
      const y = nextNum() + (isRel ? cy : 0);
      cx = x;
      cy = y;
      lastC2x = cx;
      lastC2y = cy;
      cmd = isRel ? 'l' : 'L';
    } else if (upper === 'L') {
      const x = nextNum() + (isRel ? cx : 0);
      const y = nextNum() + (isRel ? cy : 0);
      segs.push({ x0: cx, y0: cy, x1: cx + (x - cx) / 3, y1: cy + (y - cy) / 3, x2: cx + (2 * (x - cx)) / 3, y2: cy + (2 * (y - cy)) / 3, x3: x, y3: y });
      cx = x;
      cy = y;
      lastC2x = cx;
      lastC2y = cy;
    } else if (upper === 'H') {
      const x = nextNum() + (isRel ? cx : 0);
      segs.push({ x0: cx, y0: cy, x1: cx + (x - cx) / 3, y1: cy, x2: cx + (2 * (x - cx)) / 3, y2: cy, x3: x, y3: cy });
      cx = x;
      lastC2x = cx;
      lastC2y = cy;
    } else if (upper === 'V') {
      const y = nextNum() + (isRel ? cy : 0);
      segs.push({ x0: cx, y0: cy, x1: cx, y1: cy + (y - cy) / 3, x2: cx, y2: cy + (2 * (y - cy)) / 3, x3: cx, y3: y });
      cy = y;
      lastC2x = cx;
      lastC2y = cy;
    } else if (upper === 'C') {
      const x1 = nextNum() + (isRel ? cx : 0);
      const y1 = nextNum() + (isRel ? cy : 0);
      const x2 = nextNum() + (isRel ? cx : 0);
      const y2 = nextNum() + (isRel ? cy : 0);
      const x3 = nextNum() + (isRel ? cx : 0);
      const y3 = nextNum() + (isRel ? cy : 0);
      segs.push({ x0: cx, y0: cy, x1, y1, x2, y2, x3, y3 });
      lastC2x = x2;
      lastC2y = y2;
      cx = x3;
      cy = y3;
    } else if (upper === 'S') {
      const x1 = 2 * cx - lastC2x;
      const y1 = 2 * cy - lastC2y;
      const x2 = nextNum() + (isRel ? cx : 0);
      const y2 = nextNum() + (isRel ? cy : 0);
      const x3 = nextNum() + (isRel ? cx : 0);
      const y3 = nextNum() + (isRel ? cy : 0);
      segs.push({ x0: cx, y0: cy, x1, y1, x2, y2, x3, y3 });
      lastC2x = x2;
      lastC2y = y2;
      cx = x3;
      cy = y3;
    } else if (upper === 'Q') {
      const qx = nextNum() + (isRel ? cx : 0);
      const qy = nextNum() + (isRel ? cy : 0);
      const x3 = nextNum() + (isRel ? cx : 0);
      const y3 = nextNum() + (isRel ? cy : 0);
      const x1 = cx + (2 / 3) * (qx - cx);
      const y1 = cy + (2 / 3) * (qy - cy);
      const x2 = x3 + (2 / 3) * (qx - x3);
      const y2 = y3 + (2 / 3) * (qy - y3);
      segs.push({ x0: cx, y0: cy, x1, y1, x2, y2, x3, y3 });
      lastC2x = x2;
      lastC2y = y2;
      cx = x3;
      cy = y3;
    } else {
      i++;
    }
  }

  return segs;
}

function solveSegment(seg: BezierSeg, x: number): number {
  const span = seg.x3 - seg.x0;
  if (Math.abs(span) < 1e-9) return seg.y3;
  let t = Math.max(0, Math.min(1, (x - seg.x0) / span));

  // Newton-Raphson iterations
  for (let k = 0; k < 8; k++) {
    const err = sampleCubic(seg.x0, seg.x1, seg.x2, seg.x3, t) - x;
    if (Math.abs(err) < 1e-6) return sampleCubic(seg.y0, seg.y1, seg.y2, seg.y3, t);
    const d = sampleCubicDeriv(seg.x0, seg.x1, seg.x2, seg.x3, t);
    if (Math.abs(d) < 1e-6) break;
    t -= err / d;
    if (t < 0 || t > 1) break;
  }

  // Bisection fallback for guaranteed convergence
  let lo = 0;
  let hi = 1;
  t = Math.max(0, Math.min(1, (x - seg.x0) / span));
  for (let k = 0; k < 20; k++) {
    const cur = sampleCubic(seg.x0, seg.x1, seg.x2, seg.x3, t);
    if (Math.abs(cur - x) < 1e-6) break;
    if (cur < x) lo = t;
    else hi = t;
    t = (lo + hi) * 0.5;
  }
  return sampleCubic(seg.y0, seg.y1, seg.y2, seg.y3, t);
}

export function buildCurveEase(data: string): EaseFn {
  const segs = parsePathSegments(data);
  if (segs.length === 0) return (p) => p;
  const startY = segs[0]!.y0;
  const endY = segs[segs.length - 1]!.y3;

  return (p: number) => {
    if (p <= 0) return startY;
    if (p >= 1) return endY;
    for (const seg of segs) {
      const minX = Math.min(seg.x0, seg.x3);
      const maxX = Math.max(seg.x0, seg.x3);
      if (p >= minX - 1e-7 && p <= maxX + 1e-7) {
        return solveSegment(seg, p);
      }
    }
    return p;
  };
}

const storedPaths = new Map<string, string>();

export const CustomCurve = {
  name: 'CustomCurve',
  create(id: string, data: string): EaseFn {
    const fn = buildCurveEase(data);
    storedPaths.set(id, data);
    registerEase(id, fn);
    return fn;
  },
  get(id: string): EaseFn | undefined {
    const d = storedPaths.get(id);
    return d ? buildCurveEase(d) : undefined;
  },
  getSVGData(id: string): string {
    return storedPaths.get(id) ?? '';
  },
};

export const CustomBounceCurve = {
  name: 'CustomBounceCurve',
  create(id: string, config: { strength?: number; squash?: number; endAtStart?: boolean } = {}): EaseFn {
    const strength = Math.max(0.05, Math.min(0.95, config.strength ?? 0.7));
    const endAtStart = Boolean(config.endAtStart);
    const fn: EaseFn = (p) => {
      if (p <= 0) return 0;
      if (p >= 1) return endAtStart ? 0 : 1;
      const decay = Math.pow(strength, 2);
      const w = Math.PI * (3 + strength * 4);
      const val = 1 - Math.abs(Math.cos(p * w)) * Math.pow(1 - p, 1.5 + (1 - decay));
      return endAtStart ? 1 - val : val;
    };
    registerEase(id, fn);
    return fn;
  },
};

export const CustomWiggleCurve = {
  name: 'CustomWiggleCurve',
  create(
    id: string,
    config: { wiggles?: number; type?: 'easeOut' | 'easeInOut' | 'anticipate' | 'uniform' | 'random' } = {},
  ): EaseFn {
    const wiggles = Math.max(1, config.wiggles ?? 6);
    const type = config.type ?? 'easeOut';
    const fn: EaseFn = (p) => {
      if (p <= 0 || p >= 1) return 0;
      let env = 1;
      if (type === 'easeOut') env = 1 - p;
      else if (type === 'easeInOut') env = Math.sin(p * Math.PI);
      else if (type === 'anticipate') env = p < 0.2 ? -1 : 1 - (p - 0.2) / 0.8;
      return Math.sin(p * wiggles * Math.PI * 2) * env;
    };
    registerEase(id, fn);
    return fn;
  },
};
