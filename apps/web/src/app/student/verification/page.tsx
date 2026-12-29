'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import axios from 'axios';
import ProtectedRoute from '@/components/ProtectedRoute';
import apiClient from '@/lib/api-client';
import { useAuth } from '@/contexts/AuthContext';
import { getSessionSnapshot, isCurrentSession, subscribeSessionChanges } from '@/lib/auth';
import { parseStudentAssurance, schoolAccountLabel, studentStatusLabel } from '@/lib/student-assurance';
import { useAcademicProfileCompletionCta } from '@/lib/student-academic-profile';
import MicrosoftVerificationCard from './MicrosoftVerificationCard';

type Consent = { id: string; kind: 'processing' | 'disclosure'; acceptedAt: string; withdrawnAt: string | null; origin?: string | null; purpose?: string | null };
const sessionGeneration = () => getSessionSnapshot().generation;
const serverGeneration = () => -1;

type VerificationStatus = {
    emailDomainApproved: boolean;
    mailboxConfirmed: boolean;
    email: string;
    universityId: string | null;
    eligibility: { eligible: boolean; reason?: string };
    studentAssurance: unknown;
    notices: { verification: { version: string; text: string } };
};

type Assessment = { decision: 'incomplete' | 'likely_student' | 'needs_confirmation'; checkoutAvailable?: boolean; preview: unknown };

function VerificationForm() {
    const [checkoutResult, setCheckoutResult] = useState<{ message: string; payload: string } | null>(null);
    const [assessment, setAssessment] = useState<Assessment | null>(null);
    const [session] = useState(getSessionSnapshot);
    const mounted = useRef(false);
    const statusRead = useRef(0);
    const consentRead = useRef(0);
    const pendingConsents = useRef(new Map<string, Consent>());
    const isCurrent = () => mounted.current && isCurrentSession(session);
    async function currentRequest<T>(request: () => Promise<T>): Promise<T> {
        if (!isCurrent()) throw new Error('Session changed');
        const result = await request();
        if (!isCurrent()) throw new Error('Session changed');
        return result;
    }
    const [consents, setConsents] = useState<Consent[]>([]);
    const [consentsLoaded, setConsentsLoaded] = useState(false);
    const [consentError, setConsentError] = useState('');
    const [nextCursor, setNextCursor] = useState<string | null>(null);
    const [status, setStatus] = useState<VerificationStatus | null>(null);
    const [methods, setMethods] = useState<Array<{ methodType: string; isAvailable: boolean; reason?: string }> | null>(null);
    const [methodsFailed, setMethodsFailed] = useState(false);
    const [permissionsOpen, setPermissionsOpen] = useState<boolean | null>(null);
    const [accepted, setAccepted] = useState(false);
    const [mailboxConfirmed, setMailboxConfirmed] = useState(false);
    const [grant, setGrant] = useState('');
    const [challenge, setChallenge] = useState('');
    const [otp, setOtp] = useState('');
    const [registration, setRegistration] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [message, setMessage] = useState('');
    const [retryAt, setRetryAt] = useState(0);
    const completionCta = useAcademicProfileCompletionCta();
    async function loadConsents(cursor?: string) {
        const read = ++consentRead.current;
        try {
            const response = await currentRequest(() => apiClient.get<{ data: { items: Consent[]; nextCursor: string | null } }>('/verification/consents', { params: cursor ? { cursor } : undefined }));
            if (read !== consentRead.current) return;
            for (const consent of response.data.data.items) pendingConsents.current.delete(consent.id);
            const localConsents = [...pendingConsents.current.values()];
            setConsents((previous) => {
                // A locally created grant can also occur on a later UUID page.
                // Keep one control per grant, using the latest server value.
                const byId = new Map((cursor ? previous : []).map((consent) => [consent.id, consent]));
                for (const consent of localConsents) byId.set(consent.id, consent);
                for (const consent of response.data.data.items) byId.set(consent.id, consent);
                return [...byId.values()];
            });
            setNextCursor(response.data.data.nextCursor);
            setConsentsLoaded(true); setConsentError('');
        } catch (cause) {
            if (!isCurrent() || read !== consentRead.current) return;
            setConsentError('Unable to load consent history. Try refreshing your consent history.');
            throw cause;
        }
    }
    async function loadStatus() {
        const read = ++statusRead.current;
        const isLatest = () => isCurrent() && read === statusRead.current;
        try {
            const response = await currentRequest(() => apiClient.get<{ data: VerificationStatus }>('/verification/status'));
            if (!isLatest()) return;
            setCheckoutResult(null);
            setAssessment(null);
            setStatus(response.data.data);
            setMailboxConfirmed(response.data.data.mailboxConfirmed === true);
            setMethods(null);
            setMethodsFailed(false);
            if (response.data.data.universityId) {
                const available = await currentRequest(() => apiClient.get(`/verification/methods/${response.data.data.universityId}`)).catch(() => null);
                if (!isLatest()) return;
                if (!available) {
                    setMethodsFailed(true);
                    return;
                }
                if (process.env.NEXT_PUBLIC_ASSESSMENT_SANDBOX === 'true' && response.data.data.eligibility.eligible === false) {
                    const result = await currentRequest(() => apiClient.get('/students/academic-profile/assessment-preview')).catch(() => null);
                    const data = result?.data?.data;
                    if (isLatest() && ['incomplete', 'likely_student', 'needs_confirmation'].includes(data?.decision)) {
                        setAssessment(data);
                    }
                }
                if (isLatest()) setMethods(available.data.data.methods ?? []);
            }
        } catch (cause) {
            if (isLatest()) throw cause;
        }
    }
    async function refreshAfterMicrosoftIdentityUnlink() {
        // Do not leave a Microsoft-derived positive banner visible while the
        // owner-status read is in flight. The server remains authoritative for
        // independent email evidence and any other verification method.
        // Clearing methods during a refresh must not hide the outcome or its retry control.
        setPermissionsOpen(true);
        ++statusRead.current;
        setStatus(null); setAssessment(null); setMethods(null);
        await loadStatus();
    }
    useEffect(() => {
        mounted.current = true;
        const reads = { status: statusRead, consent: consentRead };
        const initialRead = statusRead.current;
        void Promise.resolve().then(() => {
            if (!isCurrent() || initialRead !== statusRead.current) return;
            void loadStatus().catch(() => { if (isCurrent()) setError('Unable to load verification. Please reload this page.'); });
            void loadConsents().catch(() => undefined);
        });
        return () => {
            mounted.current = false;
            ++reads.status.current;
            ++reads.consent.current;
        };
        // The parent remounts this complete form for every logical session.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    async function run(operation: () => Promise<void>) {
        if (!isCurrent()) return;
        setBusy(true); setError(''); setMessage('');
        try { await operation(); }
        catch (cause) {
            if (!isCurrent()) return;
            setError(axios.isAxiosError(cause) ? cause.response?.data?.error?.message ?? 'Verification is unavailable. Please try again.' : 'Verification is unavailable. Please try again.');
        } finally { if (isCurrent()) setBusy(false); }
    }
    async function processingGrant() {
        if (grant) return grant;
        if (!status?.universityId || !accepted) throw new Error('Consent required');
        const response = await currentRequest(() => apiClient.post('/verification/initiate', {
            universityId: status.universityId, accepted: true, noticeVersion: status.notices.verification.version,
        }));
        const id: string = response.data.data.processingGrantId;
        const consent: Consent = { id, kind: 'processing', acceptedAt: new Date().toISOString(), withdrawnAt: null };
        // Keep the pending first page and its pagination cursor authoritative.
        // Retain this grant until a server page acknowledges it by ID.
        pendingConsents.current.set(id, consent);
        setConsents((previous) => [consent, ...previous.filter((item) => item.id !== id)]);
        setGrant(id); return id;
    }
    const emailAvailable = status?.emailDomainApproved === true && methods?.some((method) => method.methodType === 'email' && method.isAvailable) === true;
    const registrationAvailable = methods?.some((method) => method.methodType === 'registration' && method.isAvailable) === true;
    const microsoftAvailable = methods?.some((method) => method.methodType === 'microsoft' && method.isAvailable) === true;
    const assurance = status ? parseStudentAssurance(status.studentAssurance) : null;
    async function retryStatus() {
        await run(async () => {
            await loadStatus();
            await loadConsents().catch(() => undefined);
        });
    }
    const showPreview = status && !status.eligibility.eligible && assessment && !registrationAvailable && !microsoftAvailable
        && (!assurance || (assurance.studentStatus === 'pending' && assurance.reason === 'awaiting_enrollment'));
    const noMethods = methods !== null && !emailAvailable && !registrationAvailable && !microsoftAvailable;
    return <main data-completion-cta={completionCta === null ? 'loading' : completionCta ? 'visible' : 'hidden'} className="mx-auto max-w-xl space-y-5 px-5 py-8 sm:py-14">
        <Link href="/student/profile" className="text-sm font-semibold text-blue-700 hover:underline">← Back to profile</Link>
        {showPreview ? <section className="rounded-3xl border border-blue-100 bg-white p-6 shadow-sm sm:p-9">
            <p className="text-sm font-semibold text-blue-700">University of Lagos · Microsoft</p>
            <h1 className="mt-4 text-3xl font-bold tracking-tight text-slate-950">{assessment.decision === 'incomplete'
                ? 'Complete your profile' : assessment.decision === 'likely_student' ? 'You match Awoof’s student criteria' : 'We need more information'}</h1>
            <p className="my-5 text-slate-600">{assessment.decision === 'incomplete'
                ? 'Add your course and entry details to check your status.'
                : assessment.decision === 'likely_student' ? 'This is an Awoof estimate. Your university hasn’t confirmed enrolment.'
                    : 'Still studying? Check your profile or contact support.'}</p>
            <Link className="block rounded-full bg-blue-700 px-5 py-3 text-center font-semibold text-white" href="/student/profile/complete?redirect=%2Fstudent%2Fverification">
                {assessment.decision === 'incomplete' ? 'Complete your profile' : 'Review profile'}
            </Link>
            {assessment.decision === 'needs_confirmation' && <Link href="/help" className="mt-4 block text-center text-blue-700 underline">Contact support</Link>}
            <p className="mt-5 text-xs text-slate-500">Sandbox · No live discounts or data sharing</p>
            {assessment.checkoutAvailable && assessment.preview != null && <div className="mt-5 space-y-3 rounded-2xl bg-blue-50 p-4">
                <h2 className="font-semibold">Ogabassey · Test checkout</h2>
                <p className="text-sm">Share only your Awoof assessment with the local merchant sandbox. No payment will be taken.</p>
                <button disabled={busy} type="button" className="w-full rounded-xl bg-blue-700 p-3 font-semibold text-white disabled:opacity-60"
                    onClick={() => void run(async () => {
                        const read = statusRead.current;
                        setCheckoutResult(null);
                        const result = await currentRequest(() => apiClient.post('/students/academic-profile/assessment-checkout', { confirm: true })).catch(async (cause) => {
                            if (read !== statusRead.current || !isCurrent()) return null;
                            if (!axios.isAxiosError(cause) || ![403, 409].includes(cause.response?.status ?? 0)) throw cause;
                            setAssessment(null);
                            setMessage('Your assessment changed. Please review your current status.');
                            await loadStatus();
                            return null;
                        });
                        if (result && read === statusRead.current) {
                            const { order, signal } = result.data.data;
                            if (signal?.decision !== 'likely_student' && signal?.decision !== 'needs_confirmation') {
                                setAssessment(null);
                                throw new Error('Invalid assessment response');
                            }
                            setAssessment({ ...assessment, decision: signal.decision, preview: signal });
                            const paid = signal.decision === 'likely_student' && order?.status === 'synthetic_recorded' && order?.assuranceMethod === 'awoof_assessment_v1';
                            setCheckoutResult({
                                message: paid ? '₦800 test total · ₦200 saved' : 'No discount applied · Confirmation needed',
                                payload: JSON.stringify(result.data.data, null, 2),
                            });
                        }
                    })}>{busy ? 'Checking…' : 'Test with Ogabassey'}</button>
                {checkoutResult && <div role="status"><h3 className="font-semibold">{checkoutResult.message}</h3>
                    <details className="mt-2"><summary className="cursor-pointer">Sandbox result</summary>
                        <pre className="mt-2 overflow-x-auto text-xs">{checkoutResult.payload}</pre>
                    </details></div>}
            </div>}
            {!assessment.checkoutAvailable && assessment.preview != null && <details className="mt-4"><summary className="cursor-pointer">Merchant preview</summary>
                <pre className="mt-2 whitespace-pre-wrap break-all rounded-xl bg-slate-50 p-3 text-xs">{JSON.stringify(assessment.preview, null, 2)}</pre>
            </details>}
        </section> : <>
        <h1 className="text-3xl font-bold tracking-tight">Student verification</h1>
        {completionCta === true && <>
            <p><Link href="/student/profile/complete?redirect=%2Fstudent%2Fverification" className="underline">Complete your student profile (optional)</Link></p>
            <p>Optional details never change your verification status.</p>
        </>}
        </>}
        {error && <p role="alert" className="text-red-700">{error}</p>}
        {!status && error && <button type="button" className="underline" onClick={() => void retryStatus()}>Retry</button>}
        {methodsFailed && status?.universityId && <div role="alert">
            Unable to check available methods. <button disabled={busy} type="button" className="underline" onClick={() => void retryStatus()}>Retry options</button>
        </div>}
        {message && <p role="status">{message}</p>}
        {!showPreview && <>
        {status && <section aria-labelledby="status-overview" className="rounded-3xl border border-blue-100 bg-white p-6 shadow-sm">
            <h2 id="status-overview" className="text-lg font-semibold">Current status</h2>
            {assurance
                ? <dl className="mt-1 space-y-1 text-sm text-slate-700">
                    <div className="flex flex-wrap gap-x-2"><dt className="font-semibold">School account:</dt><dd>{schoolAccountLabel(assurance)}</dd></div>
                    <div className="flex flex-wrap gap-x-2"><dt className="font-semibold">Student status:</dt><dd>{noMethods && assurance.reason === 'awaiting_enrollment' ? 'Pending' : studentStatusLabel(assurance)}</dd></div>
                </dl>
                : <div className="mt-1 text-sm text-slate-700">
                    <p>Verification details are temporarily unavailable.</p>
                    <button type="button" className="underline" onClick={() => void retryStatus()}>Retry status</button>
                </div>}
            {status.eligibility.eligible
                ? <p className="mt-1 text-sm text-slate-700">State: eligible — no action needed.</p>
                : methods === null ? null : noMethods ? <p className="mt-4 text-sm text-slate-600">Enrollment verification is not currently available for your school.</p>
                : <p className="mt-1 text-sm text-slate-700">State: action needed — complete the steps below or <Link href="/help" className="underline">Get verification help</Link>.</p>}
        </section>}
        {!status ? <p>Loading verification…</p> : status.eligibility.eligible ? <>
            <p role="status">Your student eligibility is current.</p>
            <Link href="/marketplace" className="underline">Browse student offers</Link>
        </> : !status.universityId ? <p>Your school profile is incomplete. Contact support to update your school before verifying.</p> : methodsFailed ? null : methods === null ? <p>Checking available options…</p> : noMethods ? <Link href="/help" className="block text-blue-700 underline">Get verification help</Link> : <>
            <p>Confirm your school email to prove you control the mailbox. Student discounts need a separate current-enrollment check below.</p>
            <p className="break-words">{status.email}</p>
            <label className="flex gap-3"><input type="checkbox" checked={accepted} disabled={busy || Boolean(grant)} onChange={(event) => setAccepted(event.target.checked)} />{status.notices.verification.text}</label>
            <button type="button" className="rounded bg-blue-700 px-4 py-2 text-white disabled:opacity-50" disabled={busy || !accepted || !emailAvailable} onClick={() => void run(async () => {
                if (Date.now() < retryAt) { setMessage('Please wait before requesting another code.'); return; }
                const processingGrantId = await processingGrant();
                const response = await currentRequest(() => apiClient.post('/verification/email/request', { processingGrantId }));
                setChallenge(response.data.data.challengeId); setOtp('');
                setRetryAt(Date.parse(response.data.data.resendAvailableAt));
                setMessage('Check your school email for a six-digit code.');
            })}>{busy ? 'Please wait…' : challenge ? 'Send another code' : 'Send verification code'}</button>
            {methods !== null && !emailAvailable && <p>School email verification is currently unavailable. Please contact support.</p>}
            {challenge && <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void run(async () => {
                await currentRequest(() => apiClient.post('/verification/email/confirm', { challengeId: challenge, otp }));
                setMailboxConfirmed(true); setChallenge(''); setOtp(''); await loadStatus(); setMessage('School email confirmed.');
            }); }}>
                <label className="block">Email code<input className="block rounded border p-2" value={otp} onChange={(event) => setOtp(event.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required /></label>
                <button disabled={busy || otp.length !== 6} className="inline-flex min-h-[44px] items-center underline">Confirm email</button>
            </form>}
            {registrationAvailable && mailboxConfirmed ? <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void run(async () => {
                const processingGrantId = await processingGrant();
                const response = await currentRequest(() => apiClient.post('/verification/registration', { processingGrantId, registrationNumber: registration }));
                await loadStatus();
                setMessage(response.data.data.eligibility.eligible ? 'Enrollment confirmed.' : 'Enrollment could not be confirmed. Check your registration number or contact support.');
            }); }}>
                <h2 className="font-semibold">Enrollment check</h2>
                <label className="block">Registration number<input className="block rounded border p-2" value={registration} maxLength={100} required onChange={(event) => setRegistration(event.target.value)} /></label>
                <button disabled={busy || !accepted || !registration.trim()} className="inline-flex min-h-[44px] items-center underline">Check enrollment</button>
            </form> : <p>{registrationAvailable ? 'Confirm your school email above before checking enrollment.' : 'Enrollment verification is not currently available for your school.'}</p>}
            {methods !== null && assurance && assurance.studentStatus !== 'verified' && assurance.studentStatus !== 'inactive'
                && !registrationAvailable && !microsoftAvailable
                && <p>The school connection is not yet available for your school — confirming your school email proves mailbox control but cannot unlock discounts.</p>}
        </>}
        </>}
        <details open={permissionsOpen ?? microsoftAvailable}
            onToggle={(event) => setPermissionsOpen(event.currentTarget.open)}
            className="border-t border-slate-200 pt-4">
        <summary className="cursor-pointer font-semibold">Microsoft connection and permissions</summary>
        <MicrosoftVerificationCard
            available={methods?.some((method) => method.methodType === 'microsoft' && method.isAvailable) === true}
            unavailableReason={methods?.find((method) => method.methodType === 'microsoft')?.reason}
            parentAccepted={accepted}
            setParentAccepted={setAccepted}
            processingGrant={processingGrant}
            onMicrosoftIdentityUnlinked={refreshAfterMicrosoftIdentityUnlink}
        />
        </details>
        <section aria-labelledby="consent-heading" className="space-y-3 border-t pt-4">
            <h2 id="consent-heading" className="text-lg font-semibold">Verification privacy and consent</h2>
            <p>You can withdraw consent even when your verification has expired. Withdrawing verification consent may end your student eligibility.</p>
            {consentError && <p role="alert">{consentError}</p>}
            {!consentsLoaded && !consentError && <p>Loading consent history…</p>}
            {consentsLoaded && consents.length === 0 && <p>No verification consents recorded.</p>}
            {consents.map((consent) => <div key={consent.id} className="space-y-1">
                <p>{consent.kind === 'processing' ? 'Verification processing' : 'Merchant disclosure'} consent — accepted {new Date(consent.acceptedAt).toLocaleDateString()}</p>
                {consent.kind === 'disclosure' && <p>{consent.origin} — {consent.purpose}</p>}
                {consent.withdrawnAt ? <p>Withdrawn</p> : <button type="button" disabled={busy} className="underline" onClick={() => void run(async () => {
                    await currentRequest(() => apiClient.delete(`/verification/consents/${consent.id}`));
                    ++statusRead.current;
                    ++consentRead.current;
                    pendingConsents.current.delete(consent.id);
                    setConsents((previous) => previous.map((item) => item.id === consent.id ? { ...item, withdrawnAt: new Date().toISOString() } : item));
                    setGrant(''); setChallenge(''); setOtp(''); setRegistration(''); setAccepted(false); setRetryAt(0);
                    setStatus(null); setAssessment(null); setMailboxConfirmed(false); setMethods(null);
                    setMessage('Consent withdrawn.');
                    void loadConsents().catch(() => undefined);
                    await loadStatus();
                })}>{consent.kind === 'processing' ? 'Withdraw verification consent' : 'Withdraw merchant disclosure consent'}</button>}
            </div>)}
            <button type="button" disabled={busy} className="underline" onClick={() => void run(() => loadConsents())}>Refresh consent history</button>
            {nextCursor && <button type="button" disabled={busy} className="underline" onClick={() => void run(() => loadConsents(nextCursor))}>Load more consents</button>}
        </section>
    </main>;
}

export default function StudentVerificationPage() {
    const { user } = useAuth();
    const generation = useSyncExternalStore(subscribeSessionChanges, sessionGeneration, serverGeneration);
    return <ProtectedRoute requiredRole="student">{user?.role === 'student' && <VerificationForm key={`${generation}:${user.id}`} />}</ProtectedRoute>;
}
