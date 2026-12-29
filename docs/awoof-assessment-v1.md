# Awoof student assessment | Partner pilot proposal

Awoof can demonstrate an independent estimate for a University of Lagos account. The university has not endorsed this assessment. Microsoft sign-in establishes account access. Only a university-backed check can confirm current enrolment.

## Criteria for the demonstration

1. Require an active student account and a recent Microsoft session (within 24 hours), bound to the same account, university and email under an enabled, approved and unexpired issuer policy. Recheck the university, domain and provider mapping at preview and checkout. The private pilot recognises nine digits at live.unilag.edu.ng.
2. Compare the first two digits, interpreted as a 20xx cohort for this pilot, with the stated entry year. This is a hypothesis to validate with UNILAG. Do not infer a course from department codes.
3. Recompute the expected graduation year from the reviewed Nigerian programme and entry route. Ignore student-edited graduation dates. Include the graduation calendar year. A matching year within the window returns likely_student. Missing information produces no receipt. Conflicts and elapsed windows require confirmation. Delays, transfers and interrupted studies can invalidate the estimate.
4. Exclude previous evidence and withdrawals of verification or Microsoft provider consent from this limited pilot for separate review. Do not override existing verification decisions.

The local receiver sees only the sandbox marker, decision, assessment method and false university-confirmation flag. No name, email, matriculation number, course, dates, payment authority or live discount is supplied. A recipient may choose to accept an estimate under an agreed campaign policy in a future integration.

## Draft student notice for review

Where you choose to request an Awoof assessment, we may use school sign-in information and academic details you provide to estimate whether you are still studying. We explain which result a participating merchant would receive before you share it. You can correct your profile or contact support if the result seems wrong. An estimate may be inaccurate and does not confirm current university registration.

## Internal release notes

Private only. Enable AWOOF_ASSESSMENT_SANDBOX and NEXT_PUBLIC_ASSESSMENT_SANDBOX in a nonproduction test environment with academic profiles configured. The student GET preview does not transmit to a merchant. The local Ogabassey demo reads a synthetic assessment row from stdin and stops after an hour. Run assessment browser coverage in dev mode. The regular production build excludes the sandbox client flag.

Before live use, obtain owner and legal review of the new purpose and disclosure, reconcile profile promises across Terms, Privacy, Trust and profile help, establish a correction route, validate the cohort assumption, and implement explicit merchant acceptance and student disclosure consent with a scoped, expiring server exchange. Recheck revocation and active eligibility before redemption. No public API change or new institutional partnership is claimed.

## Ogabassey checkout rehearsal

Use a disposable local test environment with fresh test JWT secrets, NODE_ENV=test, AWOOF_ASSESSMENT_SANDBOX=true, ACADEMIC_PROFILE_ENABLED=true and ACADEMIC_PROFILE_RETENTION_DAYS=30. Start Next dev with webpack on 127.0.0.1 port 3338, NEXT_PUBLIC_API_URL=http://127.0.0.1:3339 and NEXT_PUBLIC_ASSESSMENT_SANDBOX=true. From apps/backend, pipe a synthetic assessment row (cohort 2021, programmeId, entryYear and entryRoute null) into node_modules/.bin/tsx scripts/student-demo/ogabassey.ts /path/to/trusted/Baci. Open http://127.0.0.1:3339/. Run AWOOF_OGABASSEY_LOCAL=1 node_modules/.bin/playwright test --config playwright.og-local.config.ts ogabassey-assessment.spec.ts from apps/web.

This exercises the real Next pages and Express assessment routes with isolated sessions, fixture status, in-memory profile edits and a server-injected checkout adapter. The student explicitly triggers POST /api/students/academic-profile/assessment-checkout. The server reassesses the session before invoking the Ogabassey sandbox. The four-field signal goes to the local adapter. The synthetic exchange creates a separate mock receipt with synthetic identifiers and price for qualifying cases only. The SDK report is replayed to verify idempotency. No Paystack request, live receipt, external redirect or live session transfer occurs. No public developer contract has changed.
