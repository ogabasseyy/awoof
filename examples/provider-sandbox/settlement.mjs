import { createHash } from 'node:crypto'
import { candidate } from './paystack.mjs'

function requireMatch(condition) {
  if (!condition) throw Error('Unverified sandbox evidence')
}

// The caller supplies an authenticated statement and the local commitment index.
export async function ingest(ledger, statement, orders, occurredAt) {
  const batch = allocationBatch(statement, orders, occurredAt)
  return ledger.batch(batch.totalMinor, batch.lines)
}

export function allocationBatch(statement, orders, occurredAt) {
  const { connectionId, batchRef, totalMinor, currency, status, lines } = statement
  requireMatch(status === 'settled' && currency === 'NGN' && lines.length > 0 && lines.length <= 1000)
  const seen = new Set()
  const allocations = lines.map(({ paymentRef, lineRef, amountMinor }) => {
    const matches = orders.filter((o) => o.connectionId === connectionId && o.paymentRef === paymentRef)
    requireMatch(
      matches.length === 1 && !seen.has(lineRef) && Number.isSafeInteger(amountMinor) && amountMinor > 0,
    )
    seen.add(lineRef)
    const { purchaseRef, attemptRef, holdRef, funding } = matches[0]
    const eventId = createHash('sha256')
      .update(JSON.stringify(['allocation', batchRef, lineRef]))
      .digest('hex')
    return {
      type: 'settlement',
      action: 'allocate',
      connectionId,
      purchaseRef,
      attemptRef,
      holdRef,
      funding,
      batchRef,
      lineRef,
      amountMinor,
      currency,
      occurredAt,
      sourceVersion: 1,
      eventId,
    }
  })
  requireMatch(
    Number.isSafeInteger(totalMinor) && allocations.reduce((sum, l) => sum + l.amountMinor, 0) === totalMinor,
  )
  return { totalMinor, lines: allocations }
}

// Support only isolated, single-payment test subaccount batches. Never infer funding from a split.
export function mapSettlement(batch, rows, expected) {
  requireMatch(
    batch.domain === 'test' &&
      batch.status === 'success' &&
      batch.currency === 'NGN' &&
      Number.isSafeInteger(batch.id) &&
      batch.effective_amount === expected.amountMinor &&
      rows.length === 1,
  )
  const [tx] = rows
  requireMatch(
    tx.domain === 'test' &&
      tx.status === 'success' &&
      tx.currency === 'NGN' &&
      tx.id === expected.id &&
      tx.reference === expected.paymentRef &&
      Number.isSafeInteger(tx.id),
  )
  return {
    occurredAt: Date.parse(batch.updatedAt),
    connectionId: expected.connectionId,
    batchRef: String(batch.id),
    currency: 'NGN',
    status: 'settled',
    totalMinor: batch.effective_amount,
    lines: [{ paymentRef: tx.reference, lineRef: String(tx.id), amountMinor: batch.effective_amount }],
  }
}

export function paystackTest({ key }) {
  requireMatch(/^sk_test_[a-zA-Z0-9]{20,100}$/.test(key))
  async function api(path, body) {
    const response = await fetch('https://api.paystack.co' + path, {
      method: body ? 'POST' : 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    })
    if (!response.ok) throw Error('Paystack test HTTP ' + response.status)
    const result = await response.json()
    requireMatch(result.status === true)
    return result
  }
  return {
    async verifyCheckout(order, merchant) {
      return (await this.payment(order, merchant)).fees
    },
    async payment({ amount, reference, merchantCheckoutId, merchant }, expectedMerchant) {
      requireMatch(merchant === expectedMerchant)
      requireMatch(/^awoof-qa-[a-f0-9]{32}$/.test(reference) && /^[a-f0-9]{32}$/.test(merchantCheckoutId))
      const { data: p } = await api('/transaction/verify/' + reference)
      requireMatch(
        p.status === 'success' &&
          p.domain === 'test' &&
          p.currency === 'NGN' &&
          p.reference === reference &&
          p.metadata?.merchantCheckoutId === merchantCheckoutId &&
          p.metadata?.merchant === merchant &&
          Number.isSafeInteger(amount) &&
          amount > 0 &&
          Number.isSafeInteger(p.fees) &&
          p.fees >= 0 &&
          p.requested_amount === amount &&
          p.amount === amount + p.fees,
      )
      return { fees: p.fees, id: p.id, occurredAt: Date.parse(p.paid_at), chargedMinor: p.amount }
    },
    async refunds(id, order) {
      requireMatch(Number.isSafeInteger(id) && id > 0)
      const list = await api('/refund?transaction=' + id + '&perPage=100')
      // A short first page is complete when Paystack omits metadata.
      // A full page without a control total must be reconciled separately.
      requireMatch(Array.isArray(list.data) && (list.meta === undefined
        ? list.data.length < 100 : list.meta?.total === list.data.length))
      const seen = new Set()
      return list.data.map((r) => {
        // Mixed baskets and fees require explicit refund allocation for partial returns.
        const full = r.amount === order.grossMinor + order.surchargeMinor
        const occurredAt = Date.parse(r.updatedAt ?? r.updated_at)
        requireMatch(
          r.domain === 'test' &&
            r.transaction === id &&
            r.currency === 'NGN' &&
            Number.isSafeInteger(r.id) &&
            r.id > 0 &&
            !seen.has(r.id) &&
            !r.dispute &&
            Number.isSafeInteger(r.amount) &&
            r.amount > 0 &&
            (full ||
              (order.eligibleMinor === order.grossMinor &&
                !order.surchargeMinor &&
                r.amount <= order.grossMinor)) &&
            ['pending', 'processing', 'needs-attention', 'processed', 'failed'].includes(r.status) &&
            Number.isSafeInteger(occurredAt) &&
            occurredAt > 0,
        )
        seen.add(r.id)
        const { connectionId, purchaseRef, attemptRef, paymentRef } = order
        return {
          type: 'adjustment',
          kind: 'refund',
          currency: 'NGN',
          connectionId,
          purchaseRef,
          attemptRef,
          paymentRef,
          adjustmentRef: String(r.id),
          sourceVersion: occurredAt,
          occurredAt,
          eventId: createHash('sha256')
            .update(JSON.stringify(['refund', connectionId, r.id, occurredAt]))
            .digest('hex'),
          amountMinor: r.amount,
          eligibleAdjustmentMinor: full ? order.eligibleMinor : r.amount,
          status: ['processed', 'failed'].includes(r.status) ? r.status : 'pending',
        }
      })
    },
    async statements(code, expected) {
      requireMatch(/^ACCT_[a-zA-Z0-9]+$/.test(code))
      const { data: sub } = await api('/subaccount/' + code)
      requireMatch(candidate(sub) && sub.subaccount_code === code && Number.isSafeInteger(sub.id))
      const list = await api('/settlement?subaccount=' + sub.id + '&perPage=100')
      requireMatch(Array.isArray(list.data) && list.meta?.total === list.data.length)
      const matches = []
      for (const batch of list.data) {
        requireMatch(Number.isSafeInteger(batch.id))
        if (batch.status !== 'success') continue
        const rows = await api('/settlement/' + batch.id + '/transactions?perPage=100')
        requireMatch(rows.meta?.total === rows.data.length)
        if (rows.data.some((t) => t.reference === expected.paymentRef))
          matches.push(mapSettlement(batch, rows.data, expected))
      }
      requireMatch(matches.length <= 1)
      return matches
    },
    async rail(pool, recipient, claimOnce, expectedAmount = 50000) {
      requireMatch(expectedAmount === 50000 || expectedAmount === 5000)
      requireMatch(/^RCP_[a-zA-Z0-9]+$/.test(recipient))
      const { data: r } = await api('/transferrecipient/' + recipient)
      requireMatch(
        r.domain === 'test' &&
          r.active &&
          r.recipient_code === recipient &&
          r.currency === 'NGN' &&
          r.details.bank_code === '057' &&
          r.details.account_number === '1000000001',
      )
      function check(i) {
        requireMatch(
          i.pool === pool &&
            i.amount === expectedAmount &&
            i.fee === 0 &&
            i.currency === 'NGN' &&
            i.recipient === recipient &&
            /^[a-f0-9-]{36}$/.test(i.reference),
        )
      }
      return {
        mode: 'sandbox',
        pool,
        async send(i) {
          check(i)
          await claimOnce(i.reference)
          await api('/transfer', {
            source: 'balance',
            amount: i.amount,
            currency: i.currency,
            recipient,
            reference: i.reference,
            reason: 'Awoof sandbox lifecycle only',
          })
        },
        async lookup(i) {
          check(i)
          const { data: v } = await api('/transfer/verify/' + i.reference)
          requireMatch(
            v.domain === 'test' &&
              v.reference === i.reference &&
              v.amount === i.amount &&
              v.currency === i.currency &&
              v.recipient.recipient_code === recipient,
          )
          return {
            ...i,
            status: ['success', 'failed', 'reversed'].includes(v.status) ? v.status : 'processing',
          }
        },
      }
    },
  }
}

// Pass an adapter-verified payment binding, including the exact beneficiary amount.
export async function reconcileFunding(ledger, source, beneficiary, binding) {
  const statements = await source.statements(beneficiary, binding)
  if (!statements.length) return false
  requireMatch(statements.length === 1)
  const [statement] = statements
  requireMatch(
    Number.isSafeInteger(statement.occurredAt) &&
      statement.occurredAt > 0 &&
      statement.totalMinor === binding.amountMinor &&
      statement.lines.length === 1,
  )
  await ingest(ledger, statement, [binding], statement.occurredAt)
  return true
}

// Read-only bridge for previously captured sandbox orders. Never synthesize a missing statement.
export function checkoutSource({ key, code, merchant, connectionId, merchantCheckoutId }) {
  const source = paystackTest({ key })
  return async (order) => {
    requireMatch(
      order.mode === 'test' &&
        order.gateway === 'paystack' &&
        order.connectionId === connectionId &&
        order.merchant === merchant &&
        ['qa-electronics', 'qa-travel'].includes(merchant),
    )
    const payment = await source.payment(
      { amount: order.grossMinor, reference: order.paymentRef, merchantCheckoutId, merchant },
      merchant,
    )
    requireMatch(
      payment.fees === order.surchargeMinor &&
        Number.isSafeInteger(payment.occurredAt) &&
        payment.occurredAt > 0 &&
        Number.isSafeInteger(payment.id) &&
        payment.id > 0,
    )
    const adjustments = await source.refunds(payment.id, order)
    const statements = await source.statements(code, {
      ...order,
      id: payment.id,
      amountMinor: order.fundingRequiredMinor,
    })
    return {
      adjustments,
      statements,
      receipt: {
        mode: 'test',
        status: 'success',
        currency: 'NGN',
        connectionId,
        paymentRef: order.paymentRef,
        chargedMinor: payment.chargedMinor,
        occurredAt: payment.occurredAt,
      },
    }
  }
}
