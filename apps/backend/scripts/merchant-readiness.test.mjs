import assert from 'node:assert/strict';
import test from 'node:test';
import { checkMerchant } from './merchant-readiness.mjs';

const vendor = '11111111-1111-4111-8111-111111111111';
const input = { vendor, product: '22222222-2222-4222-8222-222222222222', origin: 'https://shop.example.test', amount: '8000' };
test('report only configuration indicators, never expose credentials or accept live payment mode for tests', async () => {
  const client = { query: async (sql, values) => {
    assert.match(sql, /^SELECT/);
    assert.deepEqual(values, [vendor, input.product, input.origin, input.amount]);
    return { rows: [{ merchant: true, product: false }] };
  } };
  for (const domain of ['test', 'live']) {
    const result = await checkMerchant(client, input, { [vendor]: { domain, secret: 'sk_' + domain + '_fixture' } });
    assert.deepEqual(result, { merchant: true, product: false, testPaymentConfigured: domain === 'test' });
  }
  await assert.rejects(checkMerchant(client, { ...input, origin: 'http://shop.example.test' }, {}));
});
