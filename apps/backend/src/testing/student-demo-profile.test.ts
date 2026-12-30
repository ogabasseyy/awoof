import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoProfile } from '../../scripts/student-demo/profile-fixture.js';

test('demo profile keeps graduation choices separate from assessment inputs', () => {
    const input = { programmeId: 'awf-compsci', entryYear: 2024, entryRoute: 'utme' as const, cohort: 2024 };
    const profile = createDemoProfile(input);
    profile.save({ expectedRevision: 0, expectedGraduationYear: { state: 'supplied', value: { kind: 'self_reported', year: 2030 } } });
    assert.deepEqual(profile.fields.expectedGraduationYear, { state: 'supplied', value: 2030 });
    assert.equal(profile.fields.graduationYearOrigin, 'self_reported');
    assert.deepEqual(profile.row, input);
    assert.throws(() => profile.save({ expectedRevision: 0, entryYear: { state: 'supplied', value: 2023 } }));
    profile.save({ expectedRevision: 1, expectedGraduationYear: { state: 'supplied', value: { kind: 'accept_estimate', year: 2028 } } });
    assert.equal(profile.fields.graduationYearOrigin, 'calculated');
    assert.equal(profile.fields.estimateBasis?.entryRoute, 'utme');
    profile.save({ expectedRevision: 2, entryRoute: { state: 'supplied', value: 'de_200' } });
    assert.equal(profile.fields.estimateStale, true);
    assert.equal(profile.estimate?.year, 2027);
    assert.equal(profile.row.entryRoute, 'de_200');
    profile.save({ expectedRevision: 3, expectedGraduationYear: { state: 'skipped' } });
    assert.deepEqual(profile.fields.expectedGraduationYear, { state: 'skipped' });
    assert.equal(profile.fields.graduationYearOrigin, null);
    assert.equal(profile.fields.estimateBasis, null);
});
