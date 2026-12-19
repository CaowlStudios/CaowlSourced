import http from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { ComponentInput } from './types.js';

const require = createRequire(import.meta.url);

const PLUGIN_FILE_MAP: Record<string, string> = {
  ScrollTrigger: 'ScrollTrigger.min.js',
  Flip: 'Flip.min.js',
  Draggable: 'Draggable.min.js',
  Observer: 'Observer.min.js',
  SplitText: 'SplitText.min.js',
  InertiaPlugin: 'InertiaPlugin.min.js',
  CustomEase: 'CustomEase.min.js',
  CustomBounce: 'CustomBounce.min.js',
  CustomWiggle: 'CustomWiggle.min.js',
  TextPlugin: 'TextPlugin.min.js',
  ScrambleTextPlugin: 'ScrambleTextPlugin.min.js',
  DrawSVGPlugin: 'DrawSVGPlugin.min.js',
  MorphSVGPlugin: 'MorphSVGPlugin.min.js',
  MotionPathPlugin: 'MotionPathPlugin.min.js',
  Physics2DPlugin: 'Physics2DPlugin.min.js',
  PhysicsPropsPlugin: 'PhysicsPropsPlugin.min.js',
  ScrollToPlugin: 'ScrollToPlugin.min.js',
  EasePack: 'EasePack.min.js',
};

function resolveGsapDistDir(): string | null {
  try {
    const entry = require.resolve('gsap/dist/gsap.min.js');
    return path.dirname(entry);
  } catch {
    return null;
  }
}

export function detectChromeExecutable(): string {
  if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }
  const candidates = [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return '';
}

export interface SandboxServer {
  baseUrl: string;
  setPages(refHtml: string, candHtml: string): void;
  close(): Promise<void>;
}

/**
 * Local in-process HTTP server serving Reference (`/ref`) and Candidate (`/cand`) harnesses
 * plus local GSAP UMD bundles (`/__gsap/*`) for offline, deterministic Reference execution.
 */
function resolveOpenMotionBundle(): string | null {
  const candidates = [
    path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../core/dist/open-motion.browser.js'),
    path.resolve(process.cwd(), 'packages/core/dist/open-motion.browser.js'),
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return null;
}

export async function startSandboxServer(): Promise<SandboxServer> {
  const gsapDist = resolveGsapDistDir();
  const omBundlePath = resolveOpenMotionBundle();
  let refPageHtml = '<!doctype html><html><body></body></html>';
  let candPageHtml = '<!doctype html><html><body></body></html>';

  const server = http.createServer((req, res) => {
    const urlPath = (req.url ?? '/').split('?')[0] ?? '/';
    if (urlPath === '/ref') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(refPageHtml);
      return;
    }
    if (urlPath === '/cand') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(candPageHtml);
      return;
    }
    if (urlPath.startsWith('/__open-motion/') && omBundlePath && existsSync(omBundlePath)) {
      res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8' });
      res.end(readFileSync(omBundlePath));
      return;
    }
    if (urlPath.startsWith('/__gsap/') && gsapDist) {
      const file = path.basename(urlPath);
      const full = path.join(gsapDist, file);
      if (existsSync(full)) {
        res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8' });
        res.end(readFileSync(full));
        return;
      }
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Not found');
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    setPages(refHtml: string, candHtml: string) {
      refPageHtml = refHtml;
      candPageHtml = candHtml;
    },
    close() {
      return new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    },
  };
}

/** Build a self-contained deterministic HTML harness for either the Reference or Candidate component. */
export function buildHarnessHtml(
  component: ComponentInput,
  options: { includeLocalGsap: boolean; includeOpenMotion?: boolean; scrollHeightPx?: number },
): string {
  const gsapDist = resolveGsapDistDir();
  const scriptTags: string[] = [];

  if (options.includeOpenMotion) {
    scriptTags.push('<script src="/__open-motion/open-motion.browser.js"></script>');
  }

  if (options.includeLocalGsap) {
    scriptTags.push('<script src="/__gsap/gsap.min.js"></script>');
    const wanted = new Set<string>(component.gsapPlugins ?? []);
    // Auto-detect plugins mentioned in JS
    for (const pluginName of Object.keys(PLUGIN_FILE_MAP)) {
      if (new RegExp(`\\b${pluginName}\\b`).test(component.js)) {
        wanted.add(pluginName);
      }
    }
    for (const pluginName of wanted) {
      const file = PLUGIN_FILE_MAP[pluginName];
      if (file && gsapDist && existsSync(path.join(gsapDist, file))) {
        scriptTags.push(`<script src="/__gsap/${file}"></script>`);
      }
    }
  }

  const extraScrollCss = options.scrollHeightPx
    ? `\nbody { min-height: ${options.scrollHeightPx}px; }\n`
    : '';

  // Escape closing script tags safely
  const safeJs = component.js.replace(/<\/script>/gi, '<\\/script>');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(component.title ?? component.id)}</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      background: #0d0f14;
      color: #f4f6fa;
      -webkit-font-smoothing: antialiased;
    }
    ${extraScrollCss}
    ${component.css}
  </style>
  ${scriptTags.join('\n  ')}
</head>
<body>
  <div id="caowl-root">
    ${component.html}
  </div>
  <script>
    (function() {
      ${safeJs}
    })();
  </script>
</body>
</html>`;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));
}
