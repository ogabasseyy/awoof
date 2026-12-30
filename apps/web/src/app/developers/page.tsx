import Link from 'next/link';
import PublicShell from '@/components/public/PublicShell';
import { ArrowLeft, Download, FileJson, ArrowUpRight } from 'lucide-react';
import { Command, Contents } from './GuideTools';
import styles from './guide.module.css';
import { buildPublicMetadata } from '@/lib/public-metadata';
import { publicPageMetadata } from '@/content/public/page-metadata';
import {
  developerExamples,
  developerGuideSections,
  developerIntro,
  developerPilotBrowserExample,
  developerPilotErrors,
  developerPilotExchangeExample,
  developerPilotReceiptFields,
  developerPilotSteps,
  developerSeparations,
  partnerConnections,
} from '@/content/public/partners';

export const metadata = buildPublicMetadata(publicPageMetadata['/developers']);

export default function DevelopersPage() {
  return (
    <PublicShell>
      <div className={styles.layout}>
        <Contents />
        <article className={styles.article}>
          <header>
            <Link href="/partner"><ArrowLeft size={15} aria-hidden /> Merchant overview</Link>
            <h1>Developer guide</h1>
            <p>{developerIntro}</p>
          </header>
          <section aria-labelledby="verification-only">
            <h2 id="verification-only">Verify students without handling payments</h2>
            <p>Already run your own discounts? Use an enrollment receipt. You decide the price and keep your checkout, vouchers and payment provider. For example, a delivery app can take 10% off ₦5,000 of food and leave a ₦600 delivery fee unchanged. The customer pays ₦5,100.</p>
            <p className={styles.note}>This requires an approved handoff with Awoof. The sample checkout below demonstrates a different, product-based integration. Before building, confirm your merchant ID, exact HTTPS origin, private server key, supported institutions and student return flow with Awoof.</p>
            <ol className={styles.steps}>
              <li><strong>Start on your server</strong><p>Generate a random campaignId (16 bytes in lowercase hex), state (32 bytes in lowercase hex) and separate idempotencyKey (UUID). Store them with the customer session, cart version, purpose <code>student-discount</code> and a short expiry. Redirect to <code>client.buildEnrollmentUrl({'{ vendorId, campaignId, state }'})</code> on approved deployments. Keep identifiers opaque. Never include email or order details.</p></li>
              <li><strong>Get the student’s permission</strong><p>On the Awoof side, the signed-in student approves disclosure to your merchant for the exact purpose. Awoof records consent via <code>POST /api/verification/disclosures</code>, then requests <code>POST /api/merchant-verification/assertions</code> with vendorId, origin, purpose, campaignId and disclosureGrantId. Omit productId. Awoof returns the browser to <code>/awoof/verification</code> on your registered HTTPS origin. Read the URL fragment, clear it immediately and POST the state and code to your own server. Match the original session and state. If you receive <code>result=cancelled</code>, close the attempt without a discount. The starter SDK README includes callback code. Never collect the student’s Awoof credentials.</p></li>
              <li><strong>Exchange within two minutes</strong><p>Match the returning session and protect your callback against CSRF. Use the server SDK in the starter download. The SDK posts code, campaignId and idempotencyKey to <code>POST /api/merchant-verification/exchange</code> with your private bearer key and checks the receipt against your saved purpose.</p></li>
            </ol>
            <Command label="Verify enrollment on the merchant server" action="enrollment example" title="Node.js · server only" text={`import { AwoofPartnerClient } from './packages/partner-sdk/index.js';
const client = new AwoofPartnerClient({
  apiOrigin: process.env.AWOOF_API_ORIGIN,
  webOrigin: process.env.AWOOF_WEB_ORIGIN,
  privateKey: process.env.AWOOF_PRIVATE_KEY
});
// Load attempt and eligibleFoodKobo from your server-side cart.
const receipt = await client.verifyEnrollment({
  code, campaignId: attempt.campaignId, purpose: attempt.purpose,
  idempotencyKey: attempt.idempotencyKey
});
// Example in kobo, rounded down. Exclude delivery and fees.
const discount = Math.floor(eligibleFoodKobo / 10);`} />
            <p>Check any institution restrictions against institutionId. In one database transaction, require an unchanged cart and unused attempt, enforce your redemption limits using merchantSubject, and record receiptId uniquely with the discount. Recalculate on cart changes. Never use an old receipt for a new order. No Awoof transaction report or cashback step is required.</p>
            <p>Retry a lost response with the identical request only. A retry returns the original receipt even after consent changes. On expiry, mismatch or denial, offer to restart or continue at the regular price with confirmation. On an outage, say verification is unavailable. For subscriptions, get fresh evidence before renewal. For tickets, bind the attempt to the named booking and recheck when required by your policy.</p>
          </section>
          <section aria-labelledby="quickstart">
            <h2 id="quickstart">Test a student checkout</h2>
            <p>Use Node 24. Extract the starter into an empty folder and keep <code>packages</code> and <code>examples</code> together. No signup, payment keys or installation required.</p>
            <nav aria-label="Merchant downloads" className={styles.downloads}>
              <a href="/developers/merchant-starter.tar.gz"><Download size={17} aria-hidden />Download merchant starter</a>
              <a href="/developers/merchant-api.json"><FileJson size={17} aria-hidden />Download merchant OpenAPI</a>
            </nav>
            <p>Run this from the extracted folder.</p>
            <Command text="npm --prefix examples/merchant-integration run sandbox" label="Local synthetic merchant commands" action="sandbox command" />
            <ol className={styles.steps}>
              <li><strong>Start a checkout</strong><p>Open <code>http://127.0.0.1:4100</code> and select <b>Start student checkout</b>. Keep the simulator on localhost:4200 so the two sites have separate cookies.</p></li>
              <li><strong>Simulate a sale</strong><p>Choose eligible, submit and select <b>Simulate payment and report</b>. Resume to see the same order. The demo uses a fixed ₦800 student price. Your store supplies the original price and calculates savings.</p></li>
              <li><strong>Check both rejection cases</strong><p>The simulator returns a JSON error (403 for ineligible, 409 for expired) without issuing a benefit. The checkout still awaits a claim. Choosing expired does not advance the clock. Return to <code>http://127.0.0.1:4100</code> and start a new checkout for each case.</p></li>
            </ol>
          </section>
          <section aria-labelledby="downloads">
            <h2 id="downloads">Downloads and tests</h2>
            <p>Use the <a href="#quickstart">starter and API reference</a> above. Verify the files against the <a href="/developers/integration-artifacts.json">release manifest</a>. The full walkthrough is in <code>examples/merchant-integration/README.md</code>.</p>
            <p>Run both suites in another terminal. Use Ctrl+C in the first terminal to stop both servers.</p>
            <Command label="Local test commands" action="test commands" text={`npm --prefix packages/partner-sdk test
npm --prefix examples/merchant-integration test`} />
            <p className={styles.note}>The demo simulates eligibility and payment. All examples use sample data. Keep real keys and codes out of chats and support tickets.</p>
          </section>
          <section id="connected-test" aria-labelledby="connected-title" className="scroll-mt-24 space-y-4 leading-relaxed">
            <h2 id="connected-title" className="text-2xl font-extrabold">Connect your test checkout</h2>
            <p>Send your business name, test origin, one product, student price in kobo, payment route and reconciliation contact. For example, a shop selling a case for ₦800 could request checkout.example.com over HTTPS, 80000 kobo and Paystack test mode. Leave out credentials and student information.</p>
            <a href="mailto:support@awoof.tech?subject=Merchant%20sandbox%20request" className="inline-flex min-h-[44px] items-center font-bold text-blue-800 underline">Request a connected test <ArrowUpRight size={16} aria-hidden /></a>
            <p>Before connecting, confirm approval of the exact HTTPS origin and fixed callback <code>/awoof/student-claim</code>. Ask Awoof for the test API and web origins, vendor and product IDs, a secure key handoff and test accounts with known enrollment outcomes. Use the hosted checkout flow below. The widget is a separate optional pilot.</p>
            <details>
              <summary className="cursor-pointer py-3 font-bold">Configure the merchant server</summary>
              <p>Disable AWOOF_SYNTHETIC. Set MERCHANT_ORIGIN, AWOOF_API_ORIGIN (no /api), AWOOF_WEB_ORIGIN, AWOOF_PRIVATE_KEY, AWOOF_VENDOR_ID, AWOOF_PRODUCT_ID, STUDENT_PRICE_KOBO and PAYMENT_GATEWAY using the starter README. Set AWOOF_EXPECTED_PURPOSE to exactly <code>Student discount claim</code>.</p>
              <p className="mt-3">For paystack_merchant, set MERCHANT_PAYSTACK_TEST_SECRET on the server and confirm Awoof has configured PAYSTACK_MERCHANT_SECRET_KEYS separately. Use a test payment email and direct signed events to /webhooks/paystack. Verify the transaction independently. For paystack or other, use a server-only REFERENCE_REPORT_SECRET of at least 32 characters and the POST /payments/report payload in the README.</p>
            </details>
            <pre tabIndex={0} aria-label="Connected test commands" className="overflow-x-auto rounded-xl bg-slate-900 p-4 text-sm text-white">{`npm --prefix examples/merchant-integration run check-setup
npm --prefix examples/merchant-integration start`}</pre>
            <p>The first command only checks local settings. Expose the sample through your approved HTTPS test origin. Test consent and the return to the same cart before attempting a test payment.</p>
          </section>
          <section id="checkout-checks" aria-labelledby="checks-title" className="scroll-mt-24 space-y-3 leading-relaxed">
            <h2 id="checks-title" className="text-2xl font-extrabold">When to stop or retry</h2>
            <ul className="list-disc space-y-3 pl-5">
              <li><strong>Missing approval or changed cart.</strong> Check the receipt against the session, purpose, product, currency and server price. Stop on an expired authorization or mismatch. Start a new claim before accepting payment.</li>
              <li><strong>Price difference.</strong> Report the quoted student price in kobo. For a quote of 80000 and a Paystack charge of 81219, verify requested_amount is 80000 and fees is 1219. If the merchant absorbs fees, expect 80000 charged. Reconcile any unexplained difference before fulfilment. Do not charge again.</li>
              <li><strong>Report timed out.</strong> Keep the payment reference and retry the identical report. Confirm a duplicate callback or webhook produces only one order and one fulfilment.</li>
              <li><strong>Refund or dispute.</strong> Assign a payments owner to reconcile provider events against your order ledger. The sample queues these for review and does not issue refunds.</li>
            </ul>
            <p>The sample handles one active checkout per browser in a single process. Before launch, test separate carts, durable storage, restart recovery and refund handling. Agree on retention, support, commercial terms and an approved enrollment source with Awoof. A passing demo does not grant live access.</p>
          </section>
          {developerGuideSections.map((section) => (
            <section key={section.id} id={section.id} aria-labelledby={`${section.id}-heading`} className="scroll-mt-24">
              <h2 id={`${section.id}-heading`} className="text-2xl font-extrabold tracking-tight text-slate-900">{section.title}</h2>
              {section.paragraphs.map((paragraph) => <p key={paragraph.slice(0, 48)} className="mt-3 leading-relaxed text-slate-600">{paragraph}</p>)}
            </section>
          ))}
          {[developerExamples[3], developerExamples[1], developerExamples[2], developerExamples[0]].map((example, index) => (
            <section key={example.title} aria-labelledby={`dev-section-${index}`}>
              <h2 id={`dev-section-${index}`} className="text-2xl font-extrabold tracking-tight text-slate-900">{example.title}</h2>
              <p className="mt-2 font-mono text-sm text-[#3858bb]">{example.route}</p>
              <p className="mt-3 leading-relaxed text-slate-600">{example.body}</p>
              <Command title="Request" action="request" label={`Example request: ${example.route}`} text={example.request} />
              <Command title="Response" action="response" label="Example response" text={example.response} />
            </section>
          ))}
          <section id="widget-pilot" aria-labelledby="widget-pilot-heading" className="space-y-6">
            <div className="rounded-2xl border border-amber-300 bg-amber-50 px-5 py-5 text-amber-950">
              <h2 id="widget-pilot-heading" className="text-2xl font-extrabold tracking-tight">Controlled widget pilot</h2>
              <p className="mt-2 leading-relaxed">
                The hosted widget is disabled by default. This pilot is intended only for an isolated sandbox with allowlisted synthetic accounts and merchants. These instructions describe source behavior for a controlled test, not a live student discount or generally available installation.
              </p>
            </div>
            <ol className="grid gap-4 sm:grid-cols-3">
              {developerPilotSteps.map((step, index) => (
                <li key={step.title} className="rounded-2xl border border-slate-200 bg-white p-5">
                  <h3 className="font-bold text-slate-900">{index + 1}. {step.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600">{step.body}</p>
                </li>
              ))}
            </ol>
            <div>
              <h3 className="text-lg font-bold text-slate-900">Browser: request an opaque code</h3>
              <p className="mt-2 leading-relaxed text-slate-600">The public site key may be used in the browser. The checkout path below is an example route on your own server; it must require your checkout session and CSRF protection. Never send the private Awoof server key to the browser.</p>
              <p className="mt-2 leading-relaxed text-slate-600">This popup handoff requires the merchant page and Awoof hosted page to retain a cross-origin opener connection. The merchant checkout can use the default <code>Cross-Origin-Opener-Policy: unsafe-none</code>, <code>same-origin-allow-popups</code>, or <code>noopener-allow-popups</code> with Awoof&apos;s hosted response set to <code>unsafe-none</code>. <code>same-origin</code> breaks this pilot. Confirm the effective response headers and popup return in the isolated sandbox before use.</p>
              <pre tabIndex={0} aria-label="Controlled widget browser example" className="mt-3 overflow-x-auto rounded-2xl bg-slate-900 p-5 text-sm leading-relaxed text-slate-100">{developerPilotBrowserExample}</pre>
            </div>
            <div>
              <h3 className="text-lg font-bold text-slate-900">Server: exchange the code</h3>
              <p className="mt-2 leading-relaxed text-slate-600">Use the campaign and checkout reference held by your server. Send this request server-to-server with the private merchant key. The code has at most two minutes of life and is consumed once; an exact retry must reuse the same code, campaign and idempotency key.</p>
              <pre tabIndex={0} aria-label="Controlled widget server exchange example" className="mt-3 overflow-x-auto rounded-2xl bg-slate-900 p-5 text-sm leading-relaxed text-slate-100">{developerPilotExchangeExample}</pre>
            </div>
            <div>
              <h3 className="text-lg font-bold text-slate-900">Receipt fields</h3>
              <p className="mt-2 leading-relaxed text-slate-600">A successful exchange returns <code>success: true</code> and a <code>data</code> object with these fields. It applies no price, coupon, or payment rule.</p>
              <div className="mt-3 overflow-x-auto rounded-2xl border border-slate-200">
                <table className="w-full min-w-[34rem] border-collapse text-left text-sm">
                  <thead className="bg-slate-100 text-slate-900"><tr><th scope="col" className="p-3">Field</th><th scope="col" className="p-3">Meaning</th></tr></thead>
                  <tbody className="divide-y divide-slate-200 text-slate-600">
                    {developerPilotReceiptFields.map((field) => <tr key={field.name}><th scope="row" className="p-3 font-mono font-medium text-slate-900">{field.name}</th><td className="p-3">{field.meaning}</td></tr>)}
                  </tbody>
                </table>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-slate-600">A <code>benefitAuthorizationId</code> can appear only in a separate product-bound flow. The generic hosted pilot does not request one or authorize a transaction.</p>
            </div>
            <div>
              <h3 className="text-lg font-bold text-slate-900">Exchange failures</h3>
              <div className="mt-3 overflow-x-auto rounded-2xl border border-slate-200">
                <table className="w-full min-w-[34rem] border-collapse text-left text-sm">
                  <thead className="bg-slate-100 text-slate-900"><tr><th scope="col" className="p-3">HTTP</th><th scope="col" className="p-3">Merchant action</th></tr></thead>
                  <tbody className="divide-y divide-slate-200 text-slate-600">
                    {developerPilotErrors.map((error) => <tr key={error.status}><th scope="row" className="p-3 font-mono font-medium text-slate-900">{error.status}</th><td className="p-3">{error.meaning}</td></tr>)}
                  </tbody>
                </table>
              </div>
            </div>
            <p className="text-sm leading-relaxed text-slate-600">Do not place codes in URLs, analytics, logs, or persistent browser storage. A pilot receipt is test-only even when <code>eligible</code> is true. Live use still requires an approved current-enrollment source, merchant integration, and release review. Read <Link href="/trust" className="underline">Security and Trust</Link> and <Link href="/privacy" className="underline">Privacy</Link> for the student-facing context.</p>
          </section>
          <section id="connections" aria-labelledby="connections-heading" className="scroll-mt-24">
            <h2 id="connections-heading" className="text-2xl font-extrabold tracking-tight text-slate-900">Choose a partner connection</h2>
            <p className="mt-3 leading-relaxed text-slate-600">Capability adapters separate identity, enrollment authority, offer fulfillment, redemption and authenticated payment events. Missing configuration returns unconfigured; a provider name never grants a benefit.</p>
            <dl className="mt-5 space-y-5">{partnerConnections.map((connection) => <div key={connection.title}><dt className="font-bold text-slate-900">{connection.title}</dt><dd className="mt-1 leading-relaxed text-slate-600">{connection.body}</dd></div>)}</dl>
            <p className="mt-5 leading-relaxed text-slate-600">Keep an onboarding record of environment, capability, approved offer and sharing purpose, evidence authority, contract version, credentials, test vectors, support owner and activation evidence. Prospective Google/Verve connections require provider contracts; these portable boundaries do not implement fictional provider endpoints.</p>
          </section>
          <section aria-labelledby="separations">
            <h2 id="separations" className="text-2xl font-extrabold tracking-tight text-slate-900">
              Separations that keep students safe
            </h2>
            <ul className="mt-4 list-disc space-y-2 pl-6 leading-relaxed text-slate-600">
              {developerSeparations.map((item) => (
                <li key={item.slice(0, 32)}>{item}</li>
              ))}
            </ul>
          </section>
          <section id="industry-benefits" aria-labelledby="industry-title" className="space-y-4">
            <h2 id="industry-title" className="text-2xl font-extrabold tracking-tight">Benefits beyond retail</h2>
            <p className="font-semibold text-amber-900">Synthetic tests only. This preview is unavailable in production.</p>
            <p>Keep bookings, inventory and payments in your own system. Choose a benefit for each offer.</p>
            <dl className="space-y-3 leading-relaxed">
              {[
                ['Eligibility check', 'Check current enrolment and consent without reserving a product.'],
                ['Discount', 'Apply a fixed amount or a capped percentage to the eligible subtotal. A 15% discount on a ₦120,000 fare plus ₦30,000 in excluded fees leaves ₦132,000 to pay.'],
                ['Voucher', 'Reserve one voucher per student per offer. Fulfil only on the first successful redemption.'],
                ['Time-limited access', 'Check access again before delivering a service. A student can lose eligibility before the end date.'],
              ].map(([title, detail]) => (
                <div key={title}>
                  <dt className="font-bold text-slate-900">{title}</dt>
                  <dd className="text-slate-600">{detail}</dd>
                </div>
              ))}
            </dl>
            <p>Recording a redemption does not confirm payment or issue a ticket. The merchant handles charges and refunds.</p>
          </section>
          <nav aria-label="Developer next steps" className="flex flex-col gap-3 pt-2 sm:flex-row">
            <Link
              href="/vendor/integration"
              className="inline-flex min-h-[44px] items-center justify-center rounded-full bg-[#244ee7] px-6 text-sm font-bold text-white hover:brightness-110"
            >
              Open vendor integration
            </Link>
            <Link
              href="/auth/vendor/register"
              className="inline-flex min-h-[44px] items-center justify-center rounded-full border-2 border-[#244ee7]/40 px-6 text-sm font-bold text-[#182d75] hover:bg-white"
            >
              Create a business account
            </Link>
          </nav>
        </article>
      </div>
    </PublicShell>
  );
}
