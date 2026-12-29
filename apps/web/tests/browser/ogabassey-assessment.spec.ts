import { test, expect } from '@playwright/test';

test.skip(process.env.AWOOF_OGABASSEY_LOCAL !== '1', 'Requires the local Ogabassey test bridge');
test('real verification page submits only a server-assessed signal to Ogabassey', async ({ page }) => {
    const failed: string[] = [];
    page.on('response', r => { if (r.status() >= 400) failed.push(new URL(r.url()).pathname); });
    page.setDefaultTimeout(10000);
    test.setTimeout(90000);
    await page.setViewportSize({ width: 390, height: 844 });
    for (const mode of ['saved','utme','de','sample']) {
        await page.goto('http://127.0.0.1:3339/qa/' + mode);
        await expect(page.getByText('University of Lagos · Microsoft')).toBeVisible({ timeout: 6000 });
        const action = page.getByRole('button', { name: 'Test with Ogabassey' });
        if (mode === 'saved') {
            await expect(action).toHaveCount(0);
            await page.getByRole('link', { name: 'Complete your profile', exact: true }).click();
            await page.getByRole('combobox', { name: 'Programme or course' }).fill('Computer Science');
            await page.getByRole('option', { name: /Computer Science/ }).first().click();
            await page.getByRole('textbox', { name: 'Entry year' }).fill('2021');
            await page.getByRole('radio', { name: 'UTME / first-year entry' }).check();
            await page.getByRole('button', { name: 'Save and continue' }).click();
            await expect(action).toBeVisible({ timeout: 10000 });
        }
        const result = page.waitForResponse(r => r.url().endsWith('/assessment-checkout'));
        await action.click();
        const response = await result;
        expect(response.request().postDataJSON()).toEqual({ confirm: true });
        const { signal, order } = (await response.json()).data;
        expect(signal).toEqual({ sandbox: true, enrollmentConfirmed: false, assuranceMethod: 'awoof_assessment_v1', decision: mode === 'sample' ? 'likely_student' : 'needs_confirmation' });
        expect(order).toEqual(mode === 'sample' ? { status: 'synthetic_recorded', subtotalKobo: 100000, payableKobo: 80000, discountKobo: 20000, assuranceMethod: 'awoof_assessment_v1' } : { rejected: 403 });
        await expect(page.getByText('Sandbox result')).toBeVisible();
        await expect(page.getByText(mode === 'sample' ? '₦800 test total · ₦200 saved' : 'No discount applied · Confirmation needed')).toBeVisible();
        expect(failed).toEqual([]);
        await page.screenshot({ path: '/tmp/awoof-og-' + mode + '.png', fullPage: true });
    }
});
