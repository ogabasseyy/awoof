# Multi-industry benefits • engineering plan and decision

## Evidence reviewed 18 December 2026

- [SheerID](https://developer.sheerid.com/tutorials/offer-codes) separates verification from fulfilment, including no-code results. Merchants still have to enforce redemption on their own platforms.
- [UNiDAYS verification](https://corporate.myunidays.com/student-verification) and [in-store support](https://www.myunidays.com/US/en-US/support/partners/instore-redemption) show that verification and point-of-sale presentation are separate concerns.
- [StudentJara](https://studentjara.ng/) lists travel, food and education offers. Its [Chicken Republic listing](https://studentjara.ng/deal/87) shows a reference code. Public listings do not establish private APIs or live partnerships.
- [Student Beans and Home Chef](https://partner.studentbeans.com/wp-content/uploads/2020/06/Home-Chef-Case-Study.pdf) demonstrate checkout code delivery. [Emirates](https://www.emirates.com/us/english/special-offers/student-special-fares/) illustrates carrier-specific conditions and document checks.

## Decision

Keep existing hosted retail, stock and provider reconciliation unchanged. Avoid separate airline, hotel and restaurant tables. A verification result can support multiple delivery patterns, so use merchant-owned inventory and an approved offer per purpose, origin and vendor. Never interpret login, a student email or a profile as enrolment. A receipt alone never pays, issues tickets or authorises an arbitrary price.

1. Build a separate disabled synthetic preview using existing disclosure, assertion and exchange. Verify-only decisions are read-only. Register approved immutable offer versions internally. Bind a random merchant reference to the campaign before exchange.
2. Authorise fixed or capped percentage discounts on eligible NGN kobo only, one-use vouchers and bounded access. Preserve the merchant's gross total, exempt fees and quote deadline. No card, passenger, itinerary or phone data.
3. Persist reference and receipt uniqueness, serialise transitions, recheck current authority on use, allow cancellation and record merchant-reported full refunds. Treat retries as reads of current state. Never reissue value on a retry or refund.
4. Test synthetic routing, fare arithmetic, revoked authority, replay, expiry and concurrency against disposable PostgreSQL. Publish a separate preview contract and examples without modifying the retail starter.
5. Before any real integration, require an approved merchant agreement and data lifetimes, deletion workflow, purpose-specific disclosure review, authenticated checkout handoff, policy administration, redemption limits, reconciliation and operational support. Prove provider callbacks, late settlements, partial refunds and chargebacks before treating reports as payments. Test physical scanning and subscription renewal separately. Keep live activation closed until these checks pass.

## Success criteria

A simulated airline can quote an eligible fare without exposing a booking, a cashier can consume one voucher exactly once and a subscription can lose access on withdrawal. Concurrent requests never duplicate a benefit. A retailer continues using the existing product API. No new charge, settlement, membership or merchant availability claim.

## Local developer contract

Use only disposable fixtures. Production never mounts this route. Leave AWOOF_BENEFIT_PREVIEW unset outside an isolated test. No new flags are needed for retail. The public widget remains a distinct synthetic pilot. The downloadable retail SDK and retail OpenAPI deliberately exclude this prototype.

1. Apply migrations 090 and 091 in the disposable database. Provision an active synthetic vendor with an allowed HTTPS origin and reporting key, an enrolled test student and matching current disclosures. Set NODE_ENV to test and AWOOF_BENEFIT_PREVIEW to a comma-separated list of exact lowercase vendor-UUID:student-user-UUID pairs, without spaces. Destroy the database after the exercise.
2. In the development web server set NEXT_PUBLIC_BENEFIT_PREVIEW=true. Sign in as the synthetic vendor. Open Integration → Checkout origins → Benefit sandbox and create an offer for a registered origin and approved purpose. The purpose must match the student disclosure. Use the returned ID for the campaign. Replace a rule by disabling the old version and issuing a new ID. Do not reuse IDs. Changing a merchant category requires no code.
3. Generate a fresh opaque UUID reference on the merchant server per transaction. Keep it bound to the authenticated cart. Use the lowercase offer UUID, a colon and the reference as campaignId. Use the existing student assertions endpoint with no productId, then exchange the short-lived code server-side using that campaignId and a stable exchange idempotency key. Check the returned campaign, purpose and merchant subject against the expected session. Never use a student login token as a merchant credential.
4. POST JSON to /api/merchant-verification/preview/benefits using the server-only reporting key as Bearer. Send vendorId, offerId, reference, receiptId and action every time. Use synthetic UUIDs only. For discount authorization, also send `currency`, `grossKobo`, `eligibleKobo` and `quoteUntil`. For discount redemption and refund, also send `eventId` and `amountKobo`. Other fields are rejected.

| Operator policy | Sequence | Outcome |
| --- | --- | --- |
| `{"mode":"verify"}` | status | eligible while the same enrolment and consent remain current |
| `{"mode":"discount","bps":1500,"capKobo":2000000}` | authorize, redeem, optionally refund | 15% off eligible subtotal capped at ₦20,000, rounded down to whole kobo |
| `{"mode":"discount","fixedKobo":3000}` | authorize then redeem or cancel | ₦30 off, limited to eligible subtotal |
| `{"mode":"voucher"}` | authorize then redeem or cancel | One reservation per merchant subject per offer, including expired or cancelled reservations |
| `{"mode":"entitlement","days":7}` | authorize, status before each use, cancel | Active for at most seven days. A fresh decision is required for renewal |

For a discount add the following fields to authorize, with a future UTC quote deadline supplied by the merchant server.

```json
{"currency":"NGN","grossKobo":15000000,"eligibleKobo":12000000,"quoteUntil":"2030-01-01T12:00:00.000Z"}
```

Example response when enrolment lasts beyond the reservation and the quote is the limiting deadline

```json
{"success":true,"data":{"state":"authorized","applied":false,"expiresAt":"2030-01-01T12:00:00.000Z","payableKobo":13200000}}
```

Discount and voucher reservations last at most 15 minutes. Deadlines cannot extend evidence validity. Prices use integer kobo. Zero payable means no external charge. Exempt amounts come from the merchant. Awoof cannot validate underlying fares, travel restrictions or repricing. Cancel and requote using a new reference when the cart changes.

Use status for reconciliation. A retry returns current state. `applied` describes the requested action. Only fulfil when the request was `action === "redeem"`, the response has `state === "redeemed"` and `applied === true`, and the merchant ledger confirms the order has not already been fulfilled. A partial refund can also return `redeemed` and `applied: true`. Never fulfil on a refund. A lost response requires reconciling the merchant fulfilment ledger before delivery. Cancellation applies before redemption or to active access. Refund records a merchant-reported partial or full reversal of a redeemed discount and never transfers funds. Terminal history is available for reconciliation even after consent withdrawal and grants no current eligibility. Denied, expired, conflicting, missing or unavailable results must never grant new value. Never cache an access decision across requests.

### Validation and rollout

The cross-industry case in apps/backend/src/testing/postgres/product-claim.integration.ts creates its own fixtures, calls the HTTP route, checks untouched inventory and exercises all policies. From apps/backend run `node scripts/test-postgres.mjs --benefit-browser` with local PostgreSQL binaries, Chrome and both packages installed. This runs only product-claim tests and the benefit browser file. The connected scenario uses synthetic JWTs, an isolated API, real PostgreSQL, the [Node SDK](../packages/benefits-sdk/README.md) and two browser contexts. Login fixtures, origin configuration and provider events are simulated. The developer page test is in apps/web/tests/browser/public-partner.spec.ts. The scanner decodes an uploaded or captured image locally. Real camera hardware, booking, renewal billing and settlement providers have not been tested. For rollback unset the preview allowlist and restart the test backend. Discard the isolated test database. No production data migration backfill is needed.


### Additional API contract

All paths below are POST under /api/merchant-verification/preview. Responses use the existing success/data envelope. Dashboard routes require vendor JWTs and vendorId. The server checks the active vendor owner and synthetic allowlist. Use offers with origin, purpose and policy to create a version. Use list to retrieve configured offers, disable with offerId to retire one, and reconcile with reference to read merchant reports. The present route requires the student JWT, vendorId and reference. It replaces the previous token and expires within 60 seconds. Scan accepts vendorId and code. Only a newly redeemed response with applied true permits fulfilment.

For discount benefits, send eventId (stable UUID) and amountKobo with redeem and refund. Each event must have a unique ID per merchant. One payment must equal the approved amount. Report refunds individually without exceeding the paid balance. Status shows cumulative refundedKobo. Event conflicts or mismatches must stop automatic fulfilment. Entitlement cancellation and expiry permit a new enrolment check and a new reservation. They never debit a subscription.

### Data and approval checklist

Synthetic fixtures only. No real student, passenger, card or provider data. The scanner decodes the image in the browser and submits only the code and merchant ID. The database stores a digest and expiry, offer policy, assertion linkage, voucher subject, timestamps and report amounts and references. The controller must approve retention and deletion across these tables, existing evidence, receipts and backups before any real deployment. The disposable runner tears down the entire test database. This is not a production deletion policy.

Proposed disclosure for review only. “We use your current enrolment result to check this offer. Awoof records the reservation, redemption and merchant-reported refunds. If you show a voucher, the merchant scans a short-lived code to check whether it can be used.” Review the specific recipients, lawful basis, retention, rights and dispute process with counsel before publishing. Review QR transfer risk, proof of fulfilment, lost responses and staff permissions before field trials. Production also needs a dedicated merchant session handoff, live reconciliation and expiry operations. No real authorisation follows from these simulations.
