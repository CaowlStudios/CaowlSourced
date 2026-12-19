/**
 * Shared types for the CaowlSourced twin-browser verification oracle.
 * Both the compiler and the verifier consume the same TransitionSpec contract.
 */

export interface ComponentInput {
  id: string;
  title?: string;
  html: string;
  css: string;
  js: string;
  /** Optional GSAP plugins required by a reference component (e.g. ['ScrollTrigger', 'Flip']). */
  gsapPlugins?: string[];
  /** Optional external script URLs (reference side only; candidate side is blocked from loading GSAP CDNs). */
  scripts?: string[];
}

export type VerificationAction =
  | { type: 'step'; ms: number; stepMs?: number }
  | { type: 'scroll'; y?: number; percent?: number }
  | { type: 'hover'; selector: string }
  | { type: 'unhover' }
  | { type: 'click'; selector: string }
  | { type: 'drag'; selector: string; dx: number; dy: number; steps?: number }
  | { type: 'resize'; width: number; height: number }
  | { type: 'snapshot'; label: string; phase?: 'rest' | 'motion' };

export interface TransitionSpec {
  version: 1;
  componentId: string;
  viewport: { width: number; height: number };
  /** Extra vertical padding (px) to ensure scroll choreography has room to travel. */
  scrollHeightPx?: number;
  /** CSS selectors tracked for per-frame geometry, transform matrix, and style telemetry. */
  trackedSelectors: string[];
  /** Ordered scenario actions executed identically on both Reference and Candidate pages. */
  actions: VerificationAction[];
}

export interface RectBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ElementTelemetry {
  selector: string;
  found: boolean;
  rect: RectBox;
  /** 16-element column-major 4x4 matrix (CSS matrix3d order). */
  matrix: number[];
  translateX: number;
  translateY: number;
  scaleX: number;
  scaleY: number;
  rotationDeg: number;
  opacity: number;
  visibility: string;
  clipPath: string;
  color: string;
  backgroundColor: string;
}

export interface FrameSample {
  label: string;
  phase: 'rest' | 'motion';
  tMs: number;
  scrollY: number;
  viewport: { width: number; height: number };
  overflowX: number;
  elements: Record<string, ElementTelemetry>;
  screenshotPng: Buffer;
}

export interface CaptureManifest {
  side: 'reference' | 'candidate';
  loadedResources: string[];
  blockedGsapRequests: string[];
  gsapDetectedInRuntime: boolean;
  gsapDetectedInSource: boolean;
  gsapSourceMatches: string[];
  consoleErrors: string[];
}

export interface GateOutcome {
  id: 'G1' | 'G2' | 'G3' | 'G4' | 'G5' | 'G6';
  name: string;
  passed: boolean;
  summary: string;
  details?: Record<string, unknown>;
}

export interface FrameDiffSummary {
  label: string;
  phase: 'rest' | 'motion';
  tMs: number;
  ssim: number;
  aePercent: number;
  maxPosDeltaPx: number;
  maxScaleDelta: number;
  maxRotDeltaDeg: number;
  maxOpacityDelta: number;
  worstSelector?: string;
}

export interface VerificationThresholds {
  maxPosDeltaPx: number;
  maxScaleDelta: number;
  maxRotDeltaDeg: number;
  maxOpacityDelta: number;
  minCurvePearsonR: number;
  minRestSsim: number;
  minMotionSsim: number;
  maxRestAePercent: number;
  maxMotionAePercent: number;
}

export const DEFAULT_THRESHOLDS: VerificationThresholds = {
  maxPosDeltaPx: 1.0,
  maxScaleDelta: 0.005,
  maxRotDeltaDeg: 0.3,
  maxOpacityDelta: 0.015,
  minCurvePearsonR: 0.995,
  minRestSsim: 0.995,
  minMotionSsim: 0.985,
  maxRestAePercent: 0.2,
  maxMotionAePercent: 1.0,
};

export interface VerificationReport {
  componentId: string;
  passed: boolean;
  /** True when running ref-vs-ref self-pass (G1 anti-cheat is waived for ref-as-candidate). */
  selfPassMode: boolean;
  gates: GateOutcome[];
  frames: FrameDiffSummary[];
  referenceManifest: CaptureManifest;
  candidateManifest: CaptureManifest;
  worstSsim: number;
  worstPosDeltaPx: number;
  curvePearsonR: number;
  durationMs: number;
}
