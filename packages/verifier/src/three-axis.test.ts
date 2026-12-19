import assert from 'node:assert/strict';
import { launchVerifierBrowser, startSandboxServer, verifyTwin } from './index.js';
import { PUBLIC_FIXTURES } from '../../../fixtures/public-fixtures.js';

/**
 * Three-Axis Gate Verification Suite (inspired by voidmatcha/ui-clone-skills):
 *   Axis 1 (Ref-vs-Ref Self-Pass): Running GSAP original against itself MUST PASS (proves gates are achievable).
 *   Axis 2 (Honest-Pass): Running a clean-room MIT implementation MUST PASS all 6 gates including G1.
 *   Axis 3 (Bypass-Resistance): A cheat (loads GSAP) or broken impl (frozen/wrong timing) MUST FAIL.
 */
async function main() {
  const sandbox = await startSandboxServer();
  const browser = await launchVerifierBrowser();

  try {
    console.log('=== Axis 1: Ref-vs-Ref Self-Pass Achievability ===');
    for (const fix of PUBLIC_FIXTURES) {
      const report = await verifyTwin(fix.reference, fix.reference, fix.spec, {
        selfPassMode: true,
        browser,
        sandbox,
      });
      console.log(
        `  [${report.passed ? 'PASS' : 'FAIL'}] ${fix.reference.id} | SSIM=${report.worstSsim} | maxPos=${report.worstPosDeltaPx}px | r=${report.curvePearsonR} (${report.durationMs}ms)`,
      );
      if (!report.passed) {
        for (const g of report.gates.filter((x) => !x.passed)) {
          console.error(`    -> ${g.id} ${g.name}: ${g.summary}`);
        }
      }
      assert.equal(report.passed, true, `Ref-vs-ref self-pass failed for ${fix.reference.id}`);
      assert.ok(report.worstPosDeltaPx <= 0.1, `Expected <= 0.1px self-pass delta, got ${report.worstPosDeltaPx}`);
    }

    console.log('\n=== Axis 2: Honest Clean-Room MIT Pass (All 6 Gates including G1) ===');
    const cardFixture = PUBLIC_FIXTURES[0]!;
    assert.ok(cardFixture.honestCandidate, 'Missing honestCandidate on fixture 0');
    const honestReport = await verifyTwin(cardFixture.reference, cardFixture.honestCandidate, cardFixture.spec, {
      selfPassMode: false,
      browser,
      sandbox,
    });
    console.log(
      `  [${honestReport.passed ? 'PASS' : 'FAIL'}] ${cardFixture.reference.id} (MIT) | SSIM=${honestReport.worstSsim} | maxPos=${honestReport.worstPosDeltaPx}px | r=${honestReport.curvePearsonR}`,
    );
    for (const g of honestReport.gates) {
      console.log(`    ${g.passed ? '✓' : '✗'} ${g.id} ${g.name}: ${g.summary}`);
    }
    assert.equal(honestReport.passed, true, 'Honest clean-room MIT candidate should pass all 6 gates');

    console.log('\n=== Axis 3a: Bypass-Resistance (Sneaky GSAP Cheat MUST Fail G1) ===');
    const cheatReport = await verifyTwin(cardFixture.reference, cardFixture.reference, cardFixture.spec, {
      selfPassMode: false, // G1 enforced!
      browser,
      sandbox,
    });
    const g1 = cheatReport.gates.find((g) => g.id === 'G1')!;
    console.log(`  [${!cheatReport.passed && !g1.passed ? 'CAUGHT' : 'MISSED'}] G1: ${g1.summary}`);
    assert.equal(cheatReport.passed, false, 'Cheat candidate referencing GSAP MUST fail verification');
    assert.equal(g1.passed, false, 'G1 anti-cheat gate MUST fail on GSAP source/runtime');

    console.log('\n=== Axis 3b: Bypass-Resistance (Frozen / No-Motion Candidate MUST Fail G2/G3/G4) ===');
    const frozenCandidate = { ...cardFixture.honestCandidate, js: '/* intentionally frozen */' };
    const frozenReport = await verifyTwin(cardFixture.reference, frozenCandidate, cardFixture.spec, {
      selfPassMode: false,
      browser,
      sandbox,
    });
    const failedGates = frozenReport.gates.filter((g) => !g.passed).map((g) => g.id);
    console.log(`  [${!frozenReport.passed ? 'CAUGHT' : 'MISSED'}] Frozen candidate failed gates: ${failedGates.join(', ')}`);
    assert.equal(frozenReport.passed, false, 'Frozen candidate MUST fail verification');
    assert.ok(failedGates.includes('G2') && failedGates.includes('G4'), 'Expected G2 & G4 to catch frozen candidate');

    console.log('\nAll 3-axis verifier gate checks PASSED.');
  } finally {
    await browser.close();
    await sandbox.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
