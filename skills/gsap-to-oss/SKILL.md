---
name: gsap-to-oss
description: Convert any GSAP component into a verified 1:1 open-source MIT component (React 19 + TypeScript + Tailwind v4, Quill 2.0 Section Format, or Vanilla ESM) using CaowlSourced's clean-room runtime and twin-browser virtual-clock verification oracle.
---

# GSAP → Open-Source 1:1 Converter (`CaowlSourced`)

Use this skill whenever converting a GSAP component or animation into a clean, MIT-licensed open-source component.

## Workflow

1. **Convert** the input component JSON (`{ id, title, html, css, js }`) to the desired target:
   ```bash
   pnpm --filter @caowlsourced/cli convert ./component.json --target react-tailwind --out ./Out.tsx --verify
   ```
   Supported targets:
   - `react-tailwind` — React 19 + TypeScript + Tailwind CSS v4 (StrictMode safe via `om.context` + `ctx.revert()`)
   - `quill-section` — Quill 2.0 `<script type="text/quill-section">` with `q.openMotion`, `q.el`, `q.all`, `q.onCleanup`
   - `vanilla-esm` — Standalone HTML + CSS + ES Module
   - `motion-tier1` — Native MIT `motion` fast path for simple Tier-1 tweens

2. **Verify all 6 gates (G1–G6)** in the twin-browser virtual-clock oracle:
   - `G1`: Zero GSAP globals, imports, or CDN loads (provenance anti-cheat)
   - `G2`: Geometry & 4×4 transform matrix parity (`maxPos ≤ 1.0px`, `scale ≤ 0.005`, `rot ≤ 0.3°`, `opacity ≤ 0.015`)
   - `G3`: Motion curve correlation (Pearson `r ≥ 0.995`)
   - `G4`: Pixel visual fidelity (`SSIM ≥ 0.995` rest / `≥ 0.985` motion)
   - `G5`: Responsive overflow & viewport parity
   - `G6`: Zero candidate console/page errors

3. **Benchmark an external corpus** (keeping private/licensed corpora outside the public repo):
   ```bash
   pnpm --filter @caowlsourced/cli bench --corpus /path/to/corpus --convert --report ./scoreboard.html
   ```
