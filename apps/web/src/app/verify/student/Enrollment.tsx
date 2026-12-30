'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import api from '@/lib/api-client';
import { getSessionSnapshot, isCurrentSession } from '@/lib/auth';

type Props = { vendorId: string; name: string; origin: string; campaignId: string; state: string };
type Status = {
  eligibility: { eligible: boolean; method?: string };
  notices: { merchantDisclosure: { text: string; version: string } };
};

export default function Enrollment(props: Props) {
  const { user, isLoading } = useAuth();
  return (
    <main className="mx-auto my-10 max-w-md rounded-3xl border bg-white p-7 shadow-sm">
      <p className="mb-3 text-sm font-semibold text-blue-700">Awoof · Student discount</p>
      <h1 className="break-words text-2xl font-bold">Verify for {props.name}</h1>
      <p className="mb-6 break-all text-sm text-slate-600">{props.origin}</p>
      {isLoading ? (
        <p role="status">Checking your session…</p>
      ) : (
        <Request
          key={user?.id ?? 'guest'}
          {...props}
          student={user?.role === 'student' ? user.id : undefined}
          signedIn={!!user}
        />
      )}
    </main>
  );
}

function Request({
  name,
  origin,
  vendorId,
  campaignId,
  state,
  student,
  signedIn,
}: Props & { student?: string; signedIn: boolean }) {
  const [status, setStatus] = useState<Status>();
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    const controller = new AbortController();
    if (student) {
      const session = getSessionSnapshot();
      api
        .get<{ data: Status }>('/verification/status', { signal: controller.signal })
        .then(({ data }) => {
          if (controller.signal.aborted) return;
          const notice = data.data?.notices?.merchantDisclosure;
          if (
            !isCurrentSession(session) ||
            !notice?.text ||
            !notice.version ||
            typeof data.data?.eligibility?.eligible !== 'boolean'
          )
            throw Error();
          setStatus(data.data);
        })
        .catch(() => {
          if (!controller.signal.aborted) setError(true);
        });
    }
    return () => {
      active.current = false;
      controller.abort();
    };
  }, [student]);
  const back = (code?: string) => {
    const fragment = new URLSearchParams({ state, ...(code ? { code } : { result: 'cancelled' }) });
    window.location.replace(origin + '/awoof/verification#' + fragment);
  };
  const share = async () => {
    if (
      !student ||
      !status?.eligibility.eligible ||
      status.eligibility.method !== 'enrollment' ||
      pending.current ||
      window.top !== window.self
    )
      return;
    const session = getSessionSnapshot();
    const intent = { vendorId, origin, purpose: 'student-discount' };
    pending.current = true;
    setBusy(true);
    try {
      const grant = await api.post('/verification/disclosures', {
        ...intent,
        accepted: true,
        noticeVersion: status.notices.merchantDisclosure.version,
        expectedUserId: student,
      });
      if (!active.current || !isCurrentSession(session)) throw Error();
      const issued = await api.post('/merchant-verification/assertions', {
        ...intent,
        campaignId,
        disclosureGrantId: grant.data.data.grantId,
      });
      const code = issued.data.data.code;
      if (
        !active.current ||
        !isCurrentSession(session) ||
        typeof code !== 'string' ||
        !/^[a-zA-Z0-9_-]{43}$/.test(code)
      )
        throw Error();
      back(code);
    } catch {
      setError(true);
      setBusy(false);
    }
  };
  const path = '/verify/student?' + new URLSearchParams({ vendorId, campaignId, state });
  const primary =
    'block w-full rounded-full bg-blue-700 px-5 py-3 text-center font-semibold text-white disabled:opacity-60';
  return (
    <div className="space-y-5">
      {!signedIn ? (
        <Link className={primary} href={'/auth/student/login?redirect=' + encodeURIComponent(path)}>
          Sign in to Awoof
        </Link>
      ) : !student ? (
        <p>Use a student account to continue.</p>
      ) : error ? (
        <p role="alert">We couldn’t finish your check. Return to the merchant and try again.</p>
      ) : !status ? (
        <p role="status">Checking enrollment…</p>
      ) : status.eligibility.eligible && status.eligibility.method === 'enrollment' ? (
        <>
          <p>{status.notices.merchantDisclosure.text}</p>
          <p className="text-sm">Allow {name} to check your enrollment for a student discount.</p>
          <nav aria-label="Before sharing" className="text-sm text-slate-700">
            <p>These links open in a new tab.</p>
            <div className="flex flex-wrap gap-x-4 gap-y-2 py-2 text-blue-800 underline">
              <Link href="/privacy" target="_blank" rel="noopener noreferrer">Privacy</Link>
              <Link href="/trust" target="_blank" rel="noopener noreferrer">Security and trust</Link>
              <Link href="/help" target="_blank" rel="noopener noreferrer">Help</Link>
            </div>
          </nav>
          <button className={primary} disabled={busy} onClick={share}>
            {busy ? 'Returning…' : 'Allow and return'}
          </button>
        </>
      ) : (
        <>
          <p>We couldn’t confirm current enrollment.</p>
          <a className="underline" href="/student/verification" target="_blank" rel="noopener noreferrer">
            Review student status (opens in a new tab)
          </a>
          <p>After verifying, return to this tab and check again.</p>
          <button className={primary} onClick={() => window.location.reload()}>
            Check again
          </button>
        </>
      )}
      <button className="block w-full py-3 text-blue-800" disabled={busy} onClick={() => back()}>
        Cancel and return
      </button>
    </div>
  );
}
