/// <reference path="./pixelmatch.d.ts" />
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

export interface DecomposedTransform {
  matrix: number[];
  translateX: number;
  translateY: number;
  scaleX: number;
  scaleY: number;
  rotationDeg: number;
}

const IDENTITY_4X4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** Parse CSS `getComputedStyle().transform` (`none`, `matrix(...)`, or `matrix3d(...)`). */
export function parseTransformMatrix(raw: string | null | undefined): DecomposedTransform {
  if (!raw || raw === 'none') {
    return { matrix: [...IDENTITY_4X4], translateX: 0, translateY: 0, scaleX: 1, scaleY: 1, rotationDeg: 0 };
  }
  const m2d = raw.match(/^matrix\(([^)]+)\)$/);
  if (m2d && m2d[1]) {
    const v = m2d[1].split(',').map((s) => Number.parseFloat(s.trim()));
    if (v.length === 6 && v.every(Number.isFinite)) {
      const [a, b, c, d, tx, ty] = v as [number, number, number, number, number, number];
      const matrix = [a, b, 0, 0, c, d, 0, 0, 0, 0, 1, 0, tx, ty, 0, 1];
      const scaleX = Math.hypot(a, b);
      const scaleY = Math.hypot(c, d);
      const rotationDeg = (Math.atan2(b, a) * 180) / Math.PI;
      return { matrix, translateX: tx, translateY: ty, scaleX, scaleY, rotationDeg };
    }
  }
  const m3d = raw.match(/^matrix3d\(([^)]+)\)$/);
  if (m3d && m3d[1]) {
    const v = m3d[1].split(',').map((s) => Number.parseFloat(s.trim()));
    if (v.length === 16 && v.every(Number.isFinite)) {
      const a = v[0]!, b = v[1]!, c = v[4]!, d = v[5]!, tx = v[12]!, ty = v[13]!;
      const scaleX = Math.hypot(a, b, v[2]!);
      const scaleY = Math.hypot(c, d, v[6]!);
      const rotationDeg = (Math.atan2(b, a) * 180) / Math.PI;
      return { matrix: v, translateX: tx, translateY: ty, scaleX, scaleY, rotationDeg };
    }
  }
  return { matrix: [...IDENTITY_4X4], translateX: 0, translateY: 0, scaleX: 1, scaleY: 1, rotationDeg: 0 };
}

export interface VisualDiffMetrics {
  ssim: number;
  aePercent: number;
  diffPixels: number;
  totalPixels: number;
  diffPng?: Buffer;
}

/**
 * Compute pixel-level Absolute Error (%) via `pixelmatch` and structural similarity (SSIM)
 * over 8x8 luminance blocks. Fast, deterministic, zero vision tokens.
 */
export function computeSsimAndAe(bufA: Buffer, bufB: Buffer, includeDiffPng = false): VisualDiffMetrics {
  const imgA = PNG.sync.read(bufA);
  const imgB = PNG.sync.read(bufB);

  const width = Math.min(imgA.width, imgB.width);
  const height = Math.min(imgA.height, imgB.height);
  if (width === 0 || height === 0) {
    return { ssim: 0, aePercent: 100, diffPixels: 0, totalPixels: 0 };
  }

  // If dimensions differ, crop both to shared min bounds for comparison and penalize size mismatch
  const dataA = imgA.width === width && imgA.height === height ? imgA.data : cropRgba(imgA, width, height);
  const dataB = imgB.width === width && imgB.height === height ? imgB.data : cropRgba(imgB, width, height);

  const diffOut = includeDiffPng ? new PNG({ width, height }) : null;
  const diffPixels = pixelmatch(dataA, dataB, diffOut ? diffOut.data : undefined, width, height, {
    threshold: 0.08,
    includeAA: false,
  });

  const totalPixels = width * height;
  const sizeMismatchPenalty =
    imgA.width !== imgB.width || imgA.height !== imgB.height ? 0.15 : 0;
  const aePercent = (diffPixels / totalPixels) * 100 + sizeMismatchPenalty * 100;

  // Luminance SSIM over 8x8 blocks (Wang et al. 2004 constants for 8-bit [0..255])
  const C1 = (0.01 * 255) ** 2;
  const C2 = (0.03 * 255) ** 2;
  const BLOCK = 8;
  let ssimSum = 0;
  let blockCount = 0;

  for (let by = 0; by <= height - BLOCK; by += BLOCK) {
    for (let bx = 0; bx <= width - BLOCK; bx += BLOCK) {
      let sumA = 0, sumB = 0;
      let sumA2 = 0, sumB2 = 0, sumAB = 0;
      const n = BLOCK * BLOCK;
      for (let dy = 0; dy < BLOCK; dy++) {
        let idx = ((by + dy) * width + bx) * 4;
        for (let dx = 0; dx < BLOCK; dx++) {
          const lA = 0.299 * dataA[idx]! + 0.587 * dataA[idx + 1]! + 0.114 * dataA[idx + 2]!;
          const lB = 0.299 * dataB[idx]! + 0.587 * dataB[idx + 1]! + 0.114 * dataB[idx + 2]!;
          sumA += lA;
          sumB += lB;
          sumA2 += lA * lA;
          sumB2 += lB * lB;
          sumAB += lA * lB;
          idx += 4;
        }
      }
      const muA = sumA / n;
      const muB = sumB / n;
      const varA = Math.max(0, sumA2 / n - muA * muA);
      const varB = Math.max(0, sumB2 / n - muB * muB);
      const covAB = sumAB / n - muA * muB;
      const num = (2 * muA * muB + C1) * (2 * covAB + C2);
      const den = (muA * muA + muB * muB + C1) * (varA + varB + C2);
      ssimSum += den === 0 ? 1 : num / den;
      blockCount++;
    }
  }

  const rawSsim = blockCount > 0 ? ssimSum / blockCount : 1;
  const ssim = Math.max(0, Math.min(1, rawSsim - sizeMismatchPenalty));

  return {
    ssim,
    aePercent,
    diffPixels,
    totalPixels,
    diffPng: diffOut ? PNG.sync.write(diffOut) : undefined,
  };
}

function cropRgba(img: PNG, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const srcStart = y * img.width * 4;
    out.set(img.data.subarray(srcStart, srcStart + width * 4), y * width * 4);
  }
  return out;
}

/**
 * Pearson correlation coefficient r between two numeric motion curves.
 * If both series are flat (identical constant values), returns 1.0.
 * If one is flat and the other moves, returns 0.0.
 */
export function computePearsonR(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  if (n === 0) return 1;
  let meanA = 0, meanB = 0;
  for (let i = 0; i < n; i++) {
    meanA += a[i]!;
    meanB += b[i]!;
  }
  meanA /= n;
  meanB /= n;

  let num = 0, denA = 0, denB = 0;
  for (let i = 0; i < n; i++) {
    const da = a[i]! - meanA;
    const db = b[i]! - meanB;
    num += da * db;
    denA += da * da;
    denB += db * db;
  }

  if (denA < 1e-9 && denB < 1e-9) {
    // Both series are constant — check if they hold the same constant
    return Math.abs(meanA - meanB) <= 1.0 ? 1 : 0;
  }
  if (denA < 1e-9 || denB < 1e-9) return 0;
  return Math.max(-1, Math.min(1, num / Math.sqrt(denA * denB)));
}

const GSAP_FORBIDDEN_PATTERNS: Array<{ name: string; regex: RegExp }> = [
  { name: 'gsap-import', regex: /\bfrom\s+['"]gsap(?:\/[^'"]*)?['"]/i },
  { name: 'gsap-require', regex: /\brequire\s*\(\s*['"]gsap(?:\/[^'"]*)?['"]\s*\)/i },
  { name: 'gsap-cdn', regex: /(?:cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net|unpkg\.com)\/[^'"\s]*gsap/i },
  { name: 'gsap-global', regex: /\b(?:window\.)?gsap\s*\.(?:to|from|fromTo|set|timeline|registerPlugin|context|matchMedia|quickTo|quickSetter|utils)\b/ },
  { name: 'scrolltrigger-global', regex: /\bScrollTrigger\s*\.(?:create|refresh|getAll|batch)\b/ },
  { name: 'customease-global', regex: /\bCustomEase\s*\.create\b/ },
  { name: 'flip-global', regex: /\bFlip\s*\.(?:getState|from|to|fit)\b/ },
  { name: 'draggable-global', regex: /\bDraggable\s*\.create\b/ },
];

/** Static anti-cheat scan verifying candidate code contains zero GSAP imports, globals, or CDN URLs. */
export function scanSourceForGsap(js: string, html: string): string[] {
  // Strip JS comments so explanatory comments never cause false-positive G1 failures
  const strippedJs = js
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');
  const combined = `${html}\n${strippedJs}`;
  const hits: string[] = [];
  for (const p of GSAP_FORBIDDEN_PATTERNS) {
    if (p.regex.test(combined)) hits.push(p.name);
  }
  return hits;
}
