'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import ProtectedRoute from '@/components/ProtectedRoute';
import apiClient from '@/lib/api-client';
import { getSessionSnapshot, subscribeSessionChanges } from '@/lib/auth';

const generation = () => getSessionSnapshot().generation;

export default function Voucher() {
  const session = useSyncExternalStore(subscribeSessionChanges, generation, () => -1);
  return <ProtectedRoute requiredRole="student"><Card key={session} /></ProtectedRoute>;
}

function Card() {
  const [code, setCode] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [until, setUntil] = useState(0);
  useEffect(() => {
    if (!code) return;
    const timer = window.setTimeout(() => {
      setCode('');
      setMessage('Code expired. Request another while your reservation is valid.');
    }, Math.max(0, until - Date.now()));
    return () => window.clearTimeout(timer);
  }, [until, code]);

  async function present() {
    setBusy(true);
    setCode('');
    const query = new URLSearchParams(window.location.search);
    try {
      const res = await apiClient.post('/merchant-verification/preview/present', {
        vendorId: query.get('vendorId'), reference: query.get('reference'),
      });
      const { code, expiresAt } = res.data.data;
      const end = Date.parse(expiresAt);
      if (!/^[a-f0-9]{32}$/.test(code) || !(end > Date.now())) throw new Error();
      setUntil(Math.min(end, Date.now() + 60000));
      setCode(code);
      setMessage('Show this code to the cashier now. It lasts up to one minute.');
    } catch { setMessage('Voucher unavailable. Check your reservation.'); }
    finally { setBusy(false); }
  }
  return (
    <main className="mx-auto max-w-md space-y-5 px-6 py-16 text-center">
      <p className="text-sm font-semibold text-blue-700">Awoof · Test voucher</p>
      <h1 className="text-3xl font-bold">Redeem in store</h1>
      <p role="status">{message}</p>
      {code && <QRCodeSVG className="mx-auto" role="img" aria-label="Voucher QR code" value={code} size={240} marginSize={4} />}
      <button className="rounded-full bg-blue-700 px-6 py-3 font-semibold text-white" disabled={busy} onClick={present}>
        {code ? 'Replace code' : 'Show voucher'}
      </button>
    </main>
  );
}
