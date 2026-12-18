import test from 'node:test';
import assert from 'node:assert/strict';
import { benefitsClient } from './index.mjs';
import { randomUUID } from 'node:crypto';

test('merchant-hosted callback binds offer and checkout before issuing commands', async () => {
  const binding = { vendorId: randomUUID(), offerId: randomUUID(), reference: randomUUID() };
  const receiptId = randomUUID();
  const purpose = 'Free coffee';
  const campaignId = binding.offerId + ':' + binding.reference;
  const api = benefitsClient({ origin: 'https://api.example.test', privateKey: 'synthetic',
    fetch: async (url, options) => {
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers.Authorization, 'Bearer synthetic');
      const input = JSON.parse(options.body);
      if (url.endsWith('/exchange')) {
        assert.equal(input.campaignId, campaignId);
        return Response.json({ success: true, data: { receiptId, eligible: true, assuranceMethod: 'enrollment', campaignId, purpose } });
      }
      assert.deepEqual(input, { ...binding, receiptId, action: 'status' });
      return Response.json({ success: true, data: { state: 'eligible', applied: false, expiresAt: new Date(Date.now()+60000).toISOString() } });
    } });
  assert.equal(api.campaign(binding), campaignId);
  const input = { ...binding, purpose, code: 'fixture' };
  await assert.rejects(api.exchange({ ...input, purpose: 'different' }));
  const receipt = await api.exchange(input);
  assert.equal((await api.command(receipt, { action: 'status' })).state, 'eligible');
  assert.throws(() => benefitsClient({ origin: 'http://api.example.test', privateKey: 'x' }));
});
