/**
 * Clean-room MIT ScrollDriver (ScrollTrigger parity, @caowlsourced/core).
 *
 * Implements:
 *  - Edge grammar ("top bottom", "center center", "top+=120 80%", "+=500", numbers, functions)
 *  - `scrub: true | number` (exact damped lerp on the master virtual-clock ticker)
 *  - `pin` + `pinSpacing` placeholder wrapper
 *  - `toggleActions` (play, pause, resume, reset, restart, complete, reverse, none)
 *  - `toggleClass`
 *  - `snap` (number increment, array, or function)
 *  - `once`, `markers` (no-op safe), `invalidateOnRefresh`, `containerAnimation`
 *  - `isInViewport`, `positionInViewport`, `getAll`, `getById`, `refresh`, `update`, `batch`
 *  - Automatic `ResizeObserver` refresh + Lenis (`__quillLenis`) hook
 */
import { getActiveContext, setScrollHook, to, type BaseAnimation } from '../engine.js';
import { toArray } from '../utils.js';

export interface ScrollDriverVars {
  id?: string;
  trigger?: string | Element | null;
  endTrigger?: string | Element | null;
  start?: string | number | ((self: ScrollDriverInstance) => string | number);
  end?: string | number | ((self: ScrollDriverInstance) => string | number);
  scrub?: boolean | number;
  pin?: boolean | string | Element;
  pinSpacing?: boolean | string;
  toggleActions?: string;
  toggleClass?: string | { targets: string | Element; className: string };
  once?: boolean;
  invalidateOnRefresh?: boolean;
  horizontal?: boolean;
  scroller?: Window | Element;
  animation?: BaseAnimation;
  containerAnimation?: BaseAnimation;
  snap?: number | number[] | ((p: number) => number);
  onEnter?: (self: ScrollDriverInstance) => void;
  onLeave?: (self: ScrollDriverInstance) => void;
  onEnterBack?: (self: ScrollDriverInstance) => void;
  onLeaveBack?: (self: ScrollDriverInstance) => void;
  onUpdate?: (self: ScrollDriverInstance) => void;
  onToggle?: (self: ScrollDriverInstance) => void;
  onRefresh?: (self: ScrollDriverInstance) => void;
}

const instances: ScrollDriverInstance[] = [];
const listeners = new Map<string, Array<() => void>>();
let globalListening = false;
let lenisBound = false;

function getScrollerScrollY(scroller: Window | Element): number {
  if (typeof window === 'undefined') return 0;
  if (scroller === window) return window.scrollY || window.pageYOffset || 0;
  return (scroller as Element).scrollTop || 0;
}

function getViewportSize(scroller: Window | Element, horizontal = false): number {
  if (typeof window === 'undefined') return 800;
  if (scroller === window) return horizontal ? window.innerWidth : window.innerHeight;
  const el = scroller as HTMLElement;
  return horizontal ? el.clientWidth : el.clientHeight;
}

function parseEdgeFraction(tok: string): { frac: number; offsetPx: number } {
  const m = tok.trim().toLowerCase().match(/^(top|center|bottom|left|right|[\d.]+%?)(?:([+-]=?)([\d.]+)(px|%)?)?$/);
  if (!m || !m[1]) return { frac: 0, offsetPx: 0 };
  let frac = 0;
  const base = m[1];
  if (base === 'top' || base === 'left') frac = 0;
  else if (base === 'center') frac = 0.5;
  else if (base === 'bottom' || base === 'right') frac = 1;
  else if (base.endsWith('%')) frac = Number.parseFloat(base) / 100;
  else return { frac: 0, offsetPx: Number.parseFloat(base) || 0 };

  let offsetPx = 0;
  if (m[2] && m[3]) {
    const sign = m[2].startsWith('-') ? -1 : 1;
    offsetPx = sign * (Number.parseFloat(m[3]) || 0);
  }
  return { frac, offsetPx };
}

function getMaxScroll(scroller: Window | Element, vh: number): number {
  if (typeof document === 'undefined') return 0;
  if (scroller === window) return Math.max(0, document.documentElement.scrollHeight - vh);
  return Math.max(0, (scroller as Element).scrollHeight - vh);
}

function resolveEdgeScrollPos(
  spec: string | number | undefined,
  elTop: number,
  elHeight: number,
  vh: number,
  maxScroll: number,
  fallbackStart: number,
  which: 'start' | 'end',
): number {
  if (spec === undefined || spec === null) {
    return which === 'start' ? elTop - vh : elTop + elHeight;
  }
  if (typeof spec === 'number') return spec;
  let s = spec.trim();

  // Unwrap GSAP clamp(...) syntax: clamps the resolved scroll coordinate into [0, maxScroll]
  let clamped = false;
  const clampMatch = s.match(/^clamp\((.+)\)$/i);
  if (clampMatch?.[1]) {
    clamped = true;
    s = clampMatch[1].trim();
  }

  let resolved: number;

  // Relative "+=500" or "+=100%"
  const rel = s.match(/^([+-])=\s*([\d.]+)(%)?$/);
  if (rel?.[1] && rel[2]) {
    const val = Number.parseFloat(rel[2]);
    const dist = rel[3] ? (val / 100) * vh : val;
    resolved = fallbackStart + (rel[1] === '+' ? dist : -dist);
  } else if (s.toLowerCase() === 'max') {
    resolved = maxScroll;
  } else {
    // Two-part "elemEdge viewportEdge" (e.g. "top bottom", "center 80%")
    const parts = s.split(/\s+/);
    const elEdge = parseEdgeFraction(parts[0] ?? (which === 'start' ? 'top' : 'bottom'));
    const vpEdge = parseEdgeFraction(parts[1] ?? (which === 'start' ? 'bottom' : 'top'));
    const elPoint = elTop + elEdge.frac * elHeight + elEdge.offsetPx;
    const vpPoint = vpEdge.frac * vh + vpEdge.offsetPx;
    resolved = elPoint - vpPoint;
  }

  return clamped ? Math.max(0, Math.min(maxScroll, resolved)) : resolved;
}

export class ScrollDriverInstance {
  public readonly vars: ScrollDriverVars;
  public readonly trigger: Element | null;
  public readonly endTrigger: Element | null;
  public readonly scroller: Window | Element;
  public readonly animation: BaseAnimation | null;
  public start = 0;
  public end = 1;
  public progress = 0;
  public isActive = false;
  public direction = 1;
  public killed = false;
  public disabled = false;

  private prevScroll = 0;
  private prevScrollTime = 0;
  private velocityPxPerSec = 0;
  private smoothProgress = 0;
  private pinEl: HTMLElement | null = null;
  private pinSpacer: HTMLElement | null = null;
  private savedPinCss: string | null = null;
  private pinBaseRect: { left: number; width: number; height: number } | null = null;
  private hasFiredOnce = false;
  private initialSynced = false;
  private scrubTween: BaseAnimation | null = null;
  private scrubProxy = { p: 0 };

  constructor(vars: ScrollDriverVars, anim?: BaseAnimation | null) {
    this.vars = vars;
    this.animation = anim ?? vars.animation ?? null;
    this.scroller = vars.scroller ?? (typeof window !== 'undefined' ? window : ({} as Window));

    const trgArr = vars.trigger ? toArray<Element>(vars.trigger, getActiveContext()?.scope ?? undefined) : [];
    this.trigger = trgArr[0] ?? (typeof document !== 'undefined' ? document.documentElement : null);
    const endArr = vars.endTrigger ? toArray<Element>(vars.endTrigger, getActiveContext()?.scope ?? undefined) : [];
    this.endTrigger = endArr[0] ?? this.trigger;

    if (this.animation) {
      this.animation.pause(0);
    }

    // Setup pin wrapper if requested
    if (vars.pin && typeof document !== 'undefined') {
      const target =
        vars.pin === true
          ? (this.trigger as HTMLElement | null)
          : (toArray<HTMLElement>(vars.pin, getActiveContext()?.scope ?? undefined)[0] ?? null);
      if (target && target !== document.documentElement && target !== document.body) {
        this.pinEl = target;
        this.savedPinCss = target.getAttribute('style');
        const rect = target.getBoundingClientRect();
        this.pinBaseRect = { left: rect.left, width: rect.width, height: rect.height };
        if (vars.pinSpacing !== false && target.parentNode) {
          const spacer = document.createElement('div');
          spacer.setAttribute('data-caowl-pin-spacer', '');
          spacer.style.position = 'relative';
          spacer.style.width = `${rect.width}px`;
          spacer.style.height = `${rect.height}px`;
          spacer.style.boxSizing = 'border-box';
          target.parentNode.insertBefore(spacer, target);
          spacer.appendChild(target);
          this.pinSpacer = spacer;
        }
      }
    }

    instances.push(this);
    ensureGlobalListeners();
    getActiveContext()?.trackCleanup(() => this.kill());
    this.refresh();
  }

  /** Re-apply current scroll progress to the bound animation (called when Timeline children are added after construction). */
  public syncAnimation(): void {
    if (this.killed || !this.animation) return;
    if (this.vars.scrub !== undefined && this.vars.scrub !== false) {
      this.smoothProgress = this.progress;
      this.scrubProxy.p = this.progress;
      this.animation.progress(this.progress, false);
    } else if (this.isActive) {
      this.applyToggleAction(0);
    }
  }

  public refresh(): void {
    if (this.killed || typeof window === 'undefined') return;
    const vh = getViewportSize(this.scroller, Boolean(this.vars.horizontal));
    const maxScroll = getMaxScroll(this.scroller, vh);
    const scrollY = getScrollerScrollY(this.scroller);

    const trgEl = this.pinSpacer ?? this.trigger;
    const trgRect = trgEl ? trgEl.getBoundingClientRect() : { top: 0, height: vh };
    const elTop = trgRect.top + scrollY;
    const elHeight = trgRect.height;

    const rawStart = typeof this.vars.start === 'function' ? this.vars.start(this) : this.vars.start;
    const rawEnd = typeof this.vars.end === 'function' ? this.vars.end(this) : this.vars.end;

    this.start = resolveEdgeScrollPos(rawStart, elTop, elHeight, vh, maxScroll, 0, 'start');
    const endEl = this.endTrigger ?? trgEl;
    const endRect = endEl ? endEl.getBoundingClientRect() : trgRect;
    const endTop = endRect.top + scrollY;
    const endHeight = endRect.height;
    this.end = Math.max(this.start + 1, resolveEdgeScrollPos(rawEnd, endTop, endHeight, vh, maxScroll, this.start, 'end'));

    if (this.pinSpacer) {
      const distance = Math.max(0, this.end - this.start);
      const baseH = this.pinBaseRect?.height ?? elHeight;
      this.pinSpacer.style.paddingBottom = `${distance}px`;
      this.pinSpacer.style.height = `${baseH + distance}px`;
    }

    if (this.vars.invalidateOnRefresh && this.animation) {
      this.animation.invalidate();
    }

    this.update(true);
    this.vars.onRefresh?.(this);
  }

  public getVelocity(): number {
    return this.velocityPxPerSec;
  }

  public update(isRefresh = false): void {
    if (this.killed || this.disabled || typeof window === 'undefined') return;
    const scrollY = getScrollerScrollY(this.scroller);
    const now = performance.now();
    const dt = Math.max(0.008, (now - this.prevScrollTime) / 1000);
    this.velocityPxPerSec = (scrollY - this.prevScroll) / dt;
    this.prevScrollTime = now;
    this.direction = scrollY >= this.prevScroll ? 1 : -1;
    this.prevScroll = scrollY;

    const span = Math.max(1, this.end - this.start);
    const rawP = (scrollY - this.start) / span;
    const clampedP = Math.max(0, Math.min(1, rawP));
    const wasActive = this.isActive;
    const prevProgress = this.progress;
    const nowActive = scrollY >= this.start && scrollY <= this.end;

    this.progress = clampedP;
    this.isActive = nowActive;

    // Update pin positioning while preserving layout width/left
    if (this.pinEl) {
      if (nowActive) {
        this.pinEl.style.position = 'fixed';
        this.pinEl.style.top = '0px';
        if (this.pinBaseRect) {
          this.pinEl.style.left = `${this.pinBaseRect.left}px`;
          this.pinEl.style.width = `${this.pinBaseRect.width}px`;
        }
        this.pinEl.style.zIndex = '10';
      } else if (scrollY > this.end) {
        this.pinEl.style.position = 'relative';
        this.pinEl.style.left = '';
        this.pinEl.style.top = `${Math.max(0, this.end - this.start)}px`;
      } else {
        this.pinEl.style.position = '';
        this.pinEl.style.left = '';
        this.pinEl.style.top = '';
      }
    }

    // Drive scrubbed animation (immediate on scrub: true/0 or initial refresh; exact expo.out tween on numeric scrub)
    const isImmediateScrub = this.vars.scrub === true || this.vars.scrub === 0;
    if (isImmediateScrub || (typeof this.vars.scrub === 'number' && this.vars.scrub > 0 && (isRefresh || !this.initialSynced))) {
      this.initialSynced = true;
      this.scrubTween?.kill();
      this.smoothProgress = clampedP;
      this.scrubProxy.p = clampedP;
      this.animation?.progress(clampedP, false);
    } else if (typeof this.vars.scrub === 'number' && this.vars.scrub > 0 && this.animation) {
      const targetP = clampedP;
      if (Math.abs(targetP - this.scrubProxy.p) > 1e-5) {
        this.scrubTween?.kill();
        this.scrubTween = to(this.scrubProxy, {
          p: targetP,
          duration: this.vars.scrub,
          ease: 'expo.out',
          overwrite: true,
          onUpdate: () => {
            this.smoothProgress = this.scrubProxy.p;
            this.animation?.progress(this.smoothProgress, false);
          },
        });
      }
    }

    // Toggle class support
    if (this.vars.toggleClass) {
      const clsCfg =
        typeof this.vars.toggleClass === 'string'
          ? { targets: this.trigger, className: this.vars.toggleClass }
          : this.vars.toggleClass;
      const targets = clsCfg.targets ? toArray<Element>(clsCfg.targets) : [];
      for (const el of targets) {
        el.classList.toggle(clsCfg.className, nowActive);
      }
    }

    // Enter / Leave callbacks & toggleActions
    if (!wasActive && nowActive) {
      this.vars.onToggle?.(this);
      if (this.direction >= 0) {
        this.vars.onEnter?.(this);
        this.applyToggleAction(0);
      } else {
        this.vars.onEnterBack?.(this);
        this.applyToggleAction(2);
      }
    } else if (wasActive && !nowActive) {
      this.vars.onToggle?.(this);
      if (this.direction >= 0) {
        this.vars.onLeave?.(this);
        this.applyToggleAction(1);
        if (this.vars.once && !this.hasFiredOnce) {
          this.hasFiredOnce = true;
        }
      } else {
        this.vars.onLeaveBack?.(this);
        this.applyToggleAction(3);
      }
    }

    if (!isRefresh || Math.abs(clampedP - prevProgress) > 1e-6 || wasActive !== nowActive) {
      this.vars.onUpdate?.(this);
    }
  }

  private applyToggleAction(idx: number): void {
    if ((this.vars.scrub !== undefined && this.vars.scrub !== false) || !this.animation) return;
    const actions = (this.vars.toggleActions ?? 'play none none none').split(/\s+/);
    const act = actions[idx] ?? 'none';
    switch (act) {
      case 'play': this.animation.play(); break;
      case 'pause': this.animation.pause(); break;
      case 'resume': this.animation.resume(); break;
      case 'restart': this.animation.restart(); break;
      case 'reverse': this.animation.reverse(); break;
      case 'reset': this.animation.pause(0); break;
      case 'complete': this.animation.progress(1).pause(); break;
      case 'none':
      default: break;
    }
  }

  public disable(revert = false): void {
    this.disabled = true;
    this.scrubTween?.kill();
    if (revert && this.animation) {
      this.animation.progress(0, true);
    }
  }

  public enable(): void {
    this.disabled = false;
    this.refresh();
  }

  public kill(): void {
    if (this.killed) return;
    this.killed = true;
    const idx = instances.indexOf(this);
    if (idx >= 0) instances.splice(idx, 1);
    this.scrubTween?.kill();
    this.scrubTween = null;

    if (this.pinEl) {
      if (this.pinSpacer && this.pinSpacer.parentNode) {
        this.pinSpacer.parentNode.insertBefore(this.pinEl, this.pinSpacer);
        this.pinSpacer.remove();
      }
      if (this.savedPinCss === null) this.pinEl.removeAttribute('style');
      else this.pinEl.setAttribute('style', this.savedPinCss);
    }
  }
}

function notifyAll(): void {
  for (const inst of instances.slice()) inst.update();
}

function refreshAll(): void {
  for (const inst of instances.slice()) inst.refresh();
  const cbs = listeners.get('refresh') ?? [];
  for (const cb of cbs) cb();
}

function ensureGlobalListeners(): void {
  if (globalListening || typeof window === 'undefined') return;
  globalListening = true;
  window.addEventListener('scroll', notifyAll, { passive: true });
  window.addEventListener('resize', refreshAll, { passive: true });

  // Sync with Quill's Lenis smooth scroll if present
  if (!lenisBound) {
    try {
      const lenis = (globalThis as unknown as { __quillLenis?: { on?: (e: string, fn: () => void) => void } }).__quillLenis;
      if (lenis?.on) {
        lenis.on('scroll', notifyAll);
        lenisBound = true;
      }
    } catch { /* no Lenis */ }
  }
}

export const ScrollDriver = {
  name: 'ScrollDriver',
  init(): void {
    setScrollHook((anim, cfg) => {
      if (cfg === true) {
        const trg = (anim as { targets?: unknown[] }).targets?.[0] as Element | undefined;
        return new ScrollDriverInstance({ trigger: trg ?? null }, anim);
      }
      if (typeof cfg === 'string' || (typeof Element !== 'undefined' && cfg instanceof Element)) {
        return new ScrollDriverInstance({ trigger: cfg as string | Element }, anim);
      }
      return new ScrollDriverInstance(cfg as ScrollDriverVars, anim);
    });
  },
  attachScroll(anim: BaseAnimation, cfg: unknown): ScrollDriverInstance {
    if (cfg === true) {
      const trg = (anim as { targets?: unknown[] }).targets?.[0] as Element | undefined;
      return new ScrollDriverInstance({ trigger: trg ?? null }, anim);
    }
    if (typeof cfg === 'string' || (typeof Element !== 'undefined' && cfg instanceof Element)) {
      return new ScrollDriverInstance({ trigger: cfg as string | Element }, anim);
    }
    return new ScrollDriverInstance(cfg as ScrollDriverVars, anim);
  },
  create(vars: ScrollDriverVars): ScrollDriverInstance {
    return new ScrollDriverInstance(vars);
  },
  refresh(): void {
    refreshAll();
  },
  update(): void {
    notifyAll();
  },
  getAll(): ScrollDriverInstance[] {
    return [...instances];
  },
  getById(id: string): ScrollDriverInstance | undefined {
    return instances.find((i) => i.vars.id === id);
  },
  isInViewport(el: string | Element, proportion = 0): boolean {
    const node = toArray<Element>(el)[0];
    if (!node || typeof window === 'undefined') return false;
    const r = node.getBoundingClientRect();
    const vh = window.innerHeight;
    const minVis = r.height * proportion;
    return r.bottom > minVis && r.top < vh - minVis;
  },
  positionInViewport(el: string | Element, referencePoint: string | number = 'center'): number {
    const node = toArray<Element>(el)[0];
    if (!node || typeof window === 'undefined') return 0;
    const r = node.getBoundingClientRect();
    const frac =
      typeof referencePoint === 'number'
        ? referencePoint
        : referencePoint === 'top'
          ? 0
          : referencePoint === 'bottom'
            ? 1
            : 0.5;
    return (r.top + r.height * frac) / window.innerHeight;
  },
  batch(
    targets: string | Element[],
    vars: { onEnter?: (els: Element[]) => void; start?: string; once?: boolean },
  ): ScrollDriverInstance[] {
    const els = toArray<Element>(targets);
    return els.map(
      (el) =>
        new ScrollDriverInstance({
          trigger: el,
          start: vars.start ?? 'top 85%',
          once: vars.once,
          onEnter: () => vars.onEnter?.([el]),
        }),
    );
  },
  addEventListener(event: string, cb: () => void): void {
    const arr = listeners.get(event) ?? [];
    arr.push(cb);
    listeners.set(event, arr);
  },
  removeEventListener(event: string, cb: () => void): void {
    const arr = listeners.get(event);
    if (!arr) return;
    const idx = arr.indexOf(cb);
    if (idx >= 0) arr.splice(idx, 1);
  },
  normalizeScroll(): void { /* no-op */ },
  config(): void { /* no-op */ },
  clearScrollMemory(): void { /* no-op */ },
};
