import assert from 'node:assert/strict';
import { convertComponent } from '@caowlsourced/compiler';
import { launchVerifierBrowser, startSandboxServer, verifyTwin } from '@caowlsourced/verifier';
import { PUBLIC_FIXTURES } from '../../../fixtures/public-fixtures.js';

/**
 * End-to-End Conversion Verification Test:
 * Compiles EVERY public GSAP fixture through @caowlsourced/compiler into clean-room MIT
 * @caowlsourced/core, emits BOTH React+Tailwind and Quill Section formats, and verifies
 * the live converted output against original GSAP on ALL 6 gates (G1–G6).
 */
async function main() {
  const sandbox = await startSandboxServer();
  const browser = await launchVerifierBrowser();

  try {
    for (const fix of PUBLIC_FIXTURES) {
      const reactOut = convertComponent(fix.reference, { target: 'react-tailwind' });
      const quillOut = convertComponent(fix.reference, { target: 'quill-section' });

      // Assert target file shapes are valid
      assert.ok(reactOut.artifact.fullFile.includes('useLayoutEffect'), 'React output must use useLayoutEffect');
      assert.ok(reactOut.artifact.fullFile.includes('ctx.revert()'), 'React output must revert on unmount');
      assert.ok(quillOut.artifact.fullFile.includes('<script type="text/quill-section">'), 'Quill output must emit inert section script');
      assert.ok(quillOut.artifact.fullFile.includes('q.onCleanup'), 'Quill output must clean up via q.onCleanup');

      const candidate = {
        id: fix.reference.id,
        title: fix.reference.title,
        html: reactOut.artifact.html,
        css: reactOut.artifact.css,
        js: reactOut.artifact.js,
      };

      const report = await verifyTwin(fix.reference, candidate, fix.spec, {
        selfPassMode: false, // STRICT G1–G6!
        browser,
        sandbox,
      });

      console.log(
        `[${report.passed ? 'PASS' : 'FAIL'}] ${fix.reference.id} (Tier ${reactOut.analysis.tier}) | SSIM=${report.worstSsim} | maxPos=${report.worstPosDeltaPx}px | r=${report.curvePearsonR} (${report.durationMs}ms)`,
      );
      if (!report.passed) {
        for (const g of report.gates.filter((x) => !x.passed)) {
          console.error(`  -> ${g.id} ${g.name}: ${g.summary}`);
        }
      }
      assert.equal(report.passed, true, `End-to-end conversion failed gates for ${fix.reference.id}`);
    }

    console.log('\nAll end-to-end GSAP → Clean-Room MIT conversions PASSED Gates G1–G6!');
  } finally {
    await browser.close();
    await sandbox.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
