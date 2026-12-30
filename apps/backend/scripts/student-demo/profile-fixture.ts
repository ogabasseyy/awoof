import { estimateFromFields, loadAcademicProgrammeReference, validateAndMergePatch, type StoredAcademicProfile } from '../../src/services/academic-profile/academic-profile.service.js';
import { academicProfileInputSchema } from '../../src/services/academic-profile/academic-profile.types.js';
import type { AssessmentInput } from '../../src/services/verification/awoof-assessment.js';

const reference = loadAcademicProgrammeReference();

export function createDemoProfile(row: AssessmentInput) {
    const stored: StoredAcademicProfile = {
        revision: 0, canonicalInstitutionId: 'unilag', observedIdentityVersion: 1,
        fields: {
            claimedInstitution: { state: 'unanswered' },
            programme: row.programmeId ? { state: 'supplied', value: { programmeId: row.programmeId, courseLabel: null } } : { state: 'unanswered' },
            entryYear: row.entryYear ? { state: 'supplied', value: row.entryYear } : { state: 'unanswered' },
            entryRoute: row.entryRoute ? { state: 'supplied', value: row.entryRoute } : { state: 'unanswered' },
            expectedGraduationYear: { state: 'unanswered' }, graduationYearOrigin: null, estimateBasis: null, estimateStale: false,
        },
    };
    return {
        get fields() { return stored.fields; },
        get estimate() { return estimateFromFields(stored.fields, reference, 'NG'); },
        get revision() { return stored.revision; },
        get row(): AssessmentInput {
            const { programme, entryYear, entryRoute } = stored.fields;
            return {
                cohort: row.cohort,
                programmeId: programme.state === 'supplied' ? programme.value.programmeId : null,
                entryYear: entryYear.state === 'supplied' ? entryYear.value : null,
                entryRoute: entryRoute.state === 'supplied' ? entryRoute.value : null,
            };
        },
        save(input: unknown) {
            const patch = academicProfileInputSchema.parse(input);
            if (patch.expectedRevision !== stored.revision) throw Error('Stale sandbox draft');
            stored.fields = validateAndMergePatch({
                stored, patch, reference, serverBound: true, currentYear: new Date().getUTCFullYear(), expectedCountryCode: 'NG',
            });
            stored.revision++;
        },
    };
}
