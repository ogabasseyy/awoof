// Feasibility only. No payout, refund, subaccount creation or webhook configuration.
import assert from 'node:assert/strict'

const gross = 1_000_000
const allocation = 60_000
const pilot = 'awoof-provider-v1'
const validCode = (value) => typeof value === 'string' && /^ACCT_[A-Za-z0-9]{6,50}$/.test(value)

function matchesBusiness(row) {
  return (
    row?.currency === 'NGN' &&
    [true, 1].includes(row.active) &&
    typeof row.business_name === 'string' &&
    validCode(row.subaccount_code) &&
    /^awoof( digital services)?$/i.test(row.business_name?.trim() ?? '')
  )
}

export function candidate(row) {
  return matchesBusiness(row) && row.domain === 'test'
}

function checkAttempt({ reference, run, code }) {
  assert(typeof reference === 'string' && /^awoof-qa-[a-f0-9]{32}$/.test(reference), 'Invalid QA reference')
  assert(
    (run === 'baseline' && code === undefined) || (run === 'split' && validCode(code)),
    'Invalid test variant',
  )
}

// At ₦10,000 a default 6% split also produces ₦600. Check the instruction separately.
function flatInstruction(formula, code) {
  if (!formula?.type) return 'unverified'
  if (formula.type !== 'flat') return 'mismatch'
  const rows = formula.subaccounts
  if (!Array.isArray(rows) || !rows.length) return 'unverified'
  if (rows.length !== 1) return 'mismatch'
  const row = rows[0]
  if (!row?.subaccount_code || row.share == null) return 'unverified'
  return row.subaccount_code === code && row.share === allocation ? 'observed' : 'mismatch'
}

export function evaluate(attempt, data) {
  checkAttempt(attempt)
  const { reference, run, code } = attempt
  assert(
    data?.domain === 'test' && data.reference === reference && data.currency === 'NGN',
    'Unexpected payment scope',
  )
  const result = {
    run,
    payment: 'unverified',
    allocation: 'unverified',
    flatInstruction: run === 'split' ? 'unverified' : 'not_requested',
    settlement: 'unverified',
    payoutAllowed: false,
  }
  if (data.status !== 'success') return result
  assert(data.metadata?.pilot === pilot && data.metadata.run === run, 'Missing test binding')
  const requested = data.requested_amount === undefined ? data.amount : data.requested_amount
  const fee = data.fees
  assert(
    requested === gross &&
      Number.isSafeInteger(data.amount) &&
      (data.amount === gross || (Number.isSafeInteger(fee) && fee > 0 && data.amount - gross === fee)),
    'Unexplained charge amount',
  )
  result.payment = 'verified'
  result.grossMinor = gross
  result.chargedMinor = data.amount
  const rows = data.split?.shares?.subaccounts
  const formula = data.split?.formula
  if (run === 'split') result.flatInstruction = flatInstruction(formula, code)
  if (run === 'baseline') {
    result.allocation =
      rows?.length ||
      data.subaccount?.subaccount_code ||
      data.split?.split_code ||
      formula?.type ||
      formula?.subaccounts?.length
        ? 'mismatch'
        : 'not_requested'
  } else if (Array.isArray(rows) && rows.length) {
    result.allocation =
      rows.length === 1 && rows[0]?.subaccount_code === code && rows[0].amount === allocation
        ? 'observed'
        : 'mismatch'
  }
  return result
}

export async function createProbe({ key, prior, enabled, request = fetch }) {
  assert(
    enabled === true && typeof key === 'string' && /^sk_test_[a-zA-Z0-9]{20,100}$/.test(key),
    'Explicit test mode and a Paystack test key are required',
  )
  assert(
    typeof prior === 'string' && /^[a-zA-Z0-9.=-]{8,100}$/.test(prior) && !/^\.+$/.test(prior),
    'Bad QA anchor',
  )
  async function call(path, body) {
    const response = await request('https://api.paystack.co' + path, {
      method: body ? 'POST' : 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    })
    if (!response.ok) throw Error('Paystack HTTP ' + response.status)
    const envelope = await response.json()
    assert(envelope?.status === true && envelope.data, 'Provider response unavailable')
    return envelope
  }

  // An operator-supplied known transaction from this test integration, read only.
  const verify = (reference) => call('/transaction/verify/' + encodeURIComponent(reference))
  const { data } = await verify(prior)
  assert(
    data.domain === 'test' &&
      data.reference === prior &&
      data.amount === 81219 &&
      data.currency === 'NGN' &&
      ['success', 'reversed'].includes(data.status),
    'Ogabassey Test anchor did not match',
  )

  return {
    async candidates() {
      const codes = []
      for (let page = 1; page <= 20; page++) {
        const result = await call('/subaccount?perPage=100&page=' + page)
        assert(
          Array.isArray(result.data) && Number.isSafeInteger(result.meta?.pageCount),
          'Incomplete candidate data',
        )
        for (const row of result.data) {
          if (!matchesBusiness(row)) continue
          const code = row.subaccount_code
          const detail = row.domain === undefined ? (await call('/subaccount/' + code)).data : row
          if (candidate(detail) && detail.subaccount_code === code) codes.push(code)
        }
        if (page >= result.meta.pageCount) return codes
      }
      throw Error('Candidate list incomplete')
    },
    async initialize(attempt, callback_url) {
      checkAttempt(attempt)
      const { reference, run, code } = attempt
      assert(
        typeof callback_url === 'string' &&
          /^http:\/\/127\.0\.0\.1:\d{1,5}\/return\/[a-f0-9]{32}$/.test(callback_url),
        'Only the local return page is allowed',
      )
      const body = {
        callback_url,
        reference,
        amount: gross,
        currency: 'NGN',
        email: 'awoof-provider-test@example.com',
        metadata: { pilot, run },
        channels: ['card'],
      }
      if (run === 'split') {
        const { data: row } = await call('/subaccount/' + code)
        assert(candidate(row) && row.subaccount_code === code, 'Unconfirmed Awoof test beneficiary')
        body.split = {
          type: 'flat',
          bearer_type: 'account',
          subaccounts: [{ subaccount: code, share: allocation }],
        }
      }
      const { data: checkout } = await call('/transaction/initialize', body)
      assert(
        checkout.reference === reference &&
          typeof checkout.authorization_url === 'string' &&
          /^https:\/\/checkout\.paystack\.com\/[a-zA-Z0-9_-]+$/.test(checkout.authorization_url),
        'Unexpected checkout response',
      )
      return checkout.authorization_url
    },
    async verify(attempt) {
      checkAttempt(attempt)
      return evaluate(attempt, (await verify(attempt.reference)).data)
    },
  }
}
