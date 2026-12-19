import { chromium, type Browser, type Page } from 'playwright-core';
import {
  DEFAULT_THRESHOLDS,
  type CaptureManifest,
  type ComponentInput,
  type ElementTelemetry,
  type FrameDiffSummary,
  type FrameSample,
  type GateOutcome,
  type TransitionSpec,
  type VerificationAction,
  type VerificationReport,
  type VerificationThresholds,
} from './types.js';
import { VIRTUAL_CLOCK_INIT_SCRIPT } from './virtual-clock.js';
import { computePearsonR, computeSsimAndAe, parseTransformMatrix, scanSourceForGsap } from './metrics.js';
import { buildHarnessHtml, detectChromeExecutable, startSandboxServer, type SandboxServer } from './sandbox.js';

export interface VerifyOptions {
  /** If true, waives G1 GSAP anti-cheat so we can verify Ref-vs-Ref self-pass achievability. */
  selfPassMode?: boolean;
  thresholds?: Partial<VerificationThresholds>;
  /** Reuse an existing Browser + SandboxServer for fast batch benchmarks. */
  browser?: Browser;
  sandbox?: SandboxServer;
}

const GSAP_URL_RE = /(?:\/__gsap\/|gsap(?:\.min)?\.js|ScrollTrigger|SplitText|CustomEase|InertiaPlugin|Draggable|Flip\.min)/i;

/** Launch Chromium using the local Chrome binary (or Playwright default). */
export async function launchVerifierBrowser(): Promise<Browser> {
  const executablePath = detectChromeExecutable();
  return chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-gpu-sandbox', '--font-render-hinting=none'],
  });
}

/**
 * Execute a TransitionSpec on a single side (`reference` or `candidate`) under the virtual clock,
 * returning per-snapshot telemetry + screenshots and the CaptureManifest.
 */
async function runSide(
  browser: Browser,
  url: string,
  side: 'reference' | 'candidate',
  component: ComponentInput,
  spec: TransitionSpec,
  blockGsapNetwork: boolean,
): Promise<{ samples: FrameSample[]; manifest: CaptureManifest }> {
  const context = await browser.newContext({
    viewport: spec.viewport,
    deviceScaleFactor: 1,
  });

  await context.addInitScript({ content: VIRTUAL_CLOCK_INIT_SCRIPT });

  const page = await context.newPage();
  const loadedResources: string[] = [];
  const blockedGsapRequests: string[] = [];
  const consoleErrors: string[] = [];

  const PLACEHOLDER_SVG = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#1e293b"/><rect x="20" y="20" width="360" height="260" fill="none" stroke="#475569" stroke-width="2"/></svg>',
  );

  await page.route('**/*', async (route) => {
    const reqUrl = route.request().url();
    const resType = route.request().resourceType();
    if (blockGsapNetwork && GSAP_URL_RE.test(reqUrl)) {
      blockedGsapRequests.push(reqUrl);
      await route.abort('blockedbyclient');
      return;
    }
    // Keep verification 100% offline & deterministic: fulfill external media/fonts locally, block external scripts
    if (!reqUrl.startsWith('http://127.0.0.1:') && !reqUrl.startsWith('data:') && !reqUrl.startsWith('blob:')) {
      if (resType === 'image') {
        await route.fulfill({ status: 200, contentType: 'image/svg+xml', body: PLACEHOLDER_SVG });
        return;
      }
      if (resType === 'stylesheet' || resType === 'font') {
        await route.fulfill({ status: 200, contentType: 'text/css', body: '' });
        return;
      }
      if (resType === 'media') {
        await route.fulfill({ status: 204, body: '' });
        return;
      }
      await route.abort('blockedbyclient');
      return;
    }
    // Fulfill relative missing demo image/font paths served from the local sandbox origin
    if (reqUrl.startsWith('http://127.0.0.1:') && resType === 'image') {
      await route.fulfill({ status: 200, contentType: 'image/svg+xml', body: PLACEHOLDER_SVG });
      return;
    }
    loadedResources.push(reqUrl);
    await route.continue();
  });

  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => {
    consoleErrors.push(String(err));
  });

  await page.goto(url, { waitUntil: 'load' });
  // Trigger initial rAF/timer tick at t=0 so GSAP/OSS scripts initialize deterministically
  await advanceClock(page, 0);

  const samples: FrameSample[] = [];

  for (const action of spec.actions) {
    await executeAction(page, action, spec, samples);
  }

  const gsapDetectedInRuntime = await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    return Boolean(w.gsap || w.ScrollTrigger || w.SplitText || w.CustomEase || w.Flip || w.Draggable);
  });

  const gsapSourceMatches = scanSourceForGsap(component.js, component.html);

  await context.close();

  const manifest: CaptureManifest = {
    side,
    loadedResources,
    blockedGsapRequests,
    gsapDetectedInRuntime,
    gsapDetectedInSource: gsapSourceMatches.length > 0,
    gsapSourceMatches,
    consoleErrors,
  };

  return { samples, manifest };
}

async function advanceClock(page: Page, ms: number, stepMs = 1000 / 60): Promise<number> {
  return page.evaluate(
    ({ totalMs, dt }) => {
      const clk = (window as unknown as { __caowlClock?: { advance: (m: number, s: number) => number } }).__caowlClock;
      return clk ? clk.advance(totalMs, dt) : 0;
    },
    { totalMs: ms, dt: stepMs },
  );
}

async function executeAction(
  page: Page,
  action: VerificationAction,
  spec: TransitionSpec,
  samples: FrameSample[],
): Promise<void> {
  switch (action.type) {
    case 'step': {
      await advanceClock(page, action.ms, action.stepMs ?? 1000 / 60);
      return;
    }
    case 'scroll': {
      await page.evaluate(
        ({ y, percent }) => {
          const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
          const targetY = typeof y === 'number' ? y : Math.round(((percent ?? 0) / 100) * maxScroll);
          window.scrollTo(0, targetY);
          window.dispatchEvent(new Event('scroll'));
        },
        { y: action.y, percent: action.percent },
      );
      // Allow Chromium's compositor to deliver any async native scroll event before stepping the virtual clock
      await new Promise((r) => setTimeout(r, 30));
      await advanceClock(page, 16.6667);
      return;
    }
    case 'hover': {
      // Real Playwright mouse hover so CSS :hover AND pointerenter/mouseenter both fire accurately
      const loc = page.locator(action.selector).first();
      if ((await loc.count()) > 0) {
        await loc.hover({ force: true });
      }
      await advanceClock(page, 16.6667);
      return;
    }
    case 'unhover': {
      await page.mouse.move(1, 1);
      await advanceClock(page, 16.6667);
      return;
    }
    case 'click': {
      const loc = page.locator(action.selector).first();
      if ((await loc.count()) > 0) {
        await loc.click({ force: true });
      }
      await advanceClock(page, 16.6667);
      return;
    }
    case 'drag': {
      const loc = page.locator(action.selector).first();
      if ((await loc.count()) > 0) {
        const box = await loc.boundingBox();
        if (box) {
          const sx = box.x + box.width / 2;
          const sy = box.y + box.height / 2;
          const steps = Math.max(2, action.steps ?? 10);
          await page.mouse.move(sx, sy);
          await page.mouse.down();
          for (let i = 1; i <= steps; i++) {
            await page.mouse.move(sx + (action.dx * i) / steps, sy + (action.dy * i) / steps);
            await advanceClock(page, 16.6667);
          }
          await page.mouse.up();
          await advanceClock(page, 16.6667);
        }
      }
      return;
    }
    case 'resize': {
      await page.setViewportSize({ width: action.width, height: action.height });
      await page.evaluate(() => window.dispatchEvent(new Event('resize')));
      await advanceClock(page, 33.3334);
      return;
    }
    case 'snapshot': {
      const telemetry = await collectTelemetry(page, spec.trackedSelectors);
      const screenshotPng = await page.screenshot({ type: 'png', animations: 'allow' });
      samples.push({
        label: action.label,
        phase: action.phase ?? 'motion',
        tMs: telemetry.tMs,
        scrollY: telemetry.scrollY,
        viewport: telemetry.viewport,
        overflowX: telemetry.overflowX,
        elements: telemetry.elements,
        screenshotPng,
      });
      return;
    }
  }
}

async function collectTelemetry(
  page: Page,
  selectors: string[],
): Promise<{
  tMs: number;
  scrollY: number;
  viewport: { width: number; height: number };
  overflowX: number;
  elements: Record<string, ElementTelemetry>;
}> {
  const raw = await page.evaluate((sels) => {
    const clk = (window as unknown as { __caowlClock?: { now: () => number } }).__caowlClock;
    const out: Record<
      string,
      {
        found: boolean;
        rect: { x: number; y: number; w: number; h: number };
        transform: string;
        opacity: number;
        visibility: string;
        clipPath: string;
        color: string;
        backgroundColor: string;
      }
    > = {};

    for (const sel of sels) {
      let el: Element | null = null;
      try {
        el = document.querySelector(sel);
      } catch {
        el = null;
      }
      if (!el) {
        out[sel] = {
          found: false,
          rect: { x: 0, y: 0, w: 0, h: 0 },
          transform: 'none',
          opacity: 0,
          visibility: 'hidden',
          clipPath: 'none',
          color: '',
          backgroundColor: '',
        };
        continue;
      }
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      out[sel] = {
        found: true,
        rect: { x: r.x, y: r.y, w: r.width, h: r.height },
        transform: cs.transform,
        opacity: Number.parseFloat(cs.opacity) || 0,
        visibility: cs.visibility,
        clipPath: cs.clipPath,
        color: cs.color,
        backgroundColor: cs.backgroundColor,
      };
    }

    return {
      tMs: clk ? clk.now() : 0,
      scrollY: window.scrollY,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      overflowX: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
      rawElements: out,
    };
  }, selectors);

  const elements: Record<string, ElementTelemetry> = {};
  for (const [sel, v] of Object.entries(raw.rawElements)) {
    const dec = parseTransformMatrix(v.transform);
    elements[sel] = {
      selector: sel,
      found: v.found,
      rect: v.rect,
      matrix: dec.matrix,
      translateX: dec.translateX,
      translateY: dec.translateY,
      scaleX: dec.scaleX,
      scaleY: dec.scaleY,
      rotationDeg: dec.rotationDeg,
      opacity: v.opacity,
      visibility: v.visibility,
      clipPath: v.clipPath,
      color: v.color,
      backgroundColor: v.backgroundColor,
    };
  }

  return {
    tMs: raw.tMs,
    scrollY: raw.scrollY,
    viewport: raw.viewport,
    overflowX: raw.overflowX,
    elements,
  };
}

/**
 * Twin-Browser 1:1 Verification Oracle.
 * Runs Reference (GSAP) and Candidate (OSS) under lockstep virtual-clock execution
 * and evaluates Gates G1 through G6.
 */
export async function verifyTwin(
  reference: ComponentInput,
  candidate: ComponentInput,
  spec: TransitionSpec,
  options: VerifyOptions = {},
): Promise<VerificationReport> {
  const startedAt = Date.now();
  const selfPassMode = options.selfPassMode ?? false;
  const t: VerificationThresholds = { ...DEFAULT_THRESHOLDS, ...(options.thresholds ?? {}) };

  const ownSandbox = !options.sandbox;
  const ownBrowser = !options.browser;
  const sandbox = options.sandbox ?? (await startSandboxServer());
  const browser = options.browser ?? (await launchVerifierBrowser());

  try {
    const refHtml = buildHarnessHtml(reference, {
      includeLocalGsap: true,
      scrollHeightPx: spec.scrollHeightPx,
    });
    const candHtml = buildHarnessHtml(candidate, {
      includeLocalGsap: selfPassMode,
      includeOpenMotion: !selfPassMode && /__openMotion/.test(candidate.js),
      scrollHeightPx: spec.scrollHeightPx,
    });
    sandbox.setPages(refHtml, candHtml);

    const refRun = await runSide(browser, `${sandbox.baseUrl}/ref`, 'reference', reference, spec, false);
    const candRun = await runSide(browser, `${sandbox.baseUrl}/cand`, 'candidate', candidate, spec, !selfPassMode);

    return evaluateGates(spec.componentId, refRun, candRun, t, selfPassMode, Date.now() - startedAt);
  } finally {
    if (ownBrowser) await browser.close();
    if (ownSandbox) await sandbox.close();
  }
}

function evaluateGates(
  componentId: string,
  refRun: { samples: FrameSample[]; manifest: CaptureManifest },
  candRun: { samples: FrameSample[]; manifest: CaptureManifest },
  t: VerificationThresholds,
  selfPassMode: boolean,
  durationMs: number,
): VerificationReport {
  // G1: Provenance & Anti-Cheat (waived only in selfPassMode)
  const g1Violations: string[] = [];
  if (!selfPassMode) {
    if (candRun.manifest.gsapDetectedInRuntime) g1Violations.push('window.gsap/plugin detected at runtime');
    if (candRun.manifest.gsapDetectedInSource) {
      g1Violations.push(`forbidden GSAP source tokens: ${candRun.manifest.gsapSourceMatches.join(', ')}`);
    }
    if (candRun.manifest.blockedGsapRequests.length > 0) {
      g1Violations.push(`attempted GSAP network loads: ${candRun.manifest.blockedGsapRequests.join(', ')}`);
    }
  }
  const g1: GateOutcome = {
    id: 'G1',
    name: 'Provenance & Anti-Cheat',
    passed: selfPassMode || g1Violations.length === 0,
    summary: selfPassMode
      ? 'Self-pass mode (ref-vs-ref achievability check)'
      : g1Violations.length === 0
        ? '0 GSAP globals, source imports, or CDN requests'
        : g1Violations.join('; '),
  };

  // Per-frame diffs (G2 Geometry, G3 Curve, G4 Visual SSIM/AE, G5 Responsive)
  const frameDiffs: FrameDiffSummary[] = [];
  let worstPosDeltaPx = 0;
  let worstScaleDelta = 0;
  let worstRotDeltaDeg = 0;
  let worstOpacityDelta = 0;
  let worstSsim = 1;
  let worstRestAe = 0;
  let worstMotionAe = 0;
  let overflowMismatch = false;

  // Build per-selector time series for Pearson curve correlation
  const seriesRef = new Map<string, number[]>();
  const seriesCand = new Map<string, number[]>();

  const count = Math.min(refRun.samples.length, candRun.samples.length);
  for (let i = 0; i < count; i++) {
    const r = refRun.samples[i]!;
    const c = candRun.samples[i]!;

    const vis = computeSsimAndAe(r.screenshotPng, c.screenshotPng);
    worstSsim = Math.min(worstSsim, vis.ssim);
    if (r.phase === 'rest') worstRestAe = Math.max(worstRestAe, vis.aePercent);
    else worstMotionAe = Math.max(worstMotionAe, vis.aePercent);

    if (Math.abs(r.overflowX - c.overflowX) > 2) overflowMismatch = true;

    let fPos = 0, fScale = 0, fRot = 0, fOp = 0;
    let worstSel: string | undefined;

    for (const sel of Object.keys(r.elements)) {
      const er = r.elements[sel]!;
      const ec = c.elements[sel];
      if (!ec) continue;

      const posDelta = Math.max(
        Math.abs(er.rect.x - ec.rect.x),
        Math.abs(er.rect.y - ec.rect.y),
        Math.abs(er.rect.w - ec.rect.w),
        Math.abs(er.rect.h - ec.rect.h),
      );
      const scaleDelta = Math.max(Math.abs(er.scaleX - ec.scaleX), Math.abs(er.scaleY - ec.scaleY));
      const rotDelta = angleDeltaDeg(er.rotationDeg, ec.rotationDeg);
      const opDelta = Math.abs(er.opacity - ec.opacity);

      if (posDelta > fPos) {
        fPos = posDelta;
        worstSel = sel;
      }
      fScale = Math.max(fScale, scaleDelta);
      fRot = Math.max(fRot, rotDelta);
      fOp = Math.max(fOp, opDelta);

      // Append combined motion channels (rect.x, rect.y, scaleX*100, opacity*100) for curve correlation
      pushSeries(seriesRef, `${sel}:x`, er.rect.x);
      pushSeries(seriesCand, `${sel}:x`, ec.rect.x);
      pushSeries(seriesRef, `${sel}:y`, er.rect.y);
      pushSeries(seriesCand, `${sel}:y`, ec.rect.y);
      pushSeries(seriesRef, `${sel}:op`, er.opacity * 100);
      pushSeries(seriesCand, `${sel}:op`, ec.opacity * 100);
    }

    worstPosDeltaPx = Math.max(worstPosDeltaPx, fPos);
    worstScaleDelta = Math.max(worstScaleDelta, fScale);
    worstRotDeltaDeg = Math.max(worstRotDeltaDeg, fRot);
    worstOpacityDelta = Math.max(worstOpacityDelta, fOp);

    frameDiffs.push({
      label: r.label,
      phase: r.phase,
      tMs: r.tMs,
      ssim: round4(vis.ssim),
      aePercent: round4(vis.aePercent),
      maxPosDeltaPx: round4(fPos),
      maxScaleDelta: round4(fScale),
      maxRotDeltaDeg: round4(fRot),
      maxOpacityDelta: round4(fOp),
      worstSelector: worstSel,
    });
  }

  // Compute minimum Pearson r across all animated channels
  let minR = 1;
  for (const [key, rVals] of seriesRef.entries()) {
    const cVals = seriesCand.get(key) ?? [];
    const rScore = computePearsonR(rVals, cVals);
    minR = Math.min(minR, rScore);
  }

  const g2Passed =
    worstPosDeltaPx <= t.maxPosDeltaPx &&
    worstScaleDelta <= t.maxScaleDelta &&
    worstRotDeltaDeg <= t.maxRotDeltaDeg &&
    worstOpacityDelta <= t.maxOpacityDelta;

  const g2: GateOutcome = {
    id: 'G2',
    name: 'Geometry & Transform Matrix',
    passed: g2Passed,
    summary: `maxPos=${round4(worstPosDeltaPx)}px (≤${t.maxPosDeltaPx}), maxScale=${round4(worstScaleDelta)}, maxRot=${round4(worstRotDeltaDeg)}°, maxOp=${round4(worstOpacityDelta)}`,
  };

  const g3: GateOutcome = {
    id: 'G3',
    name: 'Motion Curve Correlation',
    passed: minR >= t.minCurvePearsonR,
    summary: `min Pearson r=${round4(minR)} (≥${t.minCurvePearsonR})`,
  };

  const minRestSsim = frameDiffs.filter((f) => f.phase === 'rest').reduce((m, f) => Math.min(m, f.ssim), 1);
  const minMotionSsim = frameDiffs.filter((f) => f.phase === 'motion').reduce((m, f) => Math.min(m, f.ssim), 1);
  const g4Passed =
    minRestSsim >= t.minRestSsim &&
    minMotionSsim >= t.minMotionSsim &&
    worstRestAe <= t.maxRestAePercent &&
    worstMotionAe <= t.maxMotionAePercent;

  const g4: GateOutcome = {
    id: 'G4',
    name: 'Pixel Visual Fidelity (SSIM / AE)',
    passed: g4Passed,
    summary: `restSSIM=${round4(minRestSsim)} (AE=${round4(worstRestAe)}%), motionSSIM=${round4(minMotionSsim)} (AE=${round4(worstMotionAe)}%)`,
  };

  const g5: GateOutcome = {
    id: 'G5',
    name: 'Responsive & Overflow Parity',
    passed: !overflowMismatch,
    summary: overflowMismatch ? 'Horizontal overflow mismatch detected' : 'Overflow & viewport parity clean',
  };

  // G6: Fail on ANY JS exception or ANY error not identically caused by offline demo media on the reference page
  const refErrSet = new Set(refRun.manifest.consoleErrors);
  const JS_EXCEPTION_RE = /\b(?:TypeError|ReferenceError|SyntaxError|RangeError|URIError|EvalError|Error:)\b/;
  const actionableErrors = candRun.manifest.consoleErrors.filter((err) => {
    if (JS_EXCEPTION_RE.test(err) && !/NotSupportedError/.test(err)) return true;
    return !refErrSet.has(err);
  });

  const g6: GateOutcome = {
    id: 'G6',
    name: 'Runtime Hygiene (Console Errors)',
    passed: actionableErrors.length === 0,
    summary:
      actionableErrors.length === 0
        ? '0 candidate console/page errors'
        : `${actionableErrors.length} error(s): ${actionableErrors[0]}`,
  };

  const gates = [g1, g2, g3, g4, g5, g6];
  return {
    componentId,
    passed: gates.every((g) => g.passed),
    selfPassMode,
    gates,
    frames: frameDiffs,
    referenceManifest: refRun.manifest,
    candidateManifest: candRun.manifest,
    worstSsim: round4(worstSsim),
    worstPosDeltaPx: round4(worstPosDeltaPx),
    curvePearsonR: round4(minR),
    durationMs,
  };
}

function pushSeries(map: Map<string, number[]>, key: string, val: number): void {
  const arr = map.get(key);
  if (arr) arr.push(val);
  else map.set(key, [val]);
}

function angleDeltaDeg(a: number, b: number): number {
  let d = Math.abs(a - b) % 360;
  if (d > 180) d = 360 - d;
  return d;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

/** Extract up to 8 real CSS selectors referenced by the component's JS so G2/G3 measure moving descendants. */
function discoverTargetSelectors(js: string): string[] {
  const found = new Set<string>(['#caowl-root > *']);
  const pat = /(?:querySelector(?:All)?|gsap\.(?:to|from|fromTo|set)|toArray)\s*\(\s*(?:'([^']+)'|"([^"]+)")/g;
  for (const m of js.matchAll(pat)) {
    const sel = (m[1] ?? m[2])?.trim();
    if (!sel || sel.length > 80 || /[:*>]/.test(sel) || sel.includes('${')) continue;
    // Verify balanced brackets
    const opens = (sel.match(/\[/g) ?? []).length;
    const closes = (sel.match(/\]/g) ?? []).length;
    if (opens !== closes) continue;
    if (/^[.#\[]/.test(sel)) found.add(sel);
    if (found.size >= 8) break;
  }
  return Array.from(found);
}

/**
 * Synthesize a sensible default TransitionSpec for any ComponentInput when a custom spec
 * is not provided (e.g., when benchmarking an external corpus of 126 GSAP recipes).
 */
export function buildDefaultTransitionSpec(component: ComponentInput): TransitionSpec {
  const usesScroll = /\bScrollTrigger\b/i.test(component.js);
  const actions: VerificationAction[] = [
    { type: 'snapshot', label: 't0-mount', phase: 'rest' },
    { type: 'step', ms: 150 },
    { type: 'snapshot', label: 't150-motion', phase: 'motion' },
    { type: 'step', ms: 350 },
    { type: 'snapshot', label: 't500-motion', phase: 'motion' },
    { type: 'step', ms: 1000 },
    { type: 'snapshot', label: 't1500-settled', phase: 'rest' },
  ];

  if (usesScroll) {
    actions.push(
      { type: 'scroll', percent: 35 },
      { type: 'step', ms: 100 },
      { type: 'snapshot', label: 'scroll-35', phase: 'motion' },
      { type: 'scroll', percent: 75 },
      { type: 'step', ms: 100 },
      { type: 'snapshot', label: 'scroll-75', phase: 'motion' },
      { type: 'scroll', percent: 0 },
      { type: 'step', ms: 100 },
      { type: 'snapshot', label: 'scroll-return-0', phase: 'rest' },
    );
  }

  return {
    version: 1,
    componentId: component.id,
    viewport: { width: 1280, height: 800 },
    scrollHeightPx: usesScroll ? 2800 : undefined,
    trackedSelectors: discoverTargetSelectors(component.js),
    actions,
  };
}
