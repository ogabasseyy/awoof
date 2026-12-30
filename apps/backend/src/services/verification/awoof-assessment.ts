import { estimateGraduationYear, loadProgrammeReference, type EstimateInput } from '../academic-profile/academic-programme-reference.service.js';

// Private preview only. Never use this projection to issue an eligibility grant.
export const assessmentQuery = `
SELECT CASE WHEN lower(u.email) ~ '^[0-9]{9}@live[.]unilag[.]edu[.]ng$'
            THEN 2000 + left(u.email, 2)::int END AS cohort,
       CASE WHEN p.programme_state='supplied' THEN p.programme_id END AS "programmeId",
       CASE WHEN p.entry_year_state='supplied' THEN p.entry_year END AS "entryYear",
       CASE WHEN p.entry_route_state='supplied' THEN p.entry_route END AS "entryRoute"
FROM users u
JOIN students s ON s.user_id=u.id AND s.status='active'
JOIN universities un ON un.id=s.university_id AND un.is_active AND lower(un.shortcode)='unilag'
JOIN student_auth_identities i ON i.id=u.active_session_auth_identity_id
  AND i.user_id=u.id AND i.university_id=un.id AND i.revoked_at IS NULL
  AND i.provider='microsoft' AND lower(i.observed_email)=lower(u.email)
JOIN institution_login_policies l ON l.university_id=un.id AND l.provider=i.provider
  AND l.issuer=i.issuer AND l.enabled AND l.approved_by IS NOT NULL AND l.approved_until>clock_timestamp()
JOIN institution_login_domain_providers m ON m.policy_id=l.id
  AND m.university_id=l.university_id AND m.provider=l.provider
JOIN institution_login_domains d ON d.domain=m.domain AND d.university_id=m.university_id
  AND d.is_active AND d.domain=split_part(lower(btrim(i.observed_email)), '@', 2)
LEFT JOIN student_academic_profiles p ON p.user_id=u.id AND p.student_id=s.id
  AND p.canonical_institution_id=un.id AND p.observed_identity_version=s.identity_version
  -- A stale saved graduation estimate does not invalidate the current inputs.
WHERE u.id=$1 AND u.active_session_id=$2 AND u.deleted_at IS NULL AND u.role='student'
  AND u.active_session_issued_at BETWEEN now()-interval '24 hours' AND now()
  AND NOT EXISTS (SELECT 1 FROM eligibility_evidence e WHERE e.student_id=s.id)
  AND NOT EXISTS (SELECT 1 FROM verification_consents c WHERE c.user_id=u.id AND c.withdrawn_at IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM microsoft_verification_consents mc WHERE mc.user_id=u.id AND mc.withdrawn_at IS NOT NULL)`;

export type AssessmentInput = EstimateInput & { cohort: number | null };
export function assess(row: AssessmentInput | null, year = new Date().getUTCFullYear()) {
    if (!row || !row.cohort) return { decision: 'unavailable' } as const;
    if (!row.programmeId || !row.entryRoute || !row.entryYear) return { decision: 'incomplete' } as const;
    if (row.entryYear !== row.cohort || !['utme', 'de_200', 'de_300'].includes(row.entryRoute)) {
        return { decision: 'needs_confirmation' } as const;
    }
    const result = estimateGraduationYear(row, loadProgrammeReference(), { currentYear: year, expectedCountryCode: 'NG' });
    if (result.state !== 'available') return { decision: 'needs_confirmation' } as const;
    return { decision: result.year >= year ? 'likely_student' : 'needs_confirmation', graduation: result.year } as const;
}

export function merchantPreview(result: ReturnType<typeof assess>) {
    if (result.decision === 'unavailable' || result.decision === 'incomplete') return null;
    return { sandbox: true, assuranceMethod: 'awoof_assessment_v1', decision: result.decision, enrollmentConfirmed: false };
}
