/**
 * Clean-room MIT DragController (Draggable + InertiaPlugin) & InputObserver (Observer parity).
 * Uses Pointer Events with setPointerCapture, rolling velocity tracking, exponential throw decay,
 * bounds clamping + edgeResistance, snap targets, and unified wheel/touch/pointer gesture intent.
 */
import { getActiveContext, to, type BaseAnimation } from '../engine.js';
import { getProperty, setProperty } from '../transforms.js';
import { clamp, parseNum, snap as snapUtil, toArray } from '../utils.js';

export interface DragBounds {
  minX?: number;
  maxX?: number;
  minY?: number;
  maxY?: number;
  minRotation?: number;
  maxRotation?: number;
}

export interface DragVars {
  type?: 'x' | 'y' | 'x,y' | 'rotation' | 'top,left';
  trigger?: string | Element;
  bounds?: string | Element | DragBounds;
  edgeResistance?: number;
  inertia?: boolean | Record<string, unknown>;
  snap?: number | number[] | ((v: number) => number) | { x?: number | number[] | ((v: number) => number); y?: number | number[] | ((v: number) => number) };
  cursor?: string;
  activeCursor?: string;
  dragClickables?: boolean;
  onPress?: (this: DragControllerInstance, e: PointerEvent) => void;
  onDragStart?: (this: DragControllerInstance, e: PointerEvent) => void;
  onDrag?: (this: DragControllerInstance, e: PointerEvent) => void;
  onDragEnd?: (this: DragControllerInstance, e: PointerEvent) => void;
  onRelease?: (this: DragControllerInstance, e: PointerEvent) => void;
  onThrowUpdate?: (this: DragControllerInstance) => void;
  onThrowComplete?: (this: DragControllerInstance) => void;
}

const draggables = new Map<Element, DragControllerInstance>();

export class DragControllerInstance {
  public readonly target: HTMLElement;
  public readonly trigger: HTMLElement;
  public readonly vars: DragVars;
  public x = 0;
  public y = 0;
  public rotation = 0;
  public isDragging = false;
  public enabled = true;
  public deltaX = 0;
  public deltaY = 0;
  public pointerX = 0;
  public pointerY = 0;

  private startX = 0;
  private startY = 0;
  private startValX = 0;
  private startValY = 0;
  private startRot = 0;
  private lastSamples: Array<{ t: number; x: number; y: number }> = [];
  private throwTween: BaseAnimation | null = null;
  private hasMoved = false;

  constructor(target: HTMLElement, vars: DragVars = {}) {
    this.target = target;
    this.vars = vars;
    this.trigger = vars.trigger
      ? (toArray<HTMLElement>(vars.trigger, getActiveContext()?.scope ?? undefined)[0] ?? target)
      : target;

    this.syncFromElement();
    this.trigger.style.touchAction = vars.type === 'x' ? 'pan-y' : vars.type === 'y' ? 'pan-x' : 'none';
    if (vars.cursor) this.trigger.style.cursor = vars.cursor;

    this.trigger.addEventListener('pointerdown', this.onPointerDown);
    draggables.set(target, this);
    getActiveContext()?.trackCleanup(() => this.kill());
  }

  private syncFromElement(): void {
    this.x = parseNum(getProperty(this.target, 'x'), 0);
    this.y = parseNum(getProperty(this.target, 'y'), 0);
    this.rotation = parseNum(getProperty(this.target, 'rotation'), 0);
  }

  private resolveBounds(): DragBounds | null {
    const b = this.vars.bounds;
    if (!b) return null;
    if (typeof b === 'string' || (typeof Element !== 'undefined' && b instanceof Element)) {
      const container = toArray<Element>(b)[0];
      if (!container) return null;
      const cr = container.getBoundingClientRect();
      const tr = this.target.getBoundingClientRect();
      return {
        minX: this.x + (cr.left - tr.left),
        maxX: this.x + (cr.right - tr.right),
        minY: this.y + (cr.top - tr.top),
        maxY: this.y + (cr.bottom - tr.bottom),
      };
    }
    return b as DragBounds;
  }

  private applyBounds(val: number, min?: number, max?: number): number {
    const resist = this.vars.edgeResistance ?? 0.65;
    if (min !== undefined && val < min) return min - (min - val) * (1 - resist);
    if (max !== undefined && val > max) return max + (val - max) * (1 - resist);
    return val;
  }

  private onPointerDown = (e: PointerEvent): void => {
    if (!this.enabled) return;
    this.throwTween?.kill();
    this.syncFromElement();
    this.startX = e.clientX;
    this.startY = e.clientY;
    this.startValX = this.x;
    this.startValY = this.y;
    this.startRot = this.rotation;
    this.pointerX = e.clientX;
    this.pointerY = e.clientY;
    this.isDragging = true;
    this.hasMoved = false;
    this.lastSamples = [{ t: performance.now(), x: this.x, y: this.y }];

    try { this.trigger.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    if (this.vars.activeCursor) this.trigger.style.cursor = this.vars.activeCursor;

    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);
    this.vars.onPress?.call(this, e);
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (!this.isDragging) return;
    const dx = e.clientX - this.startX;
    const dy = e.clientY - this.startY;
    this.deltaX = e.clientX - this.pointerX;
    this.deltaY = e.clientY - this.pointerY;
    this.pointerX = e.clientX;
    this.pointerY = e.clientY;

    if (!this.hasMoved && Math.hypot(dx, dy) > 2) {
      this.hasMoved = true;
      this.vars.onDragStart?.call(this, e);
    }

    const type = this.vars.type ?? 'x,y';
    const bounds = this.resolveBounds();

    if (type === 'rotation') {
      const rect = this.target.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const a0 = Math.atan2(this.startY - cy, this.startX - cx);
      const a1 = Math.atan2(e.clientY - cy, e.clientX - cx);
      let rot = this.startRot + ((a1 - a0) * 180) / Math.PI;
      if (bounds) rot = this.applyBounds(rot, bounds.minRotation, bounds.maxRotation);
      this.rotation = rot;
      setProperty(this.target, 'rotation', rot);
    } else {
      if (type.includes('x')) {
        let nx = this.startValX + dx;
        if (bounds) nx = this.applyBounds(nx, bounds.minX, bounds.maxX);
        this.x = nx;
        setProperty(this.target, 'x', nx);
      }
      if (type.includes('y')) {
        let ny = this.startValY + dy;
        if (bounds) ny = this.applyBounds(ny, bounds.minY, bounds.maxY);
        this.y = ny;
        setProperty(this.target, 'y', ny);
      }
    }

    const now = performance.now();
    this.lastSamples.push({ t: now, x: this.x, y: this.y });
    if (this.lastSamples.length > 8) this.lastSamples.shift();

    this.vars.onDrag?.call(this, e);
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (!this.isDragging) return;
    this.isDragging = false;
    try { this.trigger.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    if (this.vars.cursor) this.trigger.style.cursor = this.vars.cursor;
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);

    this.vars.onRelease?.call(this, e);
    if (this.hasMoved) this.vars.onDragEnd?.call(this, e);

    // Exponential inertia throw + bounds clamping + snap solver
    if (this.vars.inertia && this.hasMoved) {
      const first = this.lastSamples[0];
      const last = this.lastSamples[this.lastSamples.length - 1];
      const dt = first && last ? Math.max(0.016, (last.t - first.t) / 1000) : 0.016;
      const vx = first && last ? (last.x - first.x) / dt : 0;
      const vy = first && last ? (last.y - first.y) / dt : 0;
      const bounds = this.resolveBounds();
      const type = this.vars.type ?? 'x,y';
      const toVars: Record<string, unknown> = {
        duration: 0.75,
        ease: 'power3.out',
        onUpdate: () => {
          this.syncFromElement();
          this.vars.onThrowUpdate?.call(this);
        },
        onComplete: () => this.vars.onThrowComplete?.call(this),
      };

      if (type.includes('x')) {
        let endX = this.x + vx * 0.28;
        if (this.vars.snap) endX = applySnap(this.vars.snap, 'x', endX);
        if (bounds?.minX !== undefined && bounds?.maxX !== undefined) endX = clamp(bounds.minX, bounds.maxX, endX);
        toVars.x = endX;
      }
      if (type.includes('y')) {
        let endY = this.y + vy * 0.28;
        if (this.vars.snap) endY = applySnap(this.vars.snap, 'y', endY);
        if (bounds?.minY !== undefined && bounds?.maxY !== undefined) endY = clamp(bounds.minY, bounds.maxY, endY);
        toVars.y = endY;
      }
      this.throwTween = to(this.target, toVars);
    }
  };

  public update(): this {
    this.syncFromElement();
    return this;
  }

  public enable(): this { this.enabled = true; return this; }
  public disable(): this { this.enabled = false; return this; }

  public kill(): void {
    this.throwTween?.kill();
    this.trigger.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
    draggables.delete(this.target);
  }
}

function applySnap(
  snapCfg: NonNullable<DragVars['snap']>,
  axis: 'x' | 'y',
  value: number,
): number {
  if (typeof snapCfg === 'function') return snapCfg(value);
  if (typeof snapCfg === 'number' || Array.isArray(snapCfg)) return snapUtil(snapCfg, value);
  const axisCfg = snapCfg[axis];
  if (!axisCfg) return value;
  if (typeof axisCfg === 'function') return axisCfg(value);
  return snapUtil(axisCfg, value);
}

export const DragController = {
  name: 'DragController',
  create(targets: string | Element | Element[], vars?: DragVars): DragControllerInstance[] {
    return toArray<HTMLElement>(targets, getActiveContext()?.scope ?? undefined).map(
      (el) => new DragControllerInstance(el, vars),
    );
  },
  get(target: string | Element): DragControllerInstance | undefined {
    const el = toArray<Element>(target)[0];
    return el ? draggables.get(el) : undefined;
  },
};

export const InertiaEngine = {
  name: 'InertiaEngine',
  track(): void { /* handled inside DragController */ },
  untrack(): void { /* handled inside DragController */ },
  isTracking(): boolean { return false; },
};

// --- InputObserver (Observer parity) ---
export interface InputObserverVars {
  target?: Window | Document | Element | string;
  type?: string; // e.g. 'wheel,touch,pointer'
  tolerance?: number;
  wheelSpeed?: number;
  preventDefault?: boolean;
  onUp?: (self: InputObserverInstance) => void;
  onDown?: (self: InputObserverInstance) => void;
  onLeft?: (self: InputObserverInstance) => void;
  onRight?: (self: InputObserverInstance) => void;
  onChangeX?: (self: InputObserverInstance) => void;
  onChangeY?: (self: InputObserverInstance) => void;
  onChange?: (self: InputObserverInstance) => void;
  onPress?: (self: InputObserverInstance) => void;
  onRelease?: (self: InputObserverInstance) => void;
}

export class InputObserverInstance {
  public readonly vars: InputObserverVars;
  public readonly target: EventTarget;
  public deltaX = 0;
  public deltaY = 0;
  public velocityX = 0;
  public velocityY = 0;
  public isPressed = false;
  public isEnabled = true;
  private lastX = 0;
  private lastY = 0;

  constructor(vars: InputObserverVars = {}) {
    this.vars = vars;
    this.target =
      typeof vars.target === 'string'
        ? (toArray<Element>(vars.target)[0] ?? window)
        : (vars.target ?? window);
    const types = new Set((vars.type ?? 'wheel,touch,pointer').split(',').map((s) => s.trim()));
    if (types.has('wheel')) this.target.addEventListener('wheel', this.onWheel as EventListener, { passive: !vars.preventDefault });
    if (types.has('pointer') || types.has('touch')) {
      this.target.addEventListener('pointerdown', this.onDown as EventListener);
      window.addEventListener('pointermove', this.onMove as EventListener);
      window.addEventListener('pointerup', this.onUp as EventListener);
    }
    getActiveContext()?.trackCleanup(() => this.kill());
  }

  public enable(): this {
    this.isEnabled = true;
    return this;
  }

  public disable(): this {
    this.isEnabled = false;
    return this;
  }

  private emit(dx: number, dy: number): void {
    if (!this.isEnabled) return;
    const tol = this.vars.tolerance ?? 10;
    this.deltaX = dx;
    this.deltaY = dy;
    this.velocityX = dx * 60;
    this.velocityY = dy * 60;
    if (Math.abs(dx) >= tol) {
      this.vars.onChangeX?.(this);
      if (dx > 0) this.vars.onRight?.(this);
      else this.vars.onLeft?.(this);
    }
    if (Math.abs(dy) >= tol) {
      this.vars.onChangeY?.(this);
      if (dy > 0) this.vars.onDown?.(this);
      else this.vars.onUp?.(this);
    }
    if (Math.abs(dx) >= tol || Math.abs(dy) >= tol) this.vars.onChange?.(this);
  }

  private onWheel = (e: WheelEvent): void => {
    if (this.vars.preventDefault) e.preventDefault();
    const s = this.vars.wheelSpeed ?? 1;
    this.emit(e.deltaX * s, e.deltaY * s);
  };

  private onDown = (e: PointerEvent): void => {
    this.isPressed = true;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    this.vars.onPress?.(this);
  };

  private onMove = (e: PointerEvent): void => {
    if (!this.isPressed) return;
    const dx = e.clientX - this.lastX;
    const dy = e.clientY - this.lastY;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    this.emit(dx, dy);
  };

  private onUp = (): void => {
    if (!this.isPressed) return;
    this.isPressed = false;
    this.vars.onRelease?.(this);
  };

  public kill(): void {
    this.target.removeEventListener('wheel', this.onWheel as EventListener);
    this.target.removeEventListener('pointerdown', this.onDown as EventListener);
    window.removeEventListener('pointermove', this.onMove as EventListener);
    window.removeEventListener('pointerup', this.onUp as EventListener);
  }
}

export const InputObserver = {
  name: 'InputObserver',
  create(vars?: InputObserverVars): InputObserverInstance {
    return new InputObserverInstance(vars);
  },
};
