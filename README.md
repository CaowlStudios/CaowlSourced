# CaowlSourced

**1:1 GSAP → Open-Source Component Converter** with a clean-room MIT runtime (`@caowlsourced/core`), a lexer-safe compiler (`@caowlsourced/compiler`), and a **twin-browser virtual-clock verification oracle** (`@caowlsourced/verifier`).

## Output Targets
1. **React 19 + TypeScript + Tailwind CSS v4** (`--target react-tailwind`) — StrictMode-safe via `om.context()` + `ctx.revert()`
2. **Quill 2.0 Section Format** (`--target quill-section`) — inert `<script type="text/quill-section">` wired to `q.openMotion`, `q.el`, `q.all`, `q.onCleanup`
3. **Vanilla HTML/CSS/ESM** (`--target vanilla-esm`) — standalone copy-pasteable web component
4. **Tier-1 Native Motion** (`--target motion-tier1`) — optional MIT `motion` (WAAPI) fast path for simple tweens

## Architecture

| Package | Purpose | License |
|---|---|---|
| `@caowlsourced/core` | Clean-room MIT runtime (**60.2 KB minified**, ~15 KB gz): unified transform composer, deterministic timeline + position grammar, `overwrite: 'auto'`, `stagger`, `quickTo`/`quickSetter`, `context`, `matchMedia`, `CustomCurve` (SVG cubic-bezier solver), `ScrollDriver` (ScrollTrigger parity + Lenis sync), `TextSplitter` (grapheme + nested tags + `autoSplit` + ARIA), `LayoutFlip`, `DragController` + `InertiaEngine` + `InputObserver`, `DrawStroke`, `MotionPath`, `MorphShape`, `TextSwap`, `ScrambleText`, `Physics2D`, `ScrollToTarget`. | MIT |
| `@caowlsourced/compiler` | Static feature/tier analyzer (`T1` / `T2` / `T3`), lexer-safe symbol lowering (ignores strings/comments/template literals), and multi-target emitters. | MIT |
| `@caowlsourced/verifier` | Twin-browser virtual-clock oracle (lockstep 60fps `rAF` + seeded PRNG, Gates **G1–G6**, 4×4 matrix decomposition, 8×8 luminance SSIM + `pixelmatch` AE%, Pearson curve correlation $r$, 3-axis gate testing). | MIT |
| `@caowlsourced/cli` | `convert`, `--verify`, and `--corpus` benchmark runner with HTML scoreboard generation. | MIT |

## Verification Gates (G1–G6)
- **G1 Provenance & Anti-Cheat:** 0 GSAP globals, source imports, or CDN requests on the converted output
- **G2 Geometry & Transform Matrix:** `maxPos ≤ 1.0px`, `maxScale ≤ 0.005`, `maxRot ≤ 0.3°`, `maxOpacity ≤ 0.015`
- **G3 Motion Curve Correlation:** Pearson `r ≥ 0.995` across all tracked channels
- **G4 Pixel Visual Fidelity:** `SSIM ≥ 0.995` (rest) / `≥ 0.985` (motion), `AE ≤ 0.2%` / `1.0%`
- **G5 Responsive & Overflow Parity:** Horizontal overflow & viewport match
- **G6 Runtime Hygiene:** 0 candidate console/page errors

## Quick Start

```bash
pnpm install
pnpm --filter @caowlsourced/core build
pnpm typecheck
pnpm test
```

### Convert & Verify a Component

```bash
pnpm --filter @caowlsourced/cli convert ./component.json --target react-tailwind --out ./MyComponent.tsx --verify
pnpm --filter @caowlsourced/cli convert ./component.json --target quill-section --out ./section.quill.html --verify
```

### Benchmark an External Corpus

```bash
pnpm --filter @caowlsourced/cli bench --corpus /path/to/gsap-corpus --convert --report ./scoreboard.html
```

## AI Coding-Agent Skill
Includes [`skills/gsap-to-oss/SKILL.md`](./skills/gsap-to-oss/SKILL.md) compatible with Claude Code, Codex, and Antigravity.

## License
MIT © CaowlStudios
