import assert from 'node:assert/strict'
import { spec, profiles, unsupported } from './contract.mjs'
import { fixtures, offer } from './fixtures.mjs'

export function requestFor(id, input) {
  for (const [route, methods] of Object.entries(spec.paths)) {
    for (const [method, op] of Object.entries(methods)) {
      if (op.operationId !== id) continue
      const req = {
        method: method.toUpperCase(),
        path: route,
        query: {},
        header: {},
        body: structuredClone(input),
      }
      for (const param of op.parameters) {
        if (param.in === 'header') {
          req.header[param.name] = 'demo_' + id
          continue
        }
        const value = req.body[param.name]
        if (param.in === 'path')
          req.path = req.path.replace('{' + param.name + '}', encodeURIComponent(value))
        else req.query[param.name] = value
        delete req.body[param.name]
      }
      if (method === 'get') delete req.body
      return req
    }
  }
  throw Error('Unknown operation')
}

// Provider-owned fixture balance. No application database, provider SDK or payout capability.
export function createSyntheticProvider({ enabled, profile, availableMinor }) {
  assert(enabled === true, 'Simulator disabled')
  assert(['reserve', 'prefund', 'travel'].includes(profile), 'Unsupported provider')
  assert(Number.isSafeInteger(availableMinor) && availableMinor >= 0)
  const holds = new Map()
  return {
    hold(quote) {
      const {
        quoteId,
        purchaseRef,
        fundingRequiredMinor: cost,
        cashbackMinor,
        commissionMinor,
        grossMinor,
      } = quote
      for (const [ref, prior] of holds) {
        if (
          prior.purchaseRef === purchaseRef ||
          prior.quoteId === quoteId ||
          prior.rewardId === quote.rewardId
        ) {
          assert.deepEqual(quote, prior)
          return { holdRef: ref, remainingMinor: availableMinor }
        }
      }
      assert(
        quote.state === 'reserved' && quote.currency === 'NGN' && quoteId && purchaseRef && quote.rewardId,
      )
      assert(
        [cost, cashbackMinor, commissionMinor, grossMinor].every((n) => Number.isSafeInteger(n) && n >= 0),
      )
      assert(cashbackMinor > 0 && cost === cashbackMinor + commissionMinor && cost <= grossMinor)
      assert(cost <= availableMinor, 'Insufficient campaign capacity')
      const holdRef = holds.size === 0 ? 'hold_demo' : 'hold_demo_' + holds.size
      holds.set(holdRef, structuredClone(quote))
      availableMinor -= cost
      return { holdRef, remainingMinor: availableMinor }
    },
    compare(holdRef, processorMinor, otherMinor) {
      const saved = holds.get(holdRef)
      assert(saved && [processorMinor, otherMinor].every((n) => Number.isSafeInteger(n) && n >= 0))
      const ordinaryMerchantMinor = saved.grossMinor - processorMinor - otherMinor
      const rewardMerchantMinor = ordinaryMerchantMinor - saved.fundingRequiredMinor
      assert(rewardMerchantMinor >= 0, 'Sponsor share insufficient')
      return {
        ordinaryMerchantMinor,
        rewardMerchantMinor,
        fundingMinor: saved.fundingRequiredMinor,
        evidence: 'simulated',
        payoutAllowed: false,
      }
    },
  }
}

// Strict, fixed-clock contract rehearsal only. Accept no network destinations or real claims.
export async function simulate({ enabled, profile, send }) {
  assert(enabled === true, 'Simulator disabled')
  const policy = { ...offer, funding: profile === 'prefund' ? 'prefund' : 'reserve' }
  assert(
    Object.hasOwn(profiles, profile) && !unsupported(profiles[profile], policy).length,
    'Unsupported provider',
  )
  const provider = createSyntheticProvider({ enabled, profile, availableMinor: policy.budgetMinor })
  let hold, comparison
  const trace = []
  for (const id of ['activate', 'claim', 'exchange', 'quote', 'commit', 'confirm', 'reward']) {
    const { input, output } = fixtures[id]
    const request = requestFor(id, id === 'activate' ? { ...input, policy } : input)
    if (id === 'commit') request.body.holdRef = hold.holdRef
    const response = await send(id, request)
    assert.deepEqual(response, id === 'activate' ? { ...output, capabilities: profiles[profile] } : output)
    if (id === 'quote') hold = provider.hold(response)
    if (id === 'commit') comparison = provider.compare(hold.holdRef, 25000, 0)
    trace.push(id)
  }
  return { profile, evidence: 'simulated', state: 'pending', trace, comparison, payoutAllowed: false }
}

if (import.meta.main) {
  for (const profile of ['reserve', 'prefund']) {
    const send = async (id) =>
      id === 'activate' ? { ...fixtures[id].output, capabilities: profiles[profile] } : fixtures[id].output
    console.log(await simulate({ enabled: process.argv[2] === '--synthetic', profile, send }))
  }
}
