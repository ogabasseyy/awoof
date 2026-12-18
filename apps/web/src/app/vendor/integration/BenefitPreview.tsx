'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import apiClient from '@/lib/api-client';
import { getSessionSnapshot, subscribeSessionChanges, isCurrentSession } from '@/lib/auth';

type Ledger = { state: string; paid: string; refunded: string; reference: string;
  events: { id: string; kind: string; amount: string; reported: string }[] };
type Props = { vendorId: string; origins: string[] };
type Offer = { id: string; purpose: string; enabled: boolean; policy: { mode: string } };
const endpoint = '/merchant-verification/preview/';
const generation = () => getSessionSnapshot().generation;
const field = 'mt-1 block w-full rounded-lg border border-slate-300 bg-white p-3';
const button = 'rounded-full bg-blue-700 px-5 py-3 font-semibold text-white disabled:opacity-50';

export default function BenefitPreview(props: Props) {
  const session = useSyncExternalStore(subscribeSessionChanges, generation, () => -1);
  return <Panel key={props.vendorId + session} {...props} />;
}

async function readCode(file: File) {
  if (file.size > 10000000) throw new Error();
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    const ratio = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.round(bitmap.width * ratio);
    canvas.height = Math.round(bitmap.height * ratio);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error();
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const { default: jsQR } = await import('jsqr');
    const code = jsQR(pixels.data, pixels.width, pixels.height)?.data;
    if (!code || !/^[a-f0-9]{32}$/.test(code)) throw new Error();
    return code;
  } finally { bitmap.close(); }
}

function Panel({ vendorId, origins }: Props) {
  const [session] = useState(getSessionSnapshot);
  const [mode, setMode] = useState('verify');
  const [offers, setOffers] = useState<Offer[]>([]);
  const [ledger, setLedger] = useState<Ledger | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    apiClient.post(endpoint + 'list', { vendorId }, { signal: controller.signal })
      .then(res => { if (!controller.signal.aborted) setOffers(res.data.data); })
      .catch(() => { if (!controller.signal.aborted) setMessage('Preview unavailable for this account.'); });
    return () => controller.abort();
  }, [vendorId]);

  async function submit(action: string, values: object) {
    setBusy(true);
    setMessage('');
    try {
      if (!isCurrentSession(session)) return;
      const res = await apiClient.post(endpoint + action, { vendorId, ...values });
      if (!isCurrentSession(session)) return;
      if (action === 'reconcile') {
        setLedger(res.data.data);
      } else if (action === 'scan') {
        const result = res.data.data;
        setMessage(result.state === 'redeemed' && result.applied === true ? 'Voucher redeemed. Serve once.' : 'Already redeemed. Do not serve again.');
      } else {
        const list = await apiClient.post(endpoint + 'list', { vendorId });
        setOffers(list.data.data);
        setMessage(action === 'offers' ? 'Offer created.' : 'Offer disabled.');
      }
    } catch { setMessage('Could not confirm the result. Check the record before trying again.'); }
    finally { setBusy(false); }
  }

  return (
    <section className="space-y-5 rounded-2xl border bg-white p-5">
      <h2 className="text-xl font-bold">Benefit sandbox</h2>
      <p>Synthetic accounts only. No payments are taken.</p>
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={event => {
        event.preventDefault();
        const values = new FormData(event.currentTarget);
        const policy = mode === 'percentage' ? { mode: 'discount', bps: Math.round(Number(values.get('percent')) * 100), capKobo: Number(values.get('cap')) }
          : mode === 'fixed' ? { mode: 'discount', fixedKobo: Number(values.get('fixed')) }
          : mode === 'entitlement' ? { mode, days: Number(values.get('days')) } : { mode };
        void submit('offers', { origin: values.get('origin'), purpose: values.get('purpose'), policy });
      }}>
        <label>Offer purpose<input className={field} name="purpose" required maxLength={200} /></label>
        <label>Checkout origin<select className={field} required name="origin">{origins.map(o => <option key={o}>{o}</option>)}</select></label>
        <label>Benefit type<select className={field} value={mode} onChange={e => setMode(e.target.value)}>
          <option value="verify">Eligibility check</option><option value="voucher">Single-use voucher</option>
          <option value="percentage">Percentage discount</option><option value="fixed">Fixed discount</option>
          <option value="entitlement">Timed access</option>
        </select></label>
        {mode === 'percentage' && <><label>Percent<input className={field} name="percent" type="number" min="0.01" max="100" step="0.01" required /></label>
          <label>Maximum discount in kobo<input className={field} name="cap" type="number" min="1" required /></label></>}
        {mode === 'fixed' && <label>Discount in kobo<input className={field} name="fixed" type="number" min="1" required /></label>}
        {mode === 'entitlement' && <label>Days<input className={field} name="days" type="number" min="1" max="365" required /></label>}
        <button className={button} disabled={busy || !origins.length}>Create offer</button>
      </form>
      {offers.filter(o => o.enabled).map(o => <div key={o.id} className="space-y-1 border-t pt-3">
        <p>{o.purpose} · {o.policy.mode}</p><code className="block break-all">{o.id}</code>
        <button disabled={busy} className="py-2 text-blue-700 underline" onClick={() => submit('disable', { offerId: o.id })}>Disable offer</button>
      </div>)}
      <label className="block">Scan voucher<input className={field} type="file" accept="image/*" capture="environment" disabled={busy}
        onChange={async event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (!file) return;
          setBusy(true);
          setMessage('Reading code…');
          try { await submit('scan', { code: await readCode(file) }); }
          catch { setMessage('Unable to read that QR code. Try a clearer photo.'); }
          finally { setBusy(false); }
        }} /></label>
      <form className="space-y-3 border-t pt-4" onSubmit={e => {
        e.preventDefault();
        setLedger(null);
        void submit('reconcile', { reference: new FormData(e.currentTarget).get('reference') });
      }}>
        <label>Transaction reference<input required name="reference" className={field} disabled={busy} onChange={() => setLedger(null)} /></label>
        <button className={button} disabled={busy}>Reconcile reports</button>
      </form>
      {ledger && <section className="space-y-2 break-all">
        <h3 className="font-bold">{ledger.state === 'refunded' ? 'Refunded in full' : 'Payment reported'}</h3>
        <p>Merchant reports only · {ledger.reference}</p>
        <p>Paid {ledger.paid} kobo · Refunded {ledger.refunded} kobo</p>
        {ledger.events.map(entry => <div key={entry.id} className="border-t py-2">
          <p>{entry.kind === 'refund' ? 'Refund' : 'Payment'} · {entry.amount} kobo · {entry.reported}</p>
          <code>{entry.id}</code>
        </div>)}
      </section>}
      <p role="status" className="font-semibold">{message}</p>
    </section>
  );
}
