# Awoof provider sandbox · PR 1

Private contract rehearsal and separate Paystack Test experiment. No application endpoint, public SDK, live student verification, provider dashboard switch or payout is deployed by this package. The provider owns merchant permissions, funding and its internal allocations. Awoof receives only the purchase and reward information it needs.

## Offline run

From this directory, use Node 24.2.0 or later. No credentials are needed.

```sh
npm ci --ignore-scripts
npm test
node contract.mjs > openapi.json
npm run demo -- --synthetic
```

The generated OpenAPI 3.1 file targets a reserved invalid host under `/api/provider/v1`. The 15 request and response pairs are in [fixtures.mjs](fixtures.mjs). They are independent, fixed-clock examples. The tests validate fixtures against the contract, including required path, query and idempotency fields. The simulator uses injected in-process responses and its own disposable balance. It has no listening API or persistence. It stops at pending. Do not use its fixture IDs, nonce, dates or idempotency keys for an actual integration.

| Capability | Synthetic reserve | Synthetic prefund | Synthetic travel | Paystack Test probe |
|---|---|---|---|---|
| Delegated merchant and pre-payment claim | Fixture | Fixture | Fixture | Unavailable |
| Purchase and attempt linkage | Fixture | Fixture | Fixture | Test reference and metadata |
| Campaign funding | Hold | Allocated prefund | Hold | No guarantee |
| Eligible basis | Total | Total | Total or itemised | Order amount only |
| Fulfilment feed | No | No | Declared | No |
| Settlement, refund and dispute events | Contract | Contract | Contract | Unverified |
| Student payouts | Disabled | Disabled | Disabled | Disabled |

Only the reserve and prefund profiles participate in the scripted rehearsal. The travel profile is for capability negotiation. A missing capability blocks that offer. The collection provider need not operate the payout rail. To add a new provider, declare its evidenced capabilities and implement the transport and evidence mapping outside the rewards engine. Never infer authority over a submerchant from the ability to accept payments.

### Proposed server exchange

1. Activate a business and outlet under a provider mandate. Verify the liable sponsor, scope, acceptance and expiry before granting spend. Scope configuration updates by expected campaign version. Pause new offers independently of reconciliation.
2. Bind the hosted claim to an approved return origin, purpose, browser state and purchase. Only current enrolment plus consent can establish eligibility. Sign-in alone is insufficient. Exchange the one-use code on the provider server.
3. Quote the order revision in integer kobo. Use an item basis only with independent evidence. For the synthetic ₦10,000 order the reward is ₦500 and the fee is 20% of that reward, or ₦100. Secure the ₦600 cost before commit. Charge the original amount only after a valid commitment. The offline comparison assumes a ₦250 merchant-paid fee. The provider's actual fee bearer may differ.
4. Require authenticated provider credentials per environment and connection. Mutations need a stable idempotency key per operation and intent. On lost responses, retry identical data with the same key or recover by purchase and attempt. Conflicting payloads fail. Do not initiate another payment on uncertainty.
5. Sign payment, settlement, fulfilment and adjustment notifications under an agreed provider profile. Bind each source event to a known attempt and original economic effect. HTTP 202 means accepted for processing. Read current state separately. Reconcile independently before release. No event handler, authenticated server, durable journal or fulfilment logic is implemented in PR 1.

The draft error response carries a reason and retryability. Distinguish refusal and outages. Never substitute an ordinary charge silently. Subsequent work must enforce cross-field, time, authority, budget, replay and consent invariants transactionally. JSON schemas alone cannot enforce those rules.

## Optional Ogabassey Test feasibility run

Use an isolated shell with **test credentials only** on the same Mac as the browser. No production environment import, no webhook changes and no real bank data. Keep all operator input, attempt files and checkout links out of Git and logs. The CLI never runs from the application or CI.

- Set `AWOOF_PROVIDER_TEST=ogabassey-test` and inject `OGABASSEY_PAYSTACK_TEST_KEY` from the approved test environment. Use `OGABASSEY_QA_REFERENCE` for the known prior synthetic ₦812.19 charge in the private staging record. Its reference is deliberately outside this repository. Preflight reads back that exact test transaction, amount, currency and success or reversal state. The operator must use the trusted reference for the intended integration. Any mismatch stops the run.
- Run `node paystack-cli.mjs check`. It only counts exact active NGN test names Awoof and Awoof Digital Services. A match is a candidate, never permission to use it. Confirm the specific code with the owner. A zero count cannot rule out alternative names.
- Use an empty private directory for one run. Initialise **once**, open the printed hosted checkout locally and confirm the intended business and TEST label before selecting Paystack's synthetic Success option. The local return page listens only on 127.0.0.1 for up to 15 minutes and independently verifies the charge. If interrupted, use the saved file for read-only verification.

```sh
umask 077
run_dir=$(mktemp -d)
node paystack-cli.mjs baseline "$run_dir/baseline.attempt.json"
node paystack-cli.mjs verify "$run_dir/baseline.attempt.json"
```

- For a separate approved allocation test only, inject `APPROVED_AWOOF_TEST_SUBACCOUNT` for the same integration. Run `node paystack-cli.mjs split "$run_dir/split.attempt.json"`. Use the same file with `verify`. The probe checks active beneficiary, name, currency, code and test domain, then requests a flat 60,000 kobo split at initialisation. Never create or substitute a beneficiary automatically.
- The attempt file is created exclusively before initialisation. A timeout leaves it in place. Reconcile the existing reference with the operator if verification is unavailable. Do not replace the file, change its name or start a new charge to recover an uncertain one.
- Inspect the safe result. A verified payment requires a matching test reference, currency, successful status, binding metadata and exact original amount. Any customer surcharge must match the processor fee exactly. Allocation is observed only when the returned share matches the intended beneficiary and amount. A 6% default split also yields ₦600 on this order. Check `flatInstruction` separately. Only an explicit flat formula for the single approved beneficiary with a 60,000 kobo share counts as observed. A different formula is a mismatch even if the allocation matches. Missing evidence remains unverified. No payment report proves settlement, withdrawal or permission to distribute rewards.

Reference material · [Paystack test mode](https://support.paystack.com/en/articles/2129922), [transactions](https://paystack.com/docs/api/transaction/), [subaccounts](https://paystack.com/docs/api/subaccount/), [dynamic splits](https://paystack.com/docs/payments/multi-split-payments/).

## PostgreSQL reward lifecycle rehearsal

The standalone demo above ends at pending. To continue through reconciliation and a simulated transfer, install the backend dependencies and local PostgreSQL binaries, then run from the repository root as an unprivileged user:

```sh
cd apps/backend
node scripts/test-postgres.mjs --reward-lifecycle
```

This creates and removes a disposable loopback database. No provider keys are needed. [The fixture bridge](reward-postgres.mjs) passes reserve and prefund checkouts into the [internal ledger](../../apps/backend/src/services/rewards/ledger.ts). It assumes the synthetic mandate, enrolment decision, consent, quote and hold have already been approved. Never feed unverified notifications to this interface.

- Commit the terms once per merchant purchase. Use integer kobo, UTC epoch milliseconds, stable connection-scoped event and economic references, and monotonically increasing source versions. The test uses a sponsor-paid payout fee and a configurable wait from charge or fulfilment.
- Match a verified charge and independent funding evidence. A split alone cannot release cashback. Supply a complete scoped allocation statement with its control total to `batch`. A standalone allocation seals a one-line statement. Replay a multi-line statement in full. Use a new batch for additional funding and the original line identity for a reversal.
- Pending refunds and disputes recorded before the liquidity reservation commits freeze release. That commit authorizes dispatch, even if the rail has yet to receive the instruction. Later evidence enters reconciliation and cannot cancel the instruction. Final adjustments reprice the remaining eligible amount, applying the cap again. For a ₦10,000 order with ₦600 allocated and ₦4,000 returned, the ledger records ₦300 cashback, ₦60 commission and ₦240 sponsor credit. Late overpayments create a recovery balance. There is no automatic debit.
- The serial worker stops between orders on cancellation. A sweep failure reports the pool ID and retries after the configured interval. The worker reserves liquidity including fees before dispatch. Uncertain attempts use reference lookup only. A crash before sending may leave a reservation needing operator review. Failures and reversals assume the synthetic rail restores the full fee and principal. Call `reconcile` on a later reversal notification for a previously successful transfer. Inspect review states and unresolved IDs before any manual remediation.

Only the tests start the worker. Real statement ingestion, payout credentials, live refund initiation and automatic bank transfers remain outside this rehearsal.

### Optional historical replay

For a previously verified test transaction, supply only the following redacted summary as `AWOOF_TEST_REPLAY` to the disposable PostgreSQL command above. This fixed example also runs offline.

```json
{"domain":"test","currency":"NGN","gross":1000000,"surcharge":25381,"charged":1025381,"allocated":60000,"transfer":50000,"refunded":1025381,"status":"processed"}
```

The operator must independently match the test transaction, allocation, transfer and refund before reporting a provider-backed replay. Never pass keys, identifiers or raw responses. The rehearsal models a successful payout followed by a full refund, with a simulated settlement and zero simulated transfer fee. It expects a ₦500 recovery for review, zero commission and no second payout. It cannot confirm bank settlement or recover money.

## Settlement and transfer sandbox

The [statement adapter](settlement.mjs) accepts trusted, scoped records. Supply a verified payment ID, payment reference, sponsor amount, connection, purchase, attempt, hold and funding type to `reconcileFunding`. An empty result leaves the reward pending. The Paystack Test reader supports only an isolated single-payment NGN subaccount statement with matching net value. Pagination, ambiguous matches and mixed batches require manual reconciliation. Never use a charge or a split as proof of settlement. The generic importer accepts balanced multi-line statements with a stable timestamp.

The normal test suite stays offline. To opt in, inject AWOOF_TEST_KEY from a secret manager, AWOOF_TEST_SUBACCOUNT for the Awoof test beneficiary, AWOOF_TEST_RECIPIENT for the synthetic recipient and AWOOF_TEST_DIR for a private persistent directory outside Git. Use the same directory for the whole test. From apps/backend run `node scripts/test-postgres.mjs --paystack-test-dispatch` once. This submits one ₦500 Paystack Test transfer using simulated funding, an immediate wait and zero modelled fee. The checkout and late return are synthetic. This is separate from the original refunded order.

The exclusive `sandbox-transfer.json` file records the reference before submission. If setup failed before this file was created, confirm no run is active, the original directory is intact and no transfer was submitted. Only then correct the configuration and rerun the dispatch command in the same directory. If the file exists, preserve it even on failure and use lookup only. Run `node examples/provider-sandbox/sandbox-recover.mjs` from the repository root with the same configuration for lookup only. A missing response, OTP requirement or unknown status requires operator review. Never delete the file to retry. In a running rehearsal, call RewardLedger.recover with the bound rail to recheck durable instructions and list recovery cases. A recovery amount is an accounting exception for review. No student debit, resubmission or bank reversal is authorized. The disposable database is removed on exit.

See [settlements](https://paystack.com/docs/api/settlement/) and [transfer verification](https://paystack.com/docs/api/transfer/).

### Accumulate cashback in the NGN sandbox

The release sweep holds eligible cashback below 5,000 kobo (₦50). When the balance reaches that minimum it sends the full qualifying amount once. Use a stable, trusted, opaque `rewardAccount` from the account service. Orders must also share merchant, connection, pool, recipient, currency and transfer fee. A shared bank destination alone cannot combine rewards. Orders without an account can only pay individually. Refunds reduce the available balance. Each order retains its own allocation for recovery after payout. The sponsor pays one modelled fee per transfer.

For the threshold variant, use the same opt-in command with a fresh private directory and set `AWOOF_TEST_THRESHOLD` to a JSON array of two verified sandbox orders. Each entry contains `amount` in kobo (80000 then 20000), `reference` (awoof-qa- followed by 32 lowercase hexadecimal characters) and `merchantCheckoutId` (32 lowercase hexadecimal characters from payment metadata). Supply two distinct orders for one synthetic beneficiary. The harness rechecks both payments against Paystack Test, excludes payment fees, simulates funding and expects one ₦50 test transfer after ₦40 plus ₦10. Keep the directory and follow the same recovery steps above. This disposable exercise does not connect a live wallet or verify merchant settlement.

### Across participating merchants

The exception to merchant and connection isolation is an explicit shared payout network. Only the trusted commitment builder may supply `payoutNetwork` and the stable `rewardAccount`. Never take these from a browser or a merchant-supplied student ID. Each merchant must fund its own order before it counts. The same treasury pool, network, reward account, recipient, currency and fee must match. Without a network the original merchant and connection restrictions still apply. The shared treasury covers one transfer fee. Refunds and commission adjustments stay with the original purchase.

To exercise this with the threshold command above, set `AWOOF_TEST_CROSS_MERCHANT=1` and use two fresh test payments. Add a `merchant` field to both the order input and corresponding payment metadata, first `qa-electronics` and then `qa-travel`. The single-merchant exercise rejects labelled orders. The cross-merchant harness checks both labels, uses separate synthetic connections and asserts ₦40 and ₦10 allocations on one ₦50 transfer. Both charges use one Paystack Test business. Settlement is simulated. This test cannot establish funding across independent businesses or authorize a live shared treasury.

## Merchant feeds and worker operations

This is a private test integration. The API server does not start a payout process. Use a separate database with at least two connections and install rewardSchema from apps/backend/src/services/rewards/schema.ts once on an empty database. The disposable PostgreSQL suite does this automatically. Never point these tools at a shared commerce ledger. The worker uses a dedicated advisory lock connection plus a second connection for ledger transactions.

1. Create a funded test pool and register the approved merchant and provider connection in reward_test_connections. New connections default to disabled. After verifying approval, the dedicated test pool, merchant and connection, set enabled to true only for that exact test row and verify one row changed. Confirm release with the journal and receipt, since a healthy sweep can skip a disabled connection. Commit immutable order terms from the trusted campaign service. Never accept a shopper-supplied reward account, payout network, hold, recipient or eligibility decision.
2. Have each authenticated adapter supply a cumulative feed of charges, adjustments, fulfilments and settlement reversals, plus whole balanced allocation batches from allocationBatch. Call saveSnapshot with the actual observation time in Unix milliseconds. Keep previous events including corrections. An incomplete fetch must never refresh the timestamp. Keep loading adjustments for disabled merchants.
3. Run RewardWorker.run with an abort signal, a load callback reading readSnapshots for its pool, and a monitored heartbeat callback. A failed sweep, missing heartbeat or nonzero review or unresolved count needs operator investigation. No external alert recipient is configured here. Feeds expire after 120 seconds. The test inbox accepts up to 5,000 events and 1,000 statements per connection. Stop before those limits and design archival and retention before production.
4. Set the pool paused flag to true to stop new reservations across the pool, or set enabled to false for one connection. Neither cancels a reserved transfer. Reconcile by original reference only. Review late refunds, disputes and reversals against the corresponding order journal before enabling further payments. Never clear a reservation to force a retry.

Run node scripts/test-postgres.mjs --reward-lifecycle from apps/backend. The optional Paystack Test command above now exercises persisted snapshots and the same worker. Settlement remains simulated. Transfer status comes from Paystack Test. Only the threshold variants verify Paystack Test charges. The default order and charge are synthetic. The two merchant labels share a single test business. Live statements, live transfers, bank ownership checks and real merchant permissions are outside this test.

### Local worker rehearsal

Use a private, empty PostgreSQL database named awoof_test_rewards, role awoof_test, Unix socket ~/.local/share/awoof-stage/sock on port 55487 and a private password file at ~/.local/share/awoof-stage/password. Create a private rewards directory alongside the socket directory. From apps/backend, use NODE_ENV=test with node_modules/.bin/tsx and these scripts.

1. Run scripts/reward-stage.mjs init once on a fresh database. This enables two synthetic connections only.
2. Run scripts/reward-stage-check.mjs with the absolute path to a trusted Baci tools/awoof-sandbox/checkout-feed.mjs. This creates temporary checkout tables, simulates two paid orders and balanced settlements, exercises a pending then failed refund and repeats ingestion. Each run creates new synthetic orders.
3. Run scripts/reward-stage.mjs once or supervise scripts/reward-stage.mjs run under a single local service manager. Verify one new 5000-kobo stage_receipts row per pair, unchanged after restart. The rail can only write simulated receipts. Do not run both modes concurrently.
4. Monitor rewards/health.json independently. Alert on a missing heartbeat, age over 180 seconds, failed sweep or nonzero unresolved or review count. The Mac agent requires a logged-in, awake host. No always-on production service is installed by these scripts.

The local simulator is the source of truth for this database. Never use it to refresh a remote provider snapshot. For separate read-only Paystack Test checks, create checkoutSource with the approved test key, subaccount code, merchant alias, connection ID and locked merchantCheckoutId. Pass it as the checkoutFeed provider with gateway paystack. It checks the charge, refund history and single-payment settlement evidence. No settlement means no available funding. A partial return with an ambiguous fee or basket allocation requires review. An incomplete result must stop automatic release. Live feeds and independent merchant business onboarding remain separate.
