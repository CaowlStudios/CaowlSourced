import assert from 'node:assert/strict';
import { convertComponent, lowerGsapToOpenMotion } from './index.js';

// 1. Lexer safety: strings, comments, prototype property names (valueOf/toString), and comments ending in "."
const tricky = `
  // End with a period.
  gsap.set(".box", { x: 10 });
  const cleaned = str.replace(/'/g, '"');
  function valueOf(step) { return step; }
  const msg = "gsap.to('.box', { x: 100 })";
  document.addEventListener("DOMContentLoaded", () => {
    gsap.registerPlugin(ScrollTrigger, SplitText);
    const split = new SplitText(".h1", { type: "lines" });
    const split2 = SplitText.create(".h2", { type: "words" });
    gsap.to(split.lines, { y: 0, scrollTrigger: { trigger: ".h1", start: "clamp(top bottom)" } });
  });
`;

const lowered = lowerGsapToOpenMotion(tricky, { unwrapDomReady: true });
assert.ok(lowered.js.includes('om.set(".box"'), 'Should rewrite gsap.set after comment ending with period');
assert.ok(lowered.js.includes("str.replace(/'/g, '\"')"), 'Must preserve regex literals without breaking subsequent lowering');
assert.ok(lowered.js.includes('function valueOf(step)'), 'Must NOT corrupt Object.prototype names like valueOf');
assert.ok(lowered.js.includes('"gsap.to(\'.box\', { x: 100 })"'), 'Must preserve string literals verbatim');
assert.ok(lowered.js.includes('om.onReady(() =>'), 'Should rewrite DOMContentLoaded to om.onReady');
assert.ok(lowered.js.includes('new TextSplitter(".h1"'), 'Should rewrite new SplitText');
assert.ok(lowered.js.includes('TextSplitter.create(".h2"'), 'Should rewrite SplitText.create');
assert.ok(lowered.js.includes('scrollDriver: {'), 'Should rewrite scrollTrigger object key to scrollDriver');

// 2. React + Tailwind emitter
const reactRes = convertComponent(
  {
    id: 'demo/hero-card',
    title: 'Hero Card',
    html: '<div class="card">Hello</div>',
    css: '.card { opacity: 0; }',
    js: 'document.addEventListener("DOMContentLoaded", () => gsap.fromTo(".card", { y: 40, opacity: 0 }, { y: 0, opacity: 1, duration: 0.6, ease: "power3.out" }));',
  },
  { target: 'react-tailwind' },
);
assert.equal(reactRes.analysis.tier, 'T1');
assert.ok(reactRes.artifact.fullFile.includes('useLayoutEffect'));
assert.ok(reactRes.artifact.fullFile.includes('om.onReady('));
assert.ok(reactRes.artifact.fullFile.includes('ctx.revert()'));

// 3. Quill Section emitter
const quillRes = convertComponent(
  {
    id: 'demo/hero-card',
    title: 'Hero Card',
    html: '<div class="card w-embed" data-wf-id="123">Hello</div>',
    css: '.card { opacity: 0; }',
    js: 'window.addEventListener("resize", () => {}); document.querySelector(".card"); gsap.to(".card", { opacity: 1 });',
  },
  { target: 'quill-section' },
);
assert.ok(quillRes.artifact.fullFile.includes('<script type="text/quill-section">'));
assert.ok(quillRes.artifact.fullFile.includes('q.el(".card")'));
assert.ok(quillRes.artifact.fullFile.includes('q.on(window, "resize"'));
assert.ok(quillRes.artifact.fullFile.includes('if (q.editing && !q.play) ctx.settle();'));
assert.ok(!quillRes.artifact.html.includes('w-embed'), 'Should strip Webflow w-* classes');
assert.ok(!quillRes.artifact.html.includes('data-wf-id'), 'Should strip data-wf-* attributes');

// 4. Tier-1 MIT Motion emitter
const motionRes = convertComponent(
  {
    id: 'demo/spin-box',
    html: '<div class="box"></div>',
    css: '',
    js: 'gsap.fromTo(".box", { opacity: 0, rotation: 0 }, { opacity: 1, rotation: 360, duration: 2, ease: "none", repeat: -1 });',
  },
  { target: 'motion-tier1' },
);
assert.ok(motionRes.artifact.fullFile.includes("import { animate } from 'motion';"));
assert.ok(motionRes.artifact.fullFile.includes('opacity: [0, 1]'));
assert.ok(motionRes.artifact.fullFile.includes('rotate: [0, 360]'));
assert.ok(motionRes.artifact.fullFile.includes('repeat: Infinity'));
assert.ok(motionRes.artifact.fullFile.includes('ease: "linear"'));

console.log('All @caowlsourced/compiler unit tests PASSED.');
