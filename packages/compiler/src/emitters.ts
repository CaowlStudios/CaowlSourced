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

  // Scope DOM queries to section root when adapting to Quill's `q` context
  const quillBody = input.lowered.js
    .replace(/\bdocument\.querySelectorAll\s*\(/g, 'q.all(')
    .replace(/\bdocument\.querySelector\s*\(/g, 'q.el(');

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

export function emitMotionTier1(input: EmitterInput): EmittedArtifact {
  const warnings = [...input.lowered.warnings];
  if (input.analysis.tier !== 'T1') {
    warnings.push(
      `Component is Tier ${input.analysis.tier} (uses ${input.analysis.plugins.join(', ') || 'advanced timelines'}); falling back to @caowlsourced/core inside motion-tier1 output for 1:1 fidelity.`,
    );
    return emitReactTailwind(input);
  }

  // Translate simple GSAP calls to MIT `motion` (motion.dev) syntax
  let motionJs = input.rawJs
    .replace(/\bgsap\.fromTo\s*\(\s*([^,]+),\s*\{([^}]+)\},\s*\{([^}]+)\}\s*\)/g, (_m, sel, fromObj, toObj) => {
      return `animate(${sel.trim()}, /* from: {${fromObj.trim()}} */ {${toObj.trim()}})`;
    })
    .replace(/\bgsap\.to\s*\(\s*([^,]+),\s*\{([^}]+)\}\s*\)/g, (_m, sel, vars) => {
      return `animate(${sel.trim()}, {${vars.trim()}})`;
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
