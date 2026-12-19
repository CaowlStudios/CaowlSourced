/**
 * Clean-room MIT LayoutFlip (FLIP layout transitions, @caowlsourced/core).
 *
 * Implements: `getState`, `from`, `to`, `fit`, `isFlipping`, `killFlipsOf`.
 * Captures viewport bounding rects + optional extra computed styles, computes inverse deltas
 * after DOM mutation/reparenting, and animates smoothly to identity using `@caowlsourced/core`.
 */
import { fromTo, killTweensOf, Timeline, timeline, type TweenVars } from '../engine.js';
import { setProperty } from '../transforms.js';
import { toArray } from '../utils.js';

export interface FlipElementState {
  el: Element;
  id: string;
  rect: DOMRect;
  props: Record<string, string>;
}

export interface FlipState {
  elements: FlipElementState[];
  byId: Map<string, FlipElementState>;
  byEl: Map<Element, FlipElementState>;
}

export interface FlipVars extends TweenVars {
  targets?: string | Element | Element[];
  absolute?: boolean;
  scale?: boolean;
  nested?: boolean;
  prune?: boolean;
  simple?: boolean;
  fade?: boolean;
  onEnter?: (els: Element[]) => unknown;
  onLeave?: (els: Element[]) => unknown;
}

const activeFlips = new WeakSet<Element>();
let flipIdCounter = 1;

function flipIdOf(el: Element): string {
  let id = el.getAttribute('data-flip-id');
  if (!id) {
    id = `om-flip-${flipIdCounter++}`;
    el.setAttribute('data-flip-id', id);
  }
  return id;
}

export const LayoutFlip = {
  name: 'LayoutFlip',

  getState(targets: string | Element | Element[], vars: { props?: string; simple?: boolean } = {}): FlipState {
    const els = toArray<Element>(targets);
    const propKeys = (vars.props ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const elements: FlipElementState[] = [];
    const byId = new Map<string, FlipElementState>();
    const byEl = new Map<Element, FlipElementState>();

    for (const el of els) {
      const id = flipIdOf(el);
      const rect = el.getBoundingClientRect();
      const props: Record<string, string> = {};
      if (propKeys.length > 0 && typeof getComputedStyle === 'function') {
        const cs = getComputedStyle(el);
        for (const k of propKeys) {
          props[k] = cs.getPropertyValue(k) || (cs as unknown as Record<string, string>)[k] || '';
        }
      }
      const entry: FlipElementState = { el, id, rect, props };
      elements.push(entry);
      byId.set(id, entry);
      byEl.set(el, entry);
    }

    return { elements, byId, byEl };
  },

  from(state: FlipState, vars: FlipVars = {}): Timeline {
    const tl = timeline({
      onComplete: () => {
        for (const s of state.elements) activeFlips.delete(s.el);
        if (typeof vars.onComplete === 'function') vars.onComplete();
      },
    });
    const duration = typeof vars.duration === 'number' ? vars.duration : 0.5;
    const ease = vars.ease ?? 'power1.out';
    const currentEls = vars.targets ? toArray<Element>(vars.targets) : state.elements.map((s) => s.el);
    const entering: Element[] = [];
    const leaving: Element[] = [];
    const matchedIds = new Set<string>();

    for (const el of currentEls) {
      const id = flipIdOf(el);
      const prev = state.byEl.get(el) ?? state.byId.get(id);
      if (!prev) {
        entering.push(el);
        continue;
      }
      matchedIds.add(prev.id);
      const cur = el.getBoundingClientRect();
      const dx = prev.rect.left - cur.left;
      const dy = prev.rect.top - cur.top;
      const sx = cur.width > 0 ? prev.rect.width / cur.width : 1;
      const sy = cur.height > 0 ? prev.rect.height / cur.height : 1;

      const moved =
        Math.abs(dx) > 0.25 ||
        Math.abs(dy) > 0.25 ||
        Math.abs(sx - 1) > 0.005 ||
        Math.abs(sy - 1) > 0.005;

      if (!moved && Object.keys(prev.props).length === 0) continue;

      activeFlips.add(el);
      const fromVars: TweenVars = { x: dx, y: dy };
      const toVars: TweenVars = { x: 0, y: 0, duration, ease, stagger: vars.stagger };
      if (vars.scale !== false) {
        fromVars.scaleX = sx;
        fromVars.scaleY = sy;
        toVars.scaleX = 1;
        toVars.scaleY = 1;
        setProperty(el, 'transformOrigin', '0 0');
      } else {
        fromVars.width = prev.rect.width;
        fromVars.height = prev.rect.height;
        toVars.width = cur.width;
        toVars.height = cur.height;
      }

      if (vars.absolute) {
        (el as HTMLElement).style.position = 'absolute';
        toVars.clearProps = 'position';
      }

      const cs = typeof getComputedStyle === 'function' ? getComputedStyle(el) : null;
      for (const [k, v] of Object.entries(prev.props)) {
        if (v) {
          fromVars[k] = v;
          if (cs) toVars[k] = cs.getPropertyValue(k) || (cs as unknown as Record<string, string>)[k] || v;
        }
      }

      tl.add(fromTo(el, fromVars, toVars), 0);
    }

    for (const prev of state.elements) {
      if (!matchedIds.has(prev.id)) leaving.push(prev.el);
    }
    if (entering.length && vars.onEnter) vars.onEnter(entering);
    if (leaving.length && vars.onLeave) vars.onLeave(leaving);

    return tl;
  },

  to(state: FlipState, vars: FlipVars = {}): Timeline {
    return this.from(state, vars);
  },

  fit(
    fromEl: string | Element,
    toEl: string | Element,
    vars: FlipVars = {},
  ): Timeline {
    const src = toArray<Element>(fromEl)[0];
    const dst = toArray<Element>(toEl)[0];
    const tl = timeline();
    if (!src || !dst) return tl;
    const sr = src.getBoundingClientRect();
    const dr = dst.getBoundingClientRect();
    const dx = dr.left - sr.left;
    const dy = dr.top - sr.top;
    const dur = typeof vars.duration === 'number' ? vars.duration : 0.5;
    const ease = vars.ease ?? 'power1.out';
    if (vars.scale === true) {
      const sx = sr.width > 0 ? dr.width / sr.width : 1;
      const sy = sr.height > 0 ? dr.height / sr.height : 1;
      setProperty(src, 'transformOrigin', '0 0');
      tl.to(src, { x: dx, y: dy, scaleX: sx, scaleY: sy, duration: dur, ease });
    } else {
      tl.to(src, { x: dx, y: dy, width: dr.width, height: dr.height, duration: dur, ease });
    }
    return tl;
  },

  isFlipping(target: string | Element): boolean {
    const el = toArray<Element>(target)[0];
    return el ? activeFlips.has(el) : false;
  },

  killFlipsOf(targets: string | Element | Element[]): void {
    killTweensOf(targets);
  },
};
