import { launchVerifierBrowser, startSandboxServer, verifyTwin } from './index.js';
import { PUBLIC_FIXTURES } from '../../../fixtures/public-fixtures.js';

async function main() {
  const sandbox = await startSandboxServer();
  const browser = await launchVerifierBrowser();
  let passed = 0;

  try {
    for (const fix of PUBLIC_FIXTURES) {
      const report = await verifyTwin(fix.reference, fix.reference, fix.spec, {
        selfPassMode: true,
        browser,
        sandbox,
      });
      if (report.passed) passed++;
      console.log(
        `${report.passed ? 'PASS' : 'FAIL'} ${fix.reference.id} (SSIM=${report.worstSsim}, maxPos=${report.worstPosDeltaPx}px, r=${report.curvePearsonR})`,
      );
    }
    console.log(`\nSelf-pass summary: ${passed}/${PUBLIC_FIXTURES.length} passed.`);
    if (passed !== PUBLIC_FIXTURES.length) process.exit(1);
  } finally {
    await browser.close();
    await sandbox.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
