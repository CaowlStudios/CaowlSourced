/**
 * Clean-room MIT Unified Transform & Property Store (@caowlsourced/core).
 *
 * Tracks independent transform channels per element in a WeakMap so simultaneous
 * `x` (px) and `xPercent` (%), `scaleX`/`scaleY`, `rotation`/`rotationX`/`rotationY`,
 * and `skewX`/`skewY` compose in deterministic order without matrix drift.
 */
import { formatColor, getUnit, isColorString, parseNum, splitColor } from './utils.js';

export interface TransformState {
  x: number;
  xUnit: string;
  y: number;
  yUnit: string;
  z: number;
  zUnit: string;
  xPercent: number;
  yPercent: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
  rotation: number;
  rotationX: number;
  rotationY: number;
  skewX: number;
  skewY: number;
  transformPerspective: number;
  transformOrigin: string;
  dirty: boolean;
}

const stateStore = new WeakMap<Element, TransformState>();

export const TRANSFORM_PROPS = new Set([
  'x',
  'y',
  'z',
  'xPercent',
  'yPercent',
  'scale',
  'scaleX',
  'scaleY',
  'scaleZ',
  'rotation',
  'rotate',
  'rotationZ',
  'rotationX',
  'rotateX',
  'rotationY',
  'rotateY',
  'skewX',
  'skewY',
  'transformPerspective',
  'perspective',
  'transformOrigin',
  'svgOrigin',
]);

export function defaultTransformState(): TransformState {
  return {
    x: 0,
    xUnit: 'px',
    y: 0,
    yUnit: 'px',
    z: 0,
    zUnit: 'px',
    xPercent: 0,
    yPercent: 0,
    scaleX: 1,
    scaleY: 1,
    scaleZ: 1,
    rotation: 0,
    rotationX: 0,
    rotationY: 0,
    skewX: 0,
    skewY: 0,
    transformPerspective: 0,
    transformOrigin: '',
    dirty: false,
  };
}

/** Canonicalize property aliases into internal channel names. */
export function canonicalProp(prop: string): string {
  switch (prop) {
    case 'rotate':
    case 'rotationZ':
      return 'rotation';
    case 'rotateX':
      return 'rotationX';
    case 'rotateY':
      return 'rotationY';
    case 'perspective':
      return 'transformPerspective';
    default:
      return prop;
  }
}

export function getTransformState(el: Element): TransformState {
  let st = stateStore.get(el);
  if (st) return st;
  st = defaultTransformState();

  // Seed initial channels from computed transform matrix if present
  if (typeof getComputedStyle === 'function') {
    const cs = getComputedStyle(el);
    const raw = cs.transform;
    if (raw && raw !== 'none') {
      const m2d = raw.match(/^matrix\(([^)]+)\)$/);
      if (m2d?.[1]) {
        const v = m2d[1].split(',').map((s) => Number.parseFloat(s.trim()));
        if (v.length === 6 && v.every(Number.isFinite)) {
          const [a, b, c, d, tx, ty] = v as [number, number, number, number, number, number];
          st.x = tx;
          st.y = ty;
          const det = a * d - b * c;
          st.scaleX = Math.hypot(a, b);
          st.scaleY = Math.hypot(c, d) * (det < 0 ? -1 : 1);
          st.rotation = st.scaleX > 1e-6 ? (Math.atan2(b, a) * 180) / Math.PI : 0;
        }
      } else {
        const m3d = raw.match(/^matrix3d\(([^)]+)\)$/);
        if (m3d?.[1]) {
          const v = m3d[1].split(',').map((s) => Number.parseFloat(s.trim()));
          if (v.length === 16 && v.every(Number.isFinite)) {
            st.x = v[12]!;
            st.y = v[13]!;
            st.z = v[14]!;
            st.scaleX = Math.hypot(v[0]!, v[1]!, v[2]!);
            st.scaleY = Math.hypot(v[4]!, v[5]!, v[6]!);
            st.scaleZ = Math.hypot(v[8]!, v[9]!, v[10]!);
            st.rotation = st.scaleX > 1e-6 ? (Math.atan2(v[1]!, v[0]!) * 180) / Math.PI : 0;
          }
        }
      }
    }
  }

  stateStore.set(el, st);
  return st;
}

/**
 * Measure the pixel value of any CSS length expression (e.g. "10em", "100vw", "100dvh", "50%", "auto")
 * for a given element & property without visibly disturbing layout.
 */
export function measureCssLengthPx(el: Element, prop: string, cssVal: string): number | null {
  if (typeof getComputedStyle !== 'function') return null;
  const htmlEl = el as HTMLElement;
  if (!htmlEl.style) return null;
  const kebab = prop.startsWith('--') ? prop : prop.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
  const prevInline = htmlEl.style.getPropertyValue(kebab);
  const prevPriority = htmlEl.style.getPropertyPriority(kebab);
  try {
    htmlEl.style.setProperty(kebab, cssVal);
    const computed = getComputedStyle(el).getPropertyValue(kebab);
    const px = Number.parseFloat(computed);
    return Number.isFinite(px) ? px : null;
  } finally {
    if (prevInline) htmlEl.style.setProperty(kebab, prevInline, prevPriority);
    else htmlEl.style.removeProperty(kebab);
  }
}

export function renderTransform(el: Element, st: TransformState): void {
  const style = (el as HTMLElement).style;
  if (!style) return;

  if (st.transformOrigin) {
    style.transformOrigin = st.transformOrigin;
  }

  const parts: string[] = [];
  if (st.transformPerspective) {
    parts.push(`perspective(${round(st.transformPerspective)}px)`);
  }
  if (st.xPercent || st.yPercent) {
    parts.push(`translate(${round(st.xPercent)}%, ${round(st.yPercent)}%)`);
  }
  const has3d = st.z !== 0 || st.rotationX !== 0 || st.rotationY !== 0 || st.scaleZ !== 1;
  if (st.x !== 0 || st.y !== 0 || st.z !== 0 || has3d) {
    const xv = `${round(st.x)}${st.xUnit || 'px'}`;
    const yv = `${round(st.y)}${st.yUnit || 'px'}`;
    const zv = `${round(st.z)}${st.zUnit || 'px'}`;
    parts.push(`translate3d(${xv}, ${yv}, ${zv})`);
  }
  if (st.rotation !== 0) parts.push(`rotate(${round(st.rotation)}deg)`);
  if (st.rotationX !== 0) parts.push(`rotateX(${round(st.rotationX)}deg)`);
  if (st.rotationY !== 0) parts.push(`rotateY(${round(st.rotationY)}deg)`);
  if (st.skewX !== 0 || st.skewY !== 0) {
    if (st.skewX !== 0 && st.skewY !== 0) parts.push(`skew(${round(st.skewX)}deg, ${round(st.skewY)}deg)`);
    else if (st.skewX !== 0) parts.push(`skewX(${round(st.skewX)}deg)`);
    else parts.push(`skewY(${round(st.skewY)}deg)`);
  }
  if (st.scaleX !== 1 || st.scaleY !== 1 || st.scaleZ !== 1) {
    if (st.scaleZ !== 1) parts.push(`scale3d(${round(st.scaleX)}, ${round(st.scaleY)}, ${round(st.scaleZ)})`);
    else parts.push(`scale(${round(st.scaleX)}, ${round(st.scaleY)})`);
  }

  // Always emit translate3d(0,0,0) when a transform was explicitly touched to match GPU layer parity
  style.transform = parts.length > 0 ? parts.join(' ') : 'none';
  st.dirty = false;
}

function round(n: number): number {
  return Math.abs(n) < 1e-6 ? 0 : Math.round(n * 10000) / 10000;
}

const UNITLESS_CSS = new Set([
  'opacity',
  'zIndex',
  'z-index',
  'fontWeight',
  'font-weight',
  'lineHeight',
  'line-height',
  'flex',
  'flexGrow',
  'flexShrink',
  'order',
  'scale',
]);

function toKebab(prop: string): string {
  if (prop.startsWith('--')) return prop;
  return prop.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
}

export function getProperty(target: unknown, prop: string, unit?: string): unknown {
  if (!target || typeof target !== 'object') return 0;
  const canon = canonicalProp(prop);

  if (typeof Element === 'undefined' || !(target instanceof Element)) {
    const obj = target as Record<string, unknown>;
    return obj[prop] ?? obj[canon] ?? 0;
  }

  const el = target;
  if (TRANSFORM_PROPS.has(canon)) {
    const st = getTransformState(el);
    let val: number | string;
    let u = '';
    switch (canon) {
      case 'x': val = st.x; u = st.xUnit; break;
      case 'y': val = st.y; u = st.yUnit; break;
      case 'z': val = st.z; u = st.zUnit; break;
      case 'xPercent': val = st.xPercent; u = '%'; break;
      case 'yPercent': val = st.yPercent; u = '%'; break;
      case 'scale':
      case 'scaleX': val = st.scaleX; break;
      case 'scaleY': val = st.scaleY; break;
      case 'scaleZ': val = st.scaleZ; break;
      case 'rotation': val = st.rotation; u = 'deg'; break;
      case 'rotationX': val = st.rotationX; u = 'deg'; break;
      case 'rotationY': val = st.rotationY; u = 'deg'; break;
      case 'skewX': val = st.skewX; u = 'deg'; break;
      case 'skewY': val = st.skewY; u = 'deg'; break;
      case 'transformPerspective': val = st.transformPerspective; u = 'px'; break;
      case 'transformOrigin': return st.transformOrigin || (typeof getComputedStyle === 'function' ? getComputedStyle(el).transformOrigin : '50% 50%');
      default: val = 0;
    }
    return unit ? `${val}${unit === true as unknown ? u : unit}` : val;
  }

  if (canon === 'autoAlpha') {
    const cs = typeof getComputedStyle === 'function' ? getComputedStyle(el) : null;
    if (!cs) return 1;
    if (cs.visibility === 'hidden') return 0;
    return Number.parseFloat(cs.opacity) || 0;
  }

  if (prop.startsWith('--')) {
    const cs = typeof getComputedStyle === 'function' ? getComputedStyle(el) : null;
    const raw = cs ? cs.getPropertyValue(prop).trim() : (el as HTMLElement).style.getPropertyValue(prop).trim();
    if (unit) return raw;
    const num = Number.parseFloat(raw);
    return Number.isFinite(num) && getUnit(raw) === '' ? num : raw;
  }

  const cs = typeof getComputedStyle === 'function' ? getComputedStyle(el) : null;
  const raw = cs ? cs.getPropertyValue(toKebab(prop)) || (cs as unknown as Record<string, string>)[prop] || '' : '';
  if (unit === 'string') return raw;
  if (unit) return `${parseNum(raw)}${unit}`;
  if (isColorString(raw) || prop === 'clipPath' || prop === 'filter' || prop === 'boxShadow' || prop === 'transform') {
    return raw;
  }
  const n = Number.parseFloat(raw);
  return Number.isFinite(n) ? n : raw;
}

export function setProperty(target: unknown, prop: string, value: unknown): void {
  if (!target || typeof target !== 'object') return;
  const canon = canonicalProp(prop);

  if (typeof Element === 'undefined' || !(target instanceof Element)) {
    const obj = target as Record<string, unknown>;
    obj[prop] = value;
    return;
  }

  const el = target;
  const style = (el as HTMLElement).style;

  if (canon === 'clearProps') {
    if (!style) return;
    const str = String(value);
    if (str === 'all' || str === 'true') {
      el.removeAttribute('style');
      stateStore.delete(el);
      return;
    }
    for (const p of str.split(',').map((s) => s.trim()).filter(Boolean)) {
      if (p === 'transform' || TRANSFORM_PROPS.has(p)) {
        style.removeProperty('transform');
        style.removeProperty('transform-origin');
        stateStore.delete(el);
      } else {
        style.removeProperty(toKebab(p));
      }
    }
    return;
  }

  if (TRANSFORM_PROPS.has(canon)) {
    const st = getTransformState(el);
    switch (canon) {
      case 'x': {
        const u = typeof value === 'string' ? getUnit(value) : '';
        if (u === '%') {
          st.xPercent = parseNum(value);
          st.x = 0;
          st.xUnit = 'px';
        } else {
          st.x = parseNum(value);
          st.xUnit = u || 'px';
        }
        break;
      }
      case 'y': {
        const u = typeof value === 'string' ? getUnit(value) : '';
        if (u === '%') {
          st.yPercent = parseNum(value);
          st.y = 0;
          st.yUnit = 'px';
        } else {
          st.y = parseNum(value);
          st.yUnit = u || 'px';
        }
        break;
      }
      case 'z':
        st.z = parseNum(value);
        st.zUnit = typeof value === 'string' && getUnit(value) ? getUnit(value) : 'px';
        break;
      case 'xPercent': st.xPercent = parseNum(value); break;
      case 'yPercent': st.yPercent = parseNum(value); break;
      case 'scale': st.scaleX = parseNum(value, 1); st.scaleY = parseNum(value, 1); break;
      case 'scaleX': st.scaleX = parseNum(value, 1); break;
      case 'scaleY': st.scaleY = parseNum(value, 1); break;
      case 'scaleZ': st.scaleZ = parseNum(value, 1); break;
      case 'rotation': st.rotation = parseNum(value); break;
      case 'rotationX': st.rotationX = parseNum(value); break;
      case 'rotationY': st.rotationY = parseNum(value); break;
      case 'skewX': st.skewX = parseNum(value); break;
      case 'skewY': st.skewY = parseNum(value); break;
      case 'transformPerspective': st.transformPerspective = parseNum(value); break;
      case 'transformOrigin':
      case 'svgOrigin': st.transformOrigin = String(value); break;
    }
    st.dirty = true;
    renderTransform(el, st);
    return;
  }

  if (!style) return;

  if (canon === 'autoAlpha') {
    const v = parseNum(value);
    style.opacity = String(v);
    style.visibility = v === 0 ? 'hidden' : 'inherit';
    return;
  }

  if (prop.startsWith('--')) {
    style.setProperty(prop, String(value));
    return;
  }

  if (prop === 'strokeDashoffset' || prop === 'strokeDasharray') {
    style.setProperty(toKebab(prop), String(value));
    el.setAttribute(toKebab(prop), String(value));
    return;
  }

  if (typeof value === 'number' && !UNITLESS_CSS.has(prop)) {
    style.setProperty(toKebab(prop), `${value}px`);
  } else {
    style.setProperty(toKebab(prop), String(value));
  }
}

export function setTransformOrigin(el: Element, origin: string): void {
  const st = getTransformState(el);
  st.transformOrigin = origin;
  renderTransform(el, st);
}

/** Resolve relative numeric strings like "+=100", "-=20%", or "*=2". */
export function resolveRelativeValue(start: unknown, rawEnd: unknown): unknown {
  if (typeof rawEnd === 'string') {
    const m = rawEnd.trim().match(/^([+\-*])=(.+)$/);
    if (m && m[1] && m[2]) {
      const sNum = parseNum(start);
      const delta = parseNum(m[2]);
      const u = getUnit(m[2]) || (typeof start === 'string' ? getUnit(start) : '');
      let res = sNum;
      if (m[1] === '+') res = sNum + delta;
      else if (m[1] === '-') res = sNum - delta;
      else if (m[1] === '*') res = sNum * delta;
      return u ? `${res}${u}` : res;
    }
  }
  if (isColorString(rawEnd)) {
    return formatColor(splitColor(rawEnd));
  }
  return rawEnd;
}
