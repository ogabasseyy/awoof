# Awoof Benefits SDK · Node 24 sandbox

Use this module on the merchant server only. It is separate from the product checkout SDK. Keep your approved origin, key, student-facing purpose, merchant and offer IDs in server configuration. Never accept a browser-supplied price, binding or event ID. Only local synthetic accounts are supported.

## Hosted merchant example

```js
import { randomUUID } from 'node:crypto'
import { benefitsClient } from './index.mjs'

const api = benefitsClient({ origin: 'http://127.0.0.1:3108', loopback: true, privateKey })
const cart = { vendorId, offerId, reference: randomUUID() }
const campaignId = api.campaign(cart)
// Persist cart on the authenticated checkout and request the exact campaign and approved purpose.
// After the student disclosure and assertion, verify the callback against the originating cart.
const binding = await api.exchange({ ...cart, purpose, code })
// Persist binding on the server. Never replace a reference after an uncertain response.
const decision = await api.command(binding, {
  action: 'authorize', currency: 'NGN', grossKobo: 15000000, eligibleKobo: 12000000,
  quoteUntil: new Date(Date.now() + 300000).toISOString()
})
if (decision.state !== 'authorized' || decision.payableKobo !== 13200000) throw Error('Reconcile quote')
// Only after independently confirming the simulated payment, persist a stable event ID and report it.
const paid = { action: 'redeem', eventId: randomUUID(), amountKobo: decision.payableKobo }
const result = await api.command(binding, paid)
const current = await api.command(binding, { action: 'status' })
```

This uses a 15% offer capped at ₦20,000. Keep the same event ID on retry. A retry returns current state, including subsequent refunds. A new refund needs its own stable event UUID, action refund and the actual amount in kobo. Compare refundedKobo and payableKobo with the merchant ledger. Do not repeat fulfilment when applied is false. Late or uncertain payments need manual reconciliation. Awoof does not collect funds, authenticate independent provider events or initiate refunds here.

## Other examples

- Membership check. Call status with a fresh binding. Only eligible is a positive decision.
- Timed access. Call authorize once, then status each time. Only active grants access. Renew with a new reference and fresh exchange after the prior term ends. Overlapping terms are rejected. Cancellation ends access immediately.
- Store voucher. Call authorize without money fields. Send the signed-in test student to /student/voucher with vendorId and reference query parameters only. The cashier uses Checkout origins in the vendor integration dashboard. Scan locally and serve only on a new positive result. Replacing a QR invalidates its predecessor. A screenshot is bearer material while valid.

The [implementation guide](../../docs/multi-industry-benefits.md) lists prerequisites, local tests and release gates. No live deployment or public package release is implied.
