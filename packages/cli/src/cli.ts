#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { convertComponent, type OutputTarget } from '@caowlsourced/compiler';
import {
  buildDefaultTransitionSpec,
  launchVerifierBrowser,
  startSandboxServer,
  verifyTwin,
  type ComponentInput,
  type VerificationReport,
} from '@caowlsourced/verifier';

interface ExternalRecipeIndex {
  recipes: Array<{
    id: string;
    title: string;
    category: string;
    runtime: string;
    gsapPlugins?: string[];
  }>;
}

interface ExternalRecipeFile {
  id: string;
  title: string;
  html?: string;
  css?: string;
  js?: string;
  gsapPlugins?: string[];
}

function printHelp() {
  console.log(`CaowlSourced CLI — 1:1 GSAP → Open-Source Component Converter & Verifier

Usage:
  caowlsourced convert <component.json> [--target react-tailwind|quill-section|vanilla-esm|motion-tier1] [--out <file>] [--verify]
  caowlsourced bench --corpus <dir> [--limit <n>] [--convert] [--report <out.html>]
  caowlsourced --help

Targets:
  react-tailwind   React 19 + TypeScript + Tailwind CSS v4 (StrictMode safe) [default]
  quill-section    Quill 2.0 <script type="text/quill-section"> + q.* runtime contract
  vanilla-esm      Standalone HTML + CSS + ES Module
  motion-tier1     Native MIT motion (motion.dev) fast path for Tier-1 components
`);
}

function flagValue(args: string[], name: string): string | undefined {
  const idx = args.indexOf(name);
  return idx >= 0 ? args[idx + 1] : undefined;
}

function renderScoreboardHtml(
  rows: Array<{
    id: string;
    tier: string;
    plugins: string[];
    passed: boolean;
    worstSsim: number;
    worstPosDeltaPx: number;
    curvePearsonR: number;
    failedGates: string[];
    durationMs: number;
  }>,
  mode: string,
): string {
  const total = rows.length;
  const passCount = rows.filter((r) => r.passed).length;
  const pct = total > 0 ? ((passCount / total) * 100).toFixed(1) : '0.0';
  const trs = rows
    .map(
      (r) => `<tr class="${r.passed ? 'pass' : 'fail'}">
        <td><strong>${r.id}</strong></td>
        <td>${r.tier}</td>
        <td>${r.plugins.join(', ') || 'core'}</td>
        <td class="badge">${r.passed ? 'PASS' : 'FAIL'}</td>
        <td>${r.worstSsim.toFixed(4)}</td>
        <td>${r.worstPosDeltaPx.toFixed(2)} px</td>
        <td>${r.curvePearsonR.toFixed(4)}</td>
        <td>${r.failedGates.join(', ') || '—'}</td>
        <td>${r.durationMs} ms</td>
      </tr>`,
    )
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>CaowlSourced 1:1 Fidelity Scoreboard</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #0b0f17; color: #e2e8f0; margin: 0; padding: 32px; }
  h1 { margin: 0 0 8px; font-size: 26px; }
  .summary { color: #94a3b8; margin-bottom: 24px; font-size: 15px; }
  .summary strong { color: #38bdf8; }
  table { width: 100%; border-collapse: collapse; background: #111827; border-radius: 10px; overflow: hidden; }
  th, td { text-align: left; padding: 10px 12px; border-bottom: 1px solid #1f2937; font-size: 13px; }
  th { background: #1e293b; color: #cbd5e1; font-weight: 600; }
  tr.pass td.badge { color: #34d399; font-weight: 700; }
  tr.fail td.badge { color: #f87171; font-weight: 700; }
</style>
</head>
<body>
  <h1>CaowlSourced — 1:1 Fidelity Scoreboard (${mode})</h1>
  <div class="summary">Passed: <strong>${passCount} / ${total} (${pct}%)</strong> · Gates G1–G6 enforced via twin-browser virtual-clock oracle.</div>
  <table>
    <thead>
      <tr><th>Component</th><th>Tier</th><th>Plugins</th><th>Status</th><th>Worst SSIM</th><th>Max Pos Δ</th><th>Pearson r</th><th>Failed Gates</th><th>Time</th></tr>
    </thead>
    <tbody>
      ${trs}
    </tbody>
  </table>
</body>
</html>`;
}

async function runConvert(args: string[]) {
  const inputPath = args[0];
  if (!inputPath || !existsSync(inputPath)) {
    console.error('Error: valid component JSON file path required.');
    process.exit(1);
  }
  const target = (flagValue(args, '--target') ?? 'react-tailwind') as OutputTarget;
  const outPath = flagValue(args, '--out');
  const shouldVerify = args.includes('--verify');

  const raw = JSON.parse(readFileSync(inputPath, 'utf8')) as ExternalRecipeFile;
  const component: ComponentInput = {
    id: raw.id,
    title: raw.title,
    html: raw.html ?? '',
    css: raw.css ?? '',
    js: raw.js ?? '',
    gsapPlugins: raw.gsapPlugins ?? [],
  };

  const { analysis, artifact } = convertComponent(component, { target });
  console.log(`Converted ${component.id} -> ${target} (Tier ${analysis.tier}, plugins: ${analysis.plugins.join(', ') || 'core'})`);
  for (const w of artifact.warnings) console.warn(`  [warn] ${w}`);

  if (outPath) {
    mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
    writeFileSync(outPath, artifact.fullFile, 'utf8');
    console.log(`Wrote ${outPath}`);
  } else {
    console.log('\n' + artifact.fullFile);
  }

  if (shouldVerify) {
    const candidate: ComponentInput = {
      id: component.id,
      title: component.title,
      html: artifact.html,
      css: artifact.css,
      js: artifact.js,
    };
    const spec = buildDefaultTransitionSpec(component);
    const report = await verifyTwin(component, candidate, spec, { selfPassMode: false });
    console.log(`\nVerification: ${report.passed ? 'PASS' : 'FAIL'} (SSIM=${report.worstSsim}, maxPos=${report.worstPosDeltaPx}px, r=${report.curvePearsonR})`);
    for (const g of report.gates) {
      console.log(`  ${g.passed ? '✓' : '✗'} ${g.id} ${g.name}: ${g.summary}`);
    }
    if (!report.passed) process.exit(1);
  }
}

async function runBench(args: string[]) {
  const corpusDir = flagValue(args, '--corpus');
  const limitRaw = flagValue(args, '--limit');
  const convertMode = args.includes('--convert');
  const reportOut = flagValue(args, '--report');
  const target = (flagValue(args, '--target') ?? 'react-tailwind') as OutputTarget;

  if (!corpusDir) {
    console.error('Error: --corpus <dir> is required.');
    process.exit(1);
  }
  const indexPath = path.join(corpusDir, 'index.json');
  if (!existsSync(indexPath)) {
    console.error(`Error: ${indexPath} not found.`);
    process.exit(1);
  }

  const index = JSON.parse(readFileSync(indexPath, 'utf8')) as ExternalRecipeIndex;
  const gsapRecipes = index.recipes.filter((r) => r.runtime === 'gsap');
  const limit = limitRaw ? Number.parseInt(limitRaw, 10) : gsapRecipes.length;
  const selected = gsapRecipes.slice(0, Math.min(limit, gsapRecipes.length));

  const modeLabel = convertMode ? `GSAP → Clean-Room MIT (${target})` : 'Ref-vs-Ref Self-Pass';
  console.log(`Running ${modeLabel} benchmark on ${selected.length} GSAP components from ${corpusDir}...\n`);

  const sandbox = await startSandboxServer();
  const browser = await launchVerifierBrowser();

  const rows: Array<{
    id: string;
    tier: string;
    plugins: string[];
    passed: boolean;
    worstSsim: number;
    worstPosDeltaPx: number;
    curvePearsonR: number;
    failedGates: string[];
    durationMs: number;
  }> = [];

  let passed = 0;

  try {
    for (const entry of selected) {
      const slug = entry.id.replace(/^[^/]+\//, '');
      const filePath = path.join(corpusDir, `${slug}.json`);
      if (!existsSync(filePath)) continue;
      const raw = JSON.parse(readFileSync(filePath, 'utf8')) as ExternalRecipeFile;
      const component: ComponentInput = {
        id: raw.id,
        title: raw.title,
        html: raw.html ?? '',
        css: raw.css ?? '',
        js: raw.js ?? '',
        gsapPlugins: raw.gsapPlugins ?? entry.gsapPlugins ?? [],
      };
      const spec = buildDefaultTransitionSpec(component);

      let candidate = component;
      let tier = '—';
      let plugins = component.gsapPlugins ?? [];

      if (convertMode) {
        const converted = convertComponent(component, { target });
        tier = converted.analysis.tier;
        plugins = converted.analysis.plugins;
        candidate = {
          id: component.id,
          title: component.title,
          html: converted.artifact.html,
          css: converted.artifact.css,
          js: converted.artifact.js,
        };
      }

      let report: VerificationReport;
      try {
        report = await verifyTwin(component, candidate, spec, {
          selfPassMode: !convertMode,
          browser,
          sandbox,
        });
      } catch (err) {
        console.error(`  [ERR ] ${component.id}: ${String(err)}`);
        rows.push({
          id: component.id,
          tier,
          plugins,
          passed: false,
          worstSsim: 0,
          worstPosDeltaPx: 9999,
          curvePearsonR: 0,
          failedGates: ['CRASH'],
          durationMs: 0,
        });
        continue;
      }

      if (report.passed) passed++;
      const failedGates = report.gates.filter((g) => !g.passed).map((g) => g.id);
      rows.push({
        id: component.id,
        tier,
        plugins,
        passed: report.passed,
        worstSsim: report.worstSsim,
        worstPosDeltaPx: report.worstPosDeltaPx,
        curvePearsonR: report.curvePearsonR,
        failedGates,
        durationMs: report.durationMs,
      });

      const status = report.passed ? 'PASS' : 'FAIL';
      const detail = report.gates
        .filter((g) => !g.passed)
        .map((g) => `${g.id}:${g.summary}`)
        .join(' | ');
      console.log(
        `  [${status}] ${component.id.padEnd(42)} ${tier.padEnd(2)} SSIM=${String(report.worstSsim).padEnd(6)} Δ=${String(report.worstPosDeltaPx).padEnd(6)}px r=${String(report.curvePearsonR).padEnd(6)}${detail ? ` :: ${detail}` : ''}`,
      );
    }

    const pct = rows.length > 0 ? ((passed / rows.length) * 100).toFixed(1) : '0.0';
    console.log(`\nBenchmark result (${modeLabel}): ${passed}/${rows.length} passed (${pct}%).`);

    if (reportOut) {
      mkdirSync(path.dirname(path.resolve(reportOut)), { recursive: true });
      writeFileSync(reportOut, renderScoreboardHtml(rows, modeLabel), 'utf8');
      console.log(`Scoreboard written to ${reportOut}`);
    }
  } finally {
    await browser.close();
    await sandbox.close();
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
    printHelp();
    return;
  }
  const cmd = args[0];
  if (cmd === 'convert') {
    await runConvert(args.slice(1));
    return;
  }
  if (cmd === 'bench') {
    await runBench(args.slice(1));
    return;
  }
  console.error(`Unknown command: ${cmd}`);
  printHelp();
  process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
