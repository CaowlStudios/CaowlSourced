/**
 * Clean-room MIT Deterministic Motion Engine (@caowlsourced/core).
 *
 * Implements:
 *  - Master rAF ticker driven strictly by `performance.now()` (100% compatible with virtual-clock testing)
 *  - Tweens (`to`, `from`, `fromTo`, `set`, `delayedCall`, `killTweensOf`, `isTweening`)
 *  - Deterministic Timelines with full position grammar (`"+="`, `"-="`, `"<"`, `">"`, `"<0.2"`, `"label+=0.1"`)
 *  - `overwrite: 'auto' | true | false` per target + property
 *  - `stagger` (number or object with `each`, `amount`, `from`, `grid`, `axis`, `ease`)
 *  - `quickTo` & `quickSetter`
 *  - Scoped `context(root)` with total `revert()` (React StrictMode / Quill teardown safe)
 *  - `matchMedia()` with automatic per-breakpoint context revert
 *  - Plugin hook registry for `ScrollDriver`, `TextSplitter`, `LayoutFlip`, `DragController`, etc.
 */
import { parseEase, type EaseFn } from './eases.js';
import {
  canonicalProp,
  getProperty,
  measureCssLengthPx,
  resolveRelativeValue,
  setProperty,
  TRANSFORM_PROPS,
} from './transforms.js';
import { distribute, getUnit, interpolate, isColorString, parseNum, toArray, utils } from './utils.js';

export type TweenVars = Record<string, unknown>;
export type TickerCallback = (time: number, deltaTime: number, frame: number) => void;

const RESERVED_KEYS = new Set([
  'duration',
  'delay',
  'ease',
  'stagger',
  'repeat',
  'repeatDelay',
  'repeatRefresh',
  'yoyo',
  'yoyoEase',
  'paused',
  'reversed',
  'immediateRender',
  'overwrite',
  'id',
  'data',
  'scrollTrigger',
  'scrollDriver',
  'onStart',
  'onStartParams',
  'onUpdate',
  'onUpdateParams',
  'onComplete',
  'onCompleteParams',
  'onRepeat',
  'onRepeatParams',
  'onReverseComplete',
  'onReverseCompleteParams',
  'onInterrupt',
  'keyframes',
  'defaults',
  'runBackwards',
  'startAt',
  'lazy',
  'callbackScope',
  'inherit',
]);

// --- Plugin Registry Hooks ---
export interface EnginePlugin {
  name: string;
  init?: (core: OpenMotionAPI) => void;
  /** Called when a tween carries `scrollTrigger` / `scrollDriver` config. */
  attachScroll?: (anim: BaseAnimation, config: unknown) => unknown;
  /** Property interceptors (e.g., drawSVG, text, scrambleText, morphSVG, motionPath, physics2D). */
  propHandlers?: Record<string, PropHandler>;
}

export interface PropHandler {
  init?: (target: unknown, rawValue: unknown, startValue: unknown, tween: Tween) => {
    render: (p: number) => void;
  };
}

const registeredPlugins = new Map<string, EnginePlugin>();
const propHandlers = new Map<string, PropHandler>();
let scrollHook: ((anim: BaseAnimation, config: unknown) => unknown) | null = null;

// --- Global Defaults & Context Stack ---
let globalDefaults: TweenVars = { duration: 0.5, ease: 'power1.out' };
const contextStack: MotionContext[] = [];
const activeAnimations = new Set<BaseAnimation>();
const tweensByTarget = new WeakMap<object, Set<Tween>>();

function currentContext(): MotionContext | null {
  return contextStack.length > 0 ? contextStack[contextStack.length - 1]! : null;
}

function trackTargetTween(target: object, tween: Tween): void {
  let set = tweensByTarget.get(target);
  if (!set) {
    set = new Set();
    tweensByTarget.set(target, set);
  }
  set.add(tween);
}

function untrackTargetTween(target: object, tween: Tween): void {
  const set = tweensByTarget.get(target);
  if (set) set.delete(tween);
}

// --- Master Ticker ---
class Ticker {
  private callbacks: TickerCallback[] = [];
  private lazyFlushes: Array<() => void> = [];
  private rafId: number | null = null;
  private lastNow = 0;
  private startNow = 0;
  private running = false;
  public frame = 0;
  public time = 0;

  private ensureRunning(): void {
    if (this.running || typeof requestAnimationFrame === 'undefined') return;
    this.running = true;
    this.startNow = performance.now();
    this.lastNow = this.startNow;
    this.rafId = requestAnimationFrame(this.tick);
  }

  public scheduleLazyFlush(fn: () => void): void {
    this.lazyFlushes.push(fn);
    this.ensureRunning();
  }

  private tick = (nowArg?: number): void => {
    if (!this.running) return;
    const now = typeof nowArg === 'number' && Number.isFinite(nowArg) ? nowArg : performance.now();
    const dtMs = Math.max(0, Math.min(500, now - this.lastNow));
    this.lastNow = now;
    this.time = (now - this.startNow) / 1000;
    this.frame++;

    // Advance animations and custom ticker listeners only when time has actually elapsed (never pass dtMs === 0)
    if (dtMs > 0) {
      if (this.lazyFlushes.length > 0) {
        const flushes = this.lazyFlushes.splice(0, this.lazyFlushes.length);
        for (const fn of flushes) {
          try { fn(); } catch { /* ignore */ }
        }
      }

      const snapshot = Array.from(activeAnimations);
      for (const anim of snapshot) {
        if (anim.parent || anim._paused || anim._killed) continue;
        anim._step(dtMs / 1000);
      }

      const cbs = this.callbacks.slice();
      for (const cb of cbs) {
        try {
          cb(this.time, dtMs, this.frame);
        } catch (err) {
          console.error('[open-motion ticker]', err);
        }
      }
    }

    if (activeAnimations.size > 0 || this.callbacks.length > 0 || this.lazyFlushes.length > 0) {
      this.rafId = requestAnimationFrame(this.tick);
    } else {
      this.running = false;
      this.rafId = null;
    }
  };

  public wake(): void {
    this.ensureRunning();
  }

  public add(cb: TickerCallback): TickerCallback {
    if (!this.callbacks.includes(cb)) this.callbacks.push(cb);
    currentContext()?.trackCleanup(() => this.remove(cb));
    this.ensureRunning();
    return cb;
  }

  public remove(cb: TickerCallback): void {
    const idx = this.callbacks.indexOf(cb);
    if (idx >= 0) this.callbacks.splice(idx, 1);
  }

  public deltaRatio(fps = 60): number {
    const ideal = 1000 / fps;
    return Math.min(5, Math.max(0.01, (performance.now() - this.lastNow) / ideal || 1));
  }

  public lagSmoothing(): void { /* no-op */ }
  public fps(): void { /* no-op */ }
}

export const ticker = new Ticker();

// --- Base Animation Class ---
export abstract class BaseAnimation {
  public parent: Timeline | null = null;
  public _startTime = 0; // start offset inside parent timeline (or global)
  public _duration = 0.5;
  public _delay = 0;
  public _repeat = 0;
  public _repeatDelay = 0;
  public _yoyo = false;
  public _timeScale = 1;
  public _time = 0;
  public _totalTime = 0;
  public _iteration = 0;
  public _paused = false;
  public _reversed = false;
  public _started = false;
  public _completed = false;
  public _killed = false;
  public vars: TweenVars;
  public data: unknown;
  public scrollTrigger: unknown = null;

  constructor(vars: TweenVars) {
    this.vars = vars;
    this._delay = parseNum(vars.delay, 0);
    this._repeat = typeof vars.repeat === 'number' ? vars.repeat : 0;
    this._repeatDelay = parseNum(vars.repeatDelay, 0);
    this._yoyo = Boolean(vars.yoyo);
    this._paused = Boolean(vars.paused);
    this._reversed = Boolean(vars.reversed);
    this.data = vars.data;
    currentContext()?.trackAnimation(this);
  }

  public duration(): number;
  public duration(value: number): this;
  public duration(value?: number): number | this {
    if (value === undefined) return this._duration;
    this._duration = Math.max(0, value);
    return this;
  }

  public totalDuration(): number {
    if (this._repeat === -1) return 1e12;
    return this._duration + Math.max(0, this._repeat) * (this._duration + this._repeatDelay);
  }

  public delay(): number;
  public delay(value: number): this;
  public delay(value?: number): number | this {
    if (value === undefined) return this._delay;
    this._delay = Math.max(0, value);
    return this;
  }

  public repeat(): number;
  public repeat(value: number): this;
  public repeat(value?: number): number | this {
    if (value === undefined) return this._repeat;
    this._repeat = value;
    return this;
  }

  public yoyo(): boolean;
  public yoyo(value: boolean): this;
  public yoyo(value?: boolean): boolean | this {
    if (value === undefined) return this._yoyo;
    this._yoyo = value;
    return this;
  }

  public totalTime(): number;
  public totalTime(value: number, suppressEvents?: boolean): this;
  public totalTime(value?: number, suppressEvents = false): number | this {
    if (value === undefined) return this._totalTime;
    this.renderAt(value, suppressEvents);
    return this;
  }

  public iteration(): number;
  public iteration(value: number): this;
  public iteration(value?: number): number | this {
    if (value === undefined) return this._iteration + 1;
    const cycle = this._duration + this._repeatDelay;
    this.renderAt(Math.max(0, value - 1) * cycle, false);
    return this;
  }

  public eventCallback(type: string, callback?: ((...args: unknown[]) => void) | null): unknown {
    if (arguments.length === 1) return this.vars[type];
    this.vars[type] = callback ?? undefined;
    return this;
  }

  public timeScale(): number;
  public timeScale(value: number): this;
  public timeScale(value?: number): number | this {
    if (value === undefined) return this._timeScale;
    this._timeScale = value;
    return this;
  }

  public paused(): boolean;
  public paused(value: boolean): this;
  public paused(value?: boolean): boolean | this {
    if (value === undefined) return this._paused;
    this._paused = value;
    if (!value && !this._killed && !this.parent) {
      activeAnimations.add(this);
      ticker.wake();
    }
    return this;
  }

  public reversed(): boolean;
  public reversed(value: boolean): this;
  public reversed(value?: boolean): boolean | this {
    if (value === undefined) return this._reversed;
    this._reversed = value;
    return this;
  }

  public play(from?: number | string | null): this {
    if (from !== undefined && from !== null) this.seek(from);
    this._reversed = false;
    this._paused = false;
    if (!this.parent) {
      activeAnimations.add(this);
      ticker.wake();
    }
    return this;
  }

  public pause(atTime?: number | string | null): this {
    if (atTime !== undefined && atTime !== null) this.seek(atTime);
    this._paused = true;
    return this;
  }

  public resume(): this {
    this._paused = false;
    if (!this.parent) {
      activeAnimations.add(this);
      ticker.wake();
    }
    return this;
  }

  public reverse(from?: number | string | null): this {
    if (from !== undefined && from !== null) this.seek(from);
    this._reversed = true;
    this._paused = false;
    this._completed = false;
    if (!this.parent) {
      activeAnimations.add(this);
      ticker.wake();
    }
    return this;
  }

  public restart(includeDelay = false): this {
    this._completed = false;
    this._started = false;
    this._reversed = false;
    this._paused = false;
    this._totalTime = includeDelay ? -this._delay : 0;
    this.renderAt(0, false);
    if (!this.parent) {
      activeAnimations.add(this);
      ticker.wake();
    }
    return this;
  }

  public progress(): number;
  public progress(value: number, suppressEvents?: boolean): this;
  public progress(value?: number, suppressEvents = false): number | this {
    if (value === undefined) {
      return this._duration > 0 ? Math.max(0, Math.min(1, this._time / this._duration)) : this._completed ? 1 : 0;
    }
    const clamped = Math.max(0, Math.min(1, value));
    this.renderAt(clamped * this._duration, suppressEvents);
    return this;
  }

  public totalProgress(): number;
  public totalProgress(value: number, suppressEvents?: boolean): this;
  public totalProgress(value?: number, suppressEvents = false): number | this {
    const td = this._repeat === -1 ? this._duration : this.totalDuration();
    if (value === undefined) return td > 0 ? Math.max(0, Math.min(1, (this._repeat === -1 ? this._time : this._totalTime) / td)) : 1;
    const clamped = Math.max(0, Math.min(1, value));
    this.renderAt(clamped * td, suppressEvents);
    return this;
  }

  public time(): number;
  public time(value: number, suppressEvents?: boolean): this;
  public time(value?: number, suppressEvents = false): number | this {
    if (value === undefined) return this._time;
    this.renderAt(value, suppressEvents);
    return this;
  }

  public seek(pos: number | string, suppressEvents = false): this {
    const t = typeof pos === 'number' ? pos : 0;
    return this.time(t, suppressEvents);
  }

  public isActive(): boolean {
    return !this._paused && !this._killed && !this._completed;
  }

  public _step(dtSec: number): void {
    const scaled = dtSec * this._timeScale * (this._reversed ? -1 : 1);
    let nextTotal = this._totalTime + scaled;
    // Infinite repeat animations with negative timeScale wrap cleanly instead of freezing at 0
    if (this._repeat === -1 && this._duration > 0 && scaled < 0 && nextTotal < 0) {
      const cycle = this._duration + this._repeatDelay;
      if (cycle > 0) {
        nextTotal = ((nextTotal % cycle) + cycle) % cycle;
      }
    }
    this.renderAt(nextTotal, false);
  }

  public abstract renderAt(rawTotalTime: number, suppressEvents: boolean): void;
  public abstract invalidate(): this;
  public abstract revert(): this;

  public kill(): this {
    this._killed = true;
    activeAnimations.delete(this);
    if (this.scrollTrigger && typeof (this.scrollTrigger as { kill?: () => void }).kill === 'function') {
      (this.scrollTrigger as { kill: () => void }).kill();
    }
    return this;
  }

  public then(onFulfilled?: (v: void) => unknown): Promise<unknown> {
    return new Promise<void>((resolve) => {
      if (this._completed || this._killed) {
        resolve();
        return;
      }
      const prev = this.vars.onComplete as (() => void) | undefined;
      this.vars.onComplete = () => {
        prev?.();
        resolve();
      };
    }).then(onFulfilled);
  }

  protected fireCallback(name: string): void {
    const fn = this.vars[name];
    if (typeof fn === 'function') {
      const params = Array.isArray(this.vars[`${name}Params`]) ? (this.vars[`${name}Params`] as unknown[]) : [];
      try {
        (fn as (...a: unknown[]) => void).apply(this.vars.callbackScope ?? this, params);
      } catch (err) {
        console.error(`[open-motion ${name}]`, err);
      }
    }
  }
}

interface PropTween {
  target: unknown;
  prop: string;
  canon: string;
  apply: (p: number) => void;
  savedInline?: string | null;
}

export class Tween extends BaseAnimation {
  public readonly targets: unknown[];
  private readonly fromVars: TweenVars | null;
  private readonly toVars: TweenVars;
  private readonly kind: 'to' | 'from' | 'fromTo' | 'set';
  private readonly ease: EaseFn;
  private readonly yoyoEase: EaseFn | null;
  private propTweens: PropTween[] = [];
  private initialized = false;
  private savedStyles: Array<{ el: Element; cssText: string | null }> = [];
  private startOffsets: number[] = [];

  constructor(
    kind: 'to' | 'from' | 'fromTo' | 'set',
    targets: unknown,
    fromVars: TweenVars | null,
    toVars: TweenVars,
    skipImmediateRender = false,
  ) {
    const mergedVars: TweenVars = { ...globalDefaults, ...toVars };
    if (kind === 'set') mergedVars.duration = 0;
    super(mergedVars);

    this.kind = kind;
    this.targets = toArray(targets, currentContext()?.scope ?? undefined);
    this.fromVars = fromVars;
    this.toVars = mergedVars;
    this._duration = Math.max(0, parseNum(mergedVars.duration, kind === 'set' ? 0 : 0.5));
    this.ease = parseEase(mergedVars.ease as string | EaseFn | undefined);
    this.yoyoEase = mergedVars.yoyoEase
      ? mergedVars.yoyoEase === true
        ? this.ease
        : parseEase(mergedVars.yoyoEase as string | EaseFn)
      : null;

    // Handle overwrite: true BEFORE tracking `this` so we never kill the tween we just created!
    if (mergedVars.overwrite === true) {
      for (const tgt of this.targets) killTweensOf(tgt);
    }

    // Save initial inline style attributes for complete revert()
    for (const tgt of this.targets) {
      if (typeof Element !== 'undefined' && tgt instanceof Element) {
        this.savedStyles.push({ el: tgt, cssText: tgt.getAttribute('style') });
      }
      if (tgt && typeof tgt === 'object') {
        trackTargetTween(tgt, this);
      }
    }

    // Compute per-target stagger offsets
    this.startOffsets = this.computeStaggerOffsets(mergedVars.stagger);
    const maxStagger = this.startOffsets.length > 0 ? Math.max(...this.startOffsets) : 0;
    this._duration = this._duration + maxStagger;

    // Match GSAP's lazy batching: `set` applies immediately; `from`/`fromTo` apply on first tick
    // unless `immediateRender: true` or `lazy: false` is explicitly specified.
    const explicitImmediate = mergedVars.immediateRender === true || mergedVars.lazy === false;
    const defaultImmediate = kind === 'set';
    const shouldImmediate =
      !skipImmediateRender &&
      (mergedVars.immediateRender === false ? false : explicitImmediate || defaultImmediate);

    if (shouldImmediate) {
      this.ensureInitialized();
      this.applyProgress(0);
    }

    // Attach ScrollDriver/ScrollTrigger if present
    const stCfg = mergedVars.scrollTrigger ?? mergedVars.scrollDriver;
    if (stCfg && scrollHook) {
      this.scrollTrigger = scrollHook(this, stCfg);
    } else if (!skipImmediateRender && !this.parent && !this._paused && kind !== 'set') {
      this._totalTime = -this._delay;
      activeAnimations.add(this);
      ticker.wake();
    } else if (!skipImmediateRender && kind === 'set' && !this._delay && !stCfg) {
      this.ensureInitialized();
      this.applyProgress(1);
      this._completed = true;
      this.fireCallback('onComplete');
    } else if (!skipImmediateRender && kind === 'set' && this._delay > 0) {
      this._totalTime = -this._delay;
      activeAnimations.add(this);
      ticker.wake();
    }
  }

  public _wantsImmediateRender(): boolean {
    if (this.toVars.immediateRender === false) return false;
    return this.kind === 'from' || this.kind === 'fromTo' || this.toVars.immediateRender === true;
  }

  public _applyImmediateStart(): void {
    if (this._killed || this.initialized) return;
    this.ensureInitialized();
    this.applyProgress(0);
  }

  public _killProps(target: object, canonProps: Set<string>): void {
    this.propTweens = this.propTweens.filter((pt) => !(pt.target === target && canonProps.has(pt.canon)));
    if (this.initialized && this.propTweens.length === 0) {
      this.kill();
    }
  }

  private computeStaggerOffsets(stagger: unknown): number[] {
    const n = this.targets.length;
    if (!stagger || n <= 1) return new Array(n).fill(0);
    if (typeof stagger === 'number') {
      return this.targets.map((_, i) => i * stagger);
    }
    if (typeof stagger === 'function') {
      return this.targets.map((t, i) =>
        Math.max(0, parseNum((stagger as (i: number, t: unknown, arr: unknown[]) => number)(i, t, this.targets), 0)),
      );
    }
    if (typeof stagger === 'object' && stagger !== null) {
      const cfg = stagger as {
        each?: number;
        amount?: number;
        from?: number | 'start' | 'end' | 'center' | 'edges' | 'random';
        grid?: [number, number] | 'auto';
        axis?: 'x' | 'y';
        ease?: string | EaseFn;
      };
      const dist = distribute({
        each: cfg.each,
        amount: cfg.amount,
        from: cfg.from,
        grid: cfg.grid,
        axis: cfg.axis,
        ease: cfg.ease ? parseEase(cfg.ease) : undefined,
      });
      return this.targets.map((t, i) => Math.max(0, dist(i, t, this.targets)));
    }
    return new Array(n).fill(0);
  }

  private ensureInitialized(): void {
    if (this.initialized) return;
    this.initialized = true;
    this.propTweens = [];

    const animKeys = new Set<string>();
    const collectKeys = (vars: TweenVars | null) => {
      if (!vars) return;
      for (const k of Object.keys(vars)) {
        if (!RESERVED_KEYS.has(k)) animKeys.add(k);
      }
    };
    collectKeys(this.fromVars);
    collectKeys(this.toVars);

    const overwriteAuto = this.toVars.overwrite === 'auto';

    for (let ti = 0; ti < this.targets.length; ti++) {
      const target = this.targets[ti];
      if (!target || typeof target !== 'object') continue;

      for (const rawKey of animKeys) {
        const canon = canonicalProp(rawKey);
        const startRaw = this.fromVars ? this.fromVars[rawKey] : undefined;
        const endRaw = this.toVars[rawKey];

        // Overwrite auto: kill only conflicting property tweens on this target
        if (overwriteAuto) {
          const existing = tweensByTarget.get(target);
          if (existing) {
            for (const other of existing) {
              if (other === this || other._killed || other._completed) continue;
              other.propTweens = other.propTweens.filter(
                (pt) => !(pt.target === target && pt.canon === canon),
              );
            }
          }
        }

        // Check plugin prop handlers first (drawSVG, text, scrambleText, physics2D, morphSVG, motionPath)
        const handler = propHandlers.get(rawKey) ?? propHandlers.get(canon);
        if (handler?.init) {
          const curVal = getProperty(target, rawKey);
          const built = handler.init(target, endRaw !== undefined ? endRaw : startRaw, curVal, this);
          if (built) {
            this.propTweens.push({ target, prop: rawKey, canon, apply: built.render });
            continue;
          }
        }

        const evalVal = (v: unknown) =>
          typeof v === 'function' ? (v as (i: number, t: unknown, arr: unknown[]) => unknown)(ti, target, this.targets) : v;

        const currentVal = getProperty(target, rawKey);
        let fromVal: unknown;
        let toVal: unknown;

        if (this.kind === 'fromTo') {
          fromVal = startRaw !== undefined ? evalVal(startRaw) : currentVal;
          toVal = endRaw !== undefined ? resolveRelativeValue(fromVal, evalVal(endRaw)) : currentVal;
        } else if (this.kind === 'from') {
          fromVal = startRaw !== undefined ? evalVal(startRaw) : currentVal;
          toVal = currentVal;
        } else if (this.kind === 'set') {
          const v = resolveRelativeValue(currentVal, evalVal(endRaw));
          fromVal = currentVal;
          toVal = v;
        } else {
          // 'to'
          fromVal = currentVal;
          toVal = resolveRelativeValue(currentVal, evalVal(endRaw));
        }

        if (rawKey === 'clearProps') {
          this.propTweens.push({
            target,
            prop: rawKey,
            canon,
            apply: (p) => {
              if (p >= 1) setProperty(target, 'clearProps', toVal);
            },
          });
          continue;
        }

        if (rawKey === 'transformOrigin' || rawKey === 'svgOrigin') {
          setProperty(target, rawKey, toVal);
          continue;
        }

        // Choose numeric, color, auto/mixed-unit length, or template interpolator
        const fromUnit = typeof fromVal === 'string' ? getUnit(fromVal) : '';
        const toUnit = typeof toVal === 'string' ? getUnit(toVal) : '';
        const targetUnit = toUnit || fromUnit;
        const isDom = typeof Element !== 'undefined' && target instanceof Element;
        const isAutoDim =
          isDom &&
          (rawKey === 'height' || rawKey === 'width') &&
          (String(toVal).trim() === 'auto' || String(fromVal).trim() === 'auto');
        const isMixedCssUnit =
          isDom &&
          !TRANSFORM_PROPS.has(canon) &&
          !rawKey.startsWith('--') &&
          fromUnit !== toUnit &&
          (toUnit !== '' || fromUnit !== '') &&
          typeof fromVal !== 'undefined' &&
          typeof toVal !== 'undefined' &&
          !isColorString(fromVal) &&
          !isColorString(toVal) &&
          /^(?:width|height|minWidth|maxWidth|minHeight|maxHeight|top|left|right|bottom|fontSize|padding|margin|gap|borderRadius)/i.test(rawKey);

        let applyFn: (p: number) => void;
        if (isColorString(fromVal) || isColorString(toVal)) {
          const fStr = isColorString(fromVal) ? fromVal : 'rgba(0,0,0,0)';
          const tStr = isColorString(toVal) ? toVal : 'rgba(0,0,0,0)';
          const interp = interpolate(fStr, tStr) as (p: number) => string;
          applyFn = (p) => setProperty(target, rawKey, interp(p));
        } else if (isAutoDim || isMixedCssUnit) {
          const el = target as Element;
          const fPx =
            typeof fromVal === 'number'
              ? fromVal
              : (measureCssLengthPx(el, rawKey, String(fromVal)) ?? parseNum(fromVal));
          const tPx =
            typeof toVal === 'number'
              ? toVal
              : (measureCssLengthPx(el, rawKey, String(toVal)) ?? parseNum(toVal));
          const endStr = String(toVal);
          const startStr = String(fromVal);
          applyFn = (p) => {
            if (p >= 1) {
              setProperty(target, rawKey, typeof toVal === 'number' ? toVal : endStr);
            } else if (p <= 0 && !isAutoDim) {
              setProperty(target, rawKey, typeof fromVal === 'number' ? fromVal : startStr);
            } else {
              setProperty(target, rawKey, `${fPx + (tPx - fPx) * p}px`);
            }
          };
        } else if (
          TRANSFORM_PROPS.has(canon) ||
          canon === 'autoAlpha' ||
          canon === 'opacity' ||
          (typeof fromVal === 'number' && typeof toVal === 'number')
        ) {
          const f = parseNum(fromVal);
          const t = parseNum(toVal);
          applyFn = (p) => {
            const v = f + (t - f) * p;
            if (targetUnit && rawKey !== 'opacity' && rawKey !== 'autoAlpha' && rawKey !== 'scale') {
              setProperty(target, rawKey, `${v}${targetUnit}`);
            } else {
              setProperty(target, rawKey, v);
            }
          };
        } else {
          const interp = interpolate(String(fromVal ?? ''), String(toVal ?? '')) as (p: number) => unknown;
          applyFn = (p) => setProperty(target, rawKey, interp(p));
        }

        this.propTweens.push({ target, prop: rawKey, canon, apply: applyFn });
      }
    }
  }

  private applyProgress(localTime: number, forceStart = false): void {
    const n = this.targets.length;
    const maxStagger = this.startOffsets.length > 0 ? Math.max(...this.startOffsets) : 0;
    const singleDur = Math.max(0, this._duration - maxStagger);

    // Map each propTween to its target's local progress
    const targetIdxMap = new Map<unknown, number>();
    for (let i = 0; i < n; i++) targetIdxMap.set(this.targets[i], i);

    for (const pt of this.propTweens) {
      const ti = targetIdxMap.get(pt.target) ?? 0;
      const offset = this.startOffsets[ti] ?? 0;
      let rawP: number;
      if (forceStart) {
        rawP = 0;
      } else if (singleDur <= 0) {
        rawP = localTime >= offset ? 1 : 0;
      } else {
        rawP = (localTime - offset) / singleDur;
      }
      const clamped = Math.max(0, Math.min(1, rawP));
      const easeFn = this._yoyo && this._iteration % 2 === 1 && this.yoyoEase ? this.yoyoEase : this.ease;
      const eased = easeFn(clamped);
      pt.apply(eased);
    }
  }

  public renderAt(rawTotalTime: number, suppressEvents = false): void {
    if (this._killed) return;
    if (rawTotalTime < 0) {
      if (this._started && this.initialized) {
        this._time = 0;
        this._completed = false;
        this.applyProgress(0, true);
      }
      this._totalTime = rawTotalTime;
      return;
    }

    const dur = this._duration;
    const td = this.totalDuration();
    const clampedTotal = Math.max(0, Math.min(td, rawTotalTime));

    let iteration = 0;
    let localTime = clampedTotal;

    if (dur > 0 && this._repeat !== 0) {
      const cycle = dur + this._repeatDelay;
      iteration = Math.floor(clampedTotal / cycle);
      if (this._repeat !== -1 && iteration > this._repeat) iteration = this._repeat;
      localTime = Math.min(dur, clampedTotal - iteration * cycle);
      if (this._yoyo && iteration % 2 === 1) {
        localTime = dur - localTime;
      }
    } else if (dur > 0) {
      localTime = Math.min(dur, clampedTotal);
    } else {
      localTime = 0;
    }

    this.ensureInitialized();

    const wasStarted = this._started;
    const prevIter = this._iteration;
    this._totalTime = clampedTotal;
    this._time = localTime;
    this._iteration = iteration;

    if (!wasStarted) {
      this._started = true;
      if (!suppressEvents) this.fireCallback('onStart');
    }

    this.applyProgress(dur > 0 ? localTime : 1, dur === 0 && rawTotalTime === 0 && this.kind === 'set' && Boolean(this.parent) && this._startTime > 0);

    if (!suppressEvents) {
      if (iteration !== prevIter && iteration > 0) this.fireCallback('onRepeat');
      this.fireCallback('onUpdate');
    }

    if (this._repeat !== -1 && clampedTotal >= td && !this._reversed) {
      if (!this._completed) {
        this._completed = true;
        if (!this.parent && !this.scrollTrigger) activeAnimations.delete(this);
        if (!suppressEvents) this.fireCallback('onComplete');
      }
    } else if (clampedTotal <= 0 && this._reversed) {
      if (!this.parent && !this.scrollTrigger) activeAnimations.delete(this);
      if (!suppressEvents) this.fireCallback('onReverseComplete');
    }
  }

  public invalidate(): this {
    this.initialized = false;
    this.propTweens = [];
    return this;
  }

  public revert(): this {
    this.kill();
    for (const s of this.savedStyles) {
      if (s.cssText === null) s.el.removeAttribute('style');
      else s.el.setAttribute('style', s.cssText);
    }
    return this;
  }

  public override kill(): this {
    for (const tgt of this.targets) {
      if (tgt && typeof tgt === 'object') untrackTargetTween(tgt, this);
    }
    return super.kill();
  }
}

export class Timeline extends BaseAnimation {
  private children: BaseAnimation[] = [];
  private labels = new Map<string, number>();
  private recentChild: BaseAnimation | null = null;
  private defaults: TweenVars;

  constructor(vars: TweenVars = {}) {
    super({ ...vars });
    this.defaults = (vars.defaults as TweenVars | undefined) ?? {};
    this._duration = 0;

    const stCfg = vars.scrollTrigger ?? vars.scrollDriver;
    if (stCfg && scrollHook) {
      this.scrollTrigger = scrollHook(this, stCfg);
    } else if (!this.parent && !this._paused) {
      this._totalTime = -this._delay;
      activeAnimations.add(this);
      ticker.wake();
    }
  }

  private resolvePosition(pos?: number | string): number {
    if (pos === undefined || pos === null) return this._duration;
    if (typeof pos === 'number') return Math.max(0, pos);
    const s = String(pos).trim();

    // Relative to end: "+=0.2", "-=0.2", "+=50%"
    const relEnd = s.match(/^([+-])=\s*([\d.]+)(%)?$/);
    if (relEnd?.[1] && relEnd[2]) {
      const val = Number.parseFloat(relEnd[2]);
      const delta = relEnd[3] ? (val / 100) * (this.recentChild?.totalDuration() ?? this._duration) : val;
      return Math.max(0, this._duration + (relEnd[1] === '+' ? delta : -delta));
    }

    // Relative to recent child start "<" or end ">" (with optional space: "< 0.5", "<+=0.2", ">-0.1")
    const arrow = s.match(/^([<>])\s*(?:([+-]?)=?\s*([\d.]+)(%)?)?$/);
    if (arrow?.[1]) {
      const base = this.recentChild
        ? arrow[1] === '<'
          ? this.recentChild._startTime
          : this.recentChild._startTime + this.recentChild.totalDuration()
        : this._duration;
      if (arrow[3]) {
        const sign = arrow[2] === '-' ? -1 : 1;
        const val = sign * Number.parseFloat(arrow[3]);
        const delta = arrow[4] ? (val / 100) * (this.recentChild?.totalDuration() ?? 0) : val;
        return Math.max(0, base + delta);
      }
      return Math.max(0, base);
    }

    // Label or label+=offset / label-=offset
    const lblMatch = s.match(/^([a-zA-Z_][\w-]*)(?:\s*([+-])=\s*([\d.]+))?$/);
    if (lblMatch?.[1]) {
      const base = this.labels.get(lblMatch[1]) ?? this._duration;
      if (lblMatch[2] && lblMatch[3]) {
        const d = Number.parseFloat(lblMatch[3]);
        return Math.max(0, base + (lblMatch[2] === '+' ? d : -d));
      }
      return Math.max(0, base);
    }

    const num = Number.parseFloat(s);
    return Number.isFinite(num) ? Math.max(0, num) : this._duration;
  }

  public override seek(pos: number | string, suppressEvents = false): this {
    const t = typeof pos === 'number' ? pos : this.resolvePosition(pos);
    return this.time(t, suppressEvents);
  }

  public getLabelTime(label: string): number {
    return this.labels.get(label) ?? -1;
  }

  private scheduleScrollSync(): void {
    const st = this.scrollTrigger as { syncAnimation?: () => void } | null;
    if (!st?.syncAnimation || this._scrollSyncScheduled) return;
    this._scrollSyncScheduled = true;
    queueMicrotask(() => {
      this._scrollSyncScheduled = false;
      if (!this._killed) st.syncAnimation?.();
    });
  }

  private _scrollSyncScheduled = false;

  public add(child: BaseAnimation | BaseAnimation[] | (() => void) | string, position?: number | string): this {
    const start = this.resolvePosition(position);
    if (Array.isArray(child)) {
      for (const item of child) this.add(item, start);
      return this;
    }
    if (typeof child === 'string') {
      this.labels.set(child, start);
      return this;
    }
    if (typeof child === 'function') {
      const cbTween = new Tween('set', {}, null, { onComplete: child }, true);
      return this.add(cbTween, start);
    }
    activeAnimations.delete(child);
    child.parent = this;
    child._startTime = start + child._delay;
    this.children.push(child);
    this.recentChild = child;
    const end = child._startTime + child.totalDuration();
    if (end < 1e11 && end > this._duration) this._duration = end;
    if (this.scrollTrigger) {
      this.scheduleScrollSync();
    } else if (child instanceof Tween && child._wantsImmediateRender()) {
      ticker.scheduleLazyFlush(() => {
        if (!this._killed && !child._killed) child._applyImmediateStart();
      });
    }
    return this;
  }

  public addLabel(label: string, position?: number | string): this {
    this.labels.set(label, this.resolvePosition(position));
    return this;
  }

  public addPause(position?: number | string, callback?: () => void): this {
    return this.add(() => {
      this.pause();
      callback?.();
    }, position);
  }

  public to(targets: unknown, vars: TweenVars, position?: number | string): this {
    const tw = new Tween('to', targets, null, { ...this.defaults, ...vars }, true);
    return this.add(tw, position);
  }

  public from(targets: unknown, vars: TweenVars, position?: number | string): this {
    const tw = new Tween('from', targets, vars, { ...this.defaults, ...vars }, true);
    return this.add(tw, position);
  }

  public fromTo(targets: unknown, fromVars: TweenVars, toVars: TweenVars, position?: number | string): this {
    const tw = new Tween('fromTo', targets, fromVars, { ...this.defaults, ...toVars }, true);
    return this.add(tw, position);
  }

  public set(targets: unknown, vars: TweenVars, position?: number | string): this {
    const tw = new Tween('set', targets, null, { ...this.defaults, ...vars }, true);
    return this.add(tw, position);
  }

  public call(fn: (...args: unknown[]) => void, params?: unknown[], position?: number | string): this {
    return this.add(() => fn(...(params ?? [])), position);
  }

  public tweenTo(position: number | string, vars: TweenVars = {}): Tween {
    const targetTime = this.resolvePosition(position);
    const current = this._time;
    const dur =
      typeof vars.duration === 'number'
        ? vars.duration
        : Math.abs(targetTime - current) / Math.max(0.001, Math.abs(this._timeScale));
    this.pause();
    const proxy = { t: current };
    return new Tween('fromTo', proxy, { t: current }, {
      ...vars,
      t: targetTime,
      duration: Math.max(0, dur),
      ease: vars.ease ?? 'none',
      onUpdate: () => {
        this.renderAt(proxy.t, false);
        if (typeof vars.onUpdate === 'function') vars.onUpdate();
      },
    });
  }

  public tweenFromTo(fromPos: number | string, toPos: number | string, vars: TweenVars = {}): Tween {
    const startT = this.resolvePosition(fromPos);
    const endT = this.resolvePosition(toPos);
    const dur =
      typeof vars.duration === 'number'
        ? vars.duration
        : Math.abs(endT - startT) / Math.max(0.001, Math.abs(this._timeScale));
    this.pause(startT);
    const proxy = { t: startT };
    return new Tween('fromTo', proxy, { t: startT }, {
      ...vars,
      t: endT,
      duration: Math.max(0, dur),
      ease: vars.ease ?? 'none',
      onUpdate: () => {
        this.renderAt(proxy.t, false);
        if (typeof vars.onUpdate === 'function') vars.onUpdate();
      },
    });
  }

  public clear(): this {
    for (const c of this.children) c.kill();
    this.children = [];
    this.labels.clear();
    this.recentChild = null;
    this._duration = 0;
    return this;
  }

  public getChildren(): BaseAnimation[] {
    return [...this.children];
  }

  public renderAt(rawTotalTime: number, suppressEvents = false): void {
    if (this._killed) return;
    if (rawTotalTime < 0) {
      this._totalTime = rawTotalTime;
      return;
    }
    const dur = this._duration;
    const td = this.totalDuration();
    const clampedTotal = Math.max(0, Math.min(td, rawTotalTime));

    let iteration = 0;
    let localTime = clampedTotal;
    if (dur > 0 && this._repeat !== 0) {
      const cycle = dur + this._repeatDelay;
      iteration = Math.floor(clampedTotal / cycle);
      if (this._repeat !== -1 && iteration > this._repeat) iteration = this._repeat;
      localTime = Math.min(dur, clampedTotal - iteration * cycle);
      if (this._yoyo && iteration % 2 === 1) localTime = dur - localTime;
    }

    const wasStarted = this._started;
    this._totalTime = clampedTotal;
    this._time = localTime;
    this._iteration = iteration;

    if (!wasStarted) {
      this._started = true;
      if (!suppressEvents) this.fireCallback('onStart');
      // Initialize immediateRender children (from/fromTo) in order before evaluating localTime
      for (const child of this.children) {
        if (!child._killed && child instanceof Tween && child._wantsImmediateRender()) {
          child._applyImmediateStart();
        }
      }
    }

    for (const child of this.children) {
      if (child._killed) continue;
      if (localTime >= child._startTime) {
        child.renderAt(localTime - child._startTime, suppressEvents);
      } else if (child._started) {
        child.renderAt(-0.0001, suppressEvents);
      }
    }

    if (!suppressEvents) this.fireCallback('onUpdate');

    if (this._repeat !== -1 && clampedTotal >= td && !this._reversed) {
      if (!this._completed) {
        this._completed = true;
        if (!this.parent && !this.scrollTrigger) activeAnimations.delete(this);
        if (!suppressEvents) this.fireCallback('onComplete');
      }
    } else if (clampedTotal <= 0 && this._reversed) {
      if (!this.parent && !this.scrollTrigger) activeAnimations.delete(this);
      if (!suppressEvents) this.fireCallback('onReverseComplete');
    }
  }

  public invalidate(): this {
    for (const c of this.children) c.invalidate();
    return this;
  }

  public revert(): this {
    for (let i = this.children.length - 1; i >= 0; i--) {
      this.children[i]!.revert();
    }
    return this.kill();
  }

  public override kill(): this {
    for (const c of this.children) c.kill();
    return super.kill();
  }
}

// --- Scoped Context (React StrictMode / Quill teardown safe) ---
export class MotionContext {
  public scope: Element | Document | null;
  public selector: (query: string) => Element[];
  private animations: BaseAnimation[] = [];
  private cleanups: Array<() => void> = [];
  private customMethods: Record<string, (...args: unknown[]) => unknown> = {};

  constructor(scope?: Element | Document | string | null) {
    if (typeof scope === 'string') {
      this.scope = typeof document !== 'undefined' ? document.querySelector(scope) : null;
    } else {
      this.scope = scope ?? null;
    }
    this.selector = utils.selector(this.scope);
  }

  public trackAnimation(anim: BaseAnimation): void {
    this.animations.push(anim);
  }

  public getTweens(): BaseAnimation[] {
    return this.animations.slice();
  }

  public trackCleanup(fn: () => void): void {
    this.cleanups.push(fn);
  }

  public add(fnOrName: ((ctx: MotionContext) => void) | string, fn?: (...args: unknown[]) => unknown): unknown {
    if (typeof fnOrName === 'string' && typeof fn === 'function') {
      const wrapped = (...args: unknown[]) => {
        contextStack.push(this);
        try {
          return fn(...args);
        } finally {
          contextStack.pop();
        }
      };
      this.customMethods[fnOrName] = wrapped;
      (this as unknown as Record<string, unknown>)[fnOrName] = wrapped;
      return wrapped;
    }
    if (typeof fnOrName === 'function') {
      contextStack.push(this);
      try {
        return fnOrName(this);
      } finally {
        contextStack.pop();
      }
    }
    return undefined;
  }

  /** Settle all non-zero animations to their readable end state and pause (used on Quill editor canvas at rest). */
  public settle(): void {
    for (const anim of this.animations) {
      if (anim._killed || anim._duration <= 0) continue;
      try {
        anim.progress(1, true).pause();
      } catch { /* ignore */ }
    }
  }

  public revert(): void {
    for (let i = this.cleanups.length - 1; i >= 0; i--) {
      try {
        this.cleanups[i]!();
      } catch { /* ignore */ }
    }
    this.cleanups = [];
    for (let i = this.animations.length - 1; i >= 0; i--) {
      try {
        this.animations[i]!.revert();
      } catch { /* ignore */ }
    }
    this.animations = [];
  }

  public kill(): void {
    this.revert();
  }
}

// --- MatchMedia ---
export class MatchMediaController {
  private entries: Array<{
    queries: Record<string, string> | string;
    mqls: MediaQueryList[];
    ctx: MotionContext | null;
    cleanupFn: (() => void) | null;
    cb: (ctx: { conditions: Record<string, boolean> }) => void | (() => void);
    handler: () => void;
  }> = [];

  public add(
    queries: string | Record<string, string>,
    cb: (ctx: { conditions: Record<string, boolean> }) => void | (() => void),
  ): this {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      const ctx = new MotionContext();
      ctx.add(() => cb({ conditions: {} }));
      return this;
    }
    const queryMap = typeof queries === 'string' ? { default: queries } : queries;
    const mqlEntries = Object.entries(queryMap).map(([k, q]) => [k, window.matchMedia(q)] as const);

    const entry: (typeof this.entries)[number] = {
      queries,
      mqls: mqlEntries.map(([, m]) => m),
      ctx: null,
      cleanupFn: null,
      cb,
      handler: () => {},
    };

    const run = () => {
      if (entry.cleanupFn) {
        try { entry.cleanupFn(); } catch { /* ignore */ }
        entry.cleanupFn = null;
      }
      if (entry.ctx) {
        entry.ctx.revert();
        entry.ctx = null;
      }
      const conditions: Record<string, boolean> = {};
      let anyMatch = false;
      for (const [k, m] of mqlEntries) {
        conditions[k] = m.matches;
        if (m.matches) anyMatch = true;
      }
      if (anyMatch) {
        const ctx = new MotionContext();
        entry.ctx = ctx;
        const ret = ctx.add(() => cb({ conditions }));
        if (typeof ret === 'function') entry.cleanupFn = ret as () => void;
      }
    };

    entry.handler = run;
    for (const [, m] of mqlEntries) m.addEventListener('change', run);
    this.entries.push(entry);
    run();
    return this;
  }

  public revert(): void {
    for (const e of this.entries) {
      for (const m of e.mqls) m.removeEventListener('change', e.handler);
      if (e.cleanupFn) try { e.cleanupFn(); } catch { /* ignore */ }
      if (e.ctx) e.ctx.revert();
    }
    this.entries = [];
  }
}

// --- Public API Functions ---
export function to(targets: unknown, vars: TweenVars): Tween | Timeline {
  if (Array.isArray(vars.keyframes) && vars.keyframes.length > 0) {
    const tl = new Timeline({
      delay: vars.delay,
      repeat: vars.repeat,
      repeatDelay: vars.repeatDelay,
      yoyo: vars.yoyo,
      scrollTrigger: vars.scrollTrigger ?? vars.scrollDriver,
      onStart: vars.onStart,
      onUpdate: vars.onUpdate,
      onComplete: vars.onComplete,
    });
    const frames = vars.keyframes as TweenVars[];
    const totalDur = parseNum(vars.duration, 0.5);
    const eachDur = totalDur / frames.length;
    for (const kf of frames) {
      tl.to(targets, { duration: eachDur, ease: vars.ease, ...kf });
    }
    return tl;
  }
  return new Tween('to', targets, null, vars);
}

export function from(targets: unknown, vars: TweenVars): Tween {
  return new Tween('from', targets, vars, vars);
}

export function fromTo(targets: unknown, fromVars: TweenVars, toVars: TweenVars): Tween {
  return new Tween('fromTo', targets, fromVars, toVars);
}

export function set(targets: unknown, vars: TweenVars): Tween {
  return new Tween('set', targets, null, vars);
}

export function timeline(vars?: TweenVars): Timeline {
  return new Timeline(vars);
}

export function delayedCall(delaySec: number, callback: (...args: unknown[]) => void, params?: unknown[]): Tween {
  return new Tween('set', {}, null, {
    delay: delaySec,
    onComplete: callback,
    onCompleteParams: params ?? [],
  });
}

export function killTweensOf(targets: unknown, props?: string): void {
  const arr = toArray(targets, currentContext()?.scope ?? undefined);
  const propSet = props
    ? new Set(props.split(',').map((s) => canonicalProp(s.trim())).filter(Boolean))
    : null;
  for (const tgt of arr) {
    if (!tgt || typeof tgt !== 'object') continue;
    const set = tweensByTarget.get(tgt);
    if (!set) continue;
    for (const tw of Array.from(set)) {
      if (!propSet) {
        tw.kill();
      } else {
        tw._killProps(tgt, propSet);
      }
    }
  }
}

export function isTweening(target: unknown): boolean {
  const arr = toArray(target);
  for (const tgt of arr) {
    if (!tgt || typeof tgt !== 'object') continue;
    const set = tweensByTarget.get(tgt);
    if (!set) continue;
    for (const tw of set) {
      if (tw.isActive()) return true;
    }
  }
  return false;
}

export function quickTo(target: unknown, prop: string, vars: TweenVars = {}): (value: number, start?: number) => Tween {
  let active: Tween | null = null;
  return (value: number, start?: number) => {
    if (active) active.kill();
    if (start !== undefined) setProperty(target, prop, start);
    active = new Tween('to', target, null, {
      duration: 0.4,
      ease: 'power3.out',
      ...vars,
      [prop]: value,
      overwrite: 'auto',
    });
    return active;
  };
}

export function quickSetter(target: unknown, prop: string, unit = ''): (value: number | string) => void {
  const targets = toArray(target, currentContext()?.scope ?? undefined);
  return (value: number | string) => {
    const finalVal = unit && typeof value === 'number' ? `${value}${unit}` : value;
    for (const t of targets) setProperty(t, prop, finalVal);
  };
}

export function context(fn?: ((ctx: MotionContext) => void) | Element | Document | string | null, scope?: Element | Document | string | null): MotionContext {
  if (typeof fn === 'function') {
    const ctx = new MotionContext(scope ?? null);
    ctx.add(fn);
    return ctx;
  }
  return new MotionContext(fn ?? scope ?? null);
}

export function matchMedia(): MatchMediaController {
  return new MatchMediaController();
}

export function defaults(vars: TweenVars): TweenVars {
  globalDefaults = { ...globalDefaults, ...vars };
  return globalDefaults;
}

export function config(): void { /* no-op */ }

/**
 * Run `fn` immediately if the DOM is already ready (e.g. inside React `useLayoutEffect` or
 * Quill section mount), or wait for `DOMContentLoaded` if loaded early in `<head>`.
 */
export function onReady(fn: () => void): void {
  const activeCtx = currentContext();
  const run = () => {
    if (activeCtx) activeCtx.add(fn);
    else fn();
  };
  if (typeof document === 'undefined' || document.readyState !== 'loading') {
    run();
  } else {
    const listener = () => run();
    document.addEventListener('DOMContentLoaded', listener, { once: true });
    activeCtx?.trackCleanup(() => document.removeEventListener('DOMContentLoaded', listener));
  }
}

export const effects: Record<string, (targets: unknown, config?: TweenVars) => unknown> = {};

export function registerEffect(cfg: {
  name: string;
  effect: (targets: unknown, config: TweenVars) => unknown;
  defaults?: TweenVars;
}): void {
  effects[cfg.name] = (targets, vars = {}) => cfg.effect(targets, { ...(cfg.defaults ?? {}), ...vars });
}

export function registerPlugin(...plugins: Array<EnginePlugin | unknown>): void {
  for (const p of plugins) {
    if (!p || typeof p !== 'object') continue;
    const plugin = p as EnginePlugin;
    if (plugin.name && !registeredPlugins.has(plugin.name)) {
      registeredPlugins.set(plugin.name, plugin);
      if (plugin.attachScroll) scrollHook = plugin.attachScroll;
      if (plugin.propHandlers) {
        for (const [k, h] of Object.entries(plugin.propHandlers)) {
          propHandlers.set(k, h);
        }
      }
      plugin.init?.(openMotion);
    }
  }
}

export function getActiveContext(): MotionContext | null {
  return currentContext();
}

export function setScrollHook(hook: (anim: BaseAnimation, config: unknown) => unknown): void {
  scrollHook = hook;
}

export function registerPropHandler(key: string, handler: PropHandler): void {
  propHandlers.set(key, handler);
}

export interface OpenMotionAPI {
  to: typeof to;
  from: typeof from;
  fromTo: typeof fromTo;
  set: typeof set;
  timeline: typeof timeline;
  delayedCall: typeof delayedCall;
  killTweensOf: typeof killTweensOf;
  isTweening: typeof isTweening;
  quickTo: typeof quickTo;
  quickSetter: typeof quickSetter;
  getProperty: typeof getProperty;
  setProperty: typeof setProperty;
  context: typeof context;
  matchMedia: typeof matchMedia;
  defaults: typeof defaults;
  config: typeof config;
  onReady: typeof onReady;
  registerEffect: typeof registerEffect;
  effects: typeof effects;
  registerPlugin: typeof registerPlugin;
  parseEase: typeof parseEase;
  ticker: typeof ticker;
  utils: typeof utils;
  version: string;
}

export const openMotion: OpenMotionAPI = {
  to,
  from,
  fromTo,
  set,
  timeline,
  delayedCall,
  killTweensOf,
  isTweening,
  quickTo,
  quickSetter,
  getProperty,
  setProperty,
  context,
  matchMedia,
  defaults,
  config,
  onReady,
  registerEffect,
  effects,
  registerPlugin,
  parseEase,
  ticker,
  utils,
  version: '0.1.0-mit',
};
