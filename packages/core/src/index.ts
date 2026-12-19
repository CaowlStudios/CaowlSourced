/**
 * @caowlsourced/core — Clean-room MIT Motion Runtime.
 * Tree-shakeable core engine + modular plugins matching modern motion choreography 1:1.
 */
export * from './eases.js';
export * from './utils.js';
export * from './transforms.js';
export * from './engine.js';
export * from './plugins/custom-ease.js';
export * from './plugins/scroll-trigger.js';
export * from './plugins/split-text.js';
export * from './plugins/flip.js';
export * from './plugins/draggable.js';
export * from './plugins/extras.js';

import { openMotion, registerPlugin } from './engine.js';
import { ScrollDriver } from './plugins/scroll-trigger.js';
import {
  DrawStrokePlugin,
  MorphShapePlugin,
  MotionPathPlugin,
  Physics2DPlugin,
  ScrambleTextPlugin,
  ScrollToTargetPlugin,
  TextSwapPlugin,
} from './plugins/extras.js';

// Register modular plugins when importing the unified bundle
export function registerAllPlugins(): void {
  registerPlugin(
    ScrollDriver,
    DrawStrokePlugin,
    MotionPathPlugin,
    MorphShapePlugin,
    TextSwapPlugin,
    ScrambleTextPlugin,
    Physics2DPlugin,
    ScrollToTargetPlugin,
  );
}

registerAllPlugins();

export { openMotion as default };
