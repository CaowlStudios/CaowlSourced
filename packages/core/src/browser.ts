/**
 * Browser bundle entry point for @caowlsourced/core (IIFE).
 * Exposed under `window.__openMotion` — ZERO GSAP globals or trademarks.
 */
import * as core from './index.js';

(globalThis as unknown as Record<string, unknown>).__openMotion = {
  om: core.openMotion,
  ScrollDriver: core.ScrollDriver,
  CustomCurve: core.CustomCurve,
  CustomBounceCurve: core.CustomBounceCurve,
  CustomWiggleCurve: core.CustomWiggleCurve,
  TextSplitter: core.TextSplitterInstance,
  TextSplitterAPI: core.TextSplitter,
  LayoutFlip: core.LayoutFlip,
  DragController: core.DragController,
  InertiaEngine: core.InertiaEngine,
  InputObserver: core.InputObserver,
  createExpoScaleEase: core.createExpoScaleEase,
  createRoughEase: core.createRoughEase,
  registerAllPlugins: core.registerAllPlugins,
};
