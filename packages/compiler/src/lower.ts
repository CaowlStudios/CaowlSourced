/**
 * Deterministic lexer-safe GSAP → @caowlsourced/core lowering pass.
 *
 * Scans JavaScript respecting single/double/template strings and line/block comments
 * so symbol rewrites never corrupt user strings, selectors, or URLs.
 */

export interface LoweringResult {
  js: string;
  imports: string[];
  rewritesApplied: number;
  warnings: string[];
}

const IDENT_MAP: Record<string, string> = {
  gsap: 'om',
  ScrollTrigger: 'ScrollDriver',
  CustomEase: 'CustomCurve',
  CustomBounce: 'CustomBounceCurve',
  CustomWiggle: 'CustomWiggleCurve',
  SplitText: 'TextSplitter',
  Flip: 'LayoutFlip',
  Draggable: 'DragController',
  InertiaPlugin: 'InertiaEngine',
  Observer: 'InputObserver',
  TextPlugin: 'TextSwapPlugin',
  ScrambleTextPlugin: 'ScrambleTextPlugin',
  DrawSVGPlugin: 'DrawStrokePlugin',
  MorphSVGPlugin: 'MorphShapePlugin',
  MotionPathPlugin: 'MotionPathPlugin',
  Physics2DPlugin: 'Physics2DPlugin',
  ScrollToPlugin: 'ScrollToTargetPlugin',
  scrollTrigger: 'scrollDriver',
};

/**
 * Strip static `import ... from 'gsap...'` statements and `gsap.registerPlugin(...)` calls
 * while preserving everything else verbatim.
 */
function stripGsapImportsAndRegister(src: string): { code: string; stripped: number } {
  let stripped = 0;
  let code = src.replace(/^\s*import\s+[^;]*?from\s+['"]gsap(?:\/[^'"]*)?['"];?\s*$/gm, () => {
    stripped++;
    return '';
  });
  code = code.replace(/\b(?:gsap|window\.gsap)\.registerPlugin\s*\([^)]*\)\s*;?/g, () => {
    stripped++;
    return '/* plugins registered via @caowlsourced/core */';
  });
  return { code, stripped };
}

/**
 * Lexer-safe identifier rewriting: replaces GSAP symbols ONLY in code positions
 * (never inside string literals, comments, or property access after `.` unless it's `window.gsap`).
 */
export function lowerGsapToOpenMotion(sourceJs: string, options: { unwrapDomReady?: boolean } = {}): LoweringResult {
  const warnings: string[] = [];
  const { code: prepped, stripped } = stripGsapImportsAndRegister(sourceJs);
  let rewrites = stripped;
  const usedImports = new Set<string>(['om']);

  // Normalize `window.gsap` / `window.ScrollTrigger` so the scanner maps them cleanly
  let src = prepped
    .replace(/\bwindow\.gsap\b/g, 'gsap')
    .replace(/\bwindow\.ScrollTrigger\b/g, 'ScrollTrigger');

  // Rewrite `document.addEventListener('DOMContentLoaded', fn)` -> `om.onReady(fn)` so converted
  // components work BOTH in static HTML and when mounted late inside React `useLayoutEffect` or Quill sections!
  if (options.unwrapDomReady) {
    src = src.replace(
      /\b(?:document|window)\.addEventListener\s*\(\s*['"]DOMContentLoaded['"]\s*,\s*/g,
      () => {
        rewrites++;
        return 'om.onReady(';
      },
    );
  }

  let out = '';
  let i = 0;
  const len = src.length;

  while (i < len) {
    const ch = src[i]!;
    const next = src[i + 1];

    // Line comment
    if (ch === '/' && next === '/') {
      const end = src.indexOf('\n', i);
      if (end === -1) { out += src.slice(i); break; }
      out += src.slice(i, end + 1);
      i = end + 1;
      continue;
    }

    // Block comment
    if (ch === '/' && next === '*') {
      const end = src.indexOf('*/', i + 2);
      if (end === -1) { out += src.slice(i); break; }
      out += src.slice(i, end + 2);
      i = end + 2;
      continue;
    }

    // Regex literal (e.g. /'/g) when `/` follows an expression-start token
    if (ch === '/' && next !== '/' && next !== '*') {
      let prevIdx = out.length - 1;
      while (prevIdx >= 0 && /\s/.test(out[prevIdx]!)) prevIdx--;
      const prevCh = prevIdx >= 0 ? out[prevIdx]! : '';
      const canStartRegex =
        prevIdx < 0 ||
        '(=,:;[!?&|{+*-~^%<>'.includes(prevCh) ||
        /\b(?:return|case|throw|in|of|typeof|void|delete|new|else)\s*$/.test(out.slice(Math.max(0, prevIdx - 12), prevIdx + 1));
      if (canStartRegex) {
        let j = i + 1;
        let inClass = false;
        let closed = false;
        while (j < len && src[j] !== '\n') {
          if (src[j] === '\\') { j += 2; continue; }
          if (src[j] === '[') inClass = true;
          else if (src[j] === ']') inClass = false;
          else if (src[j] === '/' && !inClass) {
            j++;
            while (j < len && /[a-z]/i.test(src[j]!)) j++;
            closed = true;
            break;
          }
          j++;
        }
        if (closed) {
          out += src.slice(i, j);
          i = j;
          continue;
        }
      }
    }

    // Single or double quoted string
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let j = i + 1;
      while (j < len) {
        if (src[j] === '\\') { j += 2; continue; }
        if (src[j] === quote) { j++; break; }
        j++;
      }
      out += src.slice(i, j);
      i = j;
      continue;
    }

    // Template literal (preserve literal text, recursively scan ${...} expressions)
    if (ch === '`') {
      out += '`';
      i++;
      while (i < len) {
        const tc = src[i]!;
        if (tc === '\\') {
          out += src.slice(i, i + 2);
          i += 2;
          continue;
        }
        if (tc === '`') {
          out += '`';
          i++;
          break;
        }
        if (tc === '$' && src[i + 1] === '{') {
          out += '${';
          i += 2;
          let depth = 1;
          let expr = '';
          while (i < len && depth > 0) {
            const ec = src[i]!;
            if (ec === '{') depth++;
            else if (ec === '}') depth--;
            if (depth > 0) expr += ec;
            i++;
          }
          const sub = lowerGsapToOpenMotion(expr);
          out += sub.js + '}';
          rewrites += sub.rewritesApplied;
          for (const imp of sub.imports) usedImports.add(imp);
          continue;
        }
        out += tc;
        i++;
      }
      continue;
    }

    // Identifier token
    if (/[a-zA-Z_$]/.test(ch)) {
      let j = i + 1;
      while (j < len && /[a-zA-Z0-9_$]/.test(src[j]!)) j++;
      const ident = src.slice(i, j);

      // Look back past horizontal whitespace on the SAME line so periods at the end of comments never suppress rewrites
      let k = i - 1;
      while (k >= 0 && (src[k] === ' ' || src[k] === '\t')) k--;
      const afterDot = k >= 0 && src[k] === '.';

      // Look ahead past whitespace to see if this is an object key `scrollTrigger:`
      let a = j;
      while (a < len && /\s/.test(src[a]!)) a++;
      const beforeColon = a < len && src[a] === ':';

      if (ident === 'scrollTrigger' && !afterDot && beforeColon) {
        out += 'scrollDriver';
        usedImports.add('ScrollDriver');
        rewrites++;
        i = j;
        continue;
      }

      if (ident === 'scrollTrigger' && afterDot) {
        out += 'scrollTrigger';
        i = j;
        continue;
      }

      if (!afterDot && Object.hasOwn(IDENT_MAP, ident)) {
        const mapped = IDENT_MAP[ident]!;
        // Handle `SplitText.create` -> `TextSplitterAPI.create`
        out += mapped;
        usedImports.add(mapped);
        rewrites++;
        i = j;
        continue;
      }

      // Track SplitText constructor if already converted above
      if (ident === 'TextSplitter') {
        usedImports.add('TextSplitter');
      }

      out += ident;
      i = j;
      continue;
    }

    out += ch;
    i++;
  }

  // Flag `om.from(` for explicit fromTo conversion awareness
  if (/\bom\.from\s*\(/.test(out)) {
    warnings.push('Contains .from() call — consider running dynamic rest-state capture to emit explicit fromTo() for zero-FOUC SSR parity.');
  }

  return {
    js: out,
    imports: Array.from(usedImports).sort(),
    rewritesApplied: rewrites,
    warnings,
  };
}
