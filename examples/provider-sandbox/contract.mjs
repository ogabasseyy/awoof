// Private draft. No server or real credentials. Print the OpenAPI document with node contract.mjs.
const id = { type: 'string', minLength: 1, maxLength: 128, pattern: '^[A-Za-z0-9_.-]+$' }
const time = { type: 'string', format: 'date-time' }
const number = (minimum = 0, maximum = Number.MAX_SAFE_INTEGER) => ({ type: 'integer', minimum, maximum })
const one = (...values) => ({ type: 'string', enum: values })
const object = (properties) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
})
const amount = number(1)
const ngn = one('NGN')
const basis = one('purchase_total', 'itemised')
const policy = object({
  currency: ngn,
  basis,
  funding: one('reserve', 'prefund'),
  release: one('elapsed', 'fulfilment'),
  waitingSeconds: number(0, 31536000),
  rewardBps: number(1, 10000),
  commissionOnRewardBps: number(0, 10000),
  capMinor: amount,
  budgetMinor: amount,
  period: one('monthly'),
  timeZone: one('Africa/Lagos'),
  studentLimit: number(1),
  feePayer: one('sponsor', 'student'),
  termsVersion: id,
})
const capabilities = [
  'authority',
  'linkage',
  'handoff',
  'reserve',
  'prefund',
  'purchase_total',
  'itemised',
  'adjustments',
  'fulfilment',
  'settlements',
  'payouts',
]
const synthetic = ['authority', 'linkage', 'handoff', 'purchase_total', 'adjustments', 'settlements']
export const profiles = {
  reserve: [...synthetic, 'reserve'],
  prefund: [...synthetic, 'prefund'],
  travel: [...synthetic, 'reserve', 'fulfilment', 'itemised'],
  // An ordinary checkout is not a delegated rewards integration.
  paystackTest: ['linkage'],
}

export function unsupported(profile, rules) {
  if (!Array.isArray(profile) || profile.some((c) => !capabilities.includes(c)))
    throw Error('Unknown provider capabilities')
  const required = [
    'authority',
    'linkage',
    'handoff',
    'adjustments',
    'settlements',
    rules.basis,
    rules.funding,
  ]
  if (rules.release === 'fulfilment') required.push('fulfilment')
  else if (rules.release !== 'elapsed') throw Error('Unknown release policy')
  return required.filter((c) => !profile.includes(c))
}

const connection = { connectionId: id }
const purchase = { ...connection, purchaseRef: id }
const order = { ...purchase, campaignVersion: id, orderRevision: id, currency: ngn, grossMinor: amount }
const costs = { cashbackMinor: amount, commissionMinor: number(), fundingRequiredMinor: amount }
const mandate = { mandateRef: id, operatorRef: id, validUntil: time }
const campaign = {
  ...connection,
  campaignId: id,
  campaignVersion: id,
  state: one('active', 'paused', 'revoked'),
  remainingMinor: number(),
  currency: ngn,
  capabilities: { type: 'array', items: one(...capabilities), uniqueItems: true },
}
const event = {
  ...purchase,
  attemptRef: id,
  eventId: id,
  objectRef: id,
  occurredAt: time,
  sourceVersion: number(1),
}
const ack = { eventId: id, state: one('processing', 'reconciled', 'review') }
const attempt = { ...purchase, attemptRef: id, rewardId: id, paymentRef: id, chargeUntil: time }
const quote = {
  quoteId: id,
  rewardId: id,
  campaignVersion: id,
  purchaseRef: id,
  state: one('reserved'),
  currency: ngn,
  grossMinor: amount,
  eligibleMinor: amount,
  basis,
  ...costs,
  expiresAt: time,
}
const problem = object({
  reason: one(
    'ineligible',
    'unavailable',
    'expired',
    'approval_required',
    'budget_exhausted',
    'unsupported_capability',
    'conflict',
    'reconciliation_pending',
    'invalid_request',
    'unauthorized',
    'forbidden',
    'not_found',
  ),
  retryable: { type: 'boolean' },
})
const json = (schema) => ({ 'application/json': { schema } })
const auth = { provider: [] }
const paths = {}
function operation(method, path, operationId, summary, input, output, notification = false) {
  const parameters = []
  const post = method === 'post'
  if (post) parameters.push({ name: 'Idempotency-Key', in: 'header', required: true, schema: id })
  for (const [name, schema] of Object.entries(input)) {
    const param = path.includes('{' + name + '}')
    if (param || !post) parameters.push({ name, in: param ? 'path' : 'query', schema, required: true })
  }
  const body = Object.fromEntries(Object.entries(input).filter(([key]) => !path.includes('{' + key + '}')))
  paths[path] = {
    [method]: {
      operationId,
      summary,
      parameters,
      security: [notification ? { ...auth, eventSignature: [] } : auth],
      ...(post ? { requestBody: { required: true, content: json(object(body)) } } : {}),
      responses: {
        [notification ? 202 : 200]: {
          description: notification ? 'Event acknowledged. Check status before release.' : 'Current result',
          content: json(object(output)),
        },
        default: { description: 'Declined or unresolved. Never charge on an error.', content: json(problem) },
      },
    },
  }
}
operation(
  'post',
  '/merchants/activate',
  'activate',
  'Bind a delegated sponsor and campaign',
  { businessRef: id, outletRef: id, ...mandate, policy },
  campaign,
)
operation(
  'post',
  '/campaigns/{campaignId}/versions',
  'version',
  'Require the current version and renewed authority',
  { ...connection, campaignId: id, expectedVersion: id, ...mandate, policy },
  campaign,
)
operation(
  'post',
  '/merchants/deactivate',
  'deactivate',
  'Stop new offers while keeping reconciliation open',
  { ...connection, operatorRef: id, action: one('pause', 'revoke') },
  {
    ...connection,
    state: one('paused', 'revoked'),
    effectiveAt: time,
    outstandingMinor: number(),
    currency: ngn,
  },
)
operation(
  'get',
  '/merchants/{connectionId}',
  'merchant',
  'Recover the active campaign and capacity',
  connection,
  campaign,
)
operation(
  'post',
  '/claims',
  'claim',
  'Start a hosted claim with a registered return destination',
  { ...order, returnOriginRef: id, stateNonce: id },
  { claimId: id, hostedUrl: { type: 'string', format: 'uri', pattern: '^https://' }, expiresAt: time },
)
operation(
  'post',
  '/claims/exchange',
  'exchange',
  'Exchange a one-use callback after consent and enrolment checks',
  { ...purchase, claimId: id, code: id, stateNonce: id },
  { decisionRef: id, state: one('eligible'), expiresAt: time },
)
operation(
  'post',
  '/rewards/quote',
  'quote',
  'Reserve spend against the approved price basis',
  { ...order, basis, eligibleMinor: amount, decisionRef: id },
  quote,
)
operation(
  'post',
  '/rewards/commit',
  'commit',
  'Validate the funding hold and recheck the order before charge',
  { ...order, attemptRef: id, paymentRef: id, quoteId: id, holdRef: id, fundingRequiredMinor: amount },
  { ...attempt, state: one('committed') },
)
operation(
  'post',
  '/rewards/cancel',
  'cancel',
  'Release only an unbound or definitively unpaid quote',
  { ...purchase, quoteId: id },
  { quoteId: id, state: one('cancelled') },
)
operation(
  'post',
  '/rewards/confirm',
  'confirm',
  'Report a charge for independent verification',
  { ...event, paymentRef: id, currency: ngn, chargedMinor: amount },
  ack,
  true,
)
operation(
  'post',
  '/settlements/confirm',
  'settle',
  'Report one traceable batch line or its reversal',
  {
    ...event,
    batchRef: id,
    lineRef: id,
    holdRef: id,
    currency: ngn,
    amountMinor: amount,
    action: one('allocate', 'reverse'),
  },
  ack,
  true,
)
operation(
  'post',
  '/rewards/fulfilment',
  'fulfil',
  'Report the service or delivery outcome',
  { ...event, action: one('fulfilled', 'cancelled'), effectiveAt: time },
  ack,
  true,
)
operation(
  'post',
  '/rewards/reverse',
  'reverse',
  'Report an adjustment without issuing a refund',
  {
    ...event,
    paymentRef: id,
    adjustmentRef: id,
    kind: one('refund', 'cancellation', 'dispute'),
    currency: ngn,
    amountMinor: amount,
    eligibleAdjustmentMinor: number(),
    status: one('pending', 'processed', 'failed', 'won', 'lost'),
  },
  ack,
  true,
)
operation(
  'get',
  '/attempts/{attemptRef}',
  'attempt',
  'Resolve a lost commitment before proceeding',
  { ...purchase, attemptRef: id },
  { ...attempt, state: one('committed', 'processing', 'paid', 'failed', 'review') },
)
operation(
  'get',
  '/rewards/{rewardId}',
  'reward',
  'Read the original allocation and current reward outcome',
  { ...connection, rewardId: id },
  {
    ...purchase,
    rewardId: id,
    currency: ngn,
    ...costs,
    remainingRewardMinor: number(),
    state: one(
      'reserved',
      'committed',
      'pending',
      'available',
      'processing',
      'paid',
      'reversed',
      'review',
      'cancelled',
      'expired',
    ),
  },
)

export const spec = {
  openapi: '3.1.0',
  info: {
    title: 'Awoof provider sandbox',
    version: '0.1.0',
    description: 'Private design preview. No mounted endpoints. All amounts are integer minor units.',
  },
  servers: [{ url: 'https://provider.invalid/api/provider/v1' }],
  components: {
    securitySchemes: {
      provider: {
        type: 'http',
        scheme: 'bearer',
        description: 'Server-only provider credential scoped to connection and environment.',
      },
      eventSignature: {
        type: 'apiKey',
        in: 'header',
        name: 'Provider-Signature',
        description: 'Authenticated event envelope under the registered provider signing policy.',
      },
    },
  },
  paths,
}
if (import.meta.main) console.log(JSON.stringify(spec, null, 2))
