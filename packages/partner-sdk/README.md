# Awoof partner SDK (source preview)

Dependency-free, server-only Node 24 ESM client with TypeScript declarations. This source preview is included in the merchant starter archive; it is not published to npm and does not prove a deployed integration or provider partnership. Keep the extracted `packages/partner-sdk/` and `examples/merchant-integration/` folders together. No package installation is required.

```js
import { AwoofPartnerClient } from './packages/partner-sdk/index.js';
const awoof = new AwoofPartnerClient({
  apiOrigin: process.env.AWOOF_API_ORIGIN,
  webOrigin: process.env.AWOOF_WEB_ORIGIN,
  privateKey: process.env.AWOOF_PRIVATE_KEY,
});
```

Origins are bare HTTPS origins. HTTP is available only for explicitly allowed loopback simulation. Credentialed API requests never follow redirects and time out after 15 seconds; ambiguous timeouts are not automatically retried. `AwoofApiError` exposes the HTTP status and response body for controlled server-side reconciliation. Never log keys, assertion codes, nonce values or full callback URLs.

## Verification only for your own offer

Use this path when your app funds and applies its own offer, including a delivery promotion, ticket or subscription. Obtain an approved student handoff, merchant ID, allowed origin, private key and institution coverage from Awoof first. There is no general self-service verification URL. The local product simulator below does not implement this handoff.

1. On your server create a fresh attempt and persist it with the signed-in customer, cart or booking version, vendor ID, institution policy and short expiry. Require a same-browser secure session cookie on return. Use a random state per attempt and the exact purpose below.

```js
import { randomBytes, randomUUID } from 'node:crypto';
const attempt = {
  campaignId: randomBytes(16).toString('hex'),
  state: randomBytes(32).toString('hex'),
  idempotencyKey: randomUUID(),
  purpose: 'student-discount'
};
const location = awoof.buildEnrollmentUrl({
  vendorId: process.env.AWOOF_VENDOR_ID,
  campaignId: attempt.campaignId, state: attempt.state
});
// Persist the attempt before redirecting the browser to location.
```

2. Awoof handles sign-in and consent. Serve a minimal callback at your registered HTTPS origin under /awoof/verification with no analytics or third-party scripts. Read the fragment once, remove it immediately and POST to your own server using your usual CSRF protection.

```js
const fields = new URLSearchParams(window.location.hash.slice(1));
history.replaceState(null, '', '/awoof/verification');
const response = await fetch('/student-discount/complete', {
  method: 'POST', credentials: 'same-origin',
  headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
  body: JSON.stringify({ state: fields.get('state'), code: fields.get('code'), result: fields.get('result') })
});
```

Validate the state against the active session and stored attempt. Reject expired, missing, cross-account or mismatched attempts. Treat result=cancelled as a stop and invalidate that attempt. Otherwise require a code and no result. No browser value grants eligibility. Never log the fragment, state, code or callback body. A missing receipt can also mean cancellation or an outage. Never label the shopper ineligible on that basis.

3. Exchange the single-use code on your server within two minutes. Keep it out of logs. Use the client configured above.

```js
const receipt = await awoof.verifyEnrollment({
  code, campaignId: attempt.campaignId,
  idempotencyKey: attempt.idempotencyKey, purpose: attempt.purpose
});
```

4. Enforce your institution policy against institutionId. Atomically lock the attempt and cart, check the unchanged version and campaign limits for merchantSubject, and store a unique receiptId with the price change. For a 10% food offer, subtract Math.floor(eligibleFoodKobo / 10) from the total. With 500000 kobo of food and 60000 of delivery the resulting total is 510000. Your server controls the discount. No Awoof product, voucher, payment or transaction report is involved.
5. On a timeout retry only the identical exchange. A committed retry returns the original receipt, so never use it for a new purchase. For a changed booking or renewal obtain fresh evidence. If verification fails, offer a new attempt or ask before proceeding at regular price. Distinguish an outage from an ineligible result.

## Hosted product checkout

1. Generate a random browser nonce on your server and set a host-only `Secure; HttpOnly; SameSite=Lax; Path=/` cookie. Persist a unique checkout, nonce hash, product, agreed price and stable exchange idempotency key. The reference omits `Secure` only in its explicitly synthetic loopback mode.
2. `createClaimSession({ productId, merchantCheckoutId, browserNonce, origin })` sends the nonce's SHA-256 hex hash to `/api/merchant-verification/claim-sessions`. Persist the returned session and reuse the same checkout/nonce for an exact creation retry.
3. Navigate to `buildHostedClaimUrl(productId, claimSessionId)`: `/marketplace/{productId}?claimSession={claimSessionId}`. Awoof handles real student login, enrollment evidence and disclosure. The merchant never receives a student JWT.
4. Receive the fixed callback `/awoof/student-claim?assertion={code}`. Resolve the checkout using the merchant's own nonce cookie, not untrusted query checkout/product/campaign fields. Call `exchangeClaim({ code, merchantCheckoutId, browserNonce, idempotencyKey })`; the SDK sets `campaignId` equal to `merchantCheckoutId`. Persist the receipt. Product-bound receipts must have a benefit authorization; generic verification does not authorize checkout pricing.
5. Check receipt `quote.productId`, `quote.currency` (NGN) and `quote.amountKobo` against the saved order before starting or resuming payment. Stop on missing or mismatched values. Before starting or resuming payment, also require a valid future `benefitValidUntil`. The SDK leaves this check to your server. If the deadline is missing, invalid or expired, stop. Reconcile any existing payment by its original reference before considering a new checkout. Hosted authorization lasts at most 15 minutes from exchange, capped by enrollment expiry. Your backend applies its agreed product price and confirms the payment. `reportTransaction({ benefitAuthorizationId, paymentReference, amount, productId, paymentGateway })` reports exactly one discounted transaction. `amount` is integer NGN kobo. Reuse the same fields on retry; this report has no extra client idempotency key.

Do not reuse redeemed checkout IDs. `benefitValidUntil` is the short product authorization deadline; `validUntil` is enrollment evidence expiry and must not substitute for it. Historical receipts may omit the benefit deadline. Do not replace an expired authorization after accepting payment; preserve it for reconciliation. An exact committed retry returns historical settlement, not renewed eligibility.

Payment models:

| Gateway | Meaning |
| --- | --- |
| `paystack` | Existing Awoof-account collection; Awoof verifies that account's reference. An independently collected merchant Paystack payment does not belong to this mode. |
| `paystack_merchant` | Independent merchant collection; Awoof backend needs its separately configured merchant secret mapping and verifies exact amount, NGN and merchant/product/authorization metadata. |
| `other` | Merchant-attested payment reporting; Awoof does not independently verify an arbitrary PSP payment. The merchant must confirm payment before reporting. |

`merchantPaystackMetadata({ vendorId, productId, benefitAuthorizationId })` returns exactly `awoofVendorId`, `awoofProductId` and `awoofBenefitAuthorizationId`. Use these during server-side independent merchant test-payment initialization. `verifyPaystackWebhook(rawBody, signature, merchantSecret)` validates the exact raw bytes with HMAC SHA-512. This helper does not confirm payment status, amount or binding; independently requery the PSP and compare trusted checkout fields before reporting.

`index.d.ts` defines separate enrollment, offer, redemption, authenticated payment-event, Google entitlement and Verve cashback request contracts. `partnerCapabilities()` returns all capabilities as `unconfigured`. `invokeConfiguredAdapter()` refuses execution without configured status and a contract reference. This is a fail-closed wiring boundary, not a contract-review or provider-approval engine. A trusted application must only install reviewed adapters; arbitrary callers must never supply adapters. Google account identity, a listed offer, card support or a provider name cannot configure one. There are no fabricated Google/Verve APIs or active reward flows.

Run checks from the starter/repository root:

```sh
npm --prefix packages/partner-sdk test
npm --prefix examples/merchant-integration test
```

See [the runnable merchant reference](../../examples/merchant-integration/README.md) for a complete disposable walkthrough and real-backend prerequisites.
