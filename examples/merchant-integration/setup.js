import { pathToFileURL } from 'node:url';
import { trustedBase } from '../../packages/partner-sdk/index.js';

// Configuration shape only. Never send a request or print a supplied value.
export function checkSetup(env) {
  const errors = [];
  for (const key of ['MERCHANT_ORIGIN', 'AWOOF_API_ORIGIN', 'AWOOF_WEB_ORIGIN']) {
    try { trustedBase(env[key]); } catch { errors.push(key); }
  }
  for (const key of ['AWOOF_PRODUCT_ID', 'AWOOF_VENDOR_ID']) {
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(env[key])) errors.push(key);
  }
  if (!/^awoof_[a-f0-9]{64}$/.test(env.AWOOF_PRIVATE_KEY)) errors.push('AWOOF_PRIVATE_KEY');
  if (env.AWOOF_EXPECTED_PURPOSE !== 'Student discount claim') errors.push('AWOOF_EXPECTED_PURPOSE');
  if (!/^[1-9]\d*$/.test(env.STUDENT_PRICE_KOBO) || !Number.isSafeInteger(Number(env.STUDENT_PRICE_KOBO))) errors.push('STUDENT_PRICE_KOBO');
  if (env.PAYMENT_GATEWAY === 'paystack_merchant') {
    if (!/^sk_test_\S+$/.test(env.MERCHANT_PAYSTACK_TEST_SECRET)) errors.push('MERCHANT_PAYSTACK_TEST_SECRET');
  } else if (['paystack', 'other'].includes(env.PAYMENT_GATEWAY)) {
    if (!(env.REFERENCE_REPORT_SECRET?.trim().length >= 32)) errors.push('REFERENCE_REPORT_SECRET');
  } else errors.push('PAYMENT_GATEWAY');
  return errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const errors = checkSetup(process.env);
  if (errors.length) {
    console.error('Missing or invalid settings:', errors.join(', '));
    process.exitCode = 1;
  } else console.log('Local settings passed. Merchant activation, enrollment, pricing and payment access still need connected tests.');
}
