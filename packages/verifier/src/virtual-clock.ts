/**
 * Deterministic Virtual Clock + Seeded PRNG shim injected via Playwright `addInitScript`
 * BEFORE any page or library script executes.
 *
 * Overrides `performance.now`, `Date.now`, `requestAnimationFrame`, `cancelAnimationFrame`,
 * `setTimeout`, `clearTimeout`, `setInterval`, `clearInterval`, and `Math.random` so both
 * the Reference (GSAP) and Candidate (OSS) pages step forward in exact 16.6667ms (60fps)
 * lockstep with zero wall-clock jitter.
 */
export const VIRTUAL_CLOCK_INIT_SCRIPT = `(() => {
  if (window.__caowlClock) return;

  const ORIGIN_EPOCH = 1700000000000;
  let nowMs = 0;
  let nextRafId = 1;
  let nextTimerId = 1;

  const rafQueue = new Map();
  const timers = new Map();

  // Seeded Mulberry32 PRNG for deterministic Math.random()
  let seed = 0x51a7c0de;
  Math.random = function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  // Override performance.now & Date.now
  const origPerf = window.performance;
  try {
    Object.defineProperty(origPerf, 'now', {
      configurable: true,
      writable: true,
      value: () => nowMs,
    });
  } catch {
    origPerf.now = () => nowMs;
  }

  Date.now = () => ORIGIN_EPOCH + Math.round(nowMs);

  // Override rAF
  window.requestAnimationFrame = (cb) => {
    const id = nextRafId++;
    rafQueue.set(id, cb);
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    rafQueue.delete(id);
  };

  // Override setTimeout / setInterval
  window.setTimeout = (fn, delay = 0, ...args) => {
    const id = nextTimerId++;
    const d = Math.max(0, Number(delay) || 0);
    timers.set(id, { fn, args, due: nowMs + d, interval: null });
    return id;
  };
  window.clearTimeout = (id) => {
    timers.delete(id);
  };
  window.setInterval = (fn, delay = 0, ...args) => {
    const id = nextTimerId++;
    const d = Math.max(1, Number(delay) || 16);
    timers.set(id, { fn, args, due: nowMs + d, interval: d });
    return id;
  };
  window.clearInterval = (id) => {
    timers.delete(id);
  };

  function flushTimersUpTo(targetMs) {
    let guard = 0;
    while (guard++ < 5000) {
      let earliestId = null;
      let earliestDue = Infinity;
      for (const [id, t] of timers.entries()) {
        if (t.due <= targetMs && t.due < earliestDue) {
          earliestDue = t.due;
          earliestId = id;
        }
      }
      if (earliestId === null) break;
      const t = timers.get(earliestId);
      if (!t) continue;
      if (t.interval !== null) {
        t.due = earliestDue + t.interval;
      } else {
        timers.delete(earliestId);
      }
      const prev = nowMs;
      nowMs = earliestDue;
      try {
        if (typeof t.fn === 'function') t.fn(...t.args);
      } catch (err) {
        setTimeout(() => { throw err; }, 0);
      }
      nowMs = Math.max(nowMs, prev);
    }
  }

  function flushRafOnce() {
    const batch = Array.from(rafQueue.entries());
    rafQueue.clear();
    for (const [, cb] of batch) {
      try {
        cb(nowMs);
      } catch (err) {
        console.error('[caowl-clock rAF error]', err);
      }
    }
  }

  window.__caowlClock = {
    now: () => nowMs,
    /** Step forward by totalMs in fixed frame increments (default 60fps = 16.6667ms). */
    advance(totalMs, stepMs = 1000 / 60) {
      const targetEnd = nowMs + Math.max(0, totalMs);
      if (totalMs === 0) {
        flushTimersUpTo(nowMs);
        flushRafOnce();
        return nowMs;
      }
      while (nowMs < targetEnd - 1e-6) {
        const next = Math.min(targetEnd, nowMs + stepMs);
        flushTimersUpTo(next);
        nowMs = next;
        flushRafOnce();
      }
      return nowMs;
    },
    pendingRafCount: () => rafQueue.size,
    pendingTimerCount: () => timers.size,
  };
})();`;
