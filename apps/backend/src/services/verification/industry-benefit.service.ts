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
    binding.extend({ action: z.enum(['authorize', 'status', 'redeem', 'cancel', 'refund']) }).strict(),
    binding.extend({ action: z.literal('authorize'), currency: z.literal('NGN'), grossKobo: money,
        eligibleKobo: money, quoteUntil: z.string().datetime() }).strict()
        .refine(q => q.eligibleKobo <= q.grossKobo && Number.isFinite(Date.parse(q.quoteUntil))),
]);
type Command = z.infer<typeof benefitCommand>;
const policies = z.union([
    z.object({ mode: z.literal('verify') }).strict(),
    z.object({ mode: z.literal('voucher') }).strict(),
    z.object({ mode: z.literal('entitlement'), days: z.number().int().min(1).max(365) }).strict(),
    z.object({ mode: z.literal('discount'), fixedKobo: money }).strict(),
    z.object({ mode: z.literal('discount'), bps: z.number().int().positive().max(10000), capKobo: money }).strict(),
]);
type Policy = z.infer<typeof policies>;
type State = 'active' | 'authorized' | 'expired' | 'redeemed' | 'cancelled' | 'refunded' | 'eligible';
type Result = { state: State; applied: boolean; expiresAt: string; payableKobo?: number };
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
        const result = await execute(tx, input, owner.user_id, key, pairs);
        await tx.query('COMMIT');
        return result;
    } catch (error) {
        await tx.query('ROLLBACK');
        throw error;
    } finally { tx.release(); }
}

async function execute(tx: PoolClient, input: Command, owner: string, key: string, pairs: string): Promise<Result> {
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
    if (merchant?.ownerUserId !== owner || !await recheckReportingKeyInTransaction(tx, key, vendorId)) throw unavailable();
    const offer = (await tx.query('SELECT enabled FROM preview_offers WHERE vendor_id=$1 AND id=$2 AND policy=$3 FOR SHARE',
        [vendorId, offerId, policy])).rows[0];
    if (!offer) throw unavailable();
    // The merchant row serializes even first use, when no benefit row yet exists.
    const row = (await tx.query(`SELECT *, request=$3::jsonb AS matches FROM preview_benefits
        WHERE vendor_id=$1 AND reference=$2 FOR UPDATE`, [vendorId, reference, input])).rows[0];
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
    if (policy.mode === 'verify') {
        if (action !== 'status' || !(deadline > now)) throw unavailable();
        return { state: 'eligible', applied: false, expiresAt: new Date(deadline).toISOString() };
    }
    if (!row) {
        if (action !== 'authorize') throw new ConflictError('Authorization required');
        const payable = price(policy, input);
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
        return { state, applied: false, expiresAt, ...(payable === null ? {} : { payableKobo: payable }) };
    }
    if (action === 'authorize' && !row.matches) throw new ConflictError('Quote changed');
    const expires = Math.min(row.expires_at.getTime(), deadline);
    let state: State = !terminal && expires <= now ? 'expired' : row.state;
    let applied = false;
    if (action !== 'status' && action !== 'authorize') {
        const next = { redeem: 'redeemed', cancel: 'cancelled', refund: 'refunded' } as const;
        const allowed = action === 'redeem' ? state === 'authorized'
            : action === 'refund' ? state === 'redeemed' && policy.mode === 'discount'
            : state === 'authorized' || state === 'active';
        if (state !== next[action]) {
            if (!allowed) throw new ConflictError('Invalid benefit transition');
            state = next[action];
            const updated = await tx.query(`UPDATE preview_benefits SET state=$3,
                redeemed_at=CASE WHEN $3='redeemed' THEN clock_timestamp() ELSE redeemed_at END,
                closed_at=CASE WHEN $3<>'redeemed' THEN clock_timestamp() END
                WHERE vendor_id=$1 AND reference=$2 AND ($3<>'redeemed' OR clock_timestamp() < $4)`,
            [vendorId, reference, state, new Date(expires)]);
            if (!updated.rowCount) throw new ConflictError('Expired benefit');
            applied = true;
        }
    }
    return { state, applied, expiresAt: new Date(expires).toISOString(),
        ...(row.payable_kobo === null ? {} : { payableKobo: Number(row.payable_kobo) }) };
}
