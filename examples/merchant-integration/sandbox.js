// Ignore deployment environment settings. Both services and all data stay local.
import { createMerchant } from './server.js';
import { createSimulator, SYNTHETIC_PURPOSE } from './simulator.js';

const simulator = createSimulator({ dbPath: './.local/sandbox-simulator.sqlite' });
const merchant = createMerchant({
  origin: 'http://127.0.0.1:4100',
  apiOrigin: 'http://localhost:4200',
  webOrigin: 'http://localhost:4200',
  productId: '11111111-1111-4111-8111-111111111111',
  vendorId: '22222222-2222-4222-8222-222222222222',
  privateKey: 'awoof_synthetic_local_only',
  amountKobo: 80000,
  expectedPurpose: SYNTHETIC_PURPOSE,
  synthetic: true,
  dbPath: './.local/sandbox-merchant.sqlite',
});
simulator.server.listen(4200, '127.0.0.1', () => {
  merchant.server.listen(4100, '127.0.0.1', () => {
    console.log('Open http://127.0.0.1:4100 — synthetic checkout only. Press Ctrl+C to stop both services.');
  });
});
