import { expect, test } from '@playwright/test';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

test('downloaded starter supports real browser forms and synthetic outcomes', async ({ page }) => {
  const folder = mkdtempSync(join(tmpdir(), 'awoof-demo-'));
  try {
    execFileSync('tar', ['-xzf', resolve('public/developers/merchant-starter.tar.gz'), '-C', folder]);
    const demo = spawn(process.execPath, ['sandbox.js'], { cwd: join(folder, 'examples/merchant-integration') });
    const closed = once(demo, 'close');
    try {
      const started = await Promise.race([once(demo.stdout, 'data'), closed]);
      expect(String(started[0])).toContain('http://127.0.0.1:4100');
      for (const scenario of ['eligible', 'ineligible', 'expired']) {
        await page.goto('http://127.0.0.1:4100');
        await page.getByRole('button', { name: 'Start student checkout' }).click();
        const choice = page.getByRole('combobox');
        await expect(choice).toBeVisible();
        await choice.selectOption({ label: scenario });
        await page.getByRole('button', { name: 'Simulate claim' }).click();
        if (scenario === 'eligible') {
          await page.getByRole('button', { name: 'Simulate payment and report' }).click();
          await expect(page.locator('body')).toContainText('Report recorded once');
          await page.reload();
          await expect(page.locator('body')).toContainText('Report recorded once');
        } else {
          await expect(page.locator('body')).toContainText(scenario + ' rejection');
        }
      }
    } finally {
      demo.kill();
      await closed;
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
