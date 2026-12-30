import type { Metadata } from 'next';
import Enrollment from './Enrollment';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Student discount | Awoof',
  robots: { index: false, follow: false },
};

type Query = Record<string, string | string[] | undefined>;
function approved(id: string) {
  try {
    const entries = JSON.parse(process.env.AWOOF_ENROLLMENT_MERCHANTS ?? '[]');
    if (!Array.isArray(entries)) return null;
    const matches = entries.filter((item) => item?.vendorId === id);
    if (matches.length !== 1) return null;
    const { name, origin } = matches[0];
    if (typeof name !== 'string' || !name.trim() || typeof origin !== 'string') return null;
    const url = new URL(origin);
    if (url.protocol !== 'https:' || url.origin !== origin) return null;
    return { name, origin };
  } catch {
    return null;
  }
}

export default async function Page({ searchParams }: { searchParams: Promise<Query> }) {
  const query = await searchParams;
  const { vendorId, campaignId, state } = query;
  if (
    Object.keys(query).length === 3 &&
    typeof vendorId === 'string' &&
    /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(vendorId) &&
    typeof campaignId === 'string' &&
    /^[a-f0-9]{32}$/.test(campaignId) &&
    typeof state === 'string' &&
    /^[a-f0-9]{64}$/.test(state)
  ) {
    const merchant = approved(vendorId);
    if (merchant)
      return (
        <Enrollment
          key={vendorId + campaignId + state}
          {...merchant}
          vendorId={vendorId}
          campaignId={campaignId}
          state={state}
        />
      );
  }
  return (
    <main className="mx-auto max-w-md p-8">
      <h1 className="text-2xl font-bold">This request is unavailable</h1>
      <p>Return to the merchant and start a new student check.</p>
    </main>
  );
}
