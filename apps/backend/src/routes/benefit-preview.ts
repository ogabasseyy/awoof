import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Router } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { ForbiddenError } from '../common/errors/AppError.js';
import { asyncHandler } from '../common/middleware/errorHandler.js';
import { authenticate, requireRole } from '../middleware/auth.middleware.js';
import { benefitCommand, executePreview, policies } from '../services/verification/industry-benefit.service.js';

const id = z.string().uuid().toLowerCase();
const vendor = z.object({ vendorId: id }).strict();
const offer = vendor.extend({ origin: z.string().url().max(255), purpose: z.string().trim().min(1).max(200), policy: policies });
const disable = vendor.extend({ offerId: id });
const scan = vendor.extend({ code: z.string().regex(/^[a-f0-9]{32}$/) });
const present = vendor.extend({ reference: id });
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
function deny(): never { throw new ForbiddenError('Preview unavailable'); }

export function benefitPreview(pool: () => Pool) {
    const router = Router();
    router.use(authenticate, (_req, res, next) => {
        res.set('Cache-Control', 'no-store');
        if (!['development','test'].includes(process.env.NODE_ENV ?? '') || !process.env.AWOOF_BENEFIT_PREVIEW) {
            return next(new ForbiddenError('Preview disabled'));
        }
        next();
    });
    router.post('/present', requireRole('student'), asyncHandler(async (req, res) => {
        const { vendorId, reference } = present.parse(req.body);
        const student = req.user!.id;
        if (!process.env.AWOOF_BENEFIT_PREVIEW?.split(',').includes(vendorId + ':' + student)) deny();
        const code = randomBytes(16).toString('hex');
        const result = await pool().query(`UPDATE preview_benefits b SET presentation_hash=$1,
            presentation_until=LEAST(b.expires_at,clock_timestamp()+interval '60 seconds')
            FROM merchant_assertions a, preview_offers o WHERE b.assertion_id=a.id AND a.user_id=$2
            AND b.vendor_id=$3 AND b.reference=$4 AND o.id=b.offer_id AND o.enabled
            AND b.voucher_subject IS NOT NULL AND b.state='authorized' AND b.expires_at>clock_timestamp()
            RETURNING b.presentation_until`, [digest(code), student, vendorId, reference]);
        if (!result.rowCount) deny();
        res.json({ success: true, data: { code, expiresAt: result.rows[0].presentation_until } });
    }));
    router.use(requireRole('vendor'));
    for (const command of ['offers','list','disable','scan','reconcile'] as const) {
        router.post('/' + command, asyncHandler(async (req, res) => {
            const { vendorId } = vendor.parse({ vendorId: req.body?.vendorId });
            const pairs = process.env.AWOOF_BENEFIT_PREVIEW ?? '';
            if (!pairs.split(',').some(pair => pair.startsWith(vendorId + ':'))) deny();
            const owner = req.user!.id;
            const tx = await pool().connect();
            try {
                await tx.query('BEGIN');
                let data;
                if (command === 'scan') {
                    const hash = digest(scan.parse(req.body).code);
                    const found = (await tx.query('SELECT request FROM preview_benefits WHERE vendor_id=$1 AND presentation_hash=$2',
                        [vendorId, hash])).rows[0];
                    if (!found) deny();
                    data = await executePreview(tx, benefitCommand.parse({ ...found.request, action: 'redeem' }), owner, null, pairs, hash);
                } else {
                    const authorized = await tx.query(`SELECT 1 FROM vendors v JOIN users u ON v.user_id=u.id
                        WHERE v.id=$1 AND u.id=$2 AND v.status='active' AND v.deleted_at IS NULL AND u.deleted_at IS NULL
                        AND u.role='vendor' FOR UPDATE OF u,v`, [vendorId, owner]);
                    if (!authorized.rowCount) deny();
                    if (command === 'reconcile') {
                        const { reference } = present.parse(req.body);
                        const result = await tx.query(`SELECT b.state,b.payable_kobo AS paid,b.refunded_kobo AS refunded,
                            r.event_id AS id,r.kind,r.amount_kobo AS amount,r.reported_at AS reported
                            FROM preview_benefits b JOIN preview_reports r USING (vendor_id,reference)
                            WHERE b.vendor_id=$1 AND b.reference=$2 ORDER BY r.reported_at,r.event_id`, [vendorId, reference]);
                        if (!result.rowCount) deny();
                        const { state, paid, refunded } = result.rows[0];
                        data = { state, paid, refunded, reference,
                            events: result.rows.map(({ id, kind, amount, reported }) => ({ id, kind, amount, reported })) };
                    } else if (command === 'offers') {
                        const { origin, purpose, policy } = offer.parse(req.body);
                        const inserted = await tx.query(`INSERT INTO preview_offers(id,vendor_id,origin,purpose,policy)
                            SELECT $1,$2,$3,$4,$5 WHERE EXISTS(SELECT 1 FROM widget_configs
                            WHERE vendor_id=$2 AND status='active' AND $3=ANY(allowed_origins)) RETURNING id`,
                        [randomUUID(), vendorId, origin, purpose, policy]);
                        if (!inserted.rowCount) deny();
                        data = inserted.rows[0];
                    } else if (command === 'disable') {
                        const changed = await tx.query('UPDATE preview_offers SET enabled=false WHERE vendor_id=$1 AND id=$2 RETURNING id',
                            [vendorId, disable.parse(req.body).offerId]);
                        if (!changed.rowCount) deny();
                        data = changed.rows[0];
                    } else {
                        vendor.parse(req.body);
                        data = (await tx.query(`SELECT id,purpose,origin,policy,enabled FROM preview_offers
                            WHERE vendor_id=$1 ORDER BY enabled DESC,purpose,id`, [vendorId])).rows;
                    }
                }
                await tx.query('COMMIT');
                res.json({ success: true, data });
            } catch (error) { await tx.query('ROLLBACK'); throw error; }
            finally { tx.release(); }
        }));
    }
    return router;
}
