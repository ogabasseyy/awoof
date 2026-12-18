import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { BadRequestError, ConflictError, ForbiddenError } from '../../common/errors/AppError.js';
import { authenticateReportingKey, recheckReportingKeyInTransaction } from '../auth/reporting-key.service.js';
import { prepareMerchantDisclosure } from './eligibility-merchant-context.service.js';
import { getEffectiveEligibility } from './eligibility-read.service.js';

const uuid = z.string().uuid().toLowerCase();
const money = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const binding = z.object({ vendorId: uuid, offerId: uuid, reference: uuid, receiptId: uuid });
export const benefitCommand = z.union([
    binding.extend({ action: z.enum(['authorize', 'status', 'redeem', 'cancel']) }).strict(),
    binding.extend({ action: z.enum(['redeem', 'refund']), eventId: uuid,
        amountKobo: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER) }).strict(),
    binding.extend({ action: z.literal('authorize'), currency: z.literal('NGN'), grossKobo: money,
        eligibleKobo: money, quoteUntil: z.string().datetime() }).strict()
        .refine(q => q.eligibleKobo <= q.grossKobo && Number.isFinite(Date.parse(q.quoteUntil))),
]);
type Command = z.infer<typeof benefitCommand>;
export const policies = z.union([
    z.object({ mode: z.literal('verify') }).strict(),
    z.object({ mode: z.literal('voucher') }).strict(),
    z.object({ mode: z.literal('entitlement'), days: z.number().int().min(1).max(365) }).strict(),
    z.object({ mode: z.literal('discount'), fixedKobo: money }).strict(),
    z.object({ mode: z.literal('discount'), bps: z.number().int().positive().max(10000), capKobo: money }).strict(),
]);
type Policy = z.infer<typeof policies>;
type State = 'active' | 'authorized' | 'expired' | 'redeemed' | 'cancelled' | 'refunded' | 'eligible';
type Result = { state: State; applied: boolean; expiresAt: string; payableKobo?: number; refundedKobo?: number };
const unavailable = () => new ForbiddenError('Preview benefit unavailable');

function price(policy: Policy, input: Command) {
    if (policy.mode !== 'discount') {
        if ('grossKobo' in input) throw new BadRequestError('Unexpected quote');
        return null;
    }
    if (!('grossKobo' in input)) throw new BadRequestError('Quote required');
    const reduction = 'fixedKobo' in policy ? Math.min(policy.fixedKobo, input.eligibleKobo)
        : Math.min(policy.capKobo, Number(BigInt(input.eligibleKobo) * BigInt(policy.bps) / 10000n));
    if (reduction === 0) throw new BadRequestError('Discount below one kobo');
    return input.grossKobo - reduction;
}

export async function runBenefit(pool: Pool, key: string, input: Command): Promise<Result> {
    const pairs = process.env.AWOOF_BENEFIT_PREVIEW;
    if (!pairs || !['development', 'test'].includes(process.env.NODE_ENV ?? '')) throw unavailable();
    const owner = await authenticateReportingKey(pool, key);
    const tx = await pool.connect();
    try {
        await tx.query('BEGIN');
        const result = await executePreview(tx, input, owner.user_id, key, pairs);
        await tx.query('COMMIT');
        return result;
    } catch (error) {
        await tx.query('ROLLBACK');
        throw error;
    } finally { tx.release(); }
}

export async function executePreview(tx: PoolClient, input: Command, owner: string, key: string | null, pairs: string, scanHash?: string): Promise<Result> {
    const { vendorId, offerId, reference, receiptId, action } = input;
    const a = (await tx.query(`SELECT a.*, r.receipt, o.policy FROM merchant_assertions a
        JOIN merchant_assertion_receipts r ON r.assertion_id=a.id AND r.vendor_id=a.vendor_id
        JOIN preview_offers o ON o.vendor_id=a.vendor_id AND o.origin=a.origin AND o.purpose=a.purpose
        WHERE a.vendor_id=$1 AND o.id=$2 AND a.campaign_id=$3 AND r.receipt->>'receiptId'=$4
        AND a.product_id IS NULL AND a.claim_session_id IS NULL AND a.consumed_at IS NOT NULL`,
    [vendorId, offerId, offerId + ':' + reference, receiptId])).rows[0];
    if (!a || !pairs.split(',').includes(vendorId + ':' + a.user_id) || a.receipt.assuranceMethod !== 'enrollment') {
        throw unavailable();
    }
    const policy = policies.parse(a.policy);
    const closing = action === 'cancel' || action === 'refund';
    const merchant = await prepareMerchantDisclosure(tx, a.user_id, vendorId, a.origin, { requireOrigin: false });
    if (merchant?.ownerUserId !== owner || (key === null ? !scanHash || policy.mode !== 'voucher' || action !== 'redeem'
        : !await recheckReportingKeyInTransaction(tx, key, vendorId))) throw unavailable();
    const offer = (await tx.query('SELECT enabled FROM preview_offers WHERE vendor_id=$1 AND id=$2 AND policy=$3 FOR SHARE',
        [vendorId, offerId, policy])).rows[0];
    if (!offer) throw unavailable();
    // The merchant row serializes even first use, when no benefit row yet exists.
    const row = (await tx.query(`SELECT *, request=$3::jsonb AS matches FROM preview_benefits
        WHERE vendor_id=$1 AND reference=$2 FOR UPDATE`, [vendorId, reference, input])).rows[0];
    if (scanHash && (!row || row.presentation_hash !== scanHash)) throw unavailable();
    if (row && row.assertion_id !== a.id) throw new ConflictError('Reference already used');
    const terminal = row && ['redeemed','refunded','cancelled'].includes(row.state);
    let deadline = Date.parse(a.receipt.validUntil);
    if (!terminal && !closing) {
        if (!offer.enabled) throw unavailable();
        const current = await getEffectiveEligibility(tx, a.user_id, {
            vendorId, origin: a.origin, purpose: a.purpose, grantId: a.disclosure_grant_id,
        });
        if (!current.eligible || current.method !== 'enrollment' || current.evidenceId !== a.evidence_id
            || current.processingGrantId !== a.processing_grant_id) throw unavailable();
        deadline = Math.min(deadline, current.expiresAt.getTime());
    }
    const now = (await tx.query('SELECT clock_timestamp() AS instant')).rows[0].instant.getTime();
    if (scanHash && !(row.presentation_until?.getTime() > now)) throw unavailable();
    if (policy.mode === 'verify') {
        if (action !== 'status' || !(deadline > now)) throw unavailable();
        return { state: 'eligible', applied: false, expiresAt: new Date(deadline).toISOString() };
    }
    if (!row) {
        if (action !== 'authorize') throw new ConflictError('Authorization required');
        const payable = price(policy, input);
        if (policy.mode === 'entitlement') {
            const prior = await tx.query(`SELECT 1 FROM preview_benefits b JOIN merchant_assertions a ON a.id=b.assertion_id
                WHERE b.offer_id=$1 AND a.user_id=$2 AND b.state='active' AND b.expires_at>clock_timestamp()`,
            [offerId, a.user_id]);
            if (prior.rowCount) throw new ConflictError('Existing access period has not ended');
        }
        const duration = policy.mode === 'entitlement' ? policy.days * 86400000 : 900000;
        const expires = Math.min(deadline, now + duration, 'quoteUntil' in input ? Date.parse(input.quoteUntil) : Infinity);
        if (!(expires > now)) throw new ConflictError('Expired quote');
        const state = policy.mode === 'entitlement' ? 'active' : 'authorized';
        const expiresAt = new Date(expires).toISOString();
        const inserted = await tx.query(`INSERT INTO preview_benefits
            (vendor_id,reference,offer_id,assertion_id,request,payable_kobo,expires_at,state,voucher_subject)
            SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9 WHERE clock_timestamp() < $7::timestamptz
            ON CONFLICT DO NOTHING`, [vendorId, reference, offerId, a.id, input, payable, expiresAt, state,
            policy.mode === 'voucher' ? a.receipt.merchantSubject : null]);
        if (!inserted.rowCount) throw new ConflictError('Expired or duplicate benefit');
        return { state, applied: false, expiresAt, ...(payable === null ? {} : { payableKobo: payable, refundedKobo: 0 }) };
    }
    if (action === 'authorize' && !row.matches) throw new ConflictError('Quote changed');
    const expires = Math.min(row.expires_at.getTime(), deadline);
    let state: State = !terminal && expires <= now ? 'expired' : row.state;
    let applied = false;
    let refunded = Number(row.refunded_kobo);
    const payable = Number(row.payable_kobo);
    if ('eventId' in input) {
        if (policy.mode !== 'discount') throw new BadRequestError('Unexpected payment event');
        const prior = (await tx.query('SELECT * FROM preview_reports WHERE vendor_id=$1 AND event_id=$2',
            [vendorId, input.eventId])).rows[0];
        if (prior) {
            if (prior.kind !== action || prior.reference !== reference || Number(prior.amount_kobo) !== input.amountKobo) {
                throw new ConflictError('Event already bound to another report');
            }
        } else {
            const charge = action === 'redeem';
            if (charge ? state !== 'authorized' || input.amountKobo !== payable
                : state !== 'redeemed' || input.amountKobo <= 0 || input.amountKobo > payable - refunded) {
                throw new ConflictError('Check settlement and current balance before reporting');
            }
            if (!charge) refunded += input.amountKobo;
            state = !charge && refunded === payable ? 'refunded' : 'redeemed';
            const changed = await tx.query(`UPDATE preview_benefits SET state=$3, refunded_kobo=$4,
                redeemed_at=COALESCE(redeemed_at,clock_timestamp()),
                closed_at=CASE WHEN $3='refunded' THEN clock_timestamp() END
                WHERE vendor_id=$1 AND reference=$2 AND (NOT $5::boolean OR clock_timestamp()<$6)`,
            [vendorId, reference, state, refunded, charge, new Date(expires)]);
            if (!changed.rowCount) throw new ConflictError('Late payment requires reconciliation');
            await tx.query('INSERT INTO preview_reports(vendor_id,reference,event_id,kind,amount_kobo) VALUES ($1,$2,$3,$4,$5)',
                [vendorId, reference, input.eventId, action, input.amountKobo]);
            applied = true;
        }
    } else if (action === 'redeem' || action === 'cancel') {
        const redeem = action === 'redeem';
        if (redeem && policy.mode !== 'voucher') throw new BadRequestError('Payment event required');
        const next = redeem ? 'redeemed' : 'cancelled';
        if (state !== next) {
            if (state !== 'authorized' && !(state === 'active' && !redeem)) throw new ConflictError('Invalid benefit transition');
            state = next;
            const updated = await tx.query(`UPDATE preview_benefits SET state=$3,
                redeemed_at=CASE WHEN $3='redeemed' THEN clock_timestamp() END,
                closed_at=CASE WHEN $3='cancelled' THEN clock_timestamp() END
                WHERE vendor_id=$1 AND reference=$2 AND clock_timestamp() < $4
                AND ($5::text IS NULL OR (presentation_hash=$5 AND presentation_until>clock_timestamp()))`,
            [vendorId, reference, state, new Date(expires), scanHash ?? null]);
            if (!updated.rowCount) throw new ConflictError('Expired benefit');
            applied = true;
        }
    }
    return { state, applied, expiresAt: new Date(expires).toISOString(),
        ...(row.payable_kobo === null ? {} : { payableKobo: payable, refundedKobo: refunded }) };
}
