import { test, expect } from '@playwright/test';
import { apiOrigin, installSyntheticApi, seedSession } from './fixtures';

test('school sign-in shows a single next step and an isolated merchant preview', async ({ page }) => {
    await installSyntheticApi(page);
    await seedSession(page, 'student');
    await page.setViewportSize({ width: 375, height: 812 });
    await page.route(apiOrigin + '/api/verification/**', async route => {
        const path = new URL(route.request().url()).pathname;
        const data = path.endsWith('/status') ? {
            emailDomainApproved: true, universityId: 'sample', email: 'student@example.invalid',
            eligibility: { eligible: false }, notices: { verification: { text: 'Consent', version: '1' } },
        } : { methods: [], items: [], nextCursor: null };
        await route.fulfill({ json: { data }, headers: { 'access-control-allow-origin': '*' } });
    });
    for (const decision of ['incomplete', 'likely_student', 'needs_confirmation']) {
        await page.route(apiOrigin + '/api/students/academic-profile/assessment-preview', route =>
            route.fulfill({ json: { data: { decision, preview: decision === 'incomplete' ? null : {
                sandbox: true, assuranceMethod: 'awoof_assessment_v1', decision, enrollmentConfirmed: false,
            } } }, headers: { 'access-control-allow-origin': '*' } }));
        await page.goto('/student/verification');
        await expect(page.getByText('University of Lagos · Microsoft')).toBeVisible();
        await expect(page.getByText('Send verification code')).toHaveCount(0);
        if (decision === 'incomplete') {
            await expect(page.getByRole('link', { name: 'Complete your profile', exact: true })).toBeVisible();
        } else {
            await page.getByText('Merchant preview').click();
            await expect(page.locator('pre')).toContainText(decision);
        }
    }
});
