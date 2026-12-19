import type { ComponentInput, TransitionSpec } from '../packages/verifier/src/types.js';

export interface PublicFixture {
  reference: ComponentInput;
  /** Optional hand-written clean-room MIT equivalent for honest-pass testing (Axis 2). */
  honestCandidate?: ComponentInput;
  spec: TransitionSpec;
}

/**
 * Clean, original MIT synthetic fixtures committed to the public CaowlSourced repo.
 * Covers core tweens, timelines + staggers, hover/click interrupts, ScrollTrigger scrub, and responsive resize.
 */
export const PUBLIC_FIXTURES: PublicFixture[] = [
  {
    reference: {
      id: 'fixture/fade-slide-card',
      title: 'Fade + Slide Entrance Card',
      html: `
        <div class="stage">
          <div class="card">
            <span class="badge">OPEN MOTION</span>
            <h2>Precision 1:1 Timing</h2>
            <p>Deterministic virtual-clock verification.</p>
          </div>
        </div>
      `,
      css: `
        .stage { display: flex; align-items: center; justify-content: center; height: 100vh; }
        .card {
          width: 360px; padding: 32px; border-radius: 16px;
          background: linear-gradient(135deg, #1b2234, #111622);
          border: 1px solid #2b3550; box-shadow: 0 24px 60px rgba(0,0,0,0.45);
        }
        .badge { display: inline-block; font-size: 11px; letter-spacing: 0.14em; color: #7dd3fc; }
        h2 { margin: 12px 0 8px; font-size: 26px; }
        p { margin: 0; color: #94a3b8; font-size: 14px; }
      `,
      js: `
        gsap.fromTo('.card',
          { y: 60, opacity: 0, scale: 0.94 },
          { y: 0, opacity: 1, scale: 1, duration: 0.6, ease: 'power3.out' }
        );
      `,
    },
    honestCandidate: {
      id: 'fixture/fade-slide-card',
      title: 'Fade + Slide Entrance Card (Clean-Room MIT)',
      html: `
        <div class="stage">
          <div class="card">
            <span class="badge">OPEN MOTION</span>
            <h2>Precision 1:1 Timing</h2>
            <p>Deterministic virtual-clock verification.</p>
          </div>
        </div>
      `,
      css: `
        .stage { display: flex; align-items: center; justify-content: center; height: 100vh; }
        .card {
          width: 360px; padding: 32px; border-radius: 16px;
          background: linear-gradient(135deg, #1b2234, #111622);
          border: 1px solid #2b3550; box-shadow: 0 24px 60px rgba(0,0,0,0.45);
        }
        .badge { display: inline-block; font-size: 11px; letter-spacing: 0.14em; color: #7dd3fc; }
        h2 { margin: 12px 0 8px; font-size: 26px; }
        p { margin: 0; color: #94a3b8; font-size: 14px; }
      `,
      js: `
        // Clean-room power3.out (quartic: 1 - (1 - p)^4) driven by the same rAF clock (zero GSAP)
        const el = document.querySelector('.card');
        const duration = 600;
        const start = performance.now();
        function easePower3Out(p) { const inv = 1 - p; return 1 - inv * inv * inv * inv; }
        function apply(p) {
          const e = easePower3Out(Math.max(0, Math.min(1, p)));
          const y = 60 * (1 - e);
          const scale = 0.94 + 0.06 * e;
          el.style.opacity = String(e);
          el.style.transform = 'translate3d(0px, ' + y + 'px, 0px) scale(' + scale + ', ' + scale + ')';
        }
        function tick(now) {
          const p = (now - start) / duration;
          if (now > start) apply(p);
          if (p < 1) requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
      `,
    },
    spec: {
      version: 1,
      componentId: 'fixture/fade-slide-card',
      viewport: { width: 1280, height: 800 },
      trackedSelectors: ['.card'],
      actions: [
        { type: 'snapshot', label: 't0-start', phase: 'rest' },
        { type: 'step', ms: 150 },
        { type: 'snapshot', label: 't150-early', phase: 'motion' },
        { type: 'step', ms: 150 },
        { type: 'snapshot', label: 't300-mid', phase: 'motion' },
        { type: 'step', ms: 150 },
        { type: 'snapshot', label: 't450-late', phase: 'motion' },
        { type: 'step', ms: 300 },
        { type: 'snapshot', label: 't750-settled', phase: 'rest' },
      ],
    },
  },
  {
    reference: {
      id: 'fixture/stagger-timeline-bars',
      title: 'Staggered Timeline Equalizer Bars',
      html: `
        <div class="wrap">
          <div class="bar b1"></div>
          <div class="bar b2"></div>
          <div class="bar b3"></div>
          <div class="bar b4"></div>
        </div>
      `,
      css: `
        .wrap { display: flex; gap: 18px; align-items: flex-end; justify-content: center; height: 100vh; padding-bottom: 180px; }
        .bar { width: 52px; height: 220px; border-radius: 10px; background: #38bdf8; transform-origin: bottom center; }
        .b2 { background: #818cf8; }
        .b3 { background: #c084fc; }
        .b4 { background: #f472b6; }
      `,
      js: `
        const tl = gsap.timeline();
        tl.fromTo('.bar',
          { scaleY: 0.1, opacity: 0.2 },
          { scaleY: 1, opacity: 1, duration: 0.5, stagger: 0.08, ease: 'power2.out' }
        ).to('.bar', { y: -24, duration: 0.35, stagger: 0.05, ease: 'sine.inOut' }, '-=0.15');
      `,
    },
    spec: {
      version: 1,
      componentId: 'fixture/stagger-timeline-bars',
      viewport: { width: 1280, height: 800 },
      trackedSelectors: ['.b1', '.b2', '.b3', '.b4'],
      actions: [
        { type: 'snapshot', label: 't0-mount', phase: 'rest' },
        { type: 'step', ms: 200 },
        { type: 'snapshot', label: 't200-stagger', phase: 'motion' },
        { type: 'step', ms: 350 },
        { type: 'snapshot', label: 't550-overlap', phase: 'motion' },
        { type: 'step', ms: 600 },
        { type: 'snapshot', label: 't1150-settled', phase: 'rest' },
      ],
    },
  },
  {
    reference: {
      id: 'fixture/interactive-hover-click-pill',
      title: 'Interactive Hover + Mid-Flight Click Interrupt',
      html: `
        <div class="center">
          <button class="pill" type="button">Launch</button>
        </div>
      `,
      css: `
        .center { display: flex; align-items: center; justify-content: center; height: 100vh; }
        .pill {
          padding: 18px 42px; font-size: 18px; font-weight: 600; color: #0b1020;
          background: #34d399; border: 0; border-radius: 999px; cursor: pointer;
        }
      `,
      js: `
        const btn = document.querySelector('.pill');
        btn.addEventListener('pointerenter', () => {
          gsap.to(btn, { scale: 1.12, y: -6, duration: 0.3, ease: 'power2.out', overwrite: 'auto' });
        });
        btn.addEventListener('pointerleave', () => {
          gsap.to(btn, { scale: 1, y: 0, duration: 0.3, ease: 'power2.out', overwrite: 'auto' });
        });
        btn.addEventListener('click', () => {
          gsap.to(btn, { rotation: 180, backgroundColor: '#fbbf24', duration: 0.4, ease: 'back.out(1.7)', overwrite: 'auto' });
        });
      `,
    },
    spec: {
      version: 1,
      componentId: 'fixture/interactive-hover-click-pill',
      viewport: { width: 1280, height: 800 },
      trackedSelectors: ['.pill'],
      actions: [
        { type: 'snapshot', label: 'rest', phase: 'rest' },
        { type: 'hover', selector: '.pill' },
        { type: 'step', ms: 150 },
        { type: 'snapshot', label: 'hover-mid', phase: 'motion' },
        { type: 'click', selector: '.pill' },
        { type: 'step', ms: 200 },
        { type: 'snapshot', label: 'click-mid', phase: 'motion' },
        { type: 'unhover' },
        { type: 'step', ms: 500 },
        { type: 'snapshot', label: 'settled', phase: 'rest' },
      ],
    },
  },
  {
    reference: {
      id: 'fixture/scroll-scrub-track',
      title: 'ScrollTrigger Scrubbed Horizontal Track',
      gsapPlugins: ['ScrollTrigger'],
      html: `
        <section class="spacer">Scroll down</section>
        <section class="scrub-section">
          <div class="box">SCRUB</div>
        </section>
        <section class="spacer">End</section>
      `,
      css: `
        .spacer { height: 900px; display: flex; align-items: center; justify-content: center; color: #64748b; }
        .scrub-section { height: 600px; display: flex; align-items: center; padding: 0 80px; background: #131826; }
        .box {
          width: 140px; height: 140px; border-radius: 20px; background: #f97316;
          display: flex; align-items: center; justify-content: center; font-weight: 700;
        }
      `,
      js: `
        gsap.registerPlugin(ScrollTrigger);
        gsap.fromTo('.box',
          { x: 0, rotation: 0 },
          {
            x: 420,
            rotation: 90,
            ease: 'none',
            scrollTrigger: {
              trigger: '.scrub-section',
              start: 'top bottom',
              end: 'bottom top',
              scrub: true,
            },
          }
        );
      `,
    },
    spec: {
      version: 1,
      componentId: 'fixture/scroll-scrub-track',
      viewport: { width: 1280, height: 800 },
      trackedSelectors: ['.box'],
      actions: [
        { type: 'snapshot', label: 'scroll-0', phase: 'rest' },
        { type: 'scroll', percent: 35 },
        { type: 'step', ms: 50 },
        { type: 'snapshot', label: 'scroll-35', phase: 'motion' },
        { type: 'scroll', percent: 60 },
        { type: 'step', ms: 50 },
        { type: 'snapshot', label: 'scroll-60', phase: 'motion' },
        { type: 'scroll', percent: 0 },
        { type: 'step', ms: 50 },
        { type: 'snapshot', label: 'scroll-return-0', phase: 'rest' },
      ],
    },
  },
];
