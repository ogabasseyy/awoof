import { z } from 'zod';

const id = z.string().regex(/^[a-zA-Z0-9_.-]{1,128}$/);
const limit = 1_000_000_000_000;
const minor = z.number().int().min(0).max(limit);
const positive = minor.min(1);
const time = z.number().int().positive().max(8640000000000000);
const scope = { connectionId: id, purchaseRef: id, attemptRef: id };
const currency = z.literal('NGN');

// Trusted output of the campaign/eligibility and hold boundary, never a browser request.
export const commitment = z
    .object({
        ...scope,
        merchant: id,
        holdRef: id,
        paymentRef: id,
        pool: z.string().uuid(),
        recipient: id,
        rewardAccount: id.optional(),
        // Issued only by the trusted funding service for a shared treasury.
        payoutNetwork: id.optional(),
        currency,
        chargeUntil: time,
        grossMinor: positive,
        eligibleMinor: positive,
        surchargeMinor: minor,
        fundingRequiredMinor: positive,
        feeMinor: minor,
        policy: z
            .object({
                rewardBps: z.number().int().min(1).max(10000),
                commissionOnRewardBps: z.number().int().min(0).max(10000),
                capMinor: positive,
                waitingSeconds: z.number().int().min(0).max(31536000),
                release: z.enum(['elapsed', 'fulfilment']),
                funding: z.enum(['reserve', 'prefund']),
            })
            .strict(),
    })
    .strict()
    .refine(
        (o) =>
            (!o.payoutNetwork || !!o.rewardAccount) &&
            o.grossMinor + o.surchargeMinor <= limit &&
            o.eligibleMinor <= o.grossMinor &&
            o.fundingRequiredMinor <= o.grossMinor &&
            o.fundingRequiredMinor === price(o.policy, o.eligibleMinor).cost,
    );
export type Order = z.infer<typeof commitment>;

const base = {
    ...scope,
    eventId: id,
    currency,
    sourceVersion: z.number().int().positive().safe(),
    occurredAt: time,
};
export const evidence = z.discriminatedUnion('type', [
    z.object({ ...base, type: z.literal('charge'), paymentRef: id, chargedMinor: positive }).strict(),
    z
        .object({
            ...base,
            type: z.literal('settlement'),
            funding: z.enum(['reserve', 'prefund']),
            holdRef: id,
            batchRef: id,
            lineRef: id,
            amountMinor: positive,
            action: z.enum(['allocate', 'reverse']),
        })
        .strict(),
    z.object({ ...base, type: z.literal('fulfilment'), action: z.enum(['fulfilled', 'cancelled']) }).strict(),
    z
        .object({
            ...base,
            type: z.literal('adjustment'),
            paymentRef: id,
            adjustmentRef: id,
            kind: z.enum(['refund', 'dispute', 'cancellation']),
            amountMinor: positive,
            eligibleAdjustmentMinor: minor,
            status: z.enum(['pending', 'failed', 'processed', 'won', 'lost']),
        })
        .strict(),
]);
export type Evidence = z.infer<typeof evidence>;

export function effect(e: Evidence) {
    switch (e.type) {
        case 'charge':
            return JSON.stringify([e.type, e.paymentRef]);
        case 'fulfilment':
            return JSON.stringify([e.type, e.attemptRef]);
        case 'settlement':
            return JSON.stringify([e.type, e.batchRef, e.lineRef]);
        case 'adjustment':
            return JSON.stringify([e.type, e.adjustmentRef]);
    }
}

// A reversal replaces its original line. A pending adjustment can resolve once.
export function transition(old: Evidence, next: Evidence) {
    if (next.sourceVersion < old.sourceVersion) return 'stale';
    const same = (a: Evidence, b: Evidence) => {
        const keys = Object.keys(a).filter((k) => !['sourceVersion', 'eventId', 'occurredAt'].includes(k));
        return keys.every((k) => Reflect.get(a, k) === Reflect.get(b, k));
    };
    if (same(old, next) && old.occurredAt === next.occurredAt)
        return next.sourceVersion > old.sourceVersion ? 'update' : 'same';
    if (next.sourceVersion === old.sourceVersion || next.occurredAt < old.occurredAt) return 'conflict';
    if (
        old.type === 'adjustment' &&
        next.type === 'adjustment' &&
        old.status === 'pending' &&
        same({ ...old, status: next.status }, next)
    )
        return 'update';
    if (
        old.type === 'settlement' &&
        next.type === 'settlement' &&
        old.action === 'allocate' &&
        next.action === 'reverse' &&
        same({ ...old, action: 'reverse' }, next)
    )
        return 'update';
    if (
        old.type === 'fulfilment' &&
        next.type === 'fulfilment' &&
        old.action === 'fulfilled' &&
        next.action === 'cancelled'
    )
        return 'update';
    return 'conflict';
}

function price(
    policy: { rewardBps: number; capMinor: number; commissionOnRewardBps: number },
    eligible: number,
) {
    const bps = (n: number, rate: number) => Number((BigInt(n) * BigInt(rate)) / 10000n);
    const cashback = Math.min(policy.capMinor, bps(eligible, policy.rewardBps));
    const commission = bps(cashback, policy.commissionOnRewardBps);
    return { cashback, commission, cost: cashback + commission };
}

export type Transfer = {
    amount: number;
    fee: number;
    status: 'processing' | 'success' | 'failed' | 'reversed';
};
export function project(
    order: Order,
    events: Evidence[],
    now: number,
    blocked: boolean,
    transfer?: Transfer,
    previousEligibleRefund = 0,
) {
    let charged = 0,
        delivered = 0,
        cancelled = false,
        frozen = false;
    let invalidAdjustment = false;
    let lost = false,
        adjustments = 0;
    let refunded = 0,
        eligibleRefund = 0,
        funded = 0;
    for (const e of events) {
        switch (e.type) {
            case 'charge':
                charged = e.occurredAt;
                if (charged > order.chargeUntil || e.chargedMinor !== order.grossMinor + order.surchargeMinor)
                    blocked = true;
                break;
            case 'settlement':
                if (e.action === 'allocate') funded += e.amountMinor;
                break;
            case 'fulfilment':
                if (e.action === 'cancelled') cancelled = true;
                else delivered = e.occurredAt;
                break;
            case 'adjustment':
                if (e.status === 'pending') frozen = true;
                if (
                    e.kind === 'dispute'
                        ? ['processed', 'failed'].includes(e.status)
                        : ['won', 'lost'].includes(e.status)
                )
                    invalidAdjustment = true;
                if (e.status === 'processed' || e.status === 'lost') {
                    lost ||= e.status === 'lost';
                    adjustments++;
                    refunded += e.amountMinor;
                    eligibleRefund += e.eligibleAdjustmentMinor;
                    if (e.eligibleAdjustmentMinor > e.amountMinor) invalidAdjustment = true;
                }
                break;
        }
    }
    const total = order.grossMinor + order.surchargeMinor;
    const invalid =
        invalidAdjustment ||
        (lost && adjustments > 1) ||
        refunded > total ||
        eligibleRefund > order.eligibleMinor ||
        refunded - eligibleRefund > total - order.eligibleMinor;
    if (invalid) {
        blocked = true;
        eligibleRefund = previousEligibleRefund;
    }
    const overfunded = funded > order.fundingRequiredMinor;
    const retained = cancelled || !charged ? 0 : order.eligibleMinor - eligibleRefund;
    const { cashback, commission, cost } = price(order.policy, retained);
    const start = order.policy.release === 'elapsed' ? charged : delivered && Math.max(delivered, charged);
    const dueAt = start ? start + order.policy.waitingSeconds * 1000 : null;
    const paid = transfer?.status === 'success' ? transfer.amount : 0;
    const recovery = Math.max(0, paid - cashback);
    const short = funded < cost;
    const ready =
        !blocked && !frozen && !short && !!charged && cashback > 0 && dueAt !== null && dueAt <= now;
    const state =
        blocked || overfunded
            ? 'review'
            : transfer?.status === 'processing'
              ? 'processing'
              : transfer
                ? paid && !recovery && !short && !frozen
                    ? 'paid'
                    : 'review'
                : cancelled || (charged && !cashback)
                  ? 'reversed'
                  : ready
                    ? 'available'
                    : 'pending';
    // Target balances, positive debit. Journal only differences from the last projection.
    const released = state === 'paid' || state === 'processing';
    const reserved = transfer?.status === 'processing' ? transfer.amount + transfer.fee : 0;
    const fee = paid && transfer ? transfer.fee : 0;
    const balances = {
        providerAllocation: funded,
        fundingDue: Math.max(cost - funded, 0),
        sponsorCredit: -Math.max(0, funded - cost),
        pendingStudent: released ? 0 : -Math.max(0, cashback - paid),
        payable: released ? -Math.max(0, cashback - paid) : 0,
        pendingCommission: released ? 0 : -commission,
        earned: released ? -commission : 0,
        recovery,
        transferFee: fee,
        reserved,
        liquidity: -(reserved + paid + fee),
    };
    return {
        state,
        eligibleRefund,
        blocked,
        frozen,
        funded,
        short,
        dueAt,
        cashback,
        commission,
        recovery,
        balances,
    };
}
