// Entirely fictitious requests and responses. Independent examples, not an event history.
export const offer = {
  currency: 'NGN',
  basis: 'purchase_total',
  funding: 'reserve',
  release: 'elapsed',
  waitingSeconds: 604800,
  rewardBps: 500,
  commissionOnRewardBps: 2000,
  capMinor: 50000,
  budgetMinor: 100000,
  period: 'monthly',
  timeZone: 'Africa/Lagos',
  studentLimit: 4,
  feePayer: 'sponsor',
  termsVersion: 'demo_v1',
}
const connectionId = 'connection_demo'
const currency = 'NGN'
const purchase = { connectionId, purchaseRef: 'order_demo_01' }
const mandate = {
  operatorRef: 'operator_demo',
  mandateRef: 'mandate_demo',
  validUntil: '2027-02-01T00:00:00Z',
}
const campaign = {
  connectionId,
  campaignId: 'campaign_demo',
  campaignVersion: 'camp_demo_v1',
  state: 'active',
  remainingMinor: 100000,
  currency,
  capabilities: [
    'authority',
    'handoff',
    'linkage',
    'reserve',
    'purchase_total',
    'adjustments',
    'settlements',
  ],
}
const order = {
  ...purchase,
  campaignVersion: campaign.campaignVersion,
  orderRevision: 'rev1',
  currency,
  grossMinor: 1000000,
}
const expiresAt = '2027-01-15T12:05:00Z'
const stateNonce = 'synthetic_nonce'
const claimId = 'claim_demo'
const decisionRef = 'decision_demo'
const holdRef = 'hold_demo'
const quoteId = 'q_demo_01'
const rewardId = 'rw_demo_01'
const attemptRef = 'attempt_demo'
const paymentRef = 'payment_demo'
const costs = { cashbackMinor: 50000, commissionMinor: 10000, fundingRequiredMinor: 60000 }
const basis = { basis: 'purchase_total', eligibleMinor: 1000000 }
const committed = {
  ...purchase,
  attemptRef,
  rewardId,
  paymentRef,
  chargeUntil: expiresAt,
  state: 'committed',
}
const example = (input, output) => ({ input, output })
function event(eventId, values) {
  return example(
    {
      ...purchase,
      eventId,
      attemptRef,
      objectRef: eventId + '_source',
      occurredAt: '2027-01-15T12:03:00Z',
      sourceVersion: 1,
      ...values,
    },
    { eventId, state: 'processing' },
  )
}
export const fixtures = {
  activate: example(
    { businessRef: 'shop_demo', outletRef: 'store_demo', ...mandate, policy: offer },
    campaign,
  ),
  version: example(
    {
      connectionId,
      campaignId: campaign.campaignId,
      expectedVersion: campaign.campaignVersion,
      ...mandate,
      policy: offer,
    },
    { ...campaign, campaignVersion: 'camp_demo_v2' },
  ),
  deactivate: example(
    { connectionId, operatorRef: mandate.operatorRef, action: 'pause' },
    { connectionId, state: 'paused', effectiveAt: expiresAt, outstandingMinor: 0, currency },
  ),
  merchant: example({ connectionId }, campaign),
  claim: example(
    { ...order, returnOriginRef: 'checkout_demo', stateNonce },
    { claimId, hostedUrl: 'https://student.invalid/demo', expiresAt },
  ),
  exchange: example(
    { ...purchase, claimId, code: 'demo_code', stateNonce },
    { decisionRef, state: 'eligible', expiresAt },
  ),
  quote: example(
    { ...order, ...basis, decisionRef },
    {
      quoteId,
      rewardId,
      campaignVersion: campaign.campaignVersion,
      purchaseRef: purchase.purchaseRef,
      state: 'reserved',
      currency,
      grossMinor: order.grossMinor,
      ...costs,
      ...basis,
      expiresAt,
    },
  ),
  commit: example(
    { ...order, attemptRef, paymentRef, quoteId, holdRef, fundingRequiredMinor: 60000 },
    committed,
  ),
  cancel: example({ ...purchase, quoteId }, { quoteId, state: 'cancelled' }),
  confirm: event('evt_charge', { paymentRef, currency, chargedMinor: 1000000 }),
  settle: event('evt_settlement', {
    batchRef: 'batch_demo',
    lineRef: 'line_demo',
    holdRef,
    currency,
    amountMinor: 60000,
    action: 'allocate',
  }),
  fulfil: event('evt_delivery', { action: 'fulfilled', effectiveAt: '2027-01-15T12:02:00Z' }),
  reverse: event('evt_return', {
    paymentRef,
    adjustmentRef: 'refund_demo',
    kind: 'refund',
    currency,
    amountMinor: 400000,
    eligibleAdjustmentMinor: 400000,
    status: 'processed',
  }),
  attempt: example({ ...purchase, attemptRef }, committed),
  reward: example(
    { connectionId, rewardId },
    { ...purchase, rewardId, currency, ...costs, remainingRewardMinor: 50000, state: 'pending' },
  ),
}
