import { benefitPreview } from './benefit-preview.js';
import { benefitCommand, runBenefit } from '../services/verification/industry-benefit.service.js';
import { Router } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { getPool } from '../config/database.js';
import { asyncHandler } from '../common/middleware/errorHandler.js';
import { BadRequestError, ForbiddenError } from '../common/errors/AppError.js';
import { authenticate, requireRole } from '../middleware/auth.middleware.js';
import { issueMerchantAssertion, exchangeMerchantAssertion } from '../services/verification/merchant-assertion.service.js';
import { isWidgetPilotParticipant } from '../services/verification/eligibility-merchant-context.service.js';
import {
    claimProductBenefit,
    createMerchantClaimSession,
    readMerchantClaimSession,
    type ClaimSessionInput,
    type ClaimSessionPublic,
    type ClaimSessionResult,
    type ProductClaimInput,
    type ProductClaimResult,
} from '../services/verification/product-claim.service.js';
/**
 * @swagger
 * components:
 *   securitySchemes:
 *     merchantServerKey:
 *       type: http
 *       scheme: bearer
 *       description: Private awoof_ reporting server key sent as a Bearer token. Never send this key to a browser. JWTs and public widget keys are not accepted.
 *   schemas:
 *     MerchantVerificationReceipt:
 *       type: object
 *       additionalProperties: false
 *       required: [receiptId, merchantSubject, eligible, assuranceMethod, institutionId, verifiedAt, validUntil, campaignId, purpose]
 *       properties:
 *         receiptId: { type: string, format: uuid }
 *         merchantSubject:
 *           type: string
 *           format: uuid
 *           description: Stable pseudonym scoped to this merchant, not an Awoof user ID.
 *         eligible: { type: boolean, enum: [true] }
 *         assuranceMethod: { type: string, enum: [student_email, enrollment] }
 *         institutionId: { type: string, format: uuid }
 *         verifiedAt: { type: string, format: date-time }
 *         validUntil: { type: string, format: date-time, description: Enrollment evidence expiry; not the discounted transaction settlement deadline. }
 *         campaignId: { type: string }
 *         purpose:
 *           type: string
 *           description: Consent wording recorded at issuance. The browser handoff is student-editable, so the merchant server MUST compare this with its own intent before honoring the receipt.
 *         benefitAuthorizationId:
 *           type: string
 *           format: uuid
 *           description: Present only for product-bound exchanges. Authorizes one discounted transaction report for the bound product; generic campaign receipts never carry it.
 *         quote:
 *           type: object
 *           description: Frozen student price on new product receipts. Check all fields against the order before charging. Historical receipts may omit this.
 *           required: [productId, currency, amountKobo]
 *           properties:
 *             productId: { type: string, format: uuid }
 *             currency: { type: string, enum: [NGN] }
 *             amountKobo: { type: integer, minimum: 0 }
 *         benefitValidUntil:
 *           type: string
 *           format: date-time
 *           description: Persisted benefit authorization expiry for new product-bound receipts; capped at evidence expiry and 15 minutes from hosted exchange (two minutes for direct assertions). First settlement must complete before this deadline. Historical exact receipt retries are unchanged and may omit it; generic receipts never carry it.
 *     MerchantClaimSession:
 *       type: object
 *       additionalProperties: false
 *       required: [claimSessionId, expiresAt]
 *       properties:
 *         claimSessionId:
 *           type: string
 *           format: uuid
 *           description: Session to append as a claimSession query value to the marketplace product URL.
 *         expiresAt:
 *           type: string
 *           format: date-time
 *           description: Creation expiry. Sessions expire after ten minutes and are consumed once at exchange.
 *     MerchantClaimSessionPublic:
 *       type: object
 *       additionalProperties: false
 *       required: [claimSessionId, vendorId, vendorName, productId, productName, listPrice, studentPrice, handoffOrigin, expiresAt]
 *       properties:
 *         claimSessionId: { type: string, format: uuid }
 *         vendorId: { type: string, format: uuid }
 *         vendorName: { type: string }
 *         productId: { type: string, format: uuid }
 *         productName: { type: string }
 *         listPrice: { type: string, description: 'Quoted list price in NGN major units (naira) as a decimal string; the session quote when present.' }
 *         studentPrice: { type: string, description: 'Quoted student price in NGN major units (naira) as a decimal string; the session quote when present.' }
 *         handoffOrigin: { type: string, description: Registered merchant origin the browser returns to after consent. }
 *         expiresAt: { type: string, format: date-time }
 * /api/merchant-verification/assertions:
 *   post:
 *     summary: Create a short-lived merchant-specific eligibility code
 *     description: Requires current eligibility and current explicit merchant disclosure. Code lifetime is at most two minutes and never exceeds evidence expiry. No payment is created. Pass productId to bind the code to one active product of this vendor; exchanging a product-bound code mints a single-transaction benefit authorization.
 *     tags: [Merchant Verification]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             additionalProperties: false
 *             required: [vendorId, origin, purpose, campaignId, disclosureGrantId]
 *             properties:
 *               vendorId: { type: string, format: uuid }
 *               origin: { type: string, maxLength: 512, description: Exact registered merchant origin including port. HTTPS outside local development. }
 *               purpose: { type: string, minLength: 1, maxLength: 200 }
 *               campaignId: { type: string, minLength: 1, maxLength: 100 }
 *               disclosureGrantId: { type: string, format: uuid }
 *               productId: { type: string, format: uuid, description: 'Optional active product of this vendor. When present, the exchange receipt carries a benefitAuthorizationId for one discounted transaction report.' }
 *     responses:
 *       '201':
 *         description: Pass this opaque code only to the intended merchant backend; it is not an eligibility receipt.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [success, data]
 *               properties:
 *                 success: { type: boolean, enum: [true] }
 *                 data:
 *                   type: object
 *                   required: [code, expiresAt]
 *                   properties:
 *                     code: { type: string, minLength: 43, maxLength: 43 }
 *                     expiresAt: { type: string, format: date-time }
 *       '400': { description: Invalid input or merchant origin }
 *       '401': { description: Student authentication required }
 *       '403': { description: Current eligibility or merchant consent unavailable }
 *       '422': { description: Invalid request shape; field validation failure }
 *       '503': { $ref: '#/components/responses/SessionValidationUnavailable' }
 * /api/merchant-verification/pilot-assertions:
 *   post:
 *     summary: Controlled synthetic-account hosted-widget assertion
 *     description: Same student authorization and current evidence/disclosure checks as /assertions, with explicit environment allowlists for synthetic student and merchant IDs. Product binding is rejected. Disabled by default. This is not a live merchant-availability signal.
 *     tags: [Merchant Verification]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             additionalProperties: false
 *             required: [vendorId, origin, purpose, campaignId, disclosureGrantId]
 *             properties:
 *               vendorId: { type: string, format: uuid }
 *               origin: { type: string, maxLength: 512, description: Exact registered merchant origin including port; HTTPS outside local development }
 *               purpose: { type: string, minLength: 1, maxLength: 200 }
 *               campaignId: { type: string, minLength: 1, maxLength: 100 }
 *               disclosureGrantId: { type: string, format: uuid }
 *     responses:
 *       '201':
 *         description: Opaque short-lived code; Cache-Control no-store. The code is not an eligibility receipt.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [success, data]
 *               properties:
 *                 success: { type: boolean, enum: [true] }
 *                 data:
 *                   type: object
 *                   additionalProperties: false
 *                   required: [code, expiresAt]
 *                   properties:
 *                     code: { type: string, minLength: 43, maxLength: 43 }
 *                     expiresAt: { type: string, format: date-time }
 *       '400': { description: Invalid merchant origin or issuance input; product binding is unavailable in this pilot. }
 *       '401': { description: Student authentication required }
 *       '403': { description: Pilot account or merchant unavailable, or current eligibility or disclosure unavailable. }
 *       '422': { description: Invalid request shape; field validation failure }
 *       '503': { $ref: '#/components/responses/SessionValidationUnavailable' }
 * /api/merchant-verification/exchange:
 *   post:
 *     summary: Atomically exchange a code for a merchant-scoped eligibility receipt
 *     description: Merchant backend selects the expected campaign. Identical code/campaign/idempotency retries return the immutable committed receipt, including after later consent withdrawal; this is not a new eligibility authorization and mints no new benefit authorization. Product-bound codes add a benefitAuthorizationId for one discounted transaction report. Different idempotency reuse conflicts. Codes minted through a protected product claim additionally require the merchant's browser nonce and checkout binding from its own cookie-derived server state; the claim session is consumed once atomically. No payment, pricing or coupon rules are applied by this endpoint.
 *     tags: [Merchant Verification]
 *     security: [{ merchantServerKey: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             additionalProperties: false
 *             required: [code, campaignId, idempotencyKey]
 *             properties:
 *               code: { type: string, pattern: '^[A-Za-z0-9_-]{43}$' }
 *               campaignId: { type: string, minLength: 1, maxLength: 100 }
 *               idempotencyKey: { type: string, minLength: 1, maxLength: 100 }
 *               browserNonce: { type: string, minLength: 16, maxLength: 512, description: "Required only for claim-bound codes. The merchant's cookie-derived browser nonce, sent over its authenticated server connection; never place it in a URL." }
 *               merchantCheckoutId: { type: string, minLength: 1, maxLength: 100, description: Required only for claim-bound codes. Must match the checkout the claim session was created for. }
 *     responses:
 *       '200':
 *         description: Merchant-scoped receipt; no email, matric number or global student ID.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [success, data]
 *               properties:
 *                 success: { type: boolean, enum: [true] }
 *                 data: { $ref: '#/components/schemas/MerchantVerificationReceipt' }
 *       '400': { description: Invalid code or campaign mismatch; missing or unexpected claim-session proof; product unavailable for product-bound codes }
 *       '401': { description: Private merchant key invalid or merchant inactive }
 *       '403': { description: Eligibility or disclosure no longer current }
 *       '409': { description: 'Code expired, consumed by another operation or conflicting idempotency key; claim session expired, already redeemed, or checkout ID or browser nonce binding failed' }
 *       '422': { description: Invalid request shape; field validation failure }
 *       '429': { description: Merchant key hourly quota exhausted or key unavailable }
 *       '500': { description: Malformed JSON or unexpected server error. Treat the exchange as failed and do not grant a benefit. }
 * /api/merchant-verification/claim-sessions:
 *   post:
 *     summary: Create a merchant claim session binding one checkout to one product
 *     description: Merchant server-to-server bootstrap. The merchant sets its own Secure HttpOnly browser nonce cookie, creates this session with the nonce hash and the initiating origin, then navigates the browser to Awoof's claim page. Sessions expire after ten minutes and are consumed once at exchange. Exact creation retries return the same session; changed product, nonce, or origin bindings conflict. Never put the nonce in a URL. Retention keeps a redeemed checkout ID permanently bound (a single-use tombstone retains checkout/vendor/product bindings and timestamps after proof material is scrubbed, so never reuse a redeemed checkout ID), while an abandoned checkout becomes reusable after the 7-day retention window.
 *     tags: [Merchant Verification]
 *     security: [{ merchantServerKey: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             additionalProperties: false
 *             required: [productId, merchantCheckoutId, browserNonceHash, origin]
 *             properties:
 *               productId: { type: string, format: uuid, description: Active product of the calling merchant. }
 *               merchantCheckoutId: { type: string, minLength: 1, maxLength: 100, description: Merchant checkout reference. Unique per merchant; one redemption per checkout. }
 *               browserNonceHash: { type: string, pattern: '^[0-9a-f]{64}$', description: Hex SHA-256 of the merchant's browser nonce. }
 *               origin: { type: string, maxLength: 512, description: Initiating merchant site. Must exactly match one of the vendor's active allowed origins; the handoff goes only there. }
 *     responses:
 *       '201':
 *         description: Claim session created.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [success, data]
 *               properties:
 *                 success: { type: boolean, enum: [true] }
 *                 data: { $ref: '#/components/schemas/MerchantClaimSession' }
 *       '200':
 *         description: Exact creation retry; returns the same live session.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [success, data]
 *               properties:
 *                 success: { type: boolean, enum: [true] }
 *                 data: { $ref: '#/components/schemas/MerchantClaimSession' }
 *       '400': { description: Invalid input or product unavailable to this merchant. }
 *       '401': { description: Private merchant key invalid or merchant inactive. }
 *       '409': { description: 'Checkout already bound differently, used, or expired. Start a new checkout.' }
 *       '422': { description: Invalid request shape; field validation failure }
 *       '429': { description: Merchant key hourly quota exhausted or key unavailable }
 * /api/merchant-verification/claim-sessions/{id}:
 *   get:
 *     summary: Read the public projection of one claim session
 *     description: Signed-in students only. Returns the vendor, product, advertised prices and registered handoff origin needed to review and consent to a protected claim. Never contains nonce hashes, codes, or handoff URLs.
 *     tags: [Merchant Verification]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string, format: uuid }
 *     responses:
 *       '200':
 *         description: Public claim-session projection.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [success, data]
 *               properties:
 *                 success: { type: boolean, enum: [true] }
 *                 data: { $ref: '#/components/schemas/MerchantClaimSessionPublic' }
 *       '401': { description: Student authentication required. }
 *       '404': { description: Unknown session or claim no longer available. }
 *       '409': { description: 'Session expired or redeemed, or merchant integration unavailable.' }
 *       '422': { description: Invalid request shape; field validation failure }
 *       '503': { $ref: '#/components/responses/SessionValidationUnavailable' }
 * /api/merchant-verification/product-claims:
 *   post:
 *     summary: Claim a protected product discount for one merchant checkout
 *     description: Signed-in students only. Resolves vendor, product, registered origin and campaign from the claim session and disclosure grant; no vendor, origin or product input is accepted. Requires current enrollment evidence and current merchant disclosure at commit time. Returns an opaque short-lived assertion plus the validated merchant handoff destination; the merchant exchanges the assertion from its backend. Without a deployed merchant integration the claim fails with MERCHANT_INTEGRATION_REQUIRED and only ordinary public merchant navigation remains.
 *     tags: [Merchant Verification]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             additionalProperties: false
 *             required: [merchantClaimSessionId, disclosureGrantId]
 *             properties:
 *               merchantClaimSessionId: { type: string, format: uuid }
 *               disclosureGrantId: { type: string, format: uuid }
 *     responses:
 *       '201':
 *         description: Opaque assertion plus validated merchant handoff destination. No-store; never log or share the handoff URL.
 *         headers:
 *           Cache-Control: { schema: { type: string, enum: [no-store] } }
 *           Referrer-Policy: { schema: { type: string, enum: [no-referrer] } }
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [success, data]
 *               properties:
 *                 success: { type: boolean, enum: [true] }
 *                 data:
 *                   type: object
 *                   required: [code, expiresAt, handoffUrl]
 *                   properties:
 *                     code: { type: string, minLength: 43, maxLength: 43 }
 *                     expiresAt: { type: string, format: date-time }
 *                     handoffUrl: { type: string, description: Registered merchant origin plus the fixed /awoof/student-claim path with only the opaque assertion. }
 *       '400': { description: Product no longer available. }
 *       '401': { description: Student authentication required. }
 *       '403': { description: Current enrollment or merchant disclosure unavailable. }
 *       '404': { description: Unknown claim session or disclosure grant. }
 *       '409': { description: 'Session expired or redeemed, or MERCHANT_INTEGRATION_REQUIRED.' }
 *       '422': { description: Invalid request shape; field validation failure }
 *       '503': { $ref: '#/components/responses/SessionValidationUnavailable' }
 */
const bounded = z.string().trim().min(1).max(100);
const issuance = z.object({ vendorId:z.string().uuid(), origin:z.string().max(512),
    purpose:z.string().min(1).max(200), campaignId:bounded, disclosureGrantId:z.string().uuid(),
    productId:z.string().uuid().optional() }).strict();
const exchange = z.object({ code:z.string().regex(/^[A-Za-z0-9_-]{43}$/), campaignId:bounded,
    idempotencyKey:bounded, browserNonce:z.string().min(16).max(512).optional(),
    merchantCheckoutId:bounded.optional() }).strict();
const claimSessionCreation = z.object({ productId:z.string().uuid(), merchantCheckoutId:bounded,
    browserNonceHash:z.string().regex(/^[0-9a-f]{64}$/),
    origin:z.string().max(512) }).strict();
const productClaim = z.object({ merchantClaimSessionId:z.string().uuid(),
    disclosureGrantId:z.string().uuid() }).strict();
const sessionIdParam = z.object({ id:z.string().uuid() }).strict();

export type IssueAssertion = (userId: string, input: {
    vendorId: string; origin: string; purpose: string; campaignId: string;
    disclosureGrantId: string; productId?: string;
}) => Promise<{ code: string; expiresAt: string }>;
export type ExchangeAssertion = (merchantKey: string, input: {
    code: string; campaignId: string; idempotencyKey: string;
    browserNonce?: string | undefined; merchantCheckoutId?: string | undefined;
}) => Promise<{
    receiptId: string; merchantSubject: string; eligible: true; assuranceMethod: string;
    institutionId: string; verifiedAt: string; validUntil: string; campaignId: string;
    purpose: string; benefitAuthorizationId?: string;
    benefitValidUntil?: string;
    quote?: { productId: string; currency: 'NGN'; amountKobo: number };
}>;
export type CreateClaimSession = (merchantKey: string, input: ClaimSessionInput) => Promise<ClaimSessionResult>;
export type ReadClaimSession = (sessionId: string) => Promise<ClaimSessionPublic>;
export type ClaimProduct = (userId: string, input: ProductClaimInput) => Promise<ProductClaimResult>;

export type MerchantVerificationRouterDeps = {
    pool?: Pool;
    issue?: IssueAssertion;
    exchange?: ExchangeAssertion;
    createClaimSession?: CreateClaimSession;
    readClaimSession?: ReadClaimSession;
    claimProduct?: ClaimProduct;
};

function merchantKeyFrom(req: { headers: { authorization?: unknown } }): string {
    const header = req.headers.authorization;
    return typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7) : '';
}

export function createMerchantVerificationRouter(deps: MerchantVerificationRouterDeps = {}): Router {
    const router = Router();
    const pool = (): Pool => deps.pool ?? getPool();
    const issue: IssueAssertion = deps.issue ?? ((userId, input) => issueMerchantAssertion(pool(), userId, input));
    const exchangeAssertion: ExchangeAssertion = deps.exchange ?? ((key, input) => exchangeMerchantAssertion(pool(), key, input));
    const createSession: CreateClaimSession = deps.createClaimSession
        ?? ((key, input) => createMerchantClaimSession(pool(), key, input));
    const readSession: ReadClaimSession = deps.readClaimSession
        ?? ((sessionId) => readMerchantClaimSession(pool(), sessionId));
    const claim: ClaimProduct = deps.claimProduct
        ?? ((userId, input) => claimProductBenefit(pool(), userId, input));

    const issueAssertion = asyncHandler(async (req,res) => {
        const parsed = issuance.parse(req.body);
        const data = await issue(req.user!.id, {
            vendorId: parsed.vendorId, origin: parsed.origin, purpose: parsed.purpose,
            campaignId: parsed.campaignId, disclosureGrantId: parsed.disclosureGrantId,
            ...(parsed.productId !== undefined ? { productId: parsed.productId } : {}),
        });
        res.set('Cache-Control', 'no-store');
        res.set('Referrer-Policy', 'no-referrer');
        res.status(201).json({ success:true, data });
    });
    router.post('/assertions', authenticate, requireRole('student'), issueAssertion);
    // The hosted widget is deliberately limited to explicitly provisioned
    // synthetic student IDs and merchant IDs. This gate adds no eligibility:
    // issueAssertion still performs the complete current-evidence/consent read.
    router.post('/pilot-assertions', authenticate, requireRole('student'), (req, _res, next) => {
        if (!isWidgetPilotParticipant(req.user!.id, String(req.body?.vendorId ?? ''))) {
            return next(new ForbiddenError('Hosted verification pilot is unavailable for this account or merchant'));
        }
        if (req.body?.productId !== undefined) return next(new BadRequestError('Product binding is unavailable in the hosted pilot'));
        return issueAssertion(req, _res, next);
    });
    // Deliberately excluded from the production merchant API and retail archive.
    if (process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test') {
        router.post('/preview/benefits', asyncHandler(async (req, res) => {
            res.set('Cache-Control', 'no-store');
            const data = await runBenefit(pool(), merchantKeyFrom(req), benefitCommand.parse(req.body));
            res.json({ success: true, data });
        }));
        router.use('/preview', benefitPreview(pool));
    }
    router.post('/exchange', asyncHandler(async (req,res) => {
        const data = await exchangeAssertion(merchantKeyFrom(req), exchange.parse(req.body));
        res.json({ success:true, data });
    }));
    router.post('/claim-sessions', asyncHandler(async (req,res) => {
        const data = await createSession(merchantKeyFrom(req), claimSessionCreation.parse(req.body));
        res.status(data.created ? 201 : 200).json({ success:true, data: { claimSessionId: data.claimSessionId, expiresAt: data.expiresAt } });
    }));
    router.get('/claim-sessions/:id', authenticate, requireRole('student'), asyncHandler(async (req,res) => {
        const data = await readSession(sessionIdParam.parse(req.params).id);
        res.set('Cache-Control', 'no-store');
        res.json({ success:true, data });
    }));
    router.post('/product-claims', authenticate, requireRole('student'), asyncHandler(async (req,res) => {
        const data = await claim(req.user!.id, productClaim.parse(req.body));
        res.set('Cache-Control', 'no-store');
        res.set('Referrer-Policy', 'no-referrer');
        res.status(201).json({ success:true, data });
    }));
    return router;
}

export default createMerchantVerificationRouter();
