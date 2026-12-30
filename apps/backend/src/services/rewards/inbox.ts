import type { Pool } from 'pg';
import { z } from 'zod';
import { evidence } from './policy.js';
import type { Feed } from './worker.js';

const snapshot = z.object({
    merchant: z.string().min(1).max(128),
    connectionId: z.string().min(1).max(128),
    events: z.array(evidence).max(5000),
    statements: z.array(z.object({
        totalMinor: z.number().positive().int().safe(),
        lines: z.array(evidence).min(1).max(1000),
    }).strict()).max(1000),
}).strict();

// Trusted adapters only. Full history is cumulative so a restart cannot skip an unseen refund.
export async function saveSnapshot(db: Pool, pool: string, input: Feed, observed: number) {
    const feed = snapshot.parse(input);
    if (!Number.isSafeInteger(observed) || observed > Date.now()) throw Error('Invalid snapshot time');
    const result = await db.query(
        `INSERT INTO reward_test_snapshots AS previous (connection, observed, feed)
         SELECT connection, $4, $5::jsonb FROM reward_test_connections
         WHERE pool=$1 AND merchant=$2 AND connection=$3
         ON CONFLICT (connection) DO UPDATE SET observed=excluded.observed, feed=excluded.feed
         WHERE (previous.observed < excluded.observed AND excluded.feed @> previous.feed)
            OR (previous.observed = excluded.observed AND previous.feed = excluded.feed)`,
        [pool, feed.merchant, feed.connectionId, observed, feed],
    );
    if (!result.rowCount) throw Error('Unbound or conflicting snapshot');
}

export async function readSnapshots(db: Pool, pool: string, now = Date.now()): Promise<Feed[]> {
    const result = await db.query(
        `SELECT observed, feed FROM reward_test_connections LEFT JOIN reward_test_snapshots USING(connection)
         WHERE pool=$1 ORDER BY connection`, [pool],
    );
    return result.rows.map(({ observed, feed }) => {
        if (!observed || Number(observed) > now || now - Number(observed) > 120000)
            throw Error('Missing or stale provider snapshot');
        return { ...snapshot.parse(feed), observed: Number(observed) };
    });
}
