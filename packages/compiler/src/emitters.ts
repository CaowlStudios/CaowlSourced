/**
 * Target emitters for CaowlSourced (@caowlsourced/compiler):
 *  1. react-tailwind : React 19 + TypeScript + Tailwind CSS v4 (StrictMode safe)
 *  2. quill-section  : Quill 2.0 <script type="text/quill-section"> + q.* runtime contract
 *  3. vanilla-esm    : Clean HTML + CSS + ES Module
 *  4. motion-tier1   : Optional Tier-1 lowering directly to MIT `motion` (motion.dev)
 */
import type { ComponentAnalysis } from './analyzer.js';
import type { LoweringResult } from './lower.js';

export type OutputTarget = 'react-tailwind' | 'quill-section' | 'vanilla-esm' | 'motion-tier1';

export interface EmitterInput {
  id: string;
  title?: string;
  html: string;
  css: string;
  lowered: LoweringResult;
  analysis: ComponentAnalysis;
  rawJs: string;
}

export interface EmittedArtifact {
  target: OutputTarget;
  /** Primary runnable JS body (used directly by the twin-browser verification oracle). */
  js: string;
  html: string;
  css: string;
  /** Full idiomatic output file content (e.g. `.tsx` component or Quill section HTML). */
  fullFile: string;
  extension: string;
  warnings: string[];
}

function toPascalCase(id: string): string {
  const clean = id.replace(/^[^/]+\//, '').replace(/[^a-zA-Z0-9]+/g, ' ').trim();
  const words = clean.split(/\s+/).filter(Boolean);
  const name = words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('');
  return /^[0-9]/.test(name) ? `Component${name}` : name || 'ConvertedComponent';
}

/**
 * Wrap lowered JS with clean destructuring from `window.__openMotion` when running inside
 * the standalone browser verification harness (zero GSAP globals, zero network imports).
 */
export function wrapForBrowserSandbox(lowered: LoweringResult): string {
  const destruct = lowered.imports.length > 0 ? lowered.imports.join(', ') : 'om';
  return `const { ${destruct} } = window.__openMotion;\n${lowered.js}`;
}

export function emitReactTailwind(input: EmitterInput): EmittedArtifact {
  const compName = toPascalCase(input.id);
  const importList = input.lowered.imports.join(', ');
  const escapedHtml = JSON.stringify(input.html.trim());

  const fullFile = `import { useLayoutEffect, useRef } from 'react';
import { ${importList} } from '@caowlsourced/core';
${input.css.trim() ? `import './${compName}.css';\n` : ''}
export interface ${compName}Props {
  className?: string;
}

/**
 * ${input.title ?? compName}
 * Converted to clean-room MIT @caowlsourced/core (Tier ${input.analysis.tier}) — React 19 + Tailwind CSS v4.
 * React StrictMode safe via scoped om.context() + revert() cleanup.
 */
export function ${compName}({ className = '' }: ${compName}Props) {
  const rootRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const ctx = om.context(() => {
${indent(input.lowered.js.trim(), 6)}
    }, root);
    return () => ctx.revert();
  }, []);

  return (
    <div
      ref={rootRef}
      className={\`relative w-full \${className}\`}
      dangerouslySetInnerHTML={{ __html: ${escapedHtml} }}
    />
  );
}

export default ${compName};
`;

  return {
    target: 'react-tailwind',
    js: wrapForBrowserSandbox(input.lowered),
    html: input.html,
    css: input.css,
    fullFile,
    extension: '.tsx',
    warnings: [...input.lowered.warnings],
  };
}

export function emitQuillSection(input: EmitterInput): EmittedArtifact {
  const slug = input.id.replace(/^[^/]+\//, '').replace(/[^a-z0-9-]+/gi, '-').toLowerCase();
  const importList = input.lowered.imports.join(', ');

  // Scope DOM queries and global listeners to Quill's `q` context so teardown is total
  const quillBody = input.lowered.js
    .replace(/\bdocument\.querySelectorAll\s*\(/g, 'q.all(')
    .replace(/\bdocument\.querySelector\s*\(/g, 'q.el(')
    .replace(/\bwindow\.addEventListener\s*\(/g, 'q.on(window, ')
    .replace(/\bdocument\.addEventListener\s*\(/g, 'q.on(document, ');

  // Strip Webflow boilerplate attributes for clean Quill markup
  const cleanHtml = input.html
    .replace(/\s+data-wf-[a-z0-9-]+(?:="[^"]*")?/gi, '')
    .replace(/\s+class="([^"]*)"/gi, (_m, cls: string) => {
      const kept = cls
        .split(/\s+/)
        .filter((c) => c && !c.startsWith('w-'))
        .join(' ');
      return kept ? ` class="${kept}"` : '';
    });

  const fullFile = `<!-- Quill 2.0 Section: ${slug} (100% MIT @caowlsourced/core, Tier ${input.analysis.tier}) -->
<section class="q-section q-section--${slug}" data-quill-section="${slug}">
${indent(cleanHtml.trim(), 2)}
</section>

<style>
${input.css.trim()}
</style>

<script type="text/quill-section">
const { ${importList} } = q.openMotion;
const ctx = om.context(() => {
${indent(quillBody.trim(), 2)}
}, q.section);
if (q.editing && !q.play) ctx.settle();
q.onCleanup(() => ctx.revert());
</script>
`;

  return {
    target: 'quill-section',
    js: wrapForBrowserSandbox(input.lowered),
    html: cleanHtml,
    css: input.css,
    fullFile,
    extension: '.quill.html',
    warnings: [...input.lowered.warnings],
  };
}

export function emitVanillaEsm(input: EmitterInput): EmittedArtifact {
  const importList = input.lowered.imports.join(', ');
  const fullFile = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${input.title ?? input.id}</title>
  <style>
${input.css.trim()}
  </style>
</head>
<body>
${input.html.trim()}
<script type="module">
import { ${importList} } from '@caowlsourced/core';

${input.lowered.js.trim()}
</script>
</body>
</html>
`;

  return {
    target: 'vanilla-esm',
    js: wrapForBrowserSandbox(input.lowered),
    html: input.html,
    css: input.css,
    fullFile,
    extension: '.html',
    warnings: [...input.lowered.warnings],
  };
}

const MOTION_OPTION_KEYS = new Set(['duration', 'delay', 'ease', 'repeat', 'repeatDelay', 'yoyo']);
const MOTION_EASE_MAP: Record<string, string> = {
  none: '"linear"',
  linear: '"linear"',
  'power1.out': '[0.25, 0.46, 0.45, 0.94]',
  'power2.out': '[0.215, 0.61, 0.355, 1]',
  'power3.out': '[0.165, 0.84, 0.44, 1]',
  'power4.out': '[0.23, 1, 0.32, 1]',
  'power2.inOut': '[0.645, 0.045, 0.355, 1]',
  'power3.inOut': '[0.77, 0, 0.175, 1]',
  'expo.out': '[0.19, 1, 0.22, 1]',
  'sine.inOut': '[0.445, 0.05, 0.55, 0.95]',
};

function parseSimpleObjectEntries(body: string): Array<[string, string]> {
  const entries: Array<[string, string]> = [];
  for (const part of body.split(',')) {
    const idx = part.indexOf(':');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim().replace(/^['"]|['"]$/g, '');
    const v = part.slice(idx + 1).trim();
    if (k && v) entries.push([k, v]);
  }
  return entries;
}

function mapMotionKey(k: string): string {
  if (k === 'rotation' || k === 'rotationZ') return 'rotate';
  return k;
}

function mapMotionOptionValue(k: string, v: string): [string, string] {
  if (k === 'repeat' && v === '-1') return ['repeat', 'Infinity'];
  if (k === 'yoyo' && v === 'true') return ['repeatType', '"reverse"'];
  if (k === 'ease') {
    const clean = v.replace(/^['"]|['"]$/g, '').toLowerCase();
    return ['ease', MOTION_EASE_MAP[clean] ?? v];
  }
  return [k, v];
}

export function emitMotionTier1(input: EmitterInput): EmittedArtifact {
  const warnings = [...input.lowered.warnings];
  if (input.analysis.tier !== 'T1') {
    warnings.push(
      `Component is Tier ${input.analysis.tier} (uses ${input.analysis.plugins.join(', ') || 'advanced timelines'}); falling back to @caowlsourced/core inside motion-tier1 output for 1:1 fidelity.`,
    );
    return emitReactTailwind(input);
  }

  // Translate simple Tier-1 gsap.fromTo / gsap.to calls into valid MIT `motion` animate(el, keyframes, options)
  let motionJs = input.rawJs
    .replace(/\bgsap\.fromTo\s*\(\s*([^,]+),\s*\{([^}]+)\},\s*\{([^}]+)\}\s*\)/g, (_m, sel, fromBody, toBody) => {
      const fromMap = new Map(parseSimpleObjectEntries(fromBody));
      const kfParts: string[] = [];
      const optParts: string[] = [];
      for (const [k, v] of parseSimpleObjectEntries(toBody)) {
        if (MOTION_OPTION_KEYS.has(k)) {
          const [ok, ov] = mapMotionOptionValue(k, v);
          optParts.push(`${ok}: ${ov}`);
        } else {
          const mk = mapMotionKey(k);
          const fv = fromMap.get(k);
          kfParts.push(fv !== undefined ? `${mk}: [${fv}, ${v}]` : `${mk}: ${v}`);
        }
      }
      return optParts.length
        ? `animate(${sel.trim()}, { ${kfParts.join(', ')} }, { ${optParts.join(', ')} })`
        : `animate(${sel.trim()}, { ${kfParts.join(', ')} })`;
    })
    .replace(/\bgsap\.to\s*\(\s*([^,]+),\s*\{([^}]+)\}\s*\)/g, (_m, sel, toBody) => {
      const kfParts: string[] = [];
      const optParts: string[] = [];
      for (const [k, v] of parseSimpleObjectEntries(toBody)) {
        if (MOTION_OPTION_KEYS.has(k)) {
          const [ok, ov] = mapMotionOptionValue(k, v);
          optParts.push(`${ok}: ${ov}`);
        } else {
          kfParts.push(`${mapMotionKey(k)}: ${v}`);
        }
      }
      return optParts.length
        ? `animate(${sel.trim()}, { ${kfParts.join(', ')} }, { ${optParts.join(', ')} })`
        : `animate(${sel.trim()}, { ${kfParts.join(', ')} })`;
    });

  const fullFile = `import { animate } from 'motion';

// Tier-1 native MIT Motion lowering (WAAPI hardware-accelerated fast path)
${motionJs.trim()}
`;

  return {
    target: 'motion-tier1',
    js: wrapForBrowserSandbox(input.lowered),
    html: input.html,
    css: input.css,
    fullFile,
    extension: '.ts',
    warnings,
  };
}

function indent(text: string, spaces: number): string {
  const pad = ' '.repeat(spaces);
  return text
    .split('\n')
    .map((line) => (line.length > 0 ? pad + line : line))
    .join('\n');
}
