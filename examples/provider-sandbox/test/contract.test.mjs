import test from 'node:test'
import assert from 'node:assert/strict'
import SwaggerParser from '@apidevtools/swagger-parser'
import Ajv from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import { spec, profiles, unsupported } from '../contract.mjs'
import { fixtures, offer } from '../fixtures.mjs'
import { simulate, requestFor, createSyntheticProvider } from '../simulator.mjs'

const ajv = addFormats(new Ajv({ strict: true }))
test('valid private OpenAPI, scoped operations and executable examples', async () => {
  await SwaggerParser.validate(structuredClone(spec))
  assert.deepEqual(spec.servers, [{ url: 'https://provider.invalid/api/provider/v1' }])
  const names = []
  for (const [route, path] of Object.entries(spec.paths)) {
    for (const [method, op] of Object.entries(path)) {
      const id = op.operationId
      names.push(id)
      const { input, output } = fixtures[id]
      const request = requestFor(id, input)
      assert.equal(request.method, method.toUpperCase())
      assert(!request.path.includes('{'))
      assert.equal(
        request.path,
        route.replace(/[{]([^}]+)[}]/g, (_, key) => encodeURIComponent(input[key])),
      )
      assert(op.security[0].provider)
      for (const param of op.parameters) {
        assert(param.required)
        assert(
          ajv.validate(param.schema, param.in === 'path' ? input[param.name] : request[param.in][param.name]),
          id + ' ' + param.name,
        )
      }
      if (method === 'post') {
        assert(request.header['Idempotency-Key'])
        const valid = ajv.compile(op.requestBody.content['application/json'].schema)
        assert(valid(request.body), id + ' ' + ajv.errorsText(valid.errors))
        assert(!valid({ ...request.body, bankAccount: 'private' }))
        assert(!valid({}))
      }
      const success = op.responses[202] ?? op.responses[200]
      assert(ajv.validate(success.content['application/json'].schema, output), id + ' ' + ajv.errorsText())
      assert(op.responses.default)
    }
  }
  assert.equal(names.length, 15)
  assert.deepEqual(names.sort(), Object.keys(fixtures).sort())
})
test('strict quote bounds and event scoping', () => {
  const valid = ajv.compile(spec.paths['/rewards/quote'].post.requestBody.content['application/json'].schema)
  for (const diff of [
    { grossMinor: 0 },
    { eligibleMinor: 0.1 },
    { currency: 'USD' },
    { grossMinor: 2 ** 53 },
    { decisionRef: '' },
  ])
    assert(!valid({ ...fixtures.quote.input, ...diff }))
  for (const path of [
    '/settlements/confirm',
    '/rewards/confirm',
    '/rewards/reverse',
    '/rewards/fulfilment',
  ]) {
    const op = spec.paths[path].post
    assert(op.security[0].provider && op.security[0].eventSignature)
    assert(op.requestBody.content['application/json'].schema.required.includes('eventId'))
  }
})
test('no provider assumed capable of funding or authoritative fulfilment', () => {
  assert.deepEqual(unsupported(profiles.reserve, offer), [])
  assert.deepEqual(unsupported(profiles.prefund, { ...offer, funding: 'prefund' }), [])
  assert(unsupported(profiles.prefund, offer).includes('reserve'))
  assert(unsupported(profiles.reserve, { ...offer, basis: 'itemised' }).includes('itemised'))
  assert(unsupported(profiles.reserve, { ...offer, release: 'fulfilment' }).includes('fulfilment'))
  assert(unsupported(profiles.paystackTest, offer).includes('reserve'))
  assert.throws(() => unsupported({}, offer))
})
test('test client skeleton uses only injected transport and fails closed', async () => {
  await assert.rejects(simulate({}), /disabled/i)
  for (const profile of ['reserve', 'prefund']) {
    const seen = []
    const result = await simulate({
      enabled: true,
      profile,
      send: async (id, req) => {
        seen.push(id)
        if (id === 'activate') assert.equal(req.body.policy.funding, profile)
        return id === 'activate'
          ? { ...fixtures[id].output, capabilities: profiles[profile] }
          : fixtures[id].output
      },
    })
    assert.deepEqual(seen, ['activate', 'claim', 'exchange', 'quote', 'commit', 'confirm', 'reward'])
    assert.equal(result.state, 'pending')
    assert.equal(result.evidence, 'simulated')
  }
  await assert.rejects(
    simulate({ enabled: true, profile: 'paystackTest', send: async () => assert.fail() }),
    /unsupported/i,
  )
  for (const [point, diff] of [
    ['exchange', { state: 'ineligible' }],
    ['quote', { fundingRequiredMinor: 1 }],
    ['commit', { attemptRef: 'wrong' }],
  ]) {
    const seen = []
    await assert.rejects(
      simulate({
        enabled: true,
        profile: 'reserve',
        send: async (id) => {
          seen.push(id)
          if (id === 'activate') return { ...fixtures[id].output, capabilities: profiles.reserve }
          return id === point ? { ...fixtures[id].output, ...diff } : fixtures[id].output
        },
      }),
    )
    assert.equal(seen.at(-1), point)
  }
})
test('synthetic provider reserves campaign cost once and preserves unrelated deductions', () => {
  const provider = createSyntheticProvider({ enabled: true, profile: 'reserve', availableMinor: 100000 })
  const q = fixtures.quote.output
  const first = provider.hold(q)
  assert.deepEqual(first, provider.hold({ ...q }))
  assert.throws(() => provider.hold({ ...q, commissionMinor: 9000 }))
  assert.throws(() => provider.hold({ ...q, quoteId: 'q2', rewardId: 'rw2', purchaseRef: 'p2' }), /capacity/i)
  const base = provider.compare(first.holdRef, 25000, 0)
  assert.equal(base.ordinaryMerchantMinor, 975000)
  assert.equal(base.rewardMerchantMinor, 915000)
  assert.equal(base.fundingMinor, 60000)
  const platform = provider.compare(first.holdRef, 25000, 30000)
  assert.equal(platform.ordinaryMerchantMinor, 945000)
  assert.equal(platform.rewardMerchantMinor, 885000)
  assert.throws(() => provider.compare(first.holdRef, 25000, 950000))
  assert.equal(base.evidence, 'simulated')
  assert.equal(base.payoutAllowed, false)
})
