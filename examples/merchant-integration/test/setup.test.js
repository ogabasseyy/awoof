import test from 'node:test';
import assert from 'node:assert/strict';
import { checkSetup } from '../setup.js';

const setup = {
  MERCHANT_ORIGIN: 'https://shop.example.test', AWOOF_WEB_ORIGIN: 'https://web.example.test',
  AWOOF_API_ORIGIN: 'https://api.example.test', AWOOF_PRIVATE_KEY: 'awoof_' + 'a'.repeat(64),
  AWOOF_PRODUCT_ID: '11111111-1111-4111-8111-111111111111', AWOOF_VENDOR_ID: '22222222-2222-4222-8222-222222222222',
  AWOOF_EXPECTED_PURPOSE: 'Student discount claim', STUDENT_PRICE_KOBO: '80000',
  PAYMENT_GATEWAY: 'paystack_merchant', MERCHANT_PAYSTACK_TEST_SECRET: 'sk_test_fixture',
};
test('connected setup validates each required field offline without leaking values', () => {
  assert.deepEqual(checkSetup(setup), []);
  for (const key of Object.keys(setup)) assert.ok(checkSetup({ ...setup, [key]: '' }).includes(key));
  const errors = checkSetup({ ...setup, AWOOF_PRIVATE_KEY: 'awoof_short', AWOOF_API_ORIGIN: 'https://api.example.test/api', MERCHANT_PAYSTACK_TEST_SECRET: 'sk_live_fixture', STUDENT_PRICE_KOBO: '80.5' });
  assert.deepEqual(errors.sort(), ['AWOOF_API_ORIGIN', 'AWOOF_PRIVATE_KEY', 'MERCHANT_PAYSTACK_TEST_SECRET', 'STUDENT_PRICE_KOBO']);
});
test('external reporting requires its own credential and explicit gateway', () => {
  for (const PAYMENT_GATEWAY of ['paystack', 'other']) {
    assert.deepEqual(checkSetup({ ...setup, PAYMENT_GATEWAY }), ['REFERENCE_REPORT_SECRET']);
    assert.deepEqual(checkSetup({ ...setup, PAYMENT_GATEWAY, REFERENCE_REPORT_SECRET: 'r'.repeat(32) }), []);
  }
});
