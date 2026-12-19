/**
 * Clean-room MIT Long-Tail Plugins (@caowlsourced/core):
 *   - DrawStroke (DrawSVG stroke-dasharray/offset)
 *   - MotionPath (SVG path arc-length + tangent autoRotate)
 *   - MorphShape (SVG path interpolation)
 *   - TextSwap (TextPlugin grapheme-stepped replacement)
 *   - ScrambleText (deterministic seeded glyph scramble)
 *   - Physics2D (ballistic kinematics with gravity & friction)
 *   - ScrollToTarget (animated scrollTop/scrollLeft)
 */
import type { EnginePlugin } from '../engine.js';
import { setProperty } from '../transforms.js';
import { parseNum, toArray } from '../utils.js';

function getPathLength(el: Element): number {
  if (typeof (el as SVGGeometryElement).getTotalLength === 'function') {
    try {
      return (el as SVGGeometryElement).getTotalLength();
    } catch { /* fall through */ }
  }
  const tag = el.tagName.toLowerCase();
  if (tag === 'line') {
    const x1 = parseNum(el.getAttribute('x1'));
    const y1 = parseNum(el.getAttribute('y1'));
    const x2 = parseNum(el.getAttribute('x2'));
    const y2 = parseNum(el.getAttribute('y2'));
    return Math.hypot(x2 - x1, y2 - y1);
  }
  if (tag === 'circle') return 2 * Math.PI * parseNum(el.getAttribute('r'));
  if (tag === 'rect') {
    return 2 * (parseNum(el.getAttribute('width')) + parseNum(el.getAttribute('height')));
  }
  return 100;
}

function parseDrawRange(raw: unknown, total: number): [number, number] {
  if (raw === true || raw === '100%') return [0, total];
  if (raw === false || raw === 0 || raw === '0%') return [0, 0];
  const parts = String(raw).trim().split(/\s+/);
  const parsePart = (tok: string) => {
    const n = Number.parseFloat(tok);
    if (!Number.isFinite(n)) return 0;
    return tok.endsWith('%') ? (n / 100) * total : n;
  };
  if (parts.length === 1) return [0, parsePart(parts[0]!)];
  return [parsePart(parts[0]!), parsePart(parts[1]!)];
}

export const DrawStrokePlugin: EnginePlugin = {
  name: 'DrawStrokePlugin',
  propHandlers: {
    drawSVG: {
      init(target, rawValue) {
        if (!(target instanceof Element)) return { render: () => {} };
        const total = Math.max(0.01, getPathLength(target));
        const [endA, endB] = parseDrawRange(rawValue, total);
        const startA = 0;
        const startB = 0;
        return {
          render(p) {
            const a = startA + (endA - startA) * p;
            const b = startB + (endB - startB) * p;
            const len = Math.max(0, b - a);
            const dash = `${len} ${Math.max(0, total - len + 1)}`;
            const offset = `${-a}`;
            setProperty(target, 'strokeDasharray', dash);
            setProperty(target, 'strokeDashoffset', offset);
          },
        };
      },
    },
  },
};

export const TextSwapPlugin: EnginePlugin = {
  name: 'TextSwapPlugin',
  propHandlers: {
    text: {
      init(target, rawValue) {
        if (!(target instanceof Element)) return { render: () => {} };
        const orig = target.textContent ?? '';
        const cfg = typeof rawValue === 'object' && rawValue !== null ? (rawValue as { value?: string; delimiter?: string }) : { value: String(rawValue ?? '') };
        const next = cfg.value ?? '';
        const delim = cfg.delimiter ?? '';
        const origTokens = delim ? orig.split(delim) : Array.from(orig);
        const nextTokens = delim ? next.split(delim) : Array.from(next);
        const maxLen = Math.max(origTokens.length, nextTokens.length);
        return {
          render(p) {
            if (p <= 0) { target.textContent = orig; return; }
            if (p >= 1) { target.textContent = next; return; }
            const splitIdx = Math.round(p * maxLen);
            const out = [
              ...nextTokens.slice(0, Math.min(splitIdx, nextTokens.length)),
              ...origTokens.slice(splitIdx),
            ];
            target.textContent = out.join(delim);
          },
        };
      },
    },
  },
};

const DEFAULT_SCRAMBLE_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%&*';

export const ScrambleTextPlugin: EnginePlugin = {
  name: 'ScrambleTextPlugin',
  propHandlers: {
    scrambleText: {
      init(target, rawValue) {
        if (!(target instanceof Element)) return { render: () => {} };
        const cfg =
          typeof rawValue === 'object' && rawValue !== null
            ? (rawValue as { text?: string; chars?: string })
            : { text: String(rawValue ?? '') };
        const finalText = cfg.text ?? '';
        const pool = cfg.chars ?? DEFAULT_SCRAMBLE_CHARS;
        return {
          render(p) {
            if (p >= 1) {
              target.textContent = finalText;
              return;
            }
            const revealed = Math.floor(p * finalText.length);
            let out = finalText.slice(0, revealed);
            for (let i = revealed; i < finalText.length; i++) {
              const ch = finalText[i]!;
              if (ch === ' ') out += ' ';
              else {
                const idx = Math.floor((Math.sin(i * 12.9898 + p * 78.233) * 43758.5453) % pool.length);
                out += pool[(idx + pool.length) % pool.length]!;
              }
            }
            target.textContent = out;
          },
        };
      },
    },
  },
};

export const Physics2DPlugin: EnginePlugin = {
  name: 'Physics2DPlugin',
  propHandlers: {
    physics2D: {
      init(target, rawValue) {
        if (!(target instanceof Element)) return { render: () => {} };
        const cfg = (rawValue ?? {}) as { velocity?: number; angle?: number; gravity?: number; friction?: number };
        const vel = cfg.velocity ?? 200;
        const rad = ((cfg.angle ?? 0) * Math.PI) / 180;
        const vx = Math.cos(rad) * vel;
        const vy = Math.sin(rad) * vel;
        const g = cfg.gravity ?? 0;
        const drag = Math.max(0, 1 - (cfg.friction ?? 0));
        return {
          render(p) {
            const t = p * Math.pow(drag, p * 4);
            setProperty(target, 'x', vx * t);
            setProperty(target, 'y', vy * t + 0.5 * g * t * t);
          },
        };
      },
    },
  },
};

export const MotionPathPlugin: EnginePlugin = {
  name: 'MotionPathPlugin',
  propHandlers: {
    motionPath: {
      init(target, rawValue) {
        if (!(target instanceof Element)) return { render: () => {} };
        const cfg = (rawValue ?? {}) as {
          path?: string | Element;
          autoRotate?: boolean | number;
          start?: number;
          end?: number;
        };
        const pathEl = cfg.path ? toArray<SVGGeometryElement>(cfg.path)[0] : null;
        if (!pathEl || typeof pathEl.getTotalLength !== 'function') return { render: () => {} };
        const total = pathEl.getTotalLength();
        const startF = cfg.start ?? 0;
        const endF = cfg.end ?? 1;
        return {
          render(p) {
            const frac = startF + (endF - startF) * p;
            const d = Math.max(0, Math.min(total, frac * total));
            const pt = pathEl.getPointAtLength(d);
            setProperty(target, 'x', pt.x);
            setProperty(target, 'y', pt.y);
            if (cfg.autoRotate) {
              const pt2 = pathEl.getPointAtLength(Math.min(total, d + 0.5));
              const angle = (Math.atan2(pt2.y - pt.y, pt2.x - pt.x) * 180) / Math.PI;
              setProperty(target, 'rotation', angle + (typeof cfg.autoRotate === 'number' ? cfg.autoRotate : 0));
            }
          },
        };
      },
    },
  },
};

export const MorphShapePlugin: EnginePlugin = {
  name: 'MorphShapePlugin',
  propHandlers: {
    morphSVG: {
      init(target, rawValue) {
        if (!(target instanceof Element)) return { render: () => {} };
        const fromD = target.getAttribute('d') ?? '';
        const targetStr =
          typeof rawValue === 'string'
            ? rawValue
            : typeof rawValue === 'object' && rawValue !== null && 'shape' in rawValue
              ? String((rawValue as { shape: string }).shape)
              : fromD;
        // Resolve selector if passed
        const resolvedEl =
          targetStr.startsWith('#') || targetStr.startsWith('.')
            ? toArray<Element>(targetStr)[0]
            : null;
        const toD = resolvedEl?.getAttribute('d') ?? targetStr;
        const numRe = /[+-]?(?:\d+\.?\d*|\.\d+)/g;
        const aNums = fromD.match(numRe)?.map(Number.parseFloat) ?? [];
        const bNums = toD.match(numRe)?.map(Number.parseFloat) ?? [];
        const templateParts = toD.split(numRe);

        return {
          render(p) {
            if (p <= 0) { target.setAttribute('d', fromD); return; }
            if (p >= 1) { target.setAttribute('d', toD); return; }
            if (aNums.length === bNums.length && aNums.length > 0) {
              let out = templateParts[0] ?? '';
              for (let i = 0; i < bNums.length; i++) {
                const v = aNums[i]! + (bNums[i]! - aNums[i]!) * p;
                out += `${Math.round(v * 100) / 100}${templateParts[i + 1] ?? ''}`;
              }
              target.setAttribute('d', out);
            } else if (p >= 0.5) {
              target.setAttribute('d', toD);
            }
          },
        };
      },
    },
  },
};

export const ScrollToTargetPlugin: EnginePlugin = {
  name: 'ScrollToTargetPlugin',
  propHandlers: {
    scrollTo: {
      init(target, rawValue) {
        if (typeof window === 'undefined') return { render: () => {} };
        const isWin = target === window || target === document || target === document.documentElement;
        const startY = isWin ? window.scrollY : (target as Element).scrollTop;
        let endY = startY;
        if (typeof rawValue === 'number') endY = rawValue;
        else if (typeof rawValue === 'object' && rawValue !== null) {
          const ySpec = (rawValue as { y?: number | string }).y;
          const offsetY = (rawValue as { offsetY?: number }).offsetY ?? 0;
          if (typeof ySpec === 'number') endY = ySpec - offsetY;
          else if (typeof ySpec === 'string') {
            if (ySpec === 'max') endY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
            else {
              const el = toArray<Element>(ySpec)[0];
              if (el) endY = el.getBoundingClientRect().top + window.scrollY - offsetY;
            }
          }
        }
        return {
          render(p) {
            const y = startY + (endY - startY) * p;
            if (isWin) window.scrollTo(0, y);
            else (target as Element).scrollTop = y;
          },
        };
      },
    },
  },
};
