#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  buildDefaultTransitionSpec,
  launchVerifierBrowser,
  startSandboxServer,
  verifyTwin,
  type ComponentInput,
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
  caowlsourced bench --corpus <dir> [--limit <n>] [--self-pass]
  caowlsourced --help

Commands:
  bench        Run the verification oracle across an external GSAP recipe corpus (e.g. Osmo index.json)
               Pass --self-pass (default in Phase 0) to prove Ref-vs-Ref achievability on real recipes.
`);
}

function pickStratified(recipes: ExternalRecipeIndex['recipes'], limit: number): ExternalRecipeIndex['recipes'] {
  const gsapOnly = recipes.filter((r) => r.runtime === 'gsap');
  if (gsapOnly.length <= limit) return gsapOnly;
  // Stratified selection: prioritize covering every unique GSAP plugin first, then fill evenly
  const picked = new Map<string, ExternalRecipeIndex['recipes'][number]>();
  const seenPlugins = new Set<string>();

  for (const r of gsapOnly) {
    const plugins = r.gsapPlugins ?? [];
    if (plugins.some((p) => !seenPlugins.has(p))) {
      picked.set(r.id, r);
      for (const p of plugins) seenPlugins.add(p);
      if (picked.size >= limit) break;
    }
  }
  for (const r of gsapOnly) {
    if (picked.size >= limit) break;
    if (!picked.has(r.id)) picked.set(r.id, r);
  }
  return Array.from(picked.values());
}

async function runBench(args: string[]) {
  const corpusIdx = args.indexOf('--corpus');
  const corpusDir = corpusIdx >= 0 ? args[corpusIdx + 1] : undefined;
  const limitIdx = args.indexOf('--limit');
  const limit = limitIdx >= 0 ? Number.parseInt(args[limitIdx + 1] ?? '25', 10) : 25;

  if (!corpusDir) {
    console.error('Error: --corpus <dir> is required (directory containing index.json and <slug>.json files).');
    process.exit(1);
  }

  const indexPath = path.join(corpusDir, 'index.json');
  if (!existsSync(indexPath)) {
    console.error(`Error: ${indexPath} not found.`);
    process.exit(1);
  }

  const index = JSON.parse(readFileSync(indexPath, 'utf8')) as ExternalRecipeIndex;
  const selected = pickStratified(index.recipes, limit);

  console.log(`Running Phase 0 Ref-vs-Ref self-pass on ${selected.length} stratified GSAP components from ${corpusDir}...\n`);

  const sandbox = await startSandboxServer();
  const browser = await launchVerifierBrowser();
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
        gsapPlugins: raw.gsapPlugins ?? [],
      };
      const spec = buildDefaultTransitionSpec(component);
      const report = await verifyTwin(component, component, spec, {
        selfPassMode: true,
        browser,
        sandbox,
      });
      if (report.passed) passed++;
      const status = report.passed ? 'PASS' : 'FAIL';
      const failedIds = report.gates.filter((g) => !g.passed).map((g) => `${g.id}:${g.summary}`).join(' | ');
      console.log(
        `  [${status}] ${component.id.padEnd(42)} SSIM=${String(report.worstSsim).padEnd(6)} maxPos=${String(report.worstPosDeltaPx).padEnd(5)}px (${report.durationMs}ms)${failedIds ? ` :: ${failedIds}` : ''}`,
      );
    }
    console.log(`\nCorpus self-pass result: ${passed}/${selected.length} passed.`);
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
