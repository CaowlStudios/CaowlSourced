# CaowlSourced

**1:1 GSAP → Open-Source Component Converter** with a clean-room MIT runtime (`@caowlsourced/core`) and a **twin-browser virtual-clock verification oracle** (`@caowlsourced/verifier`).

## Output Targets
1. **React 19 + TypeScript + Tailwind CSS v4** (the modern web standard)
2. **Quill 2.0 Section Format** (`<script type="text/quill-section">` with `q.el`, `q.all`, `q.on`, `q.frame`, `q.onCleanup`)
3. **Vanilla HTML/CSS/ESM** (and optional Tier-1 WAAPI / MIT `motion` lowering)

## Packages
- `packages/verifier` — Twin-browser virtual-clock oracle (lockstep 60fps `rAF`, `transition-spec.json`, `capture-manifest.json` anti-cheat, geometry/matrix/curve/SSIM diff, 3-axis gate verification)
- `packages/core` — Clean-room MIT motion runtime (Phase 1+)
- `packages/compiler` — AST analyzer, rest-state `from→fromTo` resolver, and target emitters (Phase 1+)
- `packages/cli` — CLI for `verify`, `self-pass`, `convert`, and `--corpus` benchmarking

## Quick Start (Phase 0)

```bash
pnpm install
pnpm typecheck
pnpm self-pass
```

### Benchmarking an External GSAP Corpus
Keep proprietary/private component corpora outside this public repo and pass them via `--corpus`:

```bash
pnpm --filter @caowlsourced/cli bench --corpus /path/to/osmo --limit 25
```

## License
MIT © CaowlStudios
