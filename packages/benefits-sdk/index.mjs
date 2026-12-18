// Node server only. Bind the UUIDs to the merchant's authenticated cart before opening the widget.
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
function campaign({ offerId, reference, vendorId }) {
  if (![offerId, reference, vendorId].every(id => typeof id === 'string' && uuid.test(id))) throw new Error('Expected lowercase UUIDs');
  return offerId + ':' + reference;
}
export function benefitsClient({ origin, privateKey, fetch = globalThis.fetch, loopback = false }) {
  const url = new URL(origin);
  if (url.origin !== origin || !privateKey || (url.protocol !== 'https:' &&
      !(loopback && url.protocol === 'http:' && url.hostname === '127.0.0.1'))) throw new Error('Invalid merchant client settings');
  async function post(path, input) {
    const res = await fetch(origin + '/api/merchant-verification/' + path, {
      method: 'POST', headers: { Authorization: 'Bearer ' + privateKey, 'Content-Type': 'application/json' },
      redirect: 'error', signal: AbortSignal.timeout(15000), body: JSON.stringify(input),
    });
    if (!res.ok) throw new Error('Awoof request failed (' + res.status + ')');
    const result = await res.json();
    if (result?.success !== true || !result.data) throw new Error('Unexpected Awoof response');
    return result.data;
  }
  return {
    campaign,
    async exchange({ code, purpose, offerId, vendorId, reference }) {
      const campaignId = campaign({ offerId, vendorId, reference });
      const r = await post('exchange', { code, campaignId, idempotencyKey: campaignId });
      if (!purpose || r.purpose !== purpose || r.campaignId !== campaignId || r.eligible !== true ||
          r.assuranceMethod !== 'enrollment' || !uuid.test(r.receiptId) || r.benefitAuthorizationId) throw new Error('Receipt mismatch');
      return { offerId, vendorId, reference, receiptId: r.receiptId };
    },
    async command(binding, command) {
      campaign(binding);
      const { vendorId, offerId, reference, receiptId } = binding;
      if (!uuid.test(receiptId)) throw new Error('Invalid receipt');
      const result = await post('preview/benefits', { ...command, vendorId, offerId, reference, receiptId });
      if (!['eligible','active','authorized','cancelled','redeemed','refunded','expired'].includes(result.state)
          || typeof result.applied !== 'boolean' || !Number.isFinite(Date.parse(result.expiresAt))) throw new Error('Unknown decision');
      if (['active','authorized','eligible'].includes(result.state) && Date.parse(result.expiresAt) <= Date.now()) throw new Error('Decision expired');
      if ('grossKobo' in command && (!Number.isSafeInteger(result.payableKobo) || result.payableKobo < 0 ||
          result.payableKobo > command.grossKobo)) throw new Error('Invalid quote');
      return result;
    },
  };
}
