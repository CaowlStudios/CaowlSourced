import assert from 'node:assert/strict';
import {
  CustomCurve,
  parseEase,
  utils,
  createExpoScaleEase,
} from './index.js';

// 1. Verify exact polynomial power curves match standard GSAP degrees
assert.equal(parseEase('power1.out')(0.5), 0.75);       // quad: 1 - 0.5^2
assert.equal(parseEase('power2.out')(0.5), 0.875);      // cubic: 1 - 0.5^3
assert.equal(parseEase('power3.out')(0.5), 0.9375);     // quart: 1 - 0.5^4
assert.equal(parseEase('power4.out')(0.5), 0.96875);    // quint: 1 - 0.5^5
assert.equal(parseEase('none')(0.37), 0.37);

// 2. Verify parameterized eases
const back = parseEase('back.out(1.7)');
assert.ok(back(0.7) > 1.0, 'back.out should overshoot past 1.0');
assert.equal(back(1), 1);

const steps = parseEase('steps(4)');
assert.equal(steps(0.24), 0);
assert.equal(steps(0.26), 0.25);
assert.equal(steps(0.99), 0.75);
assert.equal(steps(1), 1);

// 3. Verify CustomCurve piecewise cubic-bezier SVG path solver (< 1e-5 error)
const linearCurve = CustomCurve.create('test-lin', 'M0,0 C0.25,0.25 0.75,0.75 1,1');
assert.ok(Math.abs(linearCurve(0.42) - 0.42) < 1e-5);
const easeInOut = CustomCurve.create('test-osmo', 'M0,0 C0.625,0.05 0,1 1,1');
assert.equal(easeInOut(0), 0);
assert.equal(easeInOut(1), 1);
assert.ok(easeInOut(0.5) > 0.7, 'Osmo snappy ease-out curve should accelerate sharply');

// 4. Verify ExpoScaleEase
const expScale = createExpoScaleEase(1, 4);
assert.ok(Math.abs(expScale(0.5) - (2 - 1) / 3) < 1e-5);

// 5. Verify math utilities
assert.equal(utils.clamp(0, 10, 15), 10);
assert.equal(utils.wrap(0, 3, 4), 1);
assert.equal(utils.wrapYoyo(0, 10, 13), 7);
assert.equal(utils.mapRange(0, 100, 10, 20, 50), 15);
assert.equal(utils.snap(5, 13), 15);
assert.equal(utils.snap([0, 10, 25], 19), 25);
assert.equal(utils.interpolate(0, 100, 0.25), 25);
assert.equal(utils.interpolate('#000000', '#ffffff', 0.5), 'rgb(128, 128, 128)');
assert.equal(utils.interpolate('inset(0% 100% 0% 0%)', 'inset(0% 0% 0% 0%)', 0.5), 'inset(0% 50% 0% 0%)');

console.log('All @caowlsourced/core unit tests PASSED.');
