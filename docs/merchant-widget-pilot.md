# Controlled merchant eligibility pilot and Ogabassey handoff

**Source status:** implemented in this branch; no deployment, live enrollment-source check, merchant activation, or checkout price change is implied. The hosted page remains unavailable unless both the web and backend processes have `AWOOF_WIDGET_PILOT_ENABLED=true` and the same `AWOOF_WIDGET_PILOT_VENDOR_IDS` list. Backend issuance additionally requires `AWOOF_WIDGET_PILOT_STUDENT_IDS`. Populate that list only with provisioned synthetic test accounts in an isolated sandbox. These flags are an access gate, not evidence of current enrollment. The existing eligibility and disclosure checks still run at issuance and exchange. Keep the flags unset in production.

## Browser contract

1. Register the merchant's exact HTTPS origin in active `widget_configs.allowed_origins` and its hostname in `allowed_domains`. The public widget key is used only for `POST /api/widget/domain-check` with `{domain, origin, apiKey}`. The API validates the exact origin and returns `vendorId`. The private reporting key never enters browser code.
2. From a merchant click handler, call `Awoof.init({apiKey, apiBaseUrl, webAppUrl})` once, then `Awoof.verify({campaignId, purpose})`. The latter opens a first-party Awoof popup. The campaign ID must be 1–100 characters; purpose 1–200. The merchant must display the same purpose and campaign in its own checkout before opening the popup.
3. The hosted page retrieves only the registered merchant display name and origin from `POST /api/widget/merchant-context`. It asks the student to sign in, reads `/api/verification/status`, displays the current eligibility result, confirms the caller is a pilot participant via `GET /api/widget/pilot-eligibility`, and only then obtains an explicit merchant/purpose disclosure via `POST /api/verification/disclosures`, passing `expectedUserId` for the account that checked the consent box so a mid-flight account switch fails the write with 403 instead of recording another account's consent. It then calls the allowlisted `POST /api/merchant-verification/pilot-assertions`. The eligibility precheck runs before any disclosure is recorded, so a non-pilot student on a shared link is refused without persisting consent. A stale or false eligibility status cannot mint a code: the backend rechecks current evidence and disclosure in the transaction.
4. Awoof sends `{type:'AWOOF_ELIGIBILITY_CODE',state,code,campaignId,purpose,expiresAt}` by `postMessage` to the exact registered merchant origin. The widget accepts it only from its popup at the configured Awoof origin with its 128-bit per-attempt state and the expected campaign and purpose; the purpose binding matters because the popup URL is student-editable. The exchange receipt returns the recorded purpose so the merchant server can compare it with its own intent — never trust the browser echo alone. `verify()` resolves `{code,campaignId,expiresAt}`. No student identity or receipt is sent through `postMessage`. The 43-character opaque code expires in at most two minutes and is not an eligibility result.

The popup requires a live `window.opener` relationship. The Awoof hosted response sets `Cross-Origin-Opener-Policy: unsafe-none`. With that response, the merchant checkout can leave COOP unset (the default `unsafe-none`) or use `same-origin-allow-popups` or `noopener-allow-popups`; `same-origin` severs this cross-origin opener and makes the pilot unavailable. If a merchant requires `same-origin`, do not activate the pilot for that checkout. Verify the effective headers and popup return in the actual sandbox deployment, since a CDN or reverse proxy can override application headers. The SDK rejects a disconnected popup, and the hosted page will not issue a code without an opener.

This first pilot uses a generic campaign assertion, with no `productId`, checkout nonce, or payment binding. It must remain synthetic-only. The separate protected product-claim session path in the backend is available for a later checkout-specific integration; do not infer that this widget flow grants a discount or authorizes a transaction.

## Merchant server exchange (Ogabassey task)

Create a same-origin checkout endpoint that accepts the code in a JSON body from the merchant browser. Require the merchant's authenticated checkout session, CSRF protection, a server-held expected campaign and purpose, and a unique checkout reference. Never put the code in a URL, analytics event, log, or persistent browser storage. The endpoint should make exactly this server-to-server request:

```http
POST /api/merchant-verification/exchange
Authorization: Bearer <private Awoof merchant reporting key>
Content-Type: application/json

{"code":"<43-character popup code>","campaignId":"<server-held campaign>","idempotencyKey":"<stable unique key for this checkout and code>"}
```

The response is `{success:true,data:{receiptId,merchantSubject,eligible:true,assuranceMethod,institutionId,verifiedAt,validUntil,campaignId,purpose}}`. Store the receipt against the same checkout. Check the returned campaign, purpose, and expiry against the merchant's own intent — the browser handoff is student-editable, so only the server-held receipt binding proves which consent wording was granted; treat this pilot result as test-only even if `eligible` is true. The merchant applies and owns any price rule. For future live discounts, require an approved current-enrollment source and `assuranceMethod:'enrollment'` under a reviewed policy before pricing. A successful exchange applies no discount or payment in Awoof.

The first exchange atomically consumes the code. Retry a network-uncertain exchange with the **same** code, campaign and idempotency key to receive the immutable committed receipt. Another key or campaign can conflict. Handle 400/401/403/409/422/429/500 as checkout failures without silently granting a discount (400 is a semantic code, campaign, missing or unexpected claim-session proof, or product-availability failure; 409 includes expired or redeemed claim sessions and failed checkout ID or browser nonce binding; 422 is an invalid request shape or field validation failure on syntactically valid JSON; malformed JSON or an unexpected server error can return 500). Do not retry with a newly generated idempotency key. Keep the reporting key in server secrets. The API does not accept a public widget key or student JWT for exchange.

Do not expire a received code using the browser's clock. Student and merchant clocks may differ from the issuing server. Validate the code and expiry timestamp shape in the browser; let the server-side exchange enforce whether the code is still valid.

## Validation and activation gates

- Locally verify popup sign-in return, explicit consent, current status, exchange, cross-origin rejection, expired/replayed code, a revoked/expired evidence path, clock skew, and opener preservation with the merchant's effective COOP response header using synthetic accounts. A browser build or domain-check alone does not prove this flow.
- Before any real merchant use, verify an operational current-enrollment authority, its expiry/revocation behavior, the configured institution policy, legal/data-sharing approvals, merchant acceptance, exact deployment flags, and Ogabassey's checkout/session/price controls. This branch does not activate any of these.
- Public `/developers` now describes the controlled synthetic-account widget contract and labels it unavailable for general installation; `/partner`, `/trust`, `/help`, privacy and vendor integration retain their live-availability boundaries. Keep the pilot label until a reviewed rollout. The pilot page itself is noindex, returns an unavailable notice by default, and links to the existing trust/privacy/help routes when enabled. Swagger `/api-docs` is mounted only in development, so `/developers` is the public guide rather than a link to a production Swagger route.

## Hosted checkout readiness before merchant handoff

Use the product-bound hosted redirect for checkout. The generic popup above remains a separate synthetic demonstration.

1. Run the packaged starter on Node 24 with `npm --prefix examples/merchant-integration run sandbox`. Exercise eligible, ineligible, expired and repeat refresh outcomes. This uses local simulated services only.
2. In an approved test environment confirm the vendor account is active, issue a merchant key through the existing private channel, register the exact checkout origin and confirm the return URL. Match the vendor ID under Checkout origins and the product ID under Manage deals to an active stocked product with an agreed student price. Arrange the merchant-specific Paystack test configuration separately.
3. From the repository root with backend dependencies installed and DATABASE_URL and PAYSTACK_MERCHANT_SECRET_KEYS supplied by the test environment, run the read-only check below. Keep secrets out of shell arguments and reports.

```sh
node apps/backend/scripts/merchant-readiness.mjs <vendor-uuid> <product-uuid> https://shop.example.test <price-in-kobo>
```

Replace angle-bracket placeholders first. Exit 0 means the configuration indicators passed, 1 means a missing prerequisite, and 2 means a check error. This cannot validate key possession, Paystack acceptance, institutional authority or network access. Run the starter's check-setup command separately with its connected environment.

4. Before activation, confirm the merchant agreement, disclosure, authorised current enrolment source and support owner. Check actual deployed developer downloads, dashboard IDs, links, keyboard access and mobile layout. Exercise a controlled test checkout including consent, denial, expiry, payment verification and duplicate reporting. School login alone cannot establish current enrolment.
5. Compare product ID, NGN currency and integer kobo before payment. Use benefitValidUntil for the payment deadline. A hosted reservation lasts at most 15 minutes and may end earlier. If a payment outcome is uncertain, reconcile the existing provider reference and Awoof order before retrying. Never start a second charge to recover a lost response.
6. For refunds, confirm the provider refund first. With the vendor's authenticated account read GET /api/vendors/orders/{id}, then record a confirmed refund via PUT /api/vendors/orders/{id}/status with status refunded. Read back after a lost response. Updating Awoof alone does not move funds. Assign late payments, unresolved refunds and discrepancies to the reconciliation owner before launch.

### Customer-paid Paystack fees and rollback

Deploy the fee-aware Awoof verifier before distributing the matching starter. With new checkouts paused, test a fee-inclusive payment in test mode and confirm the original quoted amount appears exactly once in Awoof. A webhook acknowledgement alone cannot confirm settlement.

Before rolling back either verifier, stop new payment initialization and reconcile outstanding references against the provider and Awoof. Keep both compatible verifiers available while references remain unresolved. If a version mismatch interrupts a paid checkout, restore the compatible versions and retry the identical report only while authorization and other first-settlement conditions still hold. Escalate expired or ambiguous payments for merchant reconciliation using the original reference. Never charge again or obtain a replacement authorization to settle an existing payment.
