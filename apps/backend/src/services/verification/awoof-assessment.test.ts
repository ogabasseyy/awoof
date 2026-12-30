import test from 'node:test';
import assert from 'node:assert/strict';
import { assess, merchantPreview } from './awoof-assessment.js';

const sample = { entryYear: 2024, programmeId: 'awf-compsci', entryRoute: 'utme' as const, cohort: 2024 };
test('reviewed programme and route govern the window including final year', () => {
    assert.equal(assess(sample, 2028).decision, 'likely_student');
    assert.equal(assess(sample, 2029).decision, 'needs_confirmation');
    assert.equal(assess({ ...sample, entryRoute: 'de_200' }, 2028).decision, 'needs_confirmation');
});
test('unbound, mismatched, incomplete and future inputs fail closed', () => {
    for (const row of [null, { ...sample, cohort: null }, { ...sample, cohort: 2021 },
        { ...sample, entryYear: null }, { ...sample, entryRoute: null }, { ...sample, programmeId: 'unknown' }]) {
        assert.notEqual(assess(row, 2026).decision, 'likely_student');
    }
    assert.notEqual(assess(sample, 2023).decision, 'likely_student');
});
test('sandbox result discloses no academic inputs or redeemable grant', () => {
    assert.deepEqual(merchantPreview(assess(sample, 2026)), {
        sandbox: true, assuranceMethod: 'awoof_assessment_v1', decision: 'likely_student', enrollmentConfirmed: false,
    });
    assert.equal(merchantPreview(assess(null, 2026)), null);
});
